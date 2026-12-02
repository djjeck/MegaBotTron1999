/**
 * A module's widget in a view (docs/bot-os.md D200): a React component its module ships, built into
 * an ES module (its bundle), which the page imports from the instance (`api/widgets/<module>/<name>.js`,
 * its content's hash in the address, so that a changed bundle loads anew) and draws in a table's cell, a
 * gallery's card or a section of its own, with `WidgetProps`.
 *
 * - **One React:** the bundle imports `react`, `react/jsx-runtime` and `react-dom` bare; the page's
 *   import map hands it the app's own, which this module puts on a global as it loads, before any
 *   widget is imported (`widget-runtime.ts`).
 * - **Its node:** each leaf of the view gives its widgets the node bound to its input
 *   (`WidgetContext`); `read` and `act` reach that node's reads and actions the placement names,
 *   as the view's own reads (`POST /reads`) and a row's buttons do, and an action asks the node's
 *   leaves again. `revision` moves on as the view hears its node change (D173).
 * - **People:** `people(ids)` names them from the graph's people directory (D206), with the page's
 *   other lookups (`ui/people.tsx`).
 * - **The shell's chart** (D219): `Chart`, the view's own chart (`Chart.tsx`, its chunk loaded
 *   once, as a view's chart loads it), in a box of its own.
 * - **Files** (D220): `fileUrl(name, from?)`, a file's address, of its node, or of the node bound to
 *   an input of the view its placement names in `files`.
 * - **The dialog:** `openDialog` opens the page's, a `<dialog>` in the view's body (its tokens and
 *   its stylesheet hold there), above the page, kept open while the widget's row changes or goes.
 * - **Failure:** a widget unknown, refused, whose bundle does not load or exports no component, or
 *   that throws as it draws, shows why in its place: the page and the other widgets go on.
 */
import type { ErrorInfo, ReactNode } from 'react';
import * as React from 'react';
import {
  Component,
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import * as ReactDom from 'react-dom';
import type {
  WidgetCatalog,
  WidgetChartProps,
  WidgetDialogOptions,
  WidgetPlacement,
  WidgetProps,
  WidgetTokens,
} from '#src/ui/api.ts';
import { api, ApiError, seg } from '#src/ui/api.ts';
import { resolvePeople } from '#src/ui/people.tsx';
import { WIDGET_HOST } from '#src/widget-runtime.ts';
import { queryFields, readAll } from './live.ts';

// The app's own React, where the import map's modules hand it to the widgets (D200).
const host = globalThis as unknown as Record<symbol, unknown>;
host[Symbol.for(WIDGET_HOST)] ??= {
  react: React,
  'react/jsx-runtime': JsxRuntime,
  'react-dom': ReactDom,
};

/** The widget API the page draws (`WIDGET_API`): a widget built for another is refused by the core. */
const API = '3';

/** The view's chart (D174, D219), a chunk of its own, loaded once whatever draws it. */
const ViewChart = lazy(() => import('./Chart.tsx'));

/**
 * The shell's chart as a widget draws it (`WidgetProps.Chart`, D219): the view's, in a box of its
 * own (an element whose root is a `<div>`, as `WidgetElement` says), Plot loading the first time.
 */
export function WidgetChart(props: WidgetChartProps) {
  return (
    <div className="widget-chart">
      <Suspense fallback={<p className="muted loading">Loading the chart…</p>}>
        <ViewChart chart={props.chart} value={props.value} empty={props.empty ?? 'Nothing yet'} />
      </Suspense>
    </div>
  );
}

/** A node's file, as the page serves it (`GET /plugins/<id>/files/<name>`), from the page's address. */
export const fileAddress = (node: string, name: string): string =>
  new URL(`api/plugins/${seg(node)}/files/${seg(name)}`, document.baseURI).href;

/** The theme's tokens as a widget is given them (D175): each a CSS variable of the view's. */
export const TOKENS: WidgetTokens = {
  background: 'var(--view-background)',
  surface: 'var(--view-surface)',
  text: 'var(--view-text)',
  muted: 'var(--view-muted)',
  line: 'var(--view-line)',
  accent: 'var(--view-accent)',
  info: 'var(--view-info)',
  success: 'var(--view-success)',
  warning: 'var(--view-warning)',
  danger: 'var(--view-danger)',
  'chart-1': 'var(--view-chart-1)',
  'chart-2': 'var(--view-chart-2)',
  'chart-3': 'var(--view-chart-3)',
  'chart-4': 'var(--view-chart-4)',
  'chart-5': 'var(--view-chart-5)',
  'chart-6': 'var(--view-chart-6)',
  'chart-7': 'var(--view-chart-7)',
  'chart-8': 'var(--view-chart-8)',
  radius: 'var(--view-radius)',
  space: 'var(--view-space)',
  font: 'var(--view-font)',
};

type WidgetType = (props: WidgetProps) => ReactNode;

/** How a bundle is imported: `import()`, which a test replaces. */
export const widgetLoader = {
  import: (url: string): Promise<unknown> => import(/* @vite-ignore */ url),
};

/** Each bundle as imported, by its address: one import per page, whatever draws it. */
const loaded = new Map<string, Promise<WidgetType>>();

/** Forgets the bundles imported (a test's). */
export const forgetWidgets = (): void => loaded.clear();

/**
 * A widget's bundle's address (`<module>/<name>`), from the page's, with its cache key: its content's
 * hash (its module's version, from an instance before the hash).
 */
export function widgetUrl(ref: string, key: string): string {
  const [module = '', name = ''] = ref.split('/');
  return new URL(
    `api/widgets/${seg(module)}/${seg(name)}.js?v=${encodeURIComponent(key)}`,
    document.baseURI
  ).href;
}

/** A bundle imported, its default export the widget; rejects with why. */
function loadWidget(url: string): Promise<WidgetType> {
  let p = loaded.get(url);
  if (p === undefined) {
    p = widgetLoader.import(url).then((m) => {
      const widget = (m as { default?: unknown } | null)?.default;
      if (typeof widget !== 'function')
        throw new Error('its bundle exports no component (its default export)');
      return widget as WidgetType;
    });
    loaded.set(url, p);
  }
  return p;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A dialog a widget opened: what it draws, and how. */
export interface WidgetDialogOpen {
  id: number;
  render: (close: () => void) => unknown;
  options: WidgetDialogOptions;
  close: () => void;
}

/** What the view's page gives every widget on it. */
export interface WidgetPage {
  /** The widgets the instance offers; undefined from an older one. */
  catalog: WidgetCatalog | undefined;
  /** The node bound to each input of the view (D220), by input. */
  bound: Readonly<Record<string, string>>;
  /** Each node's revision: one more each time the page hears it change. */
  revisions: Readonly<Record<string, number>>;
  /** Asks a node's leaves again, after an action ran on it. */
  refresh: (node: string) => void;
  loggedOut: () => void;
  openDialog: (render: (close: () => void) => unknown, options?: WidgetDialogOptions) => () => void;
}

/** A leaf's widgets: the page's, and the node bound to the leaf's input. */
export const WidgetContext = createContext<(WidgetPage & { node: string }) | undefined>(undefined);

/** Why a widget is not drawn, in its place. */
function WidgetError(props: { widget: string; text: string }) {
  return (
    <span className="widget-error" role="alert">
      Widget {props.widget}: {props.text}
    </span>
  );
}

/** A widget's own failure as it draws, held in its place (React's error boundary). */
class WidgetBoundary extends Component<
  { widget: string; children: ReactNode },
  { error: string | undefined }
> {
  override state: { error: string | undefined } = { error: undefined };

  static getDerivedStateFromError(e: unknown): { error: string } {
    return { error: message(e) };
  }

  override componentDidCatch(_e: unknown, _info: ErrorInfo): void {
    // Shown in its place; React has told the console.
  }

  override render(): ReactNode {
    return this.state.error === undefined ? (
      this.props.children
    ) : (
      <WidgetError widget={this.props.widget} text={`it failed: ${this.state.error}`} />
    );
  }
}

/**
 * A module's widget where a view places it: its bundle loaded, then drawn with its value (a
 * section's, a cell's, a card's), its row, its options and its node's reads and actions.
 */
export function ModuleWidget(props: { placement: WidgetPlacement; value: unknown; row?: unknown }) {
  const scope = useContext(WidgetContext);
  const { placement } = props;
  const ref = placement.widget;
  const entry = scope?.catalog?.widgets[ref];
  const url =
    entry === undefined || entry.error !== undefined
      ? undefined
      : widgetUrl(ref, entry.hash ?? entry.version);
  const [got, setGot] = useState<{ url: string; widget?: WidgetType; error?: string }>();
  useEffect(() => {
    if (url === undefined) return undefined;
    let live = true;
    loadWidget(url).then(
      (widget) => {
        if (live) setGot({ url, widget });
      },
      (e: unknown) => {
        if (live) setGot({ url, error: message(e) });
      }
    );
    return () => {
      live = false;
    };
  }, [url]);
  const node = scope?.node ?? '';
  const calls = useMemo(() => {
    const failed = (e: unknown): never => {
      if (e instanceof ApiError && e.status === 401) scope?.loggedOut();
      throw e;
    };
    return {
      read: async (name: string, input: Readonly<Record<string, unknown>> = {}) => {
        if (!(placement.reads ?? []).includes(name))
          throw new Error(`${name} is not among the reads its view names for it (reads)`);
        const [answer] = await readAll([{ node, read: name, input: queryFields(input) }]).catch(
          failed
        );
        if (answer === undefined || 'error' in answer)
          throw new Error(answer?.error ?? 'no answer');
        return answer.value;
      },
      act: async (name: string, input: Readonly<Record<string, unknown>> = {}) => {
        if (!(placement.actions ?? []).includes(name))
          throw new Error(`${name} is not among the actions its view names for it (actions)`);
        const out = await api<unknown>(`/plugins/${seg(node)}/actions/${seg(name)}`, input).catch(
          failed
        );
        scope?.refresh(node);
        return out;
      },
      fileUrl: (name: string, from?: string): string | undefined => {
        if (from === undefined) return fileAddress(node, name);
        if (!(placement.files ?? []).includes(from))
          throw new Error(`${from} is not among the inputs its view names for its files (files)`);
        const other = scope?.bound[from];
        return other === undefined ? undefined : fileAddress(other, name);
      },
    };
  }, [
    node,
    placement.reads,
    placement.actions,
    placement.files,
    scope?.bound,
    scope?.refresh,
    scope?.loggedOut,
  ]);
  if (scope === undefined)
    return <WidgetError widget={ref} text="a module’s widget is drawn in a view only" />;
  if (entry === undefined)
    return (
      <WidgetError
        widget={ref}
        text={`no module offers it: install module ${ref.split('/')[0] ?? ''}, whose module.json declares it`}
      />
    );
  if (entry.error !== undefined) return <WidgetError widget={ref} text={entry.error} />;
  if (got === undefined || got.url !== url) return <span className="muted loading">Loading…</span>;
  if (got.widget === undefined)
    return <WidgetError widget={ref} text={`it did not load: ${got.error ?? ''}`} />;
  const Widget = got.widget;
  const given: WidgetProps = {
    api: API,
    value: props.value,
    row: props.row,
    options: placement.options ?? {},
    node,
    revision: scope.revisions[node] ?? 0,
    read: calls.read as WidgetProps['read'],
    act: calls.act as WidgetProps['act'],
    openDialog: scope.openDialog,
    tokens: TOKENS,
    people: resolvePeople,
    Chart: WidgetChart as unknown as WidgetProps['Chart'],
    fileUrl: calls.fileUrl,
  };
  return (
    <WidgetBoundary key={url} widget={ref}>
      <Widget {...given} />
    </WidgetBoundary>
  );
}

/** What a dialog draws, its widget's content, within a boundary of its own. */
function DialogContent(props: { dialog: WidgetDialogOpen }): ReactNode {
  return props.dialog.render(props.dialog.close) as ReactNode;
}

/** A widget's dialog: the browser's modal `<dialog>`, its title and its close button, its content. */
function WidgetDialog(props: { dialog: WidgetDialogOpen }) {
  const el = useRef<HTMLDialogElement>(null);
  const { dialog } = props;
  useEffect(() => {
    const d = el.current;
    if (d === null || d.open) return;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  }, []);
  const title = dialog.options.title;
  return (
    <dialog
      ref={el}
      className={dialog.options.wide === true ? 'widget-dialog wide' : 'widget-dialog'}
      aria-label={title ?? 'dialog'}
      onCancel={(e) => {
        // Escape: closed by the page, which holds it.
        e.preventDefault();
        dialog.close();
      }}
    >
      <header>
        <h3>{title ?? ''}</h3>
        <button type="button" className="link" aria-label="close" onClick={dialog.close}>
          ✕
        </button>
      </header>
      <div className="widget-dialog-body">
        <WidgetBoundary widget="dialog">
          <DialogContent dialog={dialog} />
        </WidgetBoundary>
      </div>
    </dialog>
  );
}

/** The dialogs the page's widgets opened, in the order they opened, the last on top. */
export function WidgetDialogs(props: { dialogs: readonly WidgetDialogOpen[] }) {
  return props.dialogs.map((d) => <WidgetDialog key={d.id} dialog={d} />);
}

/** The page's dialogs, and the way a widget opens one. */
export function useWidgetDialogs(): {
  dialogs: WidgetDialogOpen[];
  open: WidgetPage['openDialog'];
} {
  const [dialogs, setDialogs] = useState<WidgetDialogOpen[]>([]);
  const next = useRef(0);
  const open = useMemo<WidgetPage['openDialog']>(
    () =>
      (render, options = {}) => {
        next.current += 1;
        const id = next.current;
        const close = (): void => setDialogs((was) => was.filter((d) => d.id !== id));
        setDialogs((was) => [...was, { id, render, options, close }]);
        return close;
      },
    []
  );
  return { dialogs, open };
}
