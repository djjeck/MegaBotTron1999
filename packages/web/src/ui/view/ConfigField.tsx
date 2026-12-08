/**
 * A node's config edited from a view (docs/bot-os.md D205): a table's column or a drawer's field
 * (`{ config: 'ads.{$row.id}.weight' }`), an input in its cell, and a form of several paths
 * (`{ show: 'form', from, config: [...] }`). Each shows the value the node runs with (else its
 * schema's default) and writes a change through the graph (`POST /plugins/<id>/config`): checked
 * against the plugin's schema, saved in the graph's file and its history as the view's, and in
 * force at once. The shell holds both ends to the paths its plugin marks live: the check refuses a
 * view that binds another, and the server a write of one.
 *
 * - **A cell** writes as the owner changes it: a yes or no and a choice at once, a number or a
 *   text once the field is left or Enter is pressed (Ctrl+Enter in a text of several lines, whose
 *   Enter is a line break, D245); it says it is saving, then why not if it
 *   failed, its value back as the node runs it. A click on it opens no drawer.
 * - **The values** are the node's (`GET /plugins/<id>/config`), read as the page opens, again as
 *   it hears the node change (a live save tells it), and after each write.
 */
import { createContext, useContext, useState } from 'react';
import type { JsonSchema, ViewForm } from '#src/ui/api.ts';
import { SchemaForm } from '#src/ui/graph/SchemaForm.tsx';
import { TextBox } from '#src/ui/graph/TextBox.tsx';
import { at, words } from '#src/ui/graph/widget-text.ts';

/** One path written: its keys, and its value (none: the key taken out, its default holding). */
export interface ConfigSet {
  path: string[];
  value?: unknown;
}

/** What a view's page gives its config fields (D205). */
export interface ConfigPage {
  /** The view node, which the write names. */
  view: string;
  /** The selector's value, for a `{$selector}` part. */
  selector: string | undefined;
  /** The config a node runs with, once read. */
  configOf: (node: string) => Record<string, unknown> | undefined;
  /** A node's config's JSON Schema. */
  schemaOf: (node: string) => JsonSchema | undefined;
  /** Writes paths of a node's config; refused with why. */
  write: (node: string, set: readonly ConfigSet[]) => Promise<void>;
}

export const ConfigContext = createContext<ConfigPage | undefined>(undefined);

/**
 * A config field's keys, its parts filled in (`{$row.<path>}` with the row's value, `{$selector}`
 * with the selector's); undefined while one has no value.
 */
export function configPath(
  ref: string,
  row: unknown,
  selector: string | undefined
): string[] | undefined {
  const out: string[] = [];
  for (const part of ref.match(/\{[^}]*\}|[^.{}]+/gu) ?? []) {
    let v: unknown = part;
    if (part === '{$selector}') v = selector;
    else if (part.startsWith('{$row'))
      v = at(row, part.slice('{$row'.length, -1).replace(/^\./u, '') || undefined);
    if (v === undefined || v === null || v === '') return undefined;
    out.push(typeof v === 'string' ? v : words(v));
  }
  return out;
}

const plain = (s: JsonSchema | undefined): JsonSchema => {
  const choices = s?.['anyOf'];
  if (Array.isArray(choices)) {
    const real = (choices as JsonSchema[]).filter((c) => c['type'] !== 'null');
    if (real.length === 1) return { ...plain(real[0]), ...pickDefault(s) };
  }
  return s ?? {};
};
/** What a nullable field's own schema says of it: its default, and whether it is `long` (D245). */
const pickDefault = (s: JsonSchema | undefined): JsonSchema => ({
  ...(s !== undefined && 'default' in s ? { default: s['default'] } : {}),
  ...(s?.['long'] === true ? { long: true } : {}),
});

/** The schema at a config's path: objects' properties, maps' values; undefined for none. */
export function configSchemaOf(
  schema: JsonSchema | undefined,
  path: readonly string[]
): JsonSchema | undefined {
  let s = plain(schema);
  for (const k of path) {
    const props = s['properties'] as Record<string, JsonSchema> | undefined;
    const more = s['additionalProperties'];
    if (props !== undefined && Object.hasOwn(props, k)) s = plain(props[k]);
    else if (typeof more === 'object' && more !== null) s = plain(more as JsonSchema);
    else return undefined;
  }
  return s;
}

/** The value a node runs with at a path: its config's, else its schema's default there. */
export function configValue(
  config: Record<string, unknown> | undefined,
  schema: JsonSchema | undefined,
  path: readonly string[]
): unknown {
  let v: unknown = config;
  for (const k of path)
    v =
      typeof v === 'object' && v !== null && !Array.isArray(v)
        ? (v as Record<string, unknown>)[k]
        : undefined;
  return v ?? configSchemaOf(schema, path)?.['default'];
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A config field in a cell (D205): its value, as an input that writes it. */
export function ConfigCell(props: { refText: string; row: unknown; node: string | undefined }) {
  const page = useContext(ConfigContext);
  const path = page === undefined ? undefined : configPath(props.refText, props.row, page.selector);
  const node = props.node;
  if (page === undefined || node === undefined || path === undefined)
    return <span className="muted">—</span>;
  const schema = configSchemaOf(page.schemaOf(node), path);
  const value = configValue(page.configOf(node), page.schemaOf(node), path);
  return (
    <ConfigInput
      key={`${node}\n${path.join('.')}`}
      label={path.join('.')}
      schema={schema}
      value={value}
      write={(v) => page.write(node, [{ path, value: v }])}
    />
  );
}

/** An input for one value, by its schema: a toggle, a choice, a number or a text. */
function ConfigInput(props: {
  label: string;
  schema: JsonSchema | undefined;
  value: unknown;
  write: (value: unknown) => Promise<void>;
}) {
  const { schema } = props;
  const shown = words(props.value);
  // The owner's text alone (none: the field shows the node's value as it comes). Derived at each
  // render rather than put back by an effect: an effect that reset the field once a write was read
  // again ran late (React defers it) and wiped what the owner typed meanwhile, as ConfigForm's did.
  const [edit, setEdit] = useState<string | undefined>(undefined);
  const draft = edit ?? shown;
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const send = (value: unknown, typed?: string): void => {
    setState({ busy: true });
    // Answered: the field follows the node again (its value back if refused), unless the owner
    // typed since.
    const settle = (): void => setEdit((was) => (was === typed ? undefined : was));
    props.write(value).then(
      () => {
        settle();
        setState({ busy: false });
      },
      (e: unknown) => {
        settle();
        setState({ busy: false, error: message(e) });
      }
    );
  };
  const choices = schema?.['enum'] as unknown[] | undefined;
  const type = schema?.['type'];
  const number = type === 'number' || type === 'integer';
  const commit = (): void => {
    if (draft === shown) {
      setEdit(undefined);
      return;
    }
    if (!number) return send(draft, draft);
    const n = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(n)) {
      setState({ busy: false, error: 'expected a number' });
      setEdit(undefined);
      return;
    }
    send(n, draft);
  };
  let control;
  if (type === 'boolean')
    control = (
      <input
        type="checkbox"
        aria-label={props.label}
        checked={props.value === true}
        disabled={state.busy}
        onChange={(e) => send(e.target.checked)}
      />
    );
  else if (Array.isArray(choices))
    control = (
      <select
        aria-label={props.label}
        value={shown}
        disabled={state.busy}
        onChange={(e) => send(choices.find((c) => words(c) === e.target.value))}
      >
        {choices.map((c) => (
          <option key={words(c)} value={words(c)}>
            {words(c)}
          </option>
        ))}
      </select>
    );
  else if (number)
    control = (
      <input
        type="number"
        aria-label={props.label}
        value={draft}
        disabled={state.busy}
        onChange={(e) => setEdit(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
    );
  else
    // A text: of several lines when its schema says `long` or it holds a break (D245), written as
    // it is left or on Ctrl+Enter.
    control = (
      <TextBox
        label={props.label}
        value={draft}
        long={schema?.['long'] === true}
        disabled={state.busy}
        onText={setEdit}
        onBlur={commit}
        onEnter={commit}
      />
    );
  return (
    // An edit in a row opens no drawer.
    <span
      className="config-field"
      aria-busy={state.busy}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {control}
      {state.error === undefined ? null : (
        <span className="error small" role="alert" title={state.error}>
          {' '}
          {state.error}
        </span>
      )}
    </span>
  );
}

/** A form of paths of its node's config (D205): each changed one written at once, on its button. */
export function ConfigForm(props: { leaf: ViewForm; label: string; node: string; row?: unknown }) {
  const page = useContext(ConfigContext);
  const refs = props.leaf.config ?? [];
  const paths = refs.flatMap((r) => {
    const p = configPath(r, props.row, page?.selector);
    return p === undefined ? [] : [p];
  });
  const schema = page?.schemaOf(props.node);
  const config = page?.configOf(props.node);
  const now = (): Record<string, unknown> =>
    Object.fromEntries(paths.map((p) => [p.join('.'), configValue(config, schema, p)]));
  // The owner's changes alone, by path (a key present with no value: the field emptied); every
  // other field shows the node's value as it comes. Derived at each render rather than copied
  // into state by an effect: an effect that put the node's values back once a write was read again
  // ran late (React defers it) and wiped what the owner typed meanwhile.
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [sent, setSent] = useState<{ state: 'idle' | 'busy' | 'done' | 'failed'; text?: string }>({
    state: 'idle',
  });
  const values: Record<string, unknown> = { ...now(), ...edits };
  if (page === undefined) return null;
  const form: JsonSchema = {
    type: 'object',
    properties: Object.fromEntries(
      paths.map((p) => [p.join('.'), configSchemaOf(schema, p) ?? {}])
    ),
  };
  const send = (): void => {
    if (props.leaf.confirm !== undefined && !window.confirm(props.leaf.confirm)) return;
    const was = now();
    const todo = paths.filter(
      (p) => JSON.stringify(values[p.join('.')]) !== JSON.stringify(was[p.join('.')])
    );
    if (todo.length === 0) {
      setSent({ state: 'done', text: 'Nothing changed.' });
      return;
    }
    setSent({ state: 'busy' });
    page
      .write(
        props.node,
        todo.map((p) => ({ path: p, value: values[p.join('.')] }))
      )
      .then(
        () => {
          // Each saved path follows the node again, unless the owner changed it since.
          setEdits((was) => {
            const left = { ...was };
            for (const p of todo) {
              const k = p.join('.');
              if (Object.is(left[k], values[k])) delete left[k];
            }
            return left;
          });
          setSent({ state: 'done', text: `Saved ${todo.map((p) => p.join('.')).join(', ')}.` });
        },
        (e: unknown) => setSent({ state: 'failed', text: message(e) })
      );
  };
  return (
    <form
      className="view-form"
      aria-label={props.label}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <SchemaForm
        legend={props.label}
        schema={form}
        value={values}
        onChange={(v) => {
          // Kept: each field whose value differs from the node's, or was changed before.
          const current = now();
          setEdits((was) => {
            const next: Record<string, unknown> = {};
            for (const p of paths) {
              const k = p.join('.');
              if (k in was || JSON.stringify(v[k]) !== JSON.stringify(current[k])) next[k] = v[k];
            }
            return next;
          });
        }}
        node={props.node}
      />
      <p className="form-foot">
        <button type="submit" aria-busy={sent.state === 'busy'} disabled={sent.state === 'busy'}>
          {props.leaf.submit ?? 'Save'}
        </button>{' '}
        {sent.state === 'done' ? (
          <span className="ok small" role="status">
            {sent.text}
          </span>
        ) : sent.state === 'failed' ? (
          <span className="error small" role="alert">
            {sent.text}
          </span>
        ) : null}
      </p>
    </form>
  );
}
