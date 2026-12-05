/**
 * People shown by name, never by id (docs/bot-os.md D206): a value kept as a person (a view's
 * `format: 'person'`, a state's field its schema marks `person: true`, a module widget's `people`)
 * is drawn as `@username`, else their display name, from the graph's people directory, the id on
 * hover. A person is a text (D235, D167's rule for an edge's `senders`): digits, a chat's with a
 * leading `-`, are an id; any other text a username, a leading `@` stripped. An id no running
 * connector has seen is drawn as the id, marked unknown; a username none has seen, as `@username`,
 * marked unresolved; one not answered yet, or that the instance could not tell (an older one), as
 * the id or `@username` alone.
 *
 * The page asks the instance (`POST /people/resolve`) once for every person drawn at the same
 * moment, keeps each answer a minute, and draws again as answers come. Module state, as the widgets'
 * bundles are: one directory for the whole page, whatever draws it.
 */
import type { ReactNode } from 'react';
import { Fragment, useEffect, useSyncExternalStore } from 'react';
import type { Person, WidgetPerson } from '#src/ui/api.ts';
import { api } from '#src/ui/api.ts';
import { words } from '#src/ui/graph/widget-text.ts';

/** How long an answer is kept before it is asked again, in ms: a rename shows within a minute. */
export const PEOPLE_KEPT_MS = 60_000;
/** The most people one ask names (the core's `MAX_RESOLVE`). */
const BATCH = 1000;

/** A person's answer: who they are, none (no connector has seen them), or no answer (`failed`). */
interface Answer {
  person: Person | undefined;
  failed: boolean;
  at: number;
}

/** Each answer, by the person's key (`personKey`). */
const answers = new Map<string, Answer>();
/** Each person being asked, and the ask that answers them. */
const asking = new Map<string, Promise<void>>();
/** The people to ask at the end of this moment, and the ask they will share. */
let batch: { ids: Set<string>; done: Promise<void> } | undefined;
const listeners = new Set<() => void>();
let version = 0;

/** Forgets every answer (a test's). */
export function forgetPeople(): void {
  answers.clear();
  asking.clear();
  batch = undefined;
  version += 1;
}

const told = (): void => {
  version += 1;
  for (const l of [...listeners]) l();
};

/** Whether a person's key is an id (D167): digits, a chat's with a leading `-`. */
const isId = (key: string): boolean => /^-?\d+$/u.test(key);

/**
 * A value as a person's key (D235): a whole number, or a text of digits (a leading `-` for a chat),
 * an id, as its digits; any other text a username, as `@username` (`alice` and `@alice` are one);
 * undefined for anything else, or a text with nothing in it.
 */
export function personKey(v: unknown): string | undefined {
  if (typeof v === 'number') return Number.isSafeInteger(v) ? String(v) : undefined;
  if (typeof v !== 'string') return undefined;
  if (isId(v)) return v;
  const name = v.replace(/^@/u, '');
  return name === '' ? undefined : `@${name}`;
}

/** The people a value holds, by key: itself, or each of a list's. */
export function personKeys(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => personKey(x) ?? []);
  const key = personKey(v);
  return key === undefined ? [] : [key];
}

/** How a person is shown: `@username`, else their display name, else their key (`@username`, or the id). */
export function labelOf(key: string, p: Pick<Person, 'username' | 'name'> | undefined): string {
  if (p?.username !== undefined && p.username !== '') return `@${p.username}`;
  if (p?.name !== undefined && p.name !== '') return p.name;
  return key;
}

/** A person as the page knows them now: `known` undefined while not answered (or failed). */
export function personOf(
  key: string
): Omit<WidgetPerson, 'known'> & { known: boolean | undefined } {
  const a = answers.get(key);
  const p = a?.person;
  return {
    id: key,
    known: a === undefined || a.failed ? undefined : p !== undefined,
    ...(p?.username === undefined ? {} : { username: p.username }),
    ...(p?.name === undefined ? {} : { name: p.name }),
    ...(p?.bot === undefined ? {} : { bot: p.bot }),
    label: labelOf(key, p),
  };
}

/** One batch of people asked, each answered (none for those not seen); failed together, kept apart. */
async function ask(keys: readonly string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += BATCH) {
    const part = keys.slice(i, i + BATCH);
    let people: Record<string, Person> | undefined;
    try {
      people = (await api<{ people: Record<string, Person> }>('/people/resolve', { ids: part }))
        .people;
    } catch {
      people = undefined;
    }
    const at = Date.now();
    for (const key of part) {
      answers.set(key, { person: people?.[key], failed: people === undefined, at });
      asking.delete(key);
    }
    told();
  }
}

/**
 * Asks for the people not answered within `PEOPLE_KEPT_MS`, with every other one asked in the same
 * moment; resolves once each is answered.
 */
export function requestPeople(keys: readonly string[]): Promise<void> {
  const now = Date.now();
  const waits = new Set<Promise<void>>();
  for (const key of keys) {
    const on = asking.get(key);
    if (on !== undefined) {
      waits.add(on);
      continue;
    }
    const a = answers.get(key);
    if (a !== undefined && now - a.at < PEOPLE_KEPT_MS) continue;
    if (batch === undefined) {
      const ids = new Set<string>();
      const done = Promise.resolve().then(() => {
        if (batch?.ids === ids) batch = undefined;
        return ask([...ids]);
      });
      batch = { ids, done };
    }
    batch.ids.add(key);
    asking.set(key, batch.done);
    waits.add(batch.done);
  }
  return Promise.all(waits).then(() => undefined);
}

/**
 * The people these ids or usernames name, in order, each answered (a module widget's `people`,
 * D206, D235); rejects when the instance gave no answer (an older one, or none reached).
 */
export async function resolvePeople(ids: readonly (string | number)[]): Promise<WidgetPerson[]> {
  const asked = ids.map((v) => personKey(v) ?? String(v));
  await requestPeople(asked.filter((key) => key !== ''));
  return asked.map((key) => {
    const p = personOf(key);
    if (p.known === undefined && key !== '')
      throw new Error(`the instance did not say who ${key} is`);
    return { ...p, known: p.known === true };
  });
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Draws again as the people these keys name are answered; asks for them. */
export function usePeople(keys: readonly string[]): void {
  useSyncExternalStore(subscribe, () => version);
  const key = keys.join('\n');
  useEffect(() => {
    if (key !== '') void requestPeople(key.split('\n'));
  }, [key]);
}

/**
 * Draws again as any person is answered, while `on`: a list that sorts or searches people by name
 * (its cells ask for them, and draw again themselves).
 */
export function usePeopleAnswered(on: boolean): void {
  useSyncExternalStore(subscribe, () => (on ? version : 0));
}

/** A person's name and what is known of them, on hover. */
function titleOf(key: string): string {
  const p = personOf(key);
  if (p.known === false)
    return `${isId(key) ? 'Unknown' : 'Unresolved'}: no connector has seen ${key}`;
  const found = answers.get(key)?.person;
  const id = found?.id ?? (isId(key) ? key : undefined);
  const username =
    p.username !== undefined
      ? `@${p.username}`
      : found === undefined && !isId(key)
        ? key
        : undefined;
  return [p.name, username, id === undefined ? undefined : `id ${id}`]
    .concat(p.bot === true ? ['bot'] : [])
    .filter((x) => x !== undefined && x !== '')
    .join(' · ');
}

/** One person, by name. */
function One(props: { id: string }): ReactNode {
  const p = personOf(props.id);
  if (p.known === false)
    return (
      <span className="person unknown" title={titleOf(props.id)}>
        {p.id} <span className="muted small">({isId(p.id) ? 'unknown' : 'unresolved'})</span>
      </span>
    );
  return (
    <span className={p.known === true ? 'person' : 'person muted'} title={titleOf(props.id)}>
      {p.label}
    </span>
  );
}

/**
 * A value kept as a person (an id or a username), or a list of them, drawn by name (D206, D235);
 * anything else in words, and nothing as a dash.
 */
export function PersonName(props: { value: unknown }): ReactNode {
  const keys = personKeys(props.value);
  usePeople(keys);
  if (props.value === undefined || props.value === null) return <span className="muted">—</span>;
  if (keys.length === 0)
    return Array.isArray(props.value) ? <span className="muted">—</span> : words(props.value);
  return keys.map((key, i) => (
    <Fragment key={`${String(i)}:${key}`}>
      {i > 0 ? ', ' : null}
      <One id={key} />
    </Fragment>
  ));
}

/** A person, or a list of them, as text, by name: what a cell says. */
export function peopleText(v: unknown): string {
  const keys = personKeys(v);
  if (keys.length === 0) return words(v);
  return keys.map((key) => personOf(key).label).join(', ');
}

/**
 * Where a person, or a list of them (by its first), sorts (D235): those known first (`rank` 0) by
 * the name shown, without case or `@`; then the unknown and the unresolved, and those not answered
 * yet (1), by their text; then no person at all (2).
 */
export function peopleOrder(v: unknown): { rank: number; text: string } {
  const key = personKeys(v)[0];
  if (key === undefined) return { rank: 2, text: '' };
  const p = personOf(key);
  return { rank: p.known === true ? 0 : 1, text: p.label.replace(/^@/u, '').toLowerCase() };
}

/**
 * What a search reads of people: each one's label, name and key (the id, or the username asked),
 * and the id a username was found to be, so that any of them finds them.
 */
export function peopleSearchText(v: unknown): string {
  return personKeys(v)
    .map((key) => {
      const p = personOf(key);
      const id = answers.get(key)?.person?.id;
      return [p.label, p.name ?? '', key, ...(id === undefined || id === key ? [] : [id])].join(
        ' '
      );
    })
    .join(' ');
}
