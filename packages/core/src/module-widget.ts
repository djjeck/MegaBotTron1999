/**
 * A module's widgets (docs/bot-os.md D200): React components a module ships, built into one ES
 * module each (its **bundle**, checked in beside its sources), which a view places in a table's
 * column, a gallery's card or a section of its own. The shell provides only the mechanism: the
 * module declares its widgets in its `module.json` (`widgets: { <name>: { bundle, api } }`), the
 * core checks each as the module loads and serves its bundle (`GET /widgets/<module>/<name>.js`),
 * and the web UI imports it into the page, with the shell's own React, and draws it with the
 * props below (`WidgetProps`), the contract a widget is written against. A widget runs in the page
 * (D200 supersedes #91's sandboxed frame): the owner trusts their modules' authors as they trust
 * their plugins (P1).
 *
 * This file holds no React: the props' types say what a widget is given without naming React's,
 * so that the core stays free of it (bot-os-api.md §6) and a module type-checks its widgets against
 * `@megabottron1999/core`, which it vendors already (§7.5).
 */
import { type ChartShape } from '@megabottron1999/chart/chart.ts';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * The widget API this shell offers: the version of `WidgetProps` (`"2"` added `people`, bot-os.md
 * D206; `"3"` the shell's `Chart`, D219, and `fileUrl`, D220). A widget whose `api` is none of
 * `WIDGET_APIS` is refused, its place in the view saying why.
 */
export const WIDGET_API = '3';

/**
 * The widget APIs this shell draws: its own, and those before it whose props it still gives (each
 * new one only adds to them), so that a widget built for `"1"` keeps working.
 */
export const WIDGET_APIS: readonly string[] = ['1', '2', WIDGET_API];

/** A widget's name in its module: lower-case words and dashes, such as `content`. */
export const WIDGET_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

/** A widget as a view names it: `<module>/<name>`, such as `shop/content`. */
export const WIDGET_REF = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

/** A widget as a module's `module.json` declares it: its bundle, and the widget API it targets. */
export const moduleWidgetSchema = z.strictObject({
  /** Its built ES module, relative to the module's directory, such as `widgets/content.js`. */
  bundle: z
    .string()
    .refine(
      (p) => !path.isAbsolute(p) && !p.split(/[\\/]/u).includes('..') && p.endsWith('.js'),
      'a .js file inside the module'
    ),
  /** The widget API it was built against (`WIDGET_API`). */
  api: z.string().min(1),
});

/** A widget as its module declares it. */
export type ModuleWidgetDeclaration = z.output<typeof moduleWidgetSchema>;

/** A widget as its module loaded it: its bundle's file, or why it is refused. */
export type ModuleWidgetFile = { file: string } | { error: string };

/**
 * A widget as the web UI is told of it (`GET /graph/view`'s `widgets`): its module's version, its
 * bundle's hash, or why it is refused.
 */
export interface WidgetEntry {
  /** Its module's version. */
  version: string;
  /**
   * Its bundle's content (the start of its SHA-256, in hex), which its address carries, so that a
   * bundle changed loads anew whatever its module's version; absent for one that cannot be read.
   */
  hash?: string;
  /** Why it is refused: another widget API, its bundle missing. */
  error?: string;
}

/** The widgets the instance offers, by `<module>/<name>`, and the widget API it offers. */
export interface WidgetCatalog {
  api: string;
  widgets: Record<string, WidgetEntry>;
}

/**
 * A module's widgets, checked as it loads: each its bundle's real file within the module's
 * directory, or why it is refused (another widget API, its bundle not in the module). A widget
 * refused does not refuse its module: its place in a view says why.
 */
export function moduleWidgets(
  dir: string,
  declared: Readonly<Record<string, ModuleWidgetDeclaration>> | undefined,
  apis: readonly string[] = WIDGET_APIS
): Record<string, ModuleWidgetFile> {
  const out: Record<string, ModuleWidgetFile> = {};
  if (declared === undefined) return out;
  const root = fs.realpathSync(dir);
  for (const [name, w] of Object.entries(declared)) {
    if (!apis.includes(w.api)) {
      out[name] = {
        error: `it targets widget API ${w.api}, and this shell offers ${apis.length > 1 ? `${apis.slice(0, -1).join(', ')} and ${apis.at(-1) ?? ''}` : apis.join('')}: rebuild it against this shell's WidgetProps`,
      };
      continue;
    }
    let real: string | undefined;
    try {
      real = fs.realpathSync(path.join(root, w.bundle));
    } catch {
      real = undefined;
    }
    out[name] =
      real !== undefined && real.startsWith(`${root}${path.sep}`) && fs.statSync(real).isFile()
        ? { file: real }
        : { error: `its bundle ${w.bundle} is not in the module` };
  }
  return out;
}

/** The theme's tokens a widget may use (bot-os.md D175), each a `--view-<name>` CSS variable. */
export const WIDGET_TOKENS = [
  'background',
  'surface',
  'text',
  'muted',
  'line',
  'accent',
  'info',
  'success',
  'warning',
  'danger',
  'chart-1',
  'chart-2',
  'chart-3',
  'chart-4',
  'chart-5',
  'chart-6',
  'chart-7',
  'chart-8',
  'radius',
  'space',
  'font',
] as const;

/** A theme token's name. */
export type WidgetToken = (typeof WIDGET_TOKENS)[number];

/** Each theme token as a CSS value, `var(--view-<name>)`, for a style: light or dark as the page is. */
export type WidgetTokens = Readonly<Record<WidgetToken, string>>;

/** How the shell's dialog shows a widget's content. */
export interface WidgetDialogOptions {
  /** Its title, in its header beside the close button; none, an untitled dialog. */
  title?: string;
  /** Wider than the default, for a form beside a picture. */
  wide?: boolean;
}

/**
 * A person as a widget is told of them (`WidgetProps.people`, bot-os.md D206): by the id or the
 * username it asked (D235), what the graph's people directory knows, and how the shell shows them.
 */
export interface WidgetPerson {
  /** What was asked, as a text: an id's digits, or a username as `@username` (D235). */
  id: string;
  /**
   * Whether a running connector has seen them; false for an id or a username none has (show it as
   * unknown, or a username as unresolved).
   */
  known: boolean;
  /** Their username when last seen, without `@`. */
  username?: string;
  /** Their display name when last seen. */
  name?: string;
  /** Whether they are a bot, where the network said. */
  bot?: boolean;
  /**
   * How the shell shows them: `@username`, else their display name, else what was asked (the id, or
   * `@username` for a username none has seen).
   */
  label: string;
}

/**
 * A React element, as a widget is given one of the shell's components to draw (`Chart`), typed
 * without React's types: what such a component returns, an element of the page's React (its root
 * an HTML element), which a widget places as any of its own (`<props.Chart … />`).
 */
export interface WidgetElement {
  type: string;
  props: unknown;
  key: string | null;
}

/**
 * The shell's chart as a widget draws it (`WidgetProps.Chart`, widget API `"3"`, bot-os.md D219):
 * a view's `chart` or `timeseries` leaf without its read (`ChartShape`, `@megabottron1999/chart`),
 * and the value it draws, its rows (or its series, with `each`).
 */
export interface WidgetChartProps {
  chart: ChartShape;
  value: unknown;
  /** What it says with no point to draw; none, `Nothing yet`. */
  empty?: string;
}

/**
 * What a widget is given (widget API `"3"`; `"2"`'s without `Chart` and `fileUrl`, `"1"`'s without
 * `people` too): its value, the node it reads and acts on, the shell's dialog, chart and files, and
 * the theme's tokens. A widget is a React function component of these props, its bundle's default
 * export.
 */
export interface WidgetProps<V = unknown, O = Readonly<Record<string, unknown>>> {
  /** The widget API the shell offers: `"3"`. */
  api: typeof WIDGET_API;
  /**
   * Its bound value: a section's, its read's value at its `path`; a column's, the row's value at
   * its `path` (the row itself without one); a gallery card's, the row's at its `path` (the row
   * itself without one).
   */
  value: V;
  /** The row it is drawn for, in a table, a drawer or a gallery; undefined in a section. */
  row: unknown;
  /** Its placement's `options`, as the view writes them; `{}` without. */
  options: O;
  /** The node it reads and acts on: the one bound to its leaf's input (`from`). */
  node: string;
  /**
   * One more each time its node changes as the view hears it (D173), its page shows again, the
   * safety refresh comes, or an action ran on its node: a widget that reads (`read`) asks again
   * when it changes (`useEffect(…, [props.revision])`). Its `value` is read again by the view.
   */
  revision: number;
  /**
   * Asks one of the node's reads, one its placement names (`reads`), as a view asks it (`POST
   * /reads`, its input's fields as a query gives them); rejects with why, or for a read not named.
   */
  read<T = unknown>(read: string, input?: Readonly<Record<string, unknown>>): Promise<T>;
  /**
   * Runs one of the node's actions, one its placement names (`actions`), as a row's button does;
   * its output, or a rejection with why. The view's leaves of that node are read again after it,
   * and `revision` moves on.
   */
  act<T = unknown>(action: string, input?: Readonly<Record<string, unknown>>): Promise<T>;
  /**
   * Opens the shell's dialog over the page, its content what `render` draws (a React element),
   * `close` closing it; returns the same `close`. It stays open while the widget's row changes or
   * goes, and closes with its button, Escape, or `close`.
   */
  openDialog(render: (close: () => void) => unknown, options?: WidgetDialogOptions): () => void;
  /** The view's theme tokens, as CSS values (`tokens.accent` is `var(--view-accent)`). */
  tokens: WidgetTokens;
  /**
   * The people these ids or usernames name (widget API `"2"`, bot-os.md D206, D235: digits, a
   * leading `-` for a chat, are an id; any other text a username, `@` or not), in the order asked:
   * each as the graph's people directory knows them, its `label` how the shell shows a person
   * (`@alice`), `known` false for one no running connector has seen. A number is taken as its
   * digits. Asked of the instance in batches with the page's other lookups, and kept a minute; it
   * never rejects for a person, only for no answer.
   */
  people(ids: readonly (string | number)[]): Promise<WidgetPerson[]>;
  /**
   * The shell's chart (widget API `"3"`, bot-os.md D219), a component drawn as a view's chart is:
   * Observable Plot, loaded once for the page, in the view's colours, light or dark, as wide as its
   * place; a time series' spans (`ranges`), its measure picked of several (`pick`), a legend whose
   * buttons hide a series, each point's tooltip, its line broken where its points stop. Drawn
   * again as its value changes: `<props.Chart chart={{ show: 'timeseries', x: 'at', … }} value={rows} />`.
   */
  Chart: (props: WidgetChartProps) => WidgetElement;
  /**
   * The address of a file a node keeps (widget API `"3"`, bot-os.md D220), for an `<img src>` or a
   * link: its own node's; or, with `from`, the node bound to that input of the view, one its
   * placement names in `files` (else it throws, saying why). Read only, as the owner's pages read
   * files (`GET /plugins/<node>/files/<name>`, behind the login, a raster picture inline, any other
   * file as a download); undefined while that input is not wired.
   */
  fileUrl(name: string, from?: string): string | undefined;
}

/** A widget: a React function component of `WidgetProps`, its bundle's default export. */
export type WidgetComponent<V = unknown, O = Readonly<Record<string, unknown>>> = (
  props: WidgetProps<V, O>
) => unknown;
