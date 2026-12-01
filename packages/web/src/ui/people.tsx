/**
 * People shown by name, never by id (docs/bot-os.md D206): a value kept as a person's id (a view's
 * `format: 'person'`, a state's field its schema marks `person: true`, a module widget's `people`)
 * is drawn as `@username`, else their display name, from the graph's people directory, the id on
 * hover. An id no running connector has seen is drawn as the id, marked unknown; one not answered
 * yet, or that the instance could not tell (an older one), as the id alone.
 *
 * The page asks the instance (`POST /people/resolve`) once for every id drawn at the same moment,
 * keeps each answer a minute, and draws again as answers come. Module state, as the widgets' bundles
 * are: one directory for the whole page, whatever draws it.
 */
import type { ReactNode } from 'react';
import { Fragment, useEffect, useSyncExternalStore } from 'react';
import type { Person, WidgetPerson } from '#src/ui/api.ts';
import { api } from '#src/ui/api.ts';
import { words } from '#src/ui/graph/widget-text.ts';

/** How long an answer is kept before it is asked again, in ms: a rename shows within a minute. */
export const PEOPLE_KEPT_MS = 60_000;
/** The most ids one ask names (the core's `MAX_RESOLVE`). */
const BATCH = 1000;

/** An id's answer: the person, none (no connector has seen them), or no answer (`failed`). */
interface Answer {
  person: Person | undefined;
  failed: boolean;
  at: number;
}

const answers = new Map<string, Answer>();
/** Each id being asked, and the ask that answers it. */
const asking = new Map<string, Promise<void>>();
/** The ids to ask at the end of this moment, and the ask they will share. */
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

/** A value as a person's id: a text, or a whole number as its digits; undefined for anything else. */
export function idOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v === '' ? undefined : v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
  return undefined;
}

/** The ids a value holds: itself, or each of a list's. */
export function idsIn(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => idOf(x) ?? []);
  const id = idOf(v);
  return id === undefined ? [] : [id];
}

/** How a person is shown: `@username`, else their display name, else the id. */
export function labelOf(id: string, p: Pick<Person, 'username' | 'name'> | undefined): string {
  if (p?.username !== undefined && p.username !== '') return `@${p.username}`;
  if (p?.name !== undefined && p.name !== '') return p.name;
  return id;
}

/** An id as the page knows it now: `known` undefined while it is not answered (or failed). */
export function personOf(id: string): Omit<WidgetPerson, 'known'> & { known: boolean | undefined } {
  const a = answers.get(id);
  const p = a?.person;
  return {
    id,
    known: a === undefined || a.failed ? undefined : p !== undefined,
    ...(p?.username === undefined ? {} : { username: p.username }),
    ...(p?.name === undefined ? {} : { name: p.name }),
    ...(p?.bot === undefined ? {} : { bot: p.bot }),
    label: labelOf(id, p),
  };
}

/** One batch of ids asked, each answered (none for those not seen); failed together, kept apart. */
async function ask(ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = ids.slice(i, i + BATCH);
    let people: Record<string, Person> | undefined;
    try {
      people = (await api<{ people: Record<string, Person> }>('/people/resolve', { ids: part }))
        .people;
    } catch {
      people = undefined;
    }
    const at = Date.now();
    for (const id of part) {
      answers.set(id, { person: people?.[id], failed: people === undefined, at });
      asking.delete(id);
    }
    told();
  }
}

/**
 * Asks for the ids not answered within `PEOPLE_KEPT_MS`, with every other id asked in the same
 * moment; resolves once each is answered.
 */
export function requestPeople(ids: readonly string[]): Promise<void> {
  const now = Date.now();
  const waits = new Set<Promise<void>>();
  for (const id of ids) {
    const on = asking.get(id);
    if (on !== undefined) {
      waits.add(on);
      continue;
    }
    const a = answers.get(id);
    if (a !== undefined && now - a.at < PEOPLE_KEPT_MS) continue;
    if (batch === undefined) {
      const ids = new Set<string>();
      const done = Promise.resolve().then(() => {
        if (batch?.ids === ids) batch = undefined;
        return ask([...ids]);
      });
      batch = { ids, done };
    }
    batch.ids.add(id);
    asking.set(id, batch.done);
    waits.add(batch.done);
  }
  return Promise.all(waits).then(() => undefined);
}

/**
 * The people these ids name, in order, each answered (a module widget's `people`, D206); rejects
 * when the instance gave no answer (an older one, or none reached).
 */
export async function resolvePeople(ids: readonly (string | number)[]): Promise<WidgetPerson[]> {
  const asked = ids.map((v) => idOf(v) ?? String(v));
  await requestPeople(asked.filter((id) => id !== ''));
  return asked.map((id) => {
    const p = personOf(id);
    if (p.known === undefined && id !== '')
      throw new Error(`the instance did not say who ${id} is`);
    return { ...p, known: p.known === true };
  });
}

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Draws again as the people these ids name are answered; asks for them. */
export function usePeople(ids: readonly string[]): void {
  useSyncExternalStore(subscribe, () => version);
  const key = ids.join('\n');
  useEffect(() => {
    if (key !== '') void requestPeople(key.split('\n'));
  }, [key]);
}

/** A person's name and what is known of them, on hover. */
function titleOf(p: ReturnType<typeof personOf>): string {
  if (p.known === false) return `Unknown: no connector has seen ${p.id}`;
  return [p.name, p.username === undefined ? undefined : `@${p.username}`, `id ${p.id}`]
    .concat(p.bot === true ? ['bot'] : [])
    .filter((x) => x !== undefined && x !== '')
    .join(' · ');
}

/** One person, by name. */
function One(props: { id: string }): ReactNode {
  const p = personOf(props.id);
  if (p.known === false)
    return (
      <span className="person unknown" title={titleOf(p)}>
        {p.id} <span className="muted small">(unknown)</span>
      </span>
    );
  return (
    <span className={p.known === true ? 'person' : 'person muted'} title={titleOf(p)}>
      {p.label}
    </span>
  );
}

/**
 * A value kept as a person's id, or a list of them, drawn by name (D206); anything else in words,
 * and nothing as a dash.
 */
export function PersonName(props: { value: unknown }): ReactNode {
  const ids = idsIn(props.value);
  usePeople(ids);
  if (props.value === undefined || props.value === null) return <span className="muted">—</span>;
  if (ids.length === 0)
    return Array.isArray(props.value) ? <span className="muted">—</span> : words(props.value);
  return ids.map((id, i) => (
    <Fragment key={`${String(i)}:${id}`}>
      {i > 0 ? ', ' : null}
      <One id={id} />
    </Fragment>
  ));
}

/** A person's id, or a list of them, as text, by name: what a cell says and a sort reads. */
export function peopleText(v: unknown): string {
  const ids = idsIn(v);
  if (ids.length === 0) return words(v);
  return ids.map((id) => personOf(id).label).join(', ');
}

/** What a search reads of people: each one's label, name and id, so that any of them finds them. */
export function peopleSearchText(v: unknown): string {
  return idsIn(v)
    .map((id) => {
      const p = personOf(id);
      return [p.label, p.name ?? '', id].join(' ');
    })
    .join(' ');
}
