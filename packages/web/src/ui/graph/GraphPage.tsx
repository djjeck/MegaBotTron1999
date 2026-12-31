/**
 * The graph editor (P17, D55), the UI's home page and its main one: the instance's saved graph
 * (`GET /graph/file`) as a draft, drawn with React Flow, each plugin instance a node with its
 * ports, each binding an edge in its source's colour, with a
 * rhombus at its midpoint that opens its panel (`PortEdge.tsx`), and on
 * each node its state (D64) and drift (`GET /status`, `GET /drift`).
 *
 * - **Add a node** from the plugins the instance offers (`GET /available`), choosing its id and its
 *   instance: fresh, or kept already. It starts disabled, for the owner to set it up first (D64),
 *   and selected, its panel open on it; each port, required or optional, that one port of the draft
 *   alone serves starts wired, both ways: its own, and the others' it alone serves, a chat-out edge
 *   a dry run (D135, D182, `wireAdded`).
 * - **Wire it**: an edge dragged from an output to an input; a chat-in edge's chats, or a chat-out
 *   edge's chats and commands, set in its panel; a new chat-out edge is a dry run until the owner
 *   sends for real (D64). Every change is checked by the core as the load would
 *   (`POST /graph/check`), and each refusal shown where it is: on the edge, the port, the node or
 *   the field; each warning (D89), which refuses nothing, on its edge, port and node, in amber.
 * - **Configure it**: enabled or disabled, its config, settings and account in forms made from its
 *   schemas; a connector that logs in does so in its panel (D116, D189).
 * - **Clear a stop** (D64): a stopped node's stop, cleared at the next Apply.
 * - **Remove it**: its instance is kept, and deleted after 7 days if no node uses it.
 * - **Review and apply**: the diff from the saved file and the stops cleared, then Apply
 *   (`PUT /graph/file`, each stop cleared, then a restart, which the UI waits through) or Revert (the draft back to the saved graph). A saved
 *   graph that differs from what runs (changed through the API, a rollback, or its restart failed)
 *   has its own banner with Apply. The versions before, and their rollback, are on the History page
 *   (`#/admin`, D61, D111).
 * - **Read it as text**: the Text tab, on the page's right edge, opens a side sheet with the draft
 *   printed (`POST /graph/check`'s `text`), read-only, with a copy button.
 * - **See what each node costs** (D77): the Costs tab, under it, opens a side sheet with the nodes
 *   by cost (`Costs.tsx`), a node's name selecting it.
 * - **Find the large files** (D203): the Files tab, under it, opens a side sheet with every node's
 *   files, its own and its plugin's shared ones, by size (`FilesTable`), a node's name selecting it.
 * - **Run the instance** (D111): the map's bar has the instance's off switch (§4.11), Turn off
 *   asking first, and its kill switch, Kill all, every plugin's safety stop (D30, D44), asking
 *   first; a node's panel has what the Admin page showed of it: a connector's account and its
 *   connection (`GET /accounts`, also on its cards), its cost, and while it runs its status, its
 *   settings in force and its reads and actions.
 *
 * The page is the map, filling the area between the app's bars: the map's bar at the top left (the
 * instance's switches, then what the draft needs: its review, its problems and warnings, the
 * selection and its kill), the zoom controls and the legend at the bottom left, and Add a node, a
 * floating button, at the bottom right. The bar and the legend each collapse, as last chosen in
 * this browser, else collapsed on a phone (D256); collapsed, the bar is one row with what needs the
 * owner: whether the instance is on, Apply, the refusals and warnings, and Back to map. The panel of
 * what is selected opens beside the map (below it on a phone); its ✕ closes it, deselecting it, as
 * a click on the map does, and keeps the draft.
 *
 * A saved graph refused at the last start (`GET /status`, `graph.refused`) runs no node: it is
 * shown first, for the owner to fix. While the instance loads its plugins in the background
 * (`GET /status`, `boot`, D143), a banner says so, and once the phase moves on the plugins, the
 * saved graph and the check are read again; a package or module that failed to load is listed,
 * with its error, and its nodes say `failed to load`. One or several running nodes selected can be killed (D44):
 * each is stopped (D64) until its stop is cleared here.
 *
 * Chats flow left to right (D60): a connector is drawn as two cards (`cards.ts`), its in card at
 * the left, whose chat-in output feeds the readers, and its out card at the right, whose chat-out
 * input takes the senders' edges. Either card selects the node; removing it removes both.
 *
 * A draft whose nodes name groups is drawn in swimlanes (D69, `layout.ts`, `subgraphs.ts`): each group
 * a band, a React Flow group node holding its cards, the connectors' cards outside every band, and
 * an ungrouped source of the bands alone (a card with no input port, such as a person's
 * `attention`, D136) under the in cards. A
 * subgraph's label zooms to it; resting on a node or a subgraph's label dims what it does not reach.
 */
import type { Connection, Edge, FinalConnectionState, FitViewOptions, Node } from '@xyflow/react';
import { Background, Panel, ReactFlow, useEdgesState, useNodesState } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccountControl,
  AvailablePlugin,
  DriftCounts,
  EventTypeView,
  Graph,
  GraphCheckView,
  GraphEdge,
  GraphFileView,
  GraphLayout,
  GraphNode,
  GraphProblem,
  InstanceInfo,
  PortView,
  Status,
} from '#src/ui/api.ts';
import { api, ApiError, seg } from '#src/ui/api.ts';
import type { PageProps } from '#src/ui/App.tsx';
import { CloseButton } from '#src/ui/CloseButton.tsx';
import { isPhone, useLoad, useOpen } from '#src/ui/hooks.ts';
import { Restart } from '#src/ui/Restart.tsx';
import type { NewNode } from './AddNode.tsx';
import { AddNode } from './AddNode.tsx';
import type { CardActions } from './card-actions.ts';
import { CardActionsContext } from './card-actions.ts';
import { cardsOf, cardTitle, isSplit, nodeOfCard, nodesOfCards, targetCard } from './cards.ts';
import { FindNode, Legend, ZoomControls } from './Chrome.tsx';
import { ColumnGuides } from './ColumnGuides.tsx';
import type { DragModel, DrawnColumn, Drop, Pins, SubgraphBox } from './columns.ts';
import { assignColumns, drawnColumns, landing, layoutAfter, mergeColumns } from './columns.ts';
import { CostTable, ranking } from './Costs.tsx';
import type { Deck, DeckPort, MemberPort } from './deck.ts';
import {
  bucketOf,
  DECK_HEAD,
  DECK_HEALTH,
  DECK_WIDTH,
  deckHeight,
  deckOf,
  memberKey,
  memberOf,
  portOfHandle,
  portsOfDeck,
} from './deck.ts';
import type { DeckNodeType, StubNodeData, StubNodeType } from './DeckNode.tsx';
import { DeckNode, StubNode } from './DeckNode.tsx';
import { withDefaults } from './defaults.ts';
import {
  addNode,
  asGraph,
  bindProblem,
  connect,
  dropOn,
  edgeKey,
  edgeOf,
  EMPTY_GRAPH,
  endOf,
  instanceOf,
  ownerOf,
  placeProblems,
  placeWarnings,
  portChanged,
  removeEdge,
  removeNode,
  sameGraph,
  servedNote,
  servesText,
  syncEdgeChats,
  updateEdge,
  updateNode,
  viewOf,
  wireAdded,
  withServed,
} from './draft.ts';
import { DraggedEdge } from './DraggedEdge.tsx';
import { EdgeDetails } from './EdgeDetails.tsx';
import { FilesTable } from './Files.tsx';
import type { Filter, FilterKind } from './filter.ts';
import { filterCount, hiddenBy, NO_FILTER } from './filter.ts';
import type { FlowInput, FlowNode, FlowResult } from './flow.ts';
import { fallbackFlow, flow } from './flow.ts';
import { TextView } from './GraphText.tsx';
import { Icon } from './Icon.tsx';
import type { CardKind } from './kinds.ts';
import { KIND_INFO, kindOf } from './kinds.ts';
import { CARD_WIDTH } from './layout.ts';
import { NodeDetails } from './NodeDetails.tsx';
import { Palette, PluginButton } from './Palette.tsx';
import { payloadLine } from './Payloads.tsx';
import { boundCommands, followedBy, followPlays, playPlace } from './plays.ts';
import type { PluginNodeData, PluginNodeType } from './PluginNode.tsx';
import { HEAD_HEIGHT, nodeHeight, PluginNode, PORT_ROW } from './PluginNode.tsx';
import type { PortEdgeData, PortEdgeType } from './PortEdge.tsx';
import { PortEdge } from './PortEdge.tsx';
import type { PortTone } from './ports.ts';
import { inputTone, outputTone, toneColour } from './ports.ts';
import { cardState } from './readout.ts';
import { Review } from './Review.tsx';
import { keepSame } from './stable.ts';
import type { SubgraphNodeType } from './SubgraphNode.tsx';
import { SubgraphNode } from './SubgraphNode.tsx';
import type { Hover } from './subgraphs.ts';
import {
  DECK,
  deckId,
  groupsOf,
  isFrameId,
  lit,
  STUB,
  STUB_HEIGHT,
  STUB_WIDTH,
  stubId,
  subgraphColours,
  subgraphId,
  UNGROUPED_COLOUR,
  usedBy,
} from './subgraphs.ts';
import type { TrayDo } from './tray.ts';
import { ZoomScale } from './ZoomScale.tsx';
import '@xyflow/react/dist/style.css';

/** Where this browser keeps the legend, and the toolbar, open or closed. */
const LEGEND_KEY = 'mbt.graph.legend';
const TOOLBAR_KEY = 'mbt.graph.toolbar';

/**
 * How the map is fitted drilled into a subgraph: clear of the toolbar and the legend as they are,
 * so that the subgraph's box shows its buttons (§8). On a phone an open legend is over the map,
 * which has no room beside it.
 */
const drilledFit = (toolbar: boolean, legend: boolean): FitViewOptions => ({
  maxZoom: 1,
  padding: isPhone()
    ? { top: toolbar ? '270px' : '80px', left: '16px', right: '48px', bottom: '120px' }
    : {
        top: toolbar ? '190px' : '90px',
        left: legend ? '260px' : '60px',
        right: '60px',
        bottom: '40px',
      },
});

const NODE_TYPES = { plugin: PluginNode, subgraph: SubgraphNode, deck: DeckNode, stub: StubNode };

/** What a node or an edge of the canvas draws, compared to keep the one drawn (`stable.ts`). */
const NODE_KEYS = [
  'type',
  'position',
  'parentId',
  'extent',
  'selected',
  'width',
  'height',
  'data',
] as const;
const EDGE_KEYS = [
  'type',
  'source',
  'sourceHandle',
  'target',
  'targetHandle',
  'className',
  'style',
  'data',
  'selected',
] as const;

/** What the canvas draws: the cards, and the subgraphs that hold them (D69). */
type CanvasNode = PluginNodeType | SubgraphNodeType | DeckNodeType | StubNodeType;
const EDGE_TYPES = { port: PortEdge };

/** What an events output carries, a line per event type and its payload (#3); else undefined. */
const carriesOf = (output: PortView | undefined): string | undefined =>
  output?.type === 'events' && (output.types ?? []).length > 0
    ? (output.types ?? []).map(payloadLine).join('\n')
    : undefined;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** An action's answer in a line: its text, an object's words, else its JSON. */
export const answered = (out: unknown): string => {
  if (typeof out === 'string') return out;
  const words =
    typeof out === 'object' && out !== null
      ? Object.values(out).filter((v): v is string => typeof v === 'string')
      : [];
  return words.length > 0 ? words.join('; ') : (JSON.stringify(out) ?? 'done');
};

/** How long the draft rests before it is checked. */
const CHECK_AFTER_MS = 300;

/** The side sheets, each opened by its tab on the map's right edge; a route may open one. */
export const SHEETS = ['text', 'costs', 'files'] as const;
export type Sheet = (typeof SHEETS)[number];

/** Whether a click is on a control of a card: a button, a link, a field. */
const isControl = (t: EventTarget | null): boolean =>
  t instanceof Element && t.closest('button, a, input, select, textarea, [role="switch"]') !== null;

/**
 * A connection drawn to or from a subgraph's card's port that stands for one port (D193): to or from
 * that port, on its card.
 */
function throughDeck<
  C extends {
    source: string;
    sourceHandle?: string | null;
    target: string;
    targetHandle?: string | null;
  },
>(c: C): C {
  const s = c.source.startsWith(DECK) ? portOfHandle(c.sourceHandle) : undefined;
  const t = c.target.startsWith(DECK) ? portOfHandle(c.targetHandle) : undefined;
  return {
    ...c,
    ...(s === undefined ? {} : { source: s.card, sourceHandle: s.port }),
    ...(t === undefined ? {} : { target: t.card, targetHandle: t.port }),
  };
}

export function GraphPage({
  loggedOut,
  restarted,
  section,
  checkAfterMs = CHECK_AFTER_MS,
}: PageProps & { checkAfterMs?: number }) {
  const file = useLoad(() => api<GraphFileView>('/graph/file'), loggedOut, 60_000);
  const available = useLoad(() => api<AvailablePlugin[]>('/available'), loggedOut, 600_000);
  const status = useLoad(() => api<Status>('/status'), loggedOut, 5_000);
  const drift = useLoad(() => api<DriftCounts[]>('/drift'), loggedOut, 10_000);
  const accounts = useLoad(() => api<AccountControl[]>('/accounts'), loggedOut, 10_000);
  const instances = useLoad(() => api<InstanceInfo[]>('/instances'), loggedOut, 60_000);
  // The plugins load in the background (D143): as the start moves on, what they make is read again.
  const phase = status.data?.boot?.phase;
  const lastPhase = useRef<string>(undefined);
  const [booted, setBooted] = useState(0);
  const { reload: reloadAvailable } = available;
  const { reload: reloadFile } = file;
  useEffect(() => {
    const was = lastPhase.current;
    lastPhase.current = phase;
    if (was === undefined || was === phase) return;
    reloadAvailable();
    reloadFile();
    setBooted((n) => n + 1);
  }, [phase, reloadAvailable, reloadFile]);

  /** The saved file's graph, as the draft last started from it. */
  const [saved, setSaved] = useState<Graph>();
  const [draft, setDraft] = useState<Graph>();
  /** The nodes whose stop the draft clears, at the next Apply (D64). */
  const [clears, setClears] = useState<ReadonlySet<string>>(new Set());
  const [check, setCheck] = useState<GraphCheckView>();
  const [panel, setPanel] = useState<'palette' | 'review' | Sheet | AvailablePlugin | undefined>(
    SHEETS.find((x) => x === section)
  );
  // A route that names a sheet (an old Admin section's, D111) opens it, here already or not.
  useEffect(() => {
    const sheet = SHEETS.find((x) => x === section);
    if (sheet !== undefined) setPanel(sheet);
  }, [section]);
  // A route that names a node (`#/graph/<id>`, a view's link to its nodes, D170) selects it.
  useEffect(() => {
    if (section?.startsWith('node/') === true)
      setSelected({ nodes: [section.slice('node/'.length)], edges: [] });
  }, [section]);
  const [busy, setBusy] = useState(false);
  /** Why the last Apply was refused. */
  const [refusedApply, setRefusedApply] = useState<{ error: string; problems: GraphProblem[] }>();
  const [restarting, setRestarting] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<PortEdgeType>([]);
  const [selected, setSelected] = useState<{ nodes: string[]; edges: string[] }>({
    nodes: [],
    edges: [],
  });
  const [said, setSaid] = useState<string>();
  const runCardRef = useRef<CardActions['run']>(() => undefined);
  /** The subgraph drilled into (D181, §8); on the map, every subgraph is its deck (D193). */
  const [drilled, setDrilled] = useState<string>();
  /** The drawing as ELK last laid it out (D195), for its input's key; the key it is laying out. */
  const [laid, setLaid] = useState<{ key: string; result: FlowResult }>();
  const flowing = useRef<string>(undefined);
  /** The key of the layout the cards were last placed by: a card moved by hand keeps its place until it changes. */
  const placedKey = useRef<string>(undefined);
  /**
   * A node just added, selected before its card is drawn (ELK answers later): React Flow's empty
   * selection meanwhile does not take it away.
   */
  const pendingSelect = useRef<string>(undefined);
  /** The columns the owner pinned nodes to (D196), as saved; loaded, then kept as changed here. */
  const savedLayout = useLoad(() => api<GraphLayout>('/graph/layout'), loggedOut, 60_000);
  const [layout, setLayout] = useState<GraphLayout>();
  useEffect(() => {
    if (savedLayout.data !== undefined) setLayout(savedLayout.data);
  }, [savedLayout.data]);
  const layoutKnown = savedLayout.data !== undefined || savedLayout.error !== undefined;
  /** What a drag drops on: the view's pinnable nodes, their columns, and where they are drawn. */
  const dragModel = useRef<DragModel>(undefined);
  /** A node being dragged: the columns shown, and where it would land. */
  const [dragging, setDragging] = useState<{
    columns: DrawnColumn[];
    drop: Drop | undefined;
    top: number;
    bottom: number;
    box: SubgraphBox | undefined;
  }>();
  /** The ports that would take the edge being dragged, as `<drawn id>\u0000<side>:<port>`. */
  const [candidates, setCandidates] = useState<ReadonlySet<string>>(new Set());
  /** Bumped when a dragged card is put back where the layout has it. */
  const [snap, setSnap] = useState(0);
  /** How many times the drawing was laid out anew: its edges fade in each time. */
  const [reflows, setReflows] = useState(0);
  /** The legend's filter (D181, §9): kinds hidden, states shown alone. */
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [legendOpen, setLegendOpen] = useOpen(LEGEND_KEY);
  const [toolbarOpen, setToolbarOpen] = useOpen(TOOLBAR_KEY);
  const showToolbar = useCallback(() => setToolbarOpen(true), [setToolbarOpen]);
  const subgraphAction = useCallback((name: string, what: 'drill' | 'up') => {
    setDrilled(what === 'drill' ? name : undefined);
  }, []);
  const cardActions = useMemo<CardActions>(
    () => ({
      run: (node, what, label) => runCardRef.current(node, what, label),
      subgraph: subgraphAction,
    }),
    [subgraphAction]
  );
  // Esc goes up from a subgraph drilled into, unless a field has the keys.
  useEffect(() => {
    if (drilled === undefined) return;
    const up = (e: KeyboardEvent): void => {
      const t = e.target;
      if (
        e.key !== 'Escape' ||
        (t instanceof Element && t.closest('input, textarea, select, [contenteditable]') !== null)
      )
        return;
      setDrilled(undefined);
    };
    window.addEventListener('keydown', up);
    return () => window.removeEventListener('keydown', up);
  }, [drilled]);
  /** What the pointer rests on, a node or a subgraph's label: the rest is dimmed (D69). */
  const [hover, setHover] = useState<Hover>();
  const hoverSubgraph = useCallback(
    (subgraph: string | undefined) => setHover(subgraph === undefined ? undefined : { subgraph }),
    []
  );

  // The draft starts as the saved file, once it is read; a reload of the file later (after a save
  // or a rollback) starts it again only when the owner has changed nothing.
  const savedRef = useRef<Graph>(undefined);
  const fileGraph = file.data;
  useEffect(() => {
    if (fileGraph === undefined) return;
    const next = asGraph(fileGraph.graph);
    const was = savedRef.current;
    if (was !== undefined && sameGraph(next, was)) return;
    savedRef.current = next;
    setSaved(next);
    setDraft((d) => (d === undefined || (was !== undefined && sameGraph(d, was)) ? next : d));
  }, [fileGraph]);

  // Each change of the draft checked by the core, once it rests.
  useEffect(() => {
    if (draft === undefined) return;
    let live = true;
    const timer = setTimeout(() => {
      api<GraphCheckView>('/graph/check', draft).then(
        (c) => {
          if (live) setCheck(c);
        },
        (e: unknown) => {
          if (live) setSaid(`check: ${message(e)}`);
        }
      );
    }, checkAfterMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [draft, checkAfterMs, booted]);

  const plugins = useMemo(
    () => new Map((available.data ?? []).map((p) => [p.id, p])),
    [available.data]
  );
  /** A plugin's card kind, by its id: the colour of an interface input that names it (D181). */
  const kindOfPlugin = useCallback(
    (id: string): CardKind | undefined => {
      const p = plugins.get(id);
      return p === undefined ? undefined : kindOf(p);
    },
    [plugins]
  );
  const live = useMemo(
    () => new Map((status.data?.plugins ?? []).map((p) => [p.id, p])),
    [status.data]
  );
  const drifts = useMemo(() => new Map((drift.data ?? []).map((d) => [d.parser, d])), [drift.data]);
  const accountOf = useMemo(
    () => new Map((accounts.data ?? []).map((a) => [a.id, a])),
    [accounts.data]
  );
  const costs = useMemo(() => ranking(status.data?.plugins ?? []), [status.data]);
  const placed = useMemo(() => placeProblems(check?.problems ?? []), [check]);
  // The warnings (D89) refuse nothing: drawn in their own colour, beside the problems.
  const warned = useMemo(() => placeWarnings(check?.warnings ?? []), [check]);
  const warningCount = check?.warnings?.length ?? 0;
  const kept = useMemo(
    () => new Map((instances.data ?? []).map((i) => [i.id, i])),
    [instances.data]
  );

  const kill = (ids: string[]): void => {
    if (ids.length === 0) return;
    if (
      !window.confirm(
        `Kill ${ids.join(', ')}: run each one's safety stop, then stop it until its stop is cleared here?`
      )
    )
      return;
    void (async () => {
      const results: string[] = [];
      for (const id of ids)
        try {
          results.push((await api<{ result: string }>(`/plugins/${seg(id)}/kill`, {})).result);
        } catch (e) {
          results.push(`${id}: ${message(e)}`);
        }
      setSaid(results.join('; '));
      status.reload();
    })();
  };

  /** The instance's own switches (§4.11, D30): off and on, and every plugin's safety stop. */
  const instanceSwitch = (route: '/on' | '/off' | '/kill', ask?: string): void => {
    if (ask !== undefined && !window.confirm(ask)) return;
    api<{ result: string }>(route, {}).then(
      (r) => {
        setSaid(r.result);
        status.reload();
      },
      (e: unknown) => setSaid(`${route.slice(1)}: ${message(e)}`)
    );
  };

  // The nodes as React Flow draws them, kept where they were moved and as they were selected.
  // A node whose ports its config declares (a script node, D74) is drawn as the check last saw
  // its config; any other, from its plugin.
  const declared = check?.views;
  const pluginOf = useCallback(
    (n: GraphNode) => declared?.[n.id] ?? plugins.get(n.plugin),
    [declared, plugins]
  );
  // Each node's inputs as the core resolves them (#6), once the check has seen it.
  const resolved = check?.inputs;
  const nodeView = useCallback(
    (n: GraphNode) => viewOf(n, pluginOf(n), resolved?.[n.id]),
    [pluginOf, resolved]
  );
  const views = useMemo(
    () => withServed((draft?.nodes ?? []).map(nodeView), draft ?? EMPTY_GRAPH),
    [draft, nodeView]
  );
  const viewsById = useMemo(() => new Map(views.map((v) => [v.id, v])), [views]);
  /** Each node's cards: one, or a connector's in and out cards (D60). */
  const cards = useMemo(() => views.flatMap(cardsOf), [views]);
  const selectedNodes = selected.nodes.join('\n');
  // The plugins' ports make the cards (and their heights): placed once they are known, or known not
  // to come, so that a first placement made without them does not stay.
  const pluginsKnown = available.data !== undefined || available.error !== undefined;
  // Where each card is drawn (D181, D193, §8): on the map; folded into its subgraph's deck; or, while
  // a subgraph is drilled into, its own, in its box, and the nodes outside it that it uses, transitively,
  // as full cards (`usedBy`); the rest hidden, the edges to them ending in stubs.
  const folding = useMemo(() => {
    const draftNodes = new Map((draft?.nodes ?? []).map((n) => [n.id, n]));
    const groups = groupsOf(draft?.nodes ?? []);
    // A connector's in and out cards are in its subgraph when it names one, as any card (D193).
    const subgraphOf = (c: (typeof cards)[number]): string | undefined =>
      draftNodes.get(c.node)?.group;
    const drill = drilled !== undefined && groups.includes(drilled) ? drilled : undefined;
    const folded = new Map<string, string>();
    const hidden = new Set<string>();
    if (drill !== undefined) {
      const own = new Set((draft?.nodes ?? []).filter((n) => n.group === drill).map((n) => n.id));
      const used = usedBy(own, draft?.edges ?? [], (e) => {
        const from = endOf(e.from);
        return (
          from.port !== undefined &&
          viewsById.get(from.node)?.outputs[from.port]?.type === 'chat-out'
        );
      });
      for (const c of cards) if (!own.has(c.node) && !used.has(c.node)) hidden.add(c.id);
    } else
      for (const c of cards) {
        const g = subgraphOf(c);
        if (g !== undefined) folded.set(c.id, g);
      }
    return { drill, folded, hidden };
  }, [draft, cards, drilled, viewsById]);

  // The nodes whose cards are folded into a deck, for the selection to keep (`selectionChanged`).
  const undrawn = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    undrawn.current = new Set([...folding.folded.keys()].map(nodeOfCard));
  }, [folding]);

  // Each subgraph's card's ports on the map (D193, `portsOfDeck`): its nodes', each with where its
  // edges go; and each member port's handle on it, which the edges outside it end on.
  const deckPorts = useMemo(() => {
    const byGroup = new Map<string, DeckPort[]>();
    const handles = new Map<string, string>();
    const { folded } = folding;
    const edges = (draft?.edges ?? []).map((e) => ({
      e,
      from: endOf(e.from),
      to: endOf(e.to),
      toCard: targetCard(e, viewsById),
    }));
    for (const name of new Set(folded.values())) {
      const members: MemberPort[] = [];
      for (const c of cards) {
        if (folded.get(c.id) !== name) continue;
        for (const [port, p] of Object.entries(c.view.inputs)) {
          const mine = edges.filter((x) => x.toCard === c.id && x.to.port === port);
          members.push({
            card: c.id,
            node: c.node,
            port,
            side: 'in',
            type: p.type,
            tone: inputTone(p, kindOfPlugin),
            outside: mine.filter((x) => folded.get(x.from.node) !== name).map((x) => x.e.from),
            inside: mine.some((x) => folded.get(x.from.node) === name),
          });
        }
        for (const [port, p] of Object.entries(c.view.outputs)) {
          const mine = edges.filter((x) => x.from.node === c.id && x.from.port === port);
          members.push({
            card: c.id,
            node: c.node,
            port,
            side: 'out',
            type: p.type,
            tone: outputTone(p, kindOf(c.view), false),
            outside: mine.filter((x) => folded.get(x.toCard) !== name).map((x) => x.e.to),
            inside: mine.some((x) => folded.get(x.toCard) === name),
          });
        }
      }
      const d = portsOfDeck(members);
      byGroup.set(name, d.ports);
      for (const [k, v] of d.handles) handles.set(k, v);
    }
    return { byGroup, handles };
  }, [folding, draft, cards, viewsById, kindOfPlugin]);

  /**
   * An edge's ends as drawn: its cards'; a subgraph's card's port for an end inside it (D193); a stub for an end outside a subgraph drilled into; none for an edge within one deck, or between
   * two hidden cards.
   */
  const endsOf = useCallback(
    (
      e: GraphEdge
    ):
      | {
          source: string;
          sourceHandle: string | undefined;
          target: string;
          targetHandle: string | undefined;
          out: { type: string; tone: PortTone };
          in: { type: string; tone: PortTone };
        }
      | undefined => {
      const from = endOf(e.from);
      const to = endOf(e.to);
      const source = from.node;
      const target = targetCard(e, viewsById);
      const sourceView = viewsById.get(from.node);
      const output = from.port === undefined ? undefined : sourceView?.outputs[from.port];
      const input = to.port === undefined ? undefined : viewsById.get(to.node)?.inputs[to.port];
      const greyed =
        cardState(
          live.get(from.node),
          draft?.nodes.find((n) => n.id === from.node)?.disabled === true
        ).look === 'grey';
      const out = {
        type: output?.type ?? e.type ?? 'edge',
        tone:
          output === undefined || sourceView === undefined
            ? ('grey' as const)
            : outputTone(output, kindOf(sourceView), greyed),
      };
      const inn = {
        type: input?.type ?? e.type ?? 'edge',
        tone: input === undefined ? ('grey' as const) : inputTone(input, kindOfPlugin),
      };
      const ends = {
        source,
        sourceHandle: from.port,
        target,
        targetHandle: to.port,
        out,
        in: inn,
      };
      const { drill, folded, hidden } = folding;
      if (drill !== undefined) {
        if (hidden.has(source) && hidden.has(target)) return undefined;
        if (hidden.has(source))
          return { ...ends, source: stubId('in', source), sourceHandle: 'stub' };
        if (hidden.has(target))
          return { ...ends, target: stubId('out', target), targetHandle: 'stub' };
        return ends;
      }
      const sg = folded.get(source);
      const tg = folded.get(target);
      if (sg !== undefined && sg === tg) return undefined;
      return {
        ...ends,
        ...(sg === undefined
          ? {}
          : {
              source: deckId(sg),
              sourceHandle: deckPorts.handles.get(memberKey(source, 'out', from.port ?? '')),
            }),
        ...(tg === undefined
          ? {}
          : {
              target: deckId(tg),
              targetHandle: deckPorts.handles.get(memberKey(target, 'in', to.port ?? '')),
            }),
      };
    },
    [viewsById, live, draft, kindOfPlugin, folding, deckPorts]
  );

  useEffect(() => {
    if (draft === undefined || !pluginsKnown || !layoutKnown) return;
    const byId = new Map(cards.map((c) => [c.id, c]));
    const draftNodes = new Map(draft.nodes.map((n) => [n.id, n]));
    const savedNodes = new Map((saved?.nodes ?? []).map((n) => [n.id, n]));
    const chosen = new Set(selectedNodes.split('\n'));
    const { drill, folded, hidden } = folding;
    // Each card's data, as it draws it, and as its subgraph's deck lists it.
    const dataOf = (c: (typeof cards)[number]): PluginNodeData => {
      const portProblems: Record<string, string[]> = {};
      for (const [key, texts] of placed.ports)
        if (key.startsWith(`${c.node}.`)) {
          const port = key.slice(c.node.length + 1);
          if (port in c.view.inputs || port in c.view.outputs) portProblems[port] = texts;
        }
      const portWarnings: Record<string, string[]> = {};
      for (const [key, texts] of warned.ports)
        if (key.startsWith(`${c.node}.`)) {
          const port = key.slice(c.node.length + 1);
          if (port in c.view.inputs || port in c.view.outputs) portWarnings[port] = texts;
        }
      // Its config and account are the panel's: a card draws its ports, not the values typed.
      const { config: _, account: __, ...view } = c.view;
      return {
        view,
        live: live.get(c.node),
        drift: drifts.get(c.node),
        connection: accountOf.get(c.node)?.connection,
        as: accountOf.get(c.node)?.as,
        inputTones: Object.fromEntries(
          Object.entries(c.view.inputs).map(([name, p]) => [name, inputTone(p, kindOfPlugin)])
        ),
        disabled: draftNodes.get(c.node)?.disabled === true,
        savedDisabled: savedNodes.has(c.node)
          ? savedNodes.get(c.node)?.disabled === true
          : undefined,
        cleared: clears.has(c.node),
        problems: placed.nodes.get(c.node) ?? [],
        portProblems,
        warnings: warned.nodes.get(c.node) ?? [],
        portWarnings,
        // Its inputs an edge binds: an optional one is drawn hollow only while none does.
        bound: Object.keys(c.view.inputs).filter((p) =>
          draft.edges.some((e) => e.to === `${c.node}.${p}`)
        ),
        // Where its chat commands are served (D109), on its commands input.
        ...(c.view.inputs['commands']?.type === 'commands'
          ? { portNotes: { commands: servedNote(c.node, draft.edges) } }
          : {}),
        side: c.side,
      };
    };
    const data = new Map(cards.map((c) => [c.id, dataOf(c)]));
    // The edges as drawn, their ends mapped onto decks and stubs.
    const drawnEdges = draft.edges.flatMap((e) => {
      const ends = endsOf(e);
      return ends === undefined ? [] : [{ ...ends, key: edgeKey(e) }];
    });
    const groups = groupsOf(draft.nodes);
    // Each subgraph's deck (§8, D193), from its cards in the graph's order.
    const decks = new Map<string, { deck: Deck; height: number }>();
    for (const name of new Set(folded.values())) {
      const members = cards.filter((c) => folded.get(c.id) === name);
      const ids = new Set(members.map((c) => c.id));
      const deck = deckOf(
        name,
        members.map((c) => memberOf(c.view, data.get(c.id) as PluginNodeData)),
        draft.edges
          .map((e) => ({ from: endOf(e.from).node, to: targetCard(e, viewsById) }))
          .filter((l) => ids.has(l.from) && ids.has(l.to)),
        deckPorts.byGroup.get(name) ?? []
      );
      decks.set(name, { deck, height: deckHeight(deck) });
    }
    // The stubs of a subgraph drilled into: one per card outside it at the other end of an edge.
    const stubs = new Map<string, StubNodeData>();
    for (const e of drawnEdges) {
      if (e.source.startsWith(STUB))
        stubs.set(e.source, {
          label: `from ${cardTitle(nodeOfCard(e.source.slice(STUB.length + 3)), byId.get(e.source.slice(STUB.length + 3))?.side)}`,
          side: 'in',
          tone: e.out.tone,
        });
      if (e.target.startsWith(STUB))
        stubs.set(e.target, {
          label: `to ${cardTitle(nodeOfCard(e.target.slice(STUB.length + 4)), byId.get(e.target.slice(STUB.length + 4))?.side)}`,
          side: 'out',
          tone: e.in.tone,
        });
    }
    const shownCards = cards.filter((c) => !hidden.has(c.id) && !folded.has(c.id));
    // The drawing for ELK (D195, `flow.ts`), in the graph's order, so that a tie keeps it: the stubs
    // in, each card or deck, the stubs out. The subgraph drilled into is a box around its cards;
    // on the map, a subgraph is its deck.
    const ids = [
      ...[...stubs].filter(([, s]) => s.side === 'in').map(([id]) => id),
      ...[
        ...new Set(
          cards.flatMap((c) => {
            if (hidden.has(c.id)) return [];
            const g = folded.get(c.id);
            return [g === undefined ? c.id : deckId(g)];
          })
        ),
      ],
      ...[...stubs].filter(([, s]) => s.side === 'out').map(([id]) => id),
    ];
    const row = (i: number, top: number): number => top + PORT_ROW * i + PORT_ROW / 2;
    const flowNodes = ids.map((id): FlowNode => {
      if (id.startsWith(DECK)) {
        const d = decks.get(id.slice(DECK.length));
        const ports = d?.deck.ports ?? [];
        const top = DECK_HEAD + DECK_HEALTH;
        return {
          id,
          width: DECK_WIDTH,
          height: d?.height ?? 0,
          ins: ports.filter((p) => p.side === 'in').map((p, i) => ({ id: p.id, y: row(i, top) })),
          outs: ports.filter((p) => p.side === 'out').map((p, i) => ({ id: p.id, y: row(i, top) })),
        };
      }
      if (id.startsWith(STUB)) {
        const side = stubs.get(id)?.side;
        const port = [{ id: 'stub', y: STUB_HEIGHT / 2 }];
        return {
          id,
          width: STUB_WIDTH,
          height: STUB_HEIGHT,
          ins: side === 'out' ? port : [],
          outs: side === 'in' ? port : [],
        };
      }
      const view = (byId.get(id) as (typeof cards)[number]).view;
      return {
        id,
        width: CARD_WIDTH,
        height: nodeHeight(view),
        ins: Object.keys(view.inputs).map((p, i) => ({ id: p, y: row(i, HEAD_HEIGHT) })),
        outs: Object.keys(view.outputs).map((p, i) => ({ id: p, y: row(i, HEAD_HEIGHT) })),
      };
    });
    // The box of the subgraph drilled into: on the map, every subgraph is its deck (D193).
    const boxOf = new Map<string, string>();
    for (const c of shownCards) {
      const g = draftNodes.get(c.node)?.group;
      if (g !== undefined && g === drill) boxOf.set(c.id, g);
    }
    const boxNames = [...new Set(boxOf.values())];
    // Each node's column (D196, `columns.ts`): on the map, every node's, by the map's pins; drilled
    // in, the box's nodes' by the subgraph's pins, and the box among the nodes outside it, free.
    const view = drill === undefined ? 'map' : `subgraph:${drill}`;
    const pins: Pins = new Map(Object.entries(layout?.views[view] ?? {}));
    const links = drawnEdges.map((e) => ({ from: e.source, to: e.target }));
    const top = (id: string): string => {
      const g = boxOf.get(id);
      return g === undefined ? id : subgraphId(g);
    };
    const topIds = [...new Set(ids.map(top))];
    const inner = ids.filter((id) => boxOf.has(id));
    const outer = assignColumns(
      topIds,
      links.map((l) => ({ from: top(l.from), to: top(l.to) })),
      drill === undefined ? pins : new Map()
    );
    const own = assignColumns(
      inner,
      links.filter((l) => boxOf.has(l.from) && boxOf.has(l.to)),
      pins
    );
    // Drilled in, the box is laid out flat with the nodes around it, its columns in one row with
    // theirs (`mergeColumns`): ELK would put a boxed node wired outside in its box's first or last
    // layer. The view's own columns (the pins' numbers) stay the box's.
    const columns =
      drill === undefined
        ? outer
        : mergeColumns(outer, subgraphId(drill), own, (id) =>
            links.some((l) => l.from === id && boxOf.has(l.to))
          );
    const pinColumns = drill === undefined ? outer : own;
    for (const n of flowNodes) n.column = columns.get(n.id);
    const layered: FlowInput['edges'] = [];
    const stacked: FlowInput['edges'] = [];
    const flowInput: FlowInput = {
      nodes: flowNodes,
      boxes: boxNames.map((g) => ({
        id: subgraphId(g),
        children: ids.filter((id) => boxOf.get(id) === g),
      })),
      edges: layered,
      stacked,
    };
    // An edge between two nodes of one column (of one box, or both outside any) is no layer's
    // edge: the two are stacked in their column, and it is routed around them (D196).
    const inBox = (id: string): boolean => boxOf.has(id);
    for (const e of drawnEdges) {
      const edge = {
        id: e.key,
        source: e.source,
        sourcePort: e.sourceHandle,
        target: e.target,
        targetPort: e.targetHandle,
      };
      const isStacked =
        e.source !== e.target &&
        inBox(e.source) === inBox(e.target) &&
        columns.get(e.source) !== undefined &&
        columns.get(e.source) === columns.get(e.target);
      (isStacked ? stacked : layered).push(edge);
    }
    const key = JSON.stringify(flowInput);
    if (laid?.key !== key) {
      // Laid out anew, once per drawing; its cards drawn when ELK answers.
      if (flowing.current !== key) {
        flowing.current = key;
        void flow(flowInput).then(
          (result) => {
            if (flowing.current === key) setLaid({ key, result });
          },
          () => {
            if (flowing.current === key) setLaid({ key, result: fallbackFlow(flowInput) });
          }
        );
      }
      return;
    }
    const { result } = laid;
    // What a drag drops on: on the map every card and deck; drilled in, the box's cards.
    const members = drill === undefined ? ids.filter((id) => !id.startsWith(STUB)) : inner;
    const origin =
      drill === undefined
        ? { x: 0, y: 0 }
        : (result.boxes.get(subgraphId(drill)) ?? { x: 0, y: 0 });
    const sizes = new Map(flowNodes.map((n) => [n.id, n]));
    const extents = new Map(
      members.map((id) => {
        const at = result.placed.get(id) ?? { x: 0, y: 0 };
        const n = sizes.get(id);
        const left = origin.x + at.x;
        const top = origin.y + at.y;
        return [
          id,
          { left, right: left + (n?.width ?? 0), top, bottom: top + (n?.height ?? 0) },
        ] as const;
      })
    );
    const viewColumns = drawnColumns(
      new Map(members.map((id) => [id, pinColumns.get(id) ?? 0])),
      extents
    );
    dragModel.current = {
      view,
      pins,
      members: new Set(members),
      columns: viewColumns,
      extents,
      origin,
      ...(drill === undefined
        ? {}
        : {
            box: {
              left: origin.x,
              top: origin.y,
              right: origin.x + (result.boxes.get(subgraphId(drill))?.width ?? 0),
              bottom: origin.y + (result.boxes.get(subgraphId(drill))?.height ?? 0),
              colour: subgraphColours(groups).get(drill) ?? UNGROUPED_COLOUR,
            },
          }),
    };
    // A layout new to the drawing: its edges fade in as the cards glide to their places.
    if (placedKey.current !== key) setReflows((n) => n + 1);
    const moved = placedKey.current === key;
    placedKey.current = key;
    const colourOf = subgraphColours(groups);
    const subgraphs = boxNames.map((g): SubgraphNodeType => {
      const box = result.boxes.get(subgraphId(g)) ?? { x: 0, y: 0, width: 0, height: 0 };
      return {
        id: subgraphId(g),
        type: 'subgraph' as const,
        position: { x: box.x, y: box.y },
        width: box.width,
        height: box.height,
        selectable: false,
        draggable: false,
        focusable: false,
        deletable: false,
        connectable: false,
        data: {
          name: g,
          colour: colourOf.get(g) ?? UNGROUPED_COLOUR,
          hover: hoverSubgraph,
        },
      };
    });
    const fixed = {
      selectable: false,
      draggable: false,
      focusable: false,
      deletable: false,
      connectable: false,
    };
    setNodes((before) => {
      const was = new Map(before.map((n) => [n.id, n]));
      const cardNodes = shownCards.map((c): PluginNodeType => {
        const at = result.placed.get(c.id);
        const g = boxOf.get(c.id);
        const subgraph = g === undefined ? undefined : subgraphId(g);
        const kept = was.get(c.id);
        // A card new to the drawing is selected when its node is (a node just added); a connector,
        // by its in card.
        const selectedHere = kept?.selected ?? (chosen.has(c.node) && c.side !== 'out');
        // Kept where it was moved by hand until the drawing is laid out anew.
        const position =
          moved && kept !== undefined && kept.parentId === subgraph
            ? kept.position
            : { x: at?.x ?? 0, y: at?.y ?? 0 };
        return {
          id: c.id,
          type: 'plugin' as const,
          position,
          // Its subgraph's child, but free to be dragged out of its box: past its outer columns a
          // drop makes a new column, or unpins (D196); it goes back into the box on the drop.
          ...(subgraph === undefined ? {} : { parentId: subgraph }),
          selected: selectedHere,
          data: {
            ...(data.get(c.id) as PluginNodeData),
            twinSelected: !selectedHere && c.side !== undefined && chosen.has(c.node),
            pinned: pins.has(c.id),
            candidates: [...candidates].flatMap((k) =>
              k.startsWith(`${c.id}\u0000`) ? [k.slice(c.id.length + 1)] : []
            ),
          },
        };
      });
      const deckNodes = [...decks].map(([name, d]): DeckNodeType => ({
        id: deckId(name),
        type: 'deck' as const,
        position: result.placed.get(deckId(name)) ?? { x: 0, y: 0 },
        ...fixed,
        // Dragged to a column, as a card (D196).
        draggable: true,
        data: {
          deck: d.deck,
          colour: colourOf.get(name) ?? UNGROUPED_COLOUR,
          height: d.height,
          pinned: pins.has(deckId(name)),
          candidates: [...candidates].flatMap((k) =>
            k.startsWith(`${deckId(name)}\u0000`) ? [k.slice(deckId(name).length + 1)] : []
          ),
        },
      }));
      const stubNodes = [...stubs].map(([id, s]): StubNodeType => ({
        id,
        type: 'stub' as const,
        position: result.placed.get(id) ?? { x: 0, y: 0 },
        ...fixed,
        data: s,
      }));
      // The subgraphs before their cards, as React Flow asks of parents; each one that draws as
      // before kept, so that a keystroke in the panel draws nothing again.
      return keepSame<CanvasNode>(
        before,
        [...subgraphs, ...cardNodes, ...deckNodes, ...stubNodes],
        NODE_KEYS
      );
    });
  }, [
    laid,
    layout,
    candidates,
    layoutKnown,
    snap,
    draft,
    saved,
    cards,
    viewsById,
    live,
    drifts,
    accountOf,
    placed,
    warned,
    kindOfPlugin,
    clears,
    setNodes,
    selectedNodes,
    pluginsKnown,
    hoverSubgraph,
    folding,
    endsOf,
  ]);

  // The edges as React Flow draws them, kept as they were selected.
  useEffect(() => {
    const outputs = new Map(views.map((v) => [v.id, v.outputs]));
    const drawn = (draft?.edges ?? []).flatMap((e): PortEdgeType[] => {
      const ends = endsOf(e);
      if (ends === undefined) return [];
      const from = endOf(e.from);
      const problems = placed.edges.get(edgeKey(e)) ?? [];
      const warnings = warned.edges.get(edgeKey(e)) ?? [];
      // Its source's colour, its output's (D181), but for the check's refusal and warning.
      const colour =
        problems.length > 0
          ? 'var(--bad)'
          : warnings.length > 0
            ? 'var(--warn)'
            : toneColour(ends.out.tone);
      return [
        {
          id: edgeKey(e),
          type: 'port',
          source: ends.source,
          ...(ends.sourceHandle === undefined ? {} : { sourceHandle: ends.sourceHandle }),
          target: ends.target,
          ...(ends.targetHandle === undefined ? {} : { targetHandle: ends.targetHandle }),
          className: `${e.type ?? ''}${problems.length > 0 ? ' refused' : warnings.length > 0 ? ' warned' : ''}`,
          style: {
            stroke: colour,
            strokeWidth: 2.5,
            strokeLinecap: 'round',
          },
          data: {
            name: edgeKey(e),
            colour,
            type: e.type,
            problem: problems[0],
            warning: warnings[0],
            dryRun: (e.type === 'chat-out' || e.type === 'commands') && e.dryRun === true,
            route: laid?.result.routes.get(edgeKey(e)),
            carries:
              e.type === 'commands'
                ? servesText(e)
                : carriesOf(
                    from.port === undefined ? undefined : outputs.get(from.node)?.[from.port]
                  ),
          },
          // The rhombus at its midpoint is the edge's handle for the keyboard and the screen reader
          // (`PortEdge.tsx`); the line stays clickable.
          focusable: false,
          domAttributes: { 'aria-hidden': true },
        },
      ];
    });
    setEdges((before) => {
      const was = new Set(before.filter((e) => e.selected === true).map((e) => e.id));
      return keepSame(
        before,
        drawn.map((e) => ({ ...e, selected: was.has(e.id) })),
        EDGE_KEYS
      );
    });
  }, [draft, views, placed, warned, setEdges, endsOf, laid]);

  // Each node's kind and state as the legend's filter reads them (D181, §9), by node, every node
  // counted, drawn or folded into a deck.
  const nodeStates = useMemo(() => {
    const disabled = new Set(
      (draft?.nodes ?? []).filter((n) => n.disabled === true).map((n) => n.id)
    );
    return new Map(
      views.map((v) => {
        const m = memberOf(v, {
          view: v,
          live: live.get(v.id),
          connection: accountOf.get(v.id)?.connection,
          disabled: disabled.has(v.id),
          cleared: clears.has(v.id),
          problems: placed.nodes.get(v.id) ?? [],
          warnings: warned.nodes.get(v.id) ?? [],
        });
        return [v.id, { kind: kindOf(v) ?? ('none' as const), state: bucketOf(m) }];
      })
    );
  }, [draft, views, live, accountOf, clears, placed, warned]);
  const legendCounts = useMemo(() => {
    const kinds = new Map<FilterKind, number>();
    const states = { needs: 0, stopped: 0, off: 0, pending: 0 };
    for (const { kind, state } of nodeStates.values()) {
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (state !== 'running') states[state]++;
    }
    return { kinds, states };
  }, [nodeStates]);
  /** The nodes Find looks among: by id, plugin and kind. */
  const findable = useMemo(
    () =>
      views.map((v) => {
        const k = kindOf(v);
        return { id: v.id, plugin: v.plugin, kind: k === undefined ? 'other' : KIND_INFO[k].label };
      }),
    [views]
  );

  // A hover dims what it does not reach (D69): the nodes and edges drawn with `dimmed`. A filter
  // fades what it hides, in place, and its edges with it (D181, §9).
  const shown = useMemo(() => {
    const on = lit(
      hover,
      nodes.map((n) => ({
        id: n.id,
        node: n.type === 'plugin' ? nodeOfCard(n.id) : undefined,
        parentId: n.parentId,
      })),
      edges
    );
    const filtering = filterCount(filter) > 0;
    const faded = new Set(
      filtering
        ? nodes
            .filter((n) => {
              if (n.type !== 'plugin') return false;
              const st = nodeStates.get(nodeOfCard(n.id));
              return st !== undefined && hiddenBy(filter, st.kind, st.state);
            })
            .map((n) => n.id)
        : []
    );
    if (on === undefined && faded.size === 0) return { nodes, edges };
    const classes = (base: string | undefined, dim: boolean, fade: boolean): string =>
      [base ?? '', dim ? 'dimmed' : '', fade ? 'filtered' : ''].filter((c) => c !== '').join(' ');
    return {
      nodes: nodes.map((n) => {
        const dim = on !== undefined && !on.nodes.has(n.id);
        const fade = faded.has(n.id);
        return dim || fade
          ? {
              ...n,
              className: classes(undefined, dim, fade),
              ...(fade ? { selectable: false } : {}),
            }
          : n;
      }),
      edges: edges.map((e) => {
        const dim = on !== undefined && !on.edges.has(e.id);
        const fade = faded.has(e.source) || faded.has(e.target);
        return dim || fade
          ? {
              ...e,
              className: classes(e.className, dim, fade),
              data: { ...(e.data as PortEdgeData), dimmed: dim || fade },
            }
          : e;
      }),
    };
  }, [hover, nodes, edges, filter, nodeStates]);
  const hoverNode = useCallback(
    (_: unknown, n: Node) => setHover(n.type === 'plugin' ? { node: nodeOfCard(n.id) } : undefined),
    []
  );
  const leaveNode = useCallback(() => setHover(undefined), []);

  /** Where a dragged node would land: its middle, among the view's columns (D196). */
  const nodeDrag = (_: unknown, node: { id: string; position: { x: number; y: number } }): void => {
    const model = dragModel.current;
    if (model === undefined || !model.members.has(node.id)) return;
    const boxes = [...model.extents.values()];
    setDragging({
      columns: model.columns,
      drop: landing(model, node),
      top: Math.min(...boxes.map((b) => b.top)),
      bottom: Math.max(...boxes.map((b) => b.bottom)),
      box: model.box,
    });
  };
  /**
   * A node dropped (D196): on a column, pinned to it; in a gap, to a new column there; past either
   * end, unpinned; the layout saved, and the graph laid out again. Any card dropped goes back
   * where the layout puts it.
   */
  const nodeDragStop = (
    _: unknown,
    node: { id: string; position: { x: number; y: number } }
  ): void => {
    setDragging(undefined);
    placedKey.current = undefined;
    setSnap((n) => n + 1);
    const changed =
      dragModel.current === undefined ? undefined : layoutAfter(layout, dragModel.current, node);
    if (changed === undefined) return;
    setLayout(changed);
    api<GraphLayout>('/graph/layout', changed, 'PUT').then(
      (saved) => setLayout(saved),
      (e: unknown) =>
        setSaid(`The layout is not saved: ${e instanceof Error ? e.message : String(e)}`)
    );
  };

  /** A double click on a subgraph's deck drills into it, unless it is on one of its buttons. */
  const nodeDoubleClick = (event: { target: EventTarget | null }, node: { id: string }): void => {
    if (!node.id.startsWith(DECK) || isControl(event.target)) return;
    setDrilled(node.id.slice(DECK.length));
  };
  /** Drilled in, a double click on the map, outside the box and every card, goes up to the map. */
  const canvasDoubleClick = (event: { target: EventTarget | null }): void => {
    const t = event.target;
    if (folding.drill === undefined || !(t instanceof Element)) return;
    if (
      t.closest('.react-flow__node, .react-flow__panel, .react-flow__edge, .edge-handle') !== null
    )
      return;
    if (t.closest('.react-flow__pane') !== null) setDrilled(undefined);
  };

  const selectionChanged = useCallback(
    ({ nodes: n, edges: e }: { nodes: CanvasNode[]; edges: PortEdgeType[] }) => {
      // A connector's two cards are one node; a subgraph is none.
      const next = {
        nodes: nodesOfCards(n.filter((x) => !isFrameId(x.id)).map((x) => x.id)),
        edges: e.map((x) => x.id),
      };
      if (pendingSelect.current !== undefined) {
        if (next.nodes.length === 0 && next.edges.length === 0) return;
        pendingSelect.current = undefined;
      }
      setSelected((was) =>
        // A node folded into its subgraph's deck as it is edited (its group set) keeps its panel:
        // its card is gone, not unselected. A click on the map clears it (`onPaneClick`).
        (next.nodes.length === 0 &&
          next.edges.length === 0 &&
          was.nodes.length > 0 &&
          was.nodes.every((n) => undrawn.current.has(n))) ||
        (was.nodes.join('\n') === next.nodes.join('\n') &&
          was.edges.join('\n') === next.edges.join('\n'))
          ? was
          : next
      );
    },
    []
  );

  const change = (next: (g: Graph) => Graph): void => {
    setRefusedApply(undefined);
    // A player's chat edge allows what its checklist plays, whatever changed (D137).
    setDraft((d) => followPlays(next(d ?? EMPTY_GRAPH), pluginOf));
  };

  /**
   * Why an edge from one port to another would be refused (#4), as their views say, or undefined
   * (unknown ports: the check says): asked while dragging, so that React Flow refuses the drop
   * and draws the line as refused.
   */
  const connectionProblem = useCallback(
    (d: {
      source: string;
      sourceHandle?: string | null;
      target: string;
      targetHandle?: string | null;
    }): string | undefined => {
      const c = throughDeck(d);
      const output =
        c.sourceHandle == null ? undefined : viewsById.get(c.source)?.outputs[c.sourceHandle];
      const input =
        c.targetHandle == null
          ? undefined
          : viewsById.get(nodeOfCard(c.target))?.inputs[c.targetHandle];
      return output === undefined || input === undefined ? undefined : bindProblem(output, input);
    },
    [viewsById]
  );
  const isValidConnection = useCallback(
    (c: Edge | Connection) => connectionProblem(c) === undefined,
    [connectionProblem]
  );

  /**
   * An edge dragged from a port: every port on the map that would take it (its type, its kind, its
   * schemas, as a drop is checked: `connectionProblem`) is drawn larger until the drag ends.
   */
  const connectStart = (
    _: unknown,
    from: { nodeId: string | null; handleId: string | null; handleType: 'source' | 'target' | null }
  ): void => {
    const { nodeId, handleId, handleType } = from;
    if (nodeId === null || handleId === null) return;
    const out = handleType !== 'target';
    const found = new Set<string>();
    const fits = (node: string, port: string): boolean =>
      node !== nodeId &&
      connectionProblem(
        out
          ? { source: nodeId, sourceHandle: handleId, target: node, targetHandle: port }
          : { source: node, sourceHandle: port, target: nodeId, targetHandle: handleId }
      ) === undefined;
    for (const n of nodes) {
      if (n.type === 'plugin') {
        const ports = Object.keys(out ? n.data.view.inputs : n.data.view.outputs);
        for (const p of ports)
          if (fits(n.id, p)) found.add(`${n.id}\u0000${out ? 'in' : 'out'}:${p}`);
      } else if (n.type === 'deck')
        for (const p of n.data.deck.ports)
          if (p.connectable && p.side === (out ? 'in' : 'out') && fits(n.id, p.id))
            found.add(`${n.id}\u0000${p.id}`);
    }
    setCandidates(found);
  };

  const onConnect = (c: Connection): void =>
    change((g) => connect(g, edgeOf(throughDeck(c), plugins, g, declared)));

  /**
   * An edge dropped on a node rather than on one of its ports: a node whose inputs its config
   * declares (D80) takes it, on an input it has or one added for it (`dropOn`).
   */
  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState): void => {
    const handle = state.fromHandle;
    if (state.isValid === true || handle?.type !== 'source' || handle.id == null) return;
    // Dropped on a port that cannot take it (#4): said, and not bound elsewhere.
    const port = state.toHandle;
    if (port?.type === 'target' && port.id != null) {
      const why = connectionProblem({
        source: handle.nodeId,
        sourceHandle: handle.id,
        target: port.nodeId,
        targetHandle: port.id,
      });
      if (why !== undefined) {
        setSaid(`Not connected: ${why}`);
        return;
      }
    }
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (point === undefined || draft === undefined) return;
    const card = document
      .elementFromPoint(point.clientX, point.clientY)
      ?.closest('.react-flow__node')
      ?.getAttribute('data-id');
    if (card == null || isFrameId(card)) return;
    // From a subgraph's card's port (D193): from the port it stands for.
    const via = handle.nodeId.startsWith(DECK) ? portOfHandle(handle.id) : undefined;
    const from =
      via === undefined
        ? { node: nodeOfCard(handle.nodeId), port: handle.id }
        : { node: nodeOfCard(via.card), port: via.port };
    const to = nodeOfCard(card);
    const dropped = dropOn(draft, from, to, plugins, declared);
    if (dropped === undefined) return;
    // Several of its inputs would take it (D84): the owner says which, by its port.
    if ('choose' in dropped) {
      setSaid(
        `${to} has several inputs that take ${from.node}.${from.port}: ${dropped.choose.join(', ')}; drop it on the port of one`
      );
      return;
    }
    change(() => dropped.graph);
    const input = plugins.get(draft.nodes.find((n) => n.id === to)?.plugin ?? '')?.configInputs;
    const output = (
      declared?.[from.node] ??
      plugins.get(draft.nodes.find((n) => n.id === from.node)?.plugin ?? '')
    )?.outputs[from.port];
    setSaid(
      dropped.added
        ? `${to}: input ${dropped.port} added to its ${input?.key ?? 'config'} for ${from.node}.${from.port}${output?.type === 'interface' ? ': pick the members it uses in its panel' : ''}`
        : `${from.node}.${from.port} bound to ${to}.${dropped.port}`
    );
  };

  const added = (n: NewNode): void => {
    // Its config starts filled with its defaults, written as if the owner had typed them; the node
    // starts disabled, for the owner to set it up first (D64).
    const config = withDefaults(plugins.get(n.plugin)?.configSchema, undefined);
    const node = { ...n, disabled: true };
    // Each port that one port of the draft alone serves, wired, both ways (D135, D182): a chat-out
    // edge a dry run, as a drag makes it.
    const { graph, wired } = wireAdded(
      addNode(draft ?? EMPTY_GRAPH, Object.keys(config).length === 0 ? node : { ...node, config }),
      n.id,
      nodeView,
      plugins,
      declared
    );
    change(() => graph);
    setPanel(undefined);
    // It takes the selection, so that its panel opens on it.
    setNodes((ns) => ns.map((x) => (x.selected === true ? { ...x, selected: false } : x)));
    setEdges((es) => es.map((e) => (e.selected === true ? { ...e, selected: false } : e)));
    setSelected({ nodes: [n.id], edges: [] });
    pendingSelect.current = n.id;
    setSaid(
      `${n.id} added, disabled, on the instance ${n.instance}: ${
        wired.length === 0
          ? 'wire it'
          : `wired ${wired.map((e) => `${edgeKey(e)}${e.dryRun === true ? ' (a dry run)' : ''}`).join(', ')}, wire the rest`
      }, set it up, enable it, then review and apply`
    );
    instances.reload();
  };

  /**
   * Apply: the draft saved, each stop it clears cleared, then the instance restarted on it, unless
   * it runs already and no stop was cleared.
   */
  const apply = (): void => {
    if (draft === undefined) return;
    setBusy(true);
    setRefusedApply(undefined);
    const cleared = [...clears];
    api<{ saved: boolean; restart: boolean; live?: Record<string, string[]> }>(
      '/graph/file',
      draft,
      'PUT'
    )
      .then(async (r) => {
        for (const id of cleared) await api(`/plugins/${seg(id)}/clear-stop`, {});
        return r;
      })
      .then(
        (r) => {
          setBusy(false);
          savedRef.current = draft;
          setSaved(draft);
          setClears(new Set());
          setPanel(undefined);
          if (r.restart || cleared.length > 0) setRestarting(true);
          else {
            // What was put in force with no restart, by node (D201, D204, D205, D217).
            const live = Object.entries(r.live ?? {}).map(
              ([node, paths]) => `${node} (${paths.join(', ')})`
            );
            setSaid(
              live.length > 0
                ? `Saved and in force with no restart, live: ${live.join('; ')}.`
                : 'Saved: it is what runs already, so no restart is needed.'
            );
            file.reload();
          }
          instances.reload();
        },
        (e: unknown) => {
          setBusy(false);
          setRefusedApply({
            error: message(e),
            problems: e instanceof ApiError ? e.problems : [],
          });
        }
      );
  };

  /** Revert: the draft back to the saved graph, once confirmed if it has changes. */
  const revert = (dirty: boolean): void => {
    if (dirty && !window.confirm('Revert: drop every change made here, back to the graph saved?'))
      return;
    if (saved !== undefined) setDraft(saved);
    setClears(new Set());
    setRefusedApply(undefined);
    setPanel(undefined);
    setSelected({ nodes: [], edges: [] });
    if (dirty) setSaid('Reverted to the graph saved.');
  };

  const closeReview = useCallback(() => setPanel(undefined), []);

  /** Nothing selected, on the map too, so that the panel of what was is closed; the draft is kept. */
  const deselect = (): void => {
    pendingSelect.current = undefined;
    setNodes((ns) => ns.map((n) => (n.selected === true ? { ...n, selected: false } : n)));
    setEdges((es) => es.map((e) => (e.selected === true ? { ...e, selected: false } : e)));
    setSelected({ nodes: [], edges: [] });
  };

  /** Selects a node, opening its panel (from the costs' table). */
  const selectNode = (id: string): void => {
    setNodes((ns) =>
      ns.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id }))
    );
    setEdges((es) => es.map((e) => (e.selected === true ? { ...e, selected: false } : e)));
    setSelected({ nodes: [id], edges: [] });
    setPanel(undefined);
  };

  /** Selects one edge alone, as a click on it does, so that its panel opens. */
  const openEdge = (key: string): void => {
    setNodes((ns) => ns.map((n) => (n.selected === true ? { ...n, selected: false } : n)));
    setEdges((es) => es.map((e) => ({ ...e, selected: e.id === key })));
    setSelected({ nodes: [], edges: [key] });
  };

  /** The event types each events input of a node hears through its edges (#3), by port. */
  const heardBy = (id: string): Record<string, EventTypeView[]> => {
    const out: Record<string, EventTypeView[]> = {};
    for (const e of draft?.edges ?? []) {
      const [from, to] = [endOf(e.from), endOf(e.to)];
      if (to.node !== id || to.port === undefined || from.port === undefined) continue;
      const output = viewsById.get(from.node)?.outputs[from.port];
      if (output?.type === 'events')
        out[to.port] = [...(out[to.port] ?? []), ...(output.types ?? [])];
    }
    return out;
  };

  /**
   * Find (§9): selects a node, opening its panel, and says where it is drawn, for the map to pan
   * to: its card, or its subgraph's deck; a node outside the subgraph drilled into goes up to the map first.
   */
  const findNode = (node: string): string | undefined => {
    selectNode(node);
    if (folding.hidden.has(node)) {
      setDrilled(undefined);
      return undefined;
    }
    const subgraph = folding.folded.get(node);
    return subgraph === undefined ? node : deckId(subgraph);
  };

  /**
   * What a card's button does (D181, `tray.ts`): a live call now, its answer said and the node's
   * state read again; a change of the draft, as its panel makes it; its panel opened, or another's.
   */
  const runCard = (node: string, what: TrayDo, label: string): void => {
    if ('open' in what) selectNode(node);
    else if ('goTo' in what) selectNode(what.goTo);
    else if ('clearStop' in what) {
      setRefusedApply(undefined);
      setClears((was) => {
        const next = new Set(was);
        if (what.clearStop) next.add(node);
        else next.delete(node);
        return next;
      });
    } else if ('enable' in what)
      change((g) => updateNode(g, node, { disabled: what.enable ? undefined : true }));
    else if ('remove' in what) {
      if (!window.confirm(`Remove ${node}? It was added in the draft and never applied.`)) return;
      change((g) => removeNode(g, node));
      setSelected({ nodes: [], edges: [] });
    } else if ('copy' in what)
      navigator.clipboard.writeText(what.copy).then(
        () => setSaid(`${node}: its error copied`),
        (e: unknown) => setSaid(`${node}: not copied: ${message(e)}`)
      );
    else if ('call' in what)
      api<unknown>(`/plugins/${seg(node)}/actions/${seg(what.call)}`, {}).then(
        (out) => {
          setSaid(`${label} (${node}): ${answered(out)}`);
          status.reload();
        },
        (e: unknown) => setSaid(`${label} (${node}): ${message(e)}`)
      );
  };
  // One context for every card, its calls reaching the page's latest state.
  runCardRef.current = runCard;

  if (draft === undefined) return <p className="muted">{file.error ?? 'Loading…'}</p>;
  const dirty = saved === undefined || !sameGraph(draft, saved) || clears.size > 0;
  const refused = status.data?.graph?.refused ?? [];
  const loadFailures = status.data?.boot?.failures ?? [];
  const ids = new Set(draft.nodes.map((n) => n.id));
  const usedInstances = new Set(draft.nodes.map(instanceOf));
  const oneNode =
    selected.nodes.length === 1 && selected.edges.length <= 1 ? selected.nodes[0] : undefined;
  const shownNode = draft.nodes.find((n) => n.id === oneNode);
  const shownEdge =
    selected.nodes.length === 0 && selected.edges.length === 1
      ? draft.edges.find((e) => edgeKey(e) === selected.edges[0])
      : undefined;
  const killable = selected.nodes.filter((id) => live.get(id)?.state === 'running');
  const connectors = (available.data ?? []).filter((p) => p.kinds.includes('connector'));

  const textOpen = panel === 'text';
  const costsOpen = panel === 'costs';
  const filesOpen = panel === 'files';
  let side = null;
  // The draft as text, the costs and the files are side sheets of their own, below.
  if (restarting || textOpen || costsOpen || filesOpen) side = null;
  else if (panel === 'palette')
    side = (
      <Palette
        plugins={available.data ?? []}
        pick={(p) => setPanel(p)}
        close={() => setPanel(undefined)}
      />
    );
  else if (panel === 'review')
    side = (
      <Review
        check={check}
        dirty={dirty}
        clears={[...clears]}
        busy={busy}
        refused={refusedApply}
        apply={apply}
        revert={() => revert(dirty)}
        close={closeReview}
      />
    );
  else if (panel !== undefined)
    side = (
      <AddNode
        key={panel.id}
        plugin={panel}
        nodes={ids}
        usedInstances={usedInstances}
        instances={instances.data ?? []}
        add={added}
        cancel={() => setPanel('palette')}
        close={() => setPanel(undefined)}
      />
    );
  else if (shownNode !== undefined) {
    const view = viewsById.get(shownNode.id) ?? nodeView(shownNode);
    side = (
      <NodeDetails
        key={shownNode.id}
        node={shownNode}
        view={view}
        live={live.get(shownNode.id)}
        drift={drifts.get(shownNode.id)}
        account={accountOf.get(shownNode.id)}
        cost={costs.get(shownNode.id)}
        reloadLive={status.reload}
        instance={kept.get(instanceOf(shownNode))}
        problems={[
          ...(placed.nodes.get(shownNode.id) ?? []),
          ...[...placed.ports].flatMap(([k, t]) => (k.startsWith(`${shownNode.id}.`) ? t : [])),
        ]}
        warnings={warned.nodes.get(shownNode.id) ?? []}
        heard={heardBy(shownNode.id)}
        configErrors={placed.config.get(shownNode.id) ?? {}}
        settingErrors={placed.settings.get(shownNode.id) ?? {}}
        restart={() => setRestarting(true)}
        groups={groupsOf(draft.nodes)}
        change={(c, moved) =>
          change((g) => {
            const before = g.nodes.find((n) => n.id === shownNode.id)?.config;
            let next = updateNode(g, shownNode.id, c);
            // A chat its config picks goes on the edge that lets it send there, or read it (D97).
            if ('config' in c)
              next = syncEdgeChats(next, shownNode.id, view.configChats ?? [], before, c.config);
            return moved === undefined ? next : portChanged(next, shownNode.id, moved);
          })
        }
        remove={() => {
          const both = isSplit(view)
            ? ` Both its cards go, ${cardTitle(shownNode.id, 'in')} and ${cardTitle(shownNode.id, 'out')}: they are one node.`
            : '';
          if (
            !window.confirm(
              `Remove ${shownNode.id}?${both} Its instance ${instanceOf(shownNode)} is kept, with its state, and deleted after 7 days if no node uses it.`
            )
          )
            return;
          change((g) => removeNode(g, shownNode.id));
          setSelected({ nodes: [], edges: [] });
        }}
        close={deselect}
        kill={kill}
        saved={saved?.nodes.find((n) => n.id === shownNode.id)}
        edges={draft.edges}
        openEdge={openEdge}
        script={{ nodes: draft.nodes, viewOf: pluginOf, available: available.data ?? [] }}
        {...(view.configPlays === undefined
          ? {}
          : {
              plays: {
                declared: boundCommands(draft, shownNode.id, view.configPlays.input, pluginOf),
                place: playPlace(draft, shownNode.id, view.configPlays, pluginOf),
                missing: draft.edges.some(
                  (e) => e.to === `${shownNode.id}.${view.configPlays?.input ?? ''}`
                )
                  ? 'Its state declares no commands: they are typed as JSON.'
                  : `Draw its ${view.configPlays.input} edge from its bot's readiness state first, to pick from its commands; until then they are typed as JSON.`,
              },
            })}
        cleared={clears.has(shownNode.id)}
        clearStop={(clear) => {
          setRefusedApply(undefined);
          setClears((was) => {
            const next = new Set(was);
            if (clear) next.add(shownNode.id);
            else next.delete(shownNode.id);
            return next;
          });
        }}
      />
    );
  } else if (shownEdge !== undefined) {
    const ends = { from: endOf(shownEdge.from), to: endOf(shownEdge.to) };
    const fromNode = draft.nodes.find((n) => n.id === ends.from.node);
    const toNode = draft.nodes.find((n) => n.id === ends.to.node);
    const connector = shownEdge.type === 'chat-out' ? toNode : fromNode;
    side = (
      <EdgeDetails
        key={edgeKey(shownEdge)}
        edge={shownEdge}
        problems={placed.edges.get(edgeKey(shownEdge)) ?? []}
        warnings={warned.edges.get(edgeKey(shownEdge)) ?? []}
        connector={connector}
        output={
          fromNode === undefined || ends.from.port === undefined
            ? undefined
            : pluginOf(fromNode)?.outputs[ends.from.port]
        }
        input={
          toNode === undefined || ends.to.port === undefined
            ? undefined
            : nodeView(toNode).inputs[ends.to.port]
        }
        owner={connector === undefined ? undefined : ownerOf(connector, pluginOf(connector))[0]}
        {...(shownEdge.type === 'chat-out'
          ? { follows: followedBy(draft, shownEdge.from, pluginOf) }
          : {})}
        change={(c) => change((g) => updateEdge(g, edgeKey(shownEdge), c))}
        remove={() => {
          change((g) => removeEdge(g, edgeKey(shownEdge)));
          setSelected({ nodes: [], edges: [] });
        }}
        close={deselect}
      />
    );
  }

  const off = status.data?.off;
  const refusals = check?.ok === false ? check.problems.length : 0;
  const refusalText = `${refusals} ${refusals === 1 ? 'refusal blocks' : 'refusals block'} Apply`;
  const warningText = `${warningCount} warning${warningCount === 1 ? '' : 's'}`;
  // What the next Apply makes: the diff from the saved file, and each stop cleared.
  const diff = check?.diff;
  const changeCount =
    (diff === undefined
      ? 0
      : diff.nodes.added.length +
        diff.nodes.removed.length +
        diff.nodes.changed.length +
        diff.edges.added.length +
        diff.edges.removed.length +
        diff.edges.changed.length) + clears.size;

  return (
    <div className="graph-page">
      <div className="graph-notes">
        {phase !== 'loading' ? null : (
          <div role="status" className="banner warn">
            <strong>Loading the plugins…</strong> The nodes start once their plugins are in.
          </div>
        )}
        {loadFailures.length === 0 ? null : (
          <div role="alert" className="banner bad" aria-label="not loaded">
            <strong>Some plugins did not load: their nodes do not run.</strong> Reinstall or roll
            back a module on the <a href="#/modules">Modules</a> page, then restart; the other nodes
            run.
            <ul>
              {loadFailures.map((f) => (
                <li key={f.source}>
                  {f.source}: <code>{f.error}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {refused.length === 0 ? null : (
          <div role="alert" className="banner bad">
            <strong>The saved graph was refused at the last start: no node runs.</strong> Fix it
            here, then review and apply it; or roll back to a version that ran, in{' '}
            <a href="#/graph-history">History</a>.
            <ul>
              {refused.map((p) => (
                <li key={p.text}>{p.text}</li>
              ))}
            </ul>
          </div>
        )}
        {fileGraph?.error === undefined ? null : (
          <div role="alert" className="banner bad">
            {fileGraph.error}. Applying a graph here replaces it.
          </div>
        )}
        {dirty || fileGraph?.differs !== true || fileGraph.problems !== undefined ? null : (
          <div role="region" aria-label="not applied" className="banner warn">
            <strong>The saved graph is not what runs.</strong> It was changed outside this page (the
            API, a rollback), or the restart of the last Apply did not happen.{' '}
            <button type="button" className="primary" onClick={() => setRestarting(true)}>
              Apply (restart)
            </button>
          </div>
        )}
        {said === undefined ? null : (
          <p role="status" className="said">
            {said}
          </p>
        )}
        {status.error === undefined ? null : <p role="alert">{status.error}</p>}
        {placed.other.length === 0 ? null : (
          <ul className="problems" aria-label="other problems">
            {placed.other.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {warned.other.length === 0 ? null : (
          <ul className="warnings" aria-label="other warnings">
            {warned.other.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="graph-body">
        <div className={`graph-canvas reflow-${reflows % 2}`} onDoubleClick={canvasDoubleClick}>
          <CardActionsContext value={cardActions}>
            <ReactFlow
              // Drilled into a subgraph, or back: drawn afresh, fitted to what it shows.
              key={folding.drill ?? '::map'}
              nodes={shown.nodes}
              edges={shown.edges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onSelectionChange={selectionChanged}
              onNodeDrag={nodeDrag}
              onNodeDoubleClick={nodeDoubleClick}
              // Drilled in, a double click on the map outside the box goes up (`canvasDoubleClick`).
              zoomOnDoubleClick={folding.drill === undefined}
              onNodeDragStop={nodeDragStop}
              onPaneClick={() =>
                setSelected((was) =>
                  was.nodes.length === 0 && was.edges.length === 0 ? was : { nodes: [], edges: [] }
                )
              }
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              connectionLineComponent={DraggedEdge}
              onConnectStart={connectStart}
              onConnectEnd={(event, state) => {
                setCandidates(new Set());
                onConnectEnd(event, state);
              }}
              onNodeMouseEnter={hoverNode}
              onNodeMouseLeave={leaveNode}
              deleteKeyCode={null}
              multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
              selectionKeyCode="Shift"
              fitView
              // A graph of one node is not drawn at its largest: at most its own size.
              fitViewOptions={
                folding.drill === undefined ? { maxZoom: 1 } : drilledFit(toolbarOpen, legendOpen)
              }
              minZoom={0.2}
            >
              <Background />
              <ZoomScale />
              {/* The toolbar (§9): the instance, the draft, Find; drilled in, where it is. */}
              <Panel
                position="top-left"
                className={`map-bar${toolbarOpen ? '' : ' collapsed'}`}
                role="group"
                aria-label="toolbar"
              >
                <button
                  type="button"
                  className="ghost toggle"
                  aria-label={toolbarOpen ? 'Hide the toolbar' : 'Show the toolbar'}
                  title={toolbarOpen ? 'Hide the toolbar' : 'Show the toolbar'}
                  aria-expanded={toolbarOpen}
                  onClick={() => setToolbarOpen(!toolbarOpen)}
                >
                  <Icon name={toolbarOpen ? 'chev-d' : 'chev-r'} stroke={2.4} />
                </button>
                {off === undefined ? null : !toolbarOpen ? (
                  <span
                    className={`instance ${off ? 'off' : 'on'}`}
                    role="img"
                    aria-label={`Instance ${off ? 'off' : 'on'}`}
                    title={`Instance ${off ? 'off' : 'on'}`}
                  >
                    <span className="dot" />
                  </span>
                ) : (
                  <span className="instance-switches" role="group" aria-label="the instance">
                    <span className={`instance ${off ? 'off' : 'on'}`}>
                      <span className="dot" aria-hidden="true" />
                      Instance {off ? 'off' : 'on'}
                    </span>
                    {off ? (
                      <button type="button" className="go" onClick={() => instanceSwitch('/on')}>
                        <Icon name="power" stroke={2.4} /> Turn on
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          instanceSwitch(
                            '/off',
                            'Turn the instance off? Every running plugin stops what it does, until it is on again.'
                          )
                        }
                      >
                        <Icon name="power" stroke={2.4} /> Turn off
                      </button>
                    )}
                    <button
                      type="button"
                      className="danger"
                      title="Run every plugin’s safety stop"
                      onClick={() =>
                        instanceSwitch('/kill', "Kill: run every plugin's safety stop?")
                      }
                    >
                      <Icon name="kill" stroke={2.4} /> Kill all
                    </button>
                  </span>
                )}
                <span className="draft-group" role="group" aria-label="the draft">
                  {!dirty && !toolbarOpen ? null : dirty ? (
                    <>
                      <button
                        type="button"
                        className={`apply${refusals > 0 ? ' blocked' : ''}`}
                        aria-label={`Apply ${changeCount} change${changeCount === 1 ? '' : 's'}`}
                        title="Review the changes, then apply them"
                        onClick={() => setPanel('review')}
                      >
                        <Icon name="apply" stroke={2.4} /> Apply
                        <span className="count">{changeCount}</span>
                      </button>
                      {toolbarOpen ? (
                        <button type="button" className="ghost" onClick={() => revert(dirty)}>
                          <Icon name="undo" stroke={2.4} /> Discard
                        </button>
                      ) : null}
                    </>
                  ) : (
                    <span className="no-changes">
                      <Icon name="check" stroke={2.4} /> No changes
                    </span>
                  )}
                  {refusals === 0 ? null : (
                    <button
                      type="button"
                      className="check-pill bad"
                      aria-label={refusalText}
                      title={(check?.problems ?? []).map((p) => p.text).join('\n')}
                      onClick={() => setPanel('review')}
                    >
                      <Icon name="refused" stroke={2.4} /> {toolbarOpen ? refusalText : refusals}
                    </button>
                  )}
                  {warningCount === 0 ? null : (
                    <button
                      type="button"
                      className="check-pill warn"
                      aria-label={warningText}
                      title={(check?.warnings ?? []).map((w) => w.text).join('\n')}
                      onClick={() => setPanel('review')}
                    >
                      <Icon name="warning" stroke={2.4} />{' '}
                      {toolbarOpen ? warningText : warningCount}
                    </button>
                  )}
                </span>
                <FindNode nodes={findable} find={findNode} open={toolbarOpen} show={showToolbar} />
                {killable.length === 0 || !toolbarOpen ? null : (
                  <button type="button" className="danger" onClick={() => kill(killable)}>
                    Kill selected ({killable.length})
                  </button>
                )}
                {folding.drill === undefined ? null : (
                  <nav className="crumbs" aria-label="where you are">
                    <button
                      type="button"
                      aria-label="Back to map"
                      title="Back to map"
                      onClick={() => setDrilled(undefined)}
                    >
                      <Icon name="back" stroke={2.4} /> {toolbarOpen ? 'Back to map' : 'Map'}
                    </button>
                    {toolbarOpen ? (
                      <>
                        <span className="muted">Map</span>
                        <Icon name="chev-r" stroke={2.4} />
                        <strong>{folding.drill}</strong>
                        <span className="muted">
                          {draft.nodes.filter((n) => n.group === folding.drill).length} nodes
                        </span>
                      </>
                    ) : null}
                  </nav>
                )}
              </Panel>
              {/* The zoom controls and the legend as the filter, at the bottom left (§9). */}
              <Panel position="bottom-left" className="map-corner">
                <ZoomControls />
                <Legend
                  kinds={legendCounts.kinds}
                  states={legendCounts.states}
                  filter={filter}
                  setFilter={setFilter}
                  open={legendOpen}
                  setOpen={setLegendOpen}
                />
              </Panel>
              {dragging === undefined ? null : <ColumnGuides {...dragging} />}
              <Panel position="bottom-right">
                <button
                  type="button"
                  className="fab"
                  aria-label="Add a node"
                  title="Add a node"
                  aria-expanded={panel === 'palette'}
                  onClick={() => setPanel(panel === 'palette' ? undefined : 'palette')}
                >
                  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                    <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z" fill="currentColor" />
                  </svg>
                </button>
              </Panel>
            </ReactFlow>
          </CardActionsContext>
          {draft.nodes.length === 0 && panel === undefined ? (
            <div className="empty-state" role="region" aria-label="first step">
              <h2>Add your first node</h2>
              <p>
                A graph starts from its accounts: add a connector first, then what reads and acts
                through it.
              </p>
              <ul className="plugins">
                {connectors.map((p) => (
                  <li key={p.id}>
                    <PluginButton plugin={p} pick={() => setPanel(p)} />
                  </li>
                ))}
              </ul>
              <button type="button" className="link" onClick={() => setPanel('palette')}>
                Every plugin
              </button>
            </div>
          ) : null}
        </div>
        {side}
        {/* The draft as text: a side sheet from the right, its tab riding on its edge (styles.css). */}
        <div className={textOpen ? 'side-sheet open' : 'side-sheet'}>
          <button
            type="button"
            className="sheet-tab"
            aria-expanded={textOpen}
            aria-controls="graph-text-sheet"
            title={textOpen ? 'Close the draft as text' : 'The draft as text'}
            onClick={() => setPanel(textOpen ? undefined : 'text')}
          >
            Text
          </button>
          <aside
            id="graph-text-sheet"
            className="details text"
            aria-label="the draft as text"
            aria-hidden={!textOpen}
            inert={!textOpen}
          >
            <div className="panel-head">
              <h2>As text</h2>
              <CloseButton close={() => setPanel(undefined)} />
            </div>
            <p className="muted small">
              The draft printed{dirty ? ', changes not applied included' : ''}: a node per line,
              then a line per value of its config, then an edge per line.
            </p>
            <TextView text={check?.text} label="the draft as text" />
          </aside>
        </div>
        {/* What each node costs (D77): a side sheet too, its tab under the text's. */}
        <div className={costsOpen ? 'side-sheet second open' : 'side-sheet second'}>
          <button
            type="button"
            className="sheet-tab"
            aria-expanded={costsOpen}
            aria-controls="graph-costs-sheet"
            title={costsOpen ? 'Close the costs' : 'What each node costs'}
            onClick={() => setPanel(costsOpen ? undefined : 'costs')}
          >
            Costs
          </button>
          <aside
            id="graph-costs-sheet"
            className="details"
            aria-label="what each node costs"
            aria-hidden={!costsOpen}
            inert={!costsOpen}
          >
            <div className="panel-head">
              <h2>Costs</h2>
              <CloseButton close={() => setPanel(undefined)} />
            </div>
            <CostTable
              plugins={status.data?.plugins ?? []}
              select={selectNode}
              {...(status.data?.boot?.times === undefined ? {} : { boot: status.data.boot.times })}
              {...(status.data?.eventLoop === undefined
                ? {}
                : { eventLoop: status.data.eventLoop })}
              {...(status.data?.eventLog === undefined ? {} : { eventLog: status.data.eventLog })}
            />
          </aside>
        </div>
        {/* Every node's files (D203): a side sheet too, its tab under the costs'. */}
        <div className={filesOpen ? 'side-sheet third open' : 'side-sheet third'}>
          <button
            type="button"
            className="sheet-tab"
            aria-expanded={filesOpen}
            aria-controls="graph-files-sheet"
            title={filesOpen ? 'Close the files' : 'Every node’s files'}
            onClick={() => setPanel(filesOpen ? undefined : 'files')}
          >
            Files
          </button>
          <aside
            id="graph-files-sheet"
            className="details"
            aria-label="every node’s files"
            aria-hidden={!filesOpen}
            inert={!filesOpen}
          >
            <div className="panel-head">
              <h2>Files</h2>
              <CloseButton close={() => setPanel(undefined)} />
            </div>
            <FilesTable open={filesOpen} select={selectNode} />
          </aside>
        </div>
      </div>
      {restarting ? (
        <Restart
          done={(note) => {
            setRestarting(false);
            if (restarted === undefined) setSaid(note);
            else restarted(note);
          }}
          loggedOut={(note) => loggedOut(note)}
          failed={(why) => {
            setRestarting(false);
            setSaid(`restart: ${why}`);
          }}
        />
      ) : null}
    </div>
  );
}
