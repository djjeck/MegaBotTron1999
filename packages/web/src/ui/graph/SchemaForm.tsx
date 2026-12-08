/**
 * A form made from a JSON Schema (P11): the schemas a plugin declares in zod, as the core writes
 * them (`GET /available`, `GET /graph/view`). One field per property, by its type: a check box, a
 * number, a text, a choice of the enum's values, a nested group for an object, a list of strings or
 * numbers as rows with add and remove buttons, a record of plain values as rows of a key and a value
 * (`ListFields.tsx`, #9); anything else as JSON. An enum whose schema labels its values (`choices`,
 * a plugin's zod `.meta({ choices: { value: 'label' } })`, bot-os.md D127) is a radio button per
 * value, each by its label; a field whose schema says when it applies (`shownWhen: { key: value }`,
 * a sibling key's value, its default counted) is shown only then, and taken away from the value as
 * soon as a change makes it not apply, so that a list of a mode not chosen never lingers hidden. Each field shows its value, or the schema's default, unmarked (the editor fills a node's
 * config with its defaults, `defaults.ts`); its description, the schema's, is its help. A media
 * (its schema says `media`, the core's `mediaSchema`, bot-os.md D155) is a file picked, previewed,
 * replaced or removed (`MediaField.tsx`); a text of several lines a box of several lines, never
 * flattened: one whose schema says `long`, whose value holds a line break, or in which the owner
 * puts one with Shift+Enter or a paste (`TextBox.tsx`, D245); a list of
 * objects a form per item, each moved or removed, and added to; a field whose schema says
 * `options` (D157), in a form that knows its node, a choice of what that node's read gives
 * (`OptionsField.tsx`).
 *
 * Editable when given `onChange` (the editor's draft, D55): a field emptied (once left) is taken
 * away, so that its default holds; `errors` are the check's, by key. Read-only without
 * it (an action's input). A key of `custom` is drawn by its own control (a chat, picked in the chat
 * picker, D96). Nothing here depends on the node's state, so a stopped node's form is as any other's
 * (D44).
 */
import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import type { JsonSchema } from '#src/ui/api.ts';
import { plain } from './defaults.ts';
import type { Scalar } from './ListFields.tsx';
import { ListField, listItems, RecordField, recordValues } from './ListFields.tsx';
import type { LiveMark } from './live-keys.ts';
import { liveMark, liveUnder } from './live-keys.ts';
import { deref, MediaField, mediaLimits } from './MediaField.tsx';
import { OptionsField, optionsSource } from './OptionsField.tsx';
import { TextBox } from './TextBox.tsx';

const show = (v: unknown): string => JSON.stringify(v, null, 2) ?? '';

/** An enum's labels, by value (`choices`), when its schema gives them. */
function choicesOf(schema: JsonSchema): Readonly<Record<string, string>> | undefined {
  const c = schema['choices'] ?? plain(schema)['choices'];
  return typeof c === 'object' && c !== null && !Array.isArray(c)
    ? (c as Record<string, string>)
    : undefined;
}

/**
 * Whether a property applies given its siblings' values (`shownWhen`), each sibling unset taken at
 * its default; always, when its schema does not say.
 */
function applies(
  schema: JsonSchema,
  value: Readonly<Record<string, unknown>> | undefined,
  properties: Readonly<Record<string, JsonSchema>>
): boolean {
  const when = schema['shownWhen'] ?? plain(schema)['shownWhen'];
  if (typeof when !== 'object' || when === null) return true;
  return Object.entries(when as Record<string, unknown>).every(([key, wanted]) => {
    const sibling = properties[key];
    const v =
      value?.[key] ??
      (sibling === undefined ? undefined : (sibling['default'] ?? plain(sibling)['default']));
    return v === wanted;
  });
}

/** One radio button per value of an enum, each by its label (`choices`). */
function Choices(props: {
  name: string;
  values: readonly unknown[];
  labels: Readonly<Record<string, string>>;
  value: unknown;
  set: ((v: unknown) => void) | undefined;
}) {
  const group = useId();
  return (
    <span className="choices" role="radiogroup" aria-label={props.name}>
      {props.values.map((o) => (
        <label key={String(o)} className="choice">
          <input
            type="radio"
            name={group}
            checked={props.value === o}
            disabled={props.set === undefined}
            onChange={(e) => {
              if (e.target.checked) props.set?.(o);
            }}
          />{' '}
          {props.labels[String(o)] ?? String(o)}
        </label>
      ))}
    </span>
  );
}

/** What a form needs to be edited, passed down to its nested groups. */
interface Editing {
  onChange: (value: Record<string, unknown>) => void;
  errors: Record<string, string[]>;
  custom: Readonly<Record<string, CustomControl>>;
}

/** A field's own control, given its value and the way to set it (undefined: taken away). */
export type CustomControl = (value: unknown, set: (v: unknown) => void) => ReactNode;

/** A value typed as JSON, kept as typed until it reads. */
export function JsonField(props: {
  name: string;
  value: unknown;
  set: ((v: unknown) => void) | undefined;
}) {
  const [text, setText] = useState<string>();
  const [bad, setBad] = useState(false);
  const shown = text ?? (props.value === undefined ? '' : show(props.value));
  const set = props.set;
  if (set === undefined) return <textarea aria-label={props.name} value={shown} readOnly />;
  return (
    <>
      <textarea
        aria-label={props.name}
        value={shown}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text === undefined) return;
          if (text.trim() === '') {
            setBad(false);
            setText(undefined);
            set(undefined);
            return;
          }
          try {
            set(JSON.parse(text) as unknown);
            setBad(false);
            setText(undefined);
          } catch {
            setBad(true);
          }
        }}
      />
      {bad ? <span className="error">not JSON: unchanged</span> : null}
    </>
  );
}

/**
 * A text or a number. Emptied, it stays empty while the owner types, and is taken away once left,
 * so that a default, filled back in, does not come back under their cursor.
 */
function TextField(props: {
  name: string;
  number: boolean;
  /** A text of several lines (its schema's `long`, D155, D245): typed in a larger box. */
  long?: boolean;
  value: string;
  set: ((v: unknown) => void) | undefined;
}) {
  const [emptied, setEmptied] = useState(false);
  const { set } = props;
  const typed = (raw: string): void => {
    setEmptied(raw === '');
    if (raw !== '') set?.(props.number ? Number(raw) : raw);
  };
  const left = (): void => {
    if (!emptied) return;
    setEmptied(false);
    set?.(undefined);
  };
  const value = emptied ? '' : props.value;
  if (props.number)
    return (
      <input
        type="number"
        aria-label={props.name}
        value={value}
        readOnly={set === undefined}
        onChange={(e) => typed(e.target.value)}
        onBlur={left}
      />
    );
  // A text: of several lines when its schema says `long`, its value holds a break, or the owner
  // puts one in (D245).
  return (
    <TextBox
      label={props.name}
      value={value}
      long={props.long === true}
      readOnly={set === undefined}
      onText={typed}
      onBlur={left}
    />
  );
}

/** The items' schema of a list of objects, drawn as a form each; undefined for any other. */
export function objectItems(schema: JsonSchema, root?: JsonSchema): JsonSchema | undefined {
  if (schema['type'] !== 'array') return undefined;
  const given = schema['items'] as JsonSchema | undefined;
  if (given === undefined) return undefined;
  const items = deref(plain(deref(given, root)), root);
  return items['type'] === 'object' &&
    items['properties'] !== undefined &&
    mediaLimits(given, root) === undefined
    ? items
    : undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A list of objects (D155: a collection's `fields`), each item a form of its own, with its remove
 * and move buttons, and an add button below; emptied, taken away. Read-only without `set`.
 */
function ObjectListField(props: {
  name: string;
  items: JsonSchema;
  value: unknown;
  set: ((v: unknown) => void) | undefined;
  mediaSrc: MediaSrc | undefined;
  root: JsonSchema | undefined;
  node: string | undefined;
}) {
  const { name, set } = props;
  const rows = Array.isArray(props.value) ? (props.value as unknown[]) : [];
  const write = (next: unknown[]): void => set?.(next.length === 0 ? undefined : next);
  const move = (i: number, by: number): void => {
    const next = [...rows];
    const [row] = next.splice(i, 1);
    next.splice(i + by, 0, row);
    write(next);
  };
  return (
    <div className="object-list" role="group" aria-label={name}>
      {rows.length === 0 ? <span className="muted small">none</span> : null}
      {rows.map((row, i) => (
        <div key={i} className="object-row">
          <SchemaForm
            legend={`${name} ${i + 1}`}
            schema={props.items}
            root={props.root}
            node={props.node}
            value={isObject(row) ? row : {}}
            mediaSrc={props.mediaSrc}
            {...(set === undefined
              ? {}
              : { onChange: (v) => write(rows.map((r, j) => (j === i ? v : r))) })}
          />
          {set === undefined ? null : (
            <span className="row-buttons">
              <button
                type="button"
                className="link"
                aria-label={`move ${name} ${i + 1} up`}
                title="Move up"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="link"
                aria-label={`move ${name} ${i + 1} down`}
                title="Move down"
                disabled={i === rows.length - 1}
                onClick={() => move(i, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="link"
                aria-label={`remove ${name} ${i + 1}`}
                title="Remove"
                onClick={() => write(rows.filter((_, j) => j !== i))}
              >
                −
              </button>
            </span>
          )}
        </div>
      ))}
      {set === undefined ? null : (
        <button
          type="button"
          aria-label={`add to ${name}`}
          title="Add"
          onClick={() => write([...rows, {}])}
        >
          +
        </button>
      )}
    </div>
  );
}

/**
 * A field's mark when its key applies with no restart (D217): `live`, the whole of it; `partly
 * live`, some key under it, named in its title.
 */
function LiveTag(props: { mark: LiveMark; under: readonly string[] | undefined }) {
  if (props.mark === undefined) return null;
  const all = props.mark === 'all';
  return (
    <span
      className="live-key"
      title={
        all
          ? 'Applies with no restart: Apply puts a change in force at once'
          : `Partly applies with no restart: ${(props.under ?? []).join(', ')}`
      }
    >
      {all ? 'live' : 'partly live'}
    </span>
  );
}

/** The address of a kept media's picture (a record's, D155), for its preview. */
export type MediaSrc = (value: unknown) => string | undefined;

function Field(props: {
  name: string;
  schema: JsonSchema;
  value: unknown;
  required: boolean;
  set: ((v: unknown) => void) | undefined;
  editing: Editing | undefined;
  mediaSrc: MediaSrc | undefined;
  root: JsonSchema | undefined;
  node: string | undefined;
  /** The live config paths relative to its form (D205, D217): marked, and passed to its own form. */
  live?: readonly string[] | undefined;
}) {
  const { name, set, editing, root, node } = props;
  const mark = props.live === undefined ? undefined : liveMark(props.live, name);
  const under = props.live === undefined ? undefined : liveUnder(props.live, name);
  // Its schema as drawn: behind a `$ref` into the root's definitions, a null branch aside.
  const schema = deref(plain(deref(props.schema, root)), root);
  const type = schema['type'];
  const enumOf = schema['enum'] as unknown[] | undefined;
  const fallback = props.schema['default'] ?? schema['default'];
  const value = props.value !== undefined ? props.value : fallback;
  const description = (props.schema['description'] ?? schema['description']) as string | undefined;
  const errors = editing?.errors[name] ?? [];
  const media = mediaLimits(props.schema, root);
  if (type === 'object' && schema['properties'] !== undefined && media === undefined)
    return (
      <div className="field">
        <SchemaForm
          legend={name}
          schema={schema}
          root={root}
          node={node}
          value={props.value as Record<string, unknown> | undefined}
          mediaSrc={props.mediaSrc}
          // All of it live: each key under it is; else the paths under it.
          {...(mark === 'all' ? { live: ['*'] } : under === undefined ? {} : { live: under })}
          {...(set === undefined ? {} : { onChange: (v) => set(v) })}
        />
        {description === undefined ? null : <small className="muted">{description}</small>}
      </div>
    );
  let control;
  const custom = editing?.custom[name];
  const labels = choicesOf(props.schema);
  const items = objectItems(schema, root);
  // A choice whose options a read of its node gives (D157): known only where its node is.
  const options =
    node === undefined ? undefined : (optionsSource(props.schema) ?? optionsSource(schema));
  if (custom !== undefined && set !== undefined) control = custom(props.value, set);
  else if (options !== undefined && node !== undefined)
    control = <OptionsField name={name} node={node} spec={options} value={value} set={set} />;
  else if (media !== undefined)
    control = (
      <MediaField name={name} limits={media} value={props.value} set={set} src={props.mediaSrc} />
    );
  else if (items !== undefined)
    control = (
      <ObjectListField
        name={name}
        items={items}
        value={props.value}
        set={set}
        mediaSrc={props.mediaSrc}
        root={root}
        node={node}
      />
    );
  else if (enumOf !== undefined && labels !== undefined)
    control = <Choices name={name} values={enumOf} labels={labels} value={value} set={set} />;
  else if (enumOf !== undefined)
    control = (
      <select
        aria-label={name}
        value={String(value ?? '')}
        disabled={set === undefined}
        onChange={(e) =>
          set?.(e.target.value === '' ? undefined : enumOf[e.target.selectedIndex - 1])
        }
      >
        <option value="" />
        {enumOf.map((o) => (
          <option key={String(o)} value={String(o)}>
            {String(o)}
          </option>
        ))}
      </select>
    );
  else if (type === 'boolean')
    control = (
      <input
        type="checkbox"
        aria-label={name}
        checked={value === true}
        disabled={set === undefined}
        onChange={(e) => set?.(e.target.checked)}
      />
    );
  else if (type === 'string' || type === 'number' || type === 'integer')
    control = (
      <TextField
        name={name}
        number={type !== 'string'}
        long={(props.schema['long'] ?? schema['long']) === true}
        value={value === undefined ? '' : String(value)}
        set={set}
      />
    );
  else if (listItems(schema) !== undefined)
    control = (
      <ListField
        name={name}
        items={listItems(schema) as JsonSchema}
        value={value}
        fallback={fallback}
        set={set}
      />
    );
  else if (recordValues(schema) !== undefined)
    control = (
      <RecordField
        name={name}
        types={recordValues(schema) as Scalar[]}
        value={value}
        fallback={fallback}
        set={set}
      />
    );
  else control = <JsonField name={name} value={value} set={set} />;
  // A list's or a record's rows hold their own inputs, each labelled: no label around them all.
  const rows =
    media !== undefined ||
    items !== undefined ||
    listItems(schema) !== undefined ||
    recordValues(schema) !== undefined ||
    (enumOf !== undefined && labels !== undefined);
  return (
    <div className={`field${errors.length > 0 ? ' refused' : ''}`}>
      {(custom !== undefined && set !== undefined) || rows ? (
        // Its own control holds its inputs, each labelled: no label around them all.
        <div className="custom-field">
          <code>{name}</code>
          {props.required ? null : <span className="muted"> (optional)</span>}
          <LiveTag mark={mark} under={under} />
          {control}
        </div>
      ) : (
        <label>
          <code>{name}</code>
          {props.required ? null : <span className="muted"> (optional)</span>}
          <LiveTag mark={mark} under={under} />
          {control}
        </label>
      )}
      {description === undefined ? null : <small className="muted">{description}</small>}
      {errors.map((e) => (
        <small key={e} className="error">
          {e}
        </small>
      ))}
    </div>
  );
}

/** The fields of an object schema, with the values given (none: the defaults). */
export function SchemaForm(props: {
  legend: string;
  schema: JsonSchema;
  value?: Record<string, unknown> | undefined;
  onChange?: (value: Record<string, unknown>) => void;
  errors?: Record<string, string[]>;
  custom?: Readonly<Record<string, CustomControl>>;
  /** Keys drawn last, folded under "Tuning": fields a first setup leaves at their defaults. */
  folded?: readonly string[];
  /** The address of a kept media's picture (D155), for a media field's preview. */
  mediaSrc?: MediaSrc | undefined;
  /**
   * The whole schema the form is part of, whose definitions a property's `$ref` points to (#74);
   * the form's own schema when unset.
   */
  root?: JsonSchema | undefined;
  /**
   * The node the form's values go to, whose reads a field's `options` name (D157): a choice of
   * them; without it, such a field is a text.
   */
  node?: string | undefined;
  /**
   * The paths of the config the form edits that apply with no restart (D205, D217), relative to
   * it, dotted, `*` any key: each field they cover is marked `live` (or `partly live`).
   */
  live?: readonly string[] | undefined;
}) {
  const root = props.root ?? props.schema;
  const properties = (props.schema['properties'] ?? {}) as Record<string, JsonSchema>;
  const required = (props.schema['required'] ?? []) as string[];
  // A field that does not apply now (`shownWhen`) is not drawn.
  const all = Object.entries(properties).filter(([, s]) => applies(s, props.value, properties));
  const folded = all.filter(([name]) => props.folded?.includes(name) === true);
  const entries = all.filter(([name]) => props.folded?.includes(name) !== true);
  const onChange = props.onChange;
  const editing: Editing | undefined =
    onChange === undefined
      ? undefined
      : {
          onChange,
          errors: props.errors ?? {},
          custom: props.custom ?? {},
        };
  const setter = (name: string) =>
    onChange === undefined
      ? undefined
      : (v: unknown) => {
          const next: Record<string, unknown> = { ...props.value };
          if (v === undefined) delete next[name];
          else next[name] = v;
          // A field the change makes not apply goes: its value would hold unseen.
          for (const [key, s] of Object.entries(properties))
            if (key !== name && next[key] !== undefined && !applies(s, next, properties))
              delete next[key];
          onChange(next);
        };
  return (
    <fieldset className="schema">
      <legend>{props.legend}</legend>
      {entries.length === 0 && folded.length === 0 ? <p className="muted">nothing to set</p> : null}
      {entries.map(([name, schema]) => (
        <Field
          key={name}
          name={name}
          schema={schema}
          value={props.value?.[name]}
          required={required.includes(name)}
          set={setter(name)}
          editing={editing}
          mediaSrc={props.mediaSrc}
          root={root}
          node={props.node}
          live={props.live}
        />
      ))}
      {folded.length === 0 ? null : (
        <details className="tuning" aria-label={`${props.legend} tuning`}>
          <summary>Tuning</summary>
          {folded.map(([name, schema]) => (
            <Field
              key={name}
              name={name}
              schema={schema}
              value={props.value?.[name]}
              required={required.includes(name)}
              set={setter(name)}
              editing={editing}
              mediaSrc={props.mediaSrc}
              root={root}
              node={props.node}
              live={props.live}
            />
          ))}
        </details>
      )}
    </fieldset>
  );
}
