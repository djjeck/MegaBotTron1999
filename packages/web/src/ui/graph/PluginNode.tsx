/**
 * One node of the graph editor: a plugin instance, its inputs on the left and its outputs on
 * the right, each port drawn in its type's shape and colour (`PORT_TYPE_INFO`). Its kind (D179) is
 * drawn by an icon, and its card tinted by it (`kinds.ts`, `Icon.tsx`), so that the map shows what
 * each node does. Its state (D64) is drawn over its kind, and only an exception is badged (a
 * running node, a connected account, carry none, said only to a screen reader): **disabled** in the
 * draft, greyed; **stopped** (a safety stop, drift, the owner's kill or stop), in red stripes with a
 * stop sign and its reason; **inactive** for a node it needs that is down, greyed with its reason;
 * failed, with why; **loading** while the plugins load, and **failed to load** for a node whose
 * plugin did not load, with the package or module named and its error (D143); or not running
 * (added, or not applied yet). An edge is dragged from an output to an input; a node or a port the
 * check refuses is ringed, apart from its card, with why; one it warns of (D89), in the warning's
 * own colour, with what. A connector is drawn as two cards, its in card and its out card
 * (`cards.ts`, D60): each is titled with its side, and its icon, and shows itself selected while its
 * twin is. A node that keeps a state (D72) shows a line of it, from its pins. A connector's cards
 * show its account's connection (D111) when it is not connected: connecting or closed, with its
 * step. A node whose plugin declares a widget (D112) shows it in a line while it runs, its card a
 * line taller for it whatever its state, so that the map does not move as nodes start and stop. A
 * model connector, which spends money on each call, is marked with a coin (D117). A connector that
 * logs in says whom as (`@ExampleBot`, D120).
 */
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position } from '@xyflow/react';
import type {
  AccountControl,
  DriftCounts,
  NodeView,
  PluginControl,
  PortTypeInfo,
  PortView,
} from '#src/ui/api.ts';
import type { CardSide } from './cards.ts';
import { cardTitle } from './cards.ts';
import { Icon } from './Icon.tsx';
import { KIND_INFO, kindOf } from './kinds.ts';
import { WidgetLine } from './Widget.tsx';

/** The phase of a connector that needs a login (the core's `NEEDS_LOGIN`, D116). */
const NEEDS_LOGIN = 'needs login';

/** A connector's in and out cards (D60), each marked by its own icon. */
const SIDE_HELP = { in: 'its chats in', out: 'its messages out' } as const;

export interface PluginNodeData extends Record<string, unknown> {
  view: NodeView;
  live?: PluginControl | undefined;
  drift?: DriftCounts | undefined;
  /** A connector's connection, as its account runs (`GET /accounts`). */
  connection?: AccountControl['connection'];
  /** Whom a connector is logged in as, as its login says (`@ExampleBot`, D120). */
  as?: string | undefined;
  portTypes: Record<string, PortTypeInfo>;
  /** Disabled in the draft (D64). */
  disabled?: boolean;
  /** Its stop cleared in the draft, for the next Apply. */
  cleared?: boolean;
  /** The check's problems with the node itself, and with each of its ports by name. */
  problems?: string[];
  portProblems?: Record<string, string[]>;
  /** The check's warnings (D89) on the node, and on each of its ports by name: they refuse nothing. */
  warnings?: string[];
  portWarnings?: Record<string, string[]>;
  /** A line more about some of its ports, by name: where its commands are served (D109). */
  portNotes?: Record<string, string>;
  /** A connector's in or out card; none for a node of one card. */
  side?: CardSide;
  /** Its node is selected through its other card. */
  twinSelected?: boolean;
}

export type PluginNodeType = Node<PluginNodeData, 'plugin'>;

/** The height of a node's head and of each row of ports, for the layout. */
export const HEAD_HEIGHT = 110;
export const PORT_ROW = 22;
/** The line a widget takes in a node's head (D112). */
export const WIDGET_ROW = 20;

/** Where a node's ports start: below its head, and its widget's line if it declares one. */
const headOf = (view: NodeView): number =>
  HEAD_HEIGHT + (view.widget === undefined ? 0 : WIDGET_ROW);

/** A node's height, from its head and its ports. */
export const nodeHeight = (view: NodeView): number =>
  headOf(view) +
  PORT_ROW * Math.max(Object.keys(view.inputs).length, Object.keys(view.outputs).length);

function Port(props: {
  name: string;
  port: PortView;
  side: 'in' | 'out';
  index: number;
  /** Where the ports start: below the head. */
  head: number;
  info: PortTypeInfo | undefined;
  problems: string[] | undefined;
  warnings: string[] | undefined;
  note?: string | undefined;
}) {
  const { name, port, side, index, head, info, problems = [], warnings = [], note } = props;
  const top = head + PORT_ROW * index + PORT_ROW / 2;
  const title =
    `${name}: ${port.label}${port.optional ? ' (optional)' : ''}${port.help === undefined ? '' : ` — ${port.help}`}` +
    (note === undefined ? '' : `\n${note}`) +
    problems.map((p) => `\n✗ ${p}`).join('') +
    warnings.map((w) => `\n⚠ ${w}`).join('');
  const refused = problems.length > 0 ? ' refused' : warnings.length > 0 ? ' warned' : '';
  return (
    <>
      <Handle
        id={name}
        type={side === 'in' ? 'target' : 'source'}
        position={side === 'in' ? Position.Left : Position.Right}
        className={`port ${info?.shape ?? 'square'}${port.optional ? ' optional' : ''}${refused}`}
        style={{ top, background: info?.colour ?? 'gray' }}
        title={title}
        data-testid={`port ${side} ${name}`}
      />
      <span
        className={`port-name ${side}${refused}`}
        style={{ top: top - PORT_ROW / 2 }}
        title={title}
      >
        {name}
      </span>
    </>
  );
}

/** How a node's state is drawn (D64): its class, its badge, and why, if it says. */
export function stateOf(
  live: PluginControl | undefined,
  disabled: boolean,
  cleared = false
): { look: string; badge: string; why?: string } {
  if (disabled)
    return {
      look: 'disabled',
      badge: 'disabled',
      ...(live !== undefined && live.state !== 'disabled' ? { why: 'from the next Apply' } : {}),
    };
  if (live === undefined)
    return { look: '', badge: 'not running', why: 'added, or not applied yet' };
  if (live.state === 'stopped' && live.stop !== undefined)
    return cleared
      ? { look: 'stopped cleared', badge: 'stopped', why: 'its stop cleared at the next Apply' }
      : { look: 'stopped', badge: 'stopped', why: live.reason ?? live.stop.reason };
  if (live.state === 'inactive')
    return {
      look: 'inactive',
      badge: 'inactive',
      ...(live.reason === undefined ? {} : { why: live.reason }),
    };
  if (live.state === 'disabled')
    return { look: '', badge: 'enabled', why: 'disabled until the next Apply' };
  // Its plugin not in yet, or not loaded at all (D143): the package or module is named in why.
  if (live.state === 'loading')
    return { look: 'loading', badge: 'loading', why: 'its plugin is loading' };
  if (live.state === 'unloaded')
    return {
      look: 'failed',
      badge: 'failed to load',
      ...(live.reason === undefined ? {} : { why: live.reason }),
    };
  return {
    look: live.state === 'failed' ? 'failed' : '',
    badge: live.state,
    ...(live.reason === undefined ? {} : { why: live.reason }),
  };
}

export function PluginNode({ data, selected }: NodeProps<PluginNodeType>) {
  const {
    view,
    live,
    drift,
    connection,
    as,
    portTypes,
    problems = [],
    portProblems = {},
    warnings = [],
    portWarnings = {},
    portNotes = {},
    side,
  } = data;
  const state = stateOf(live, data.disabled === true, data.cleared === true);
  const greyed = state.look === 'disabled' || state.look === 'inactive';
  const title = cardTitle(view.id, side);
  const shown = selected || data.twinSelected === true;
  const inputs = Object.entries(view.inputs);
  const outputs = Object.entries(view.outputs);
  const kind = kindOf(view);
  // Only exceptions are badged: a running node, a connected account, a parser with nothing unread
  // of late (its total aside), none.
  const running = state.look === '' && state.badge === 'running';
  const drifting = drift !== undefined && (drift.tripped || drift.recent > 0);
  return (
    <div
      className={`plugin-node${kind === undefined ? '' : ` kind-${kind}`}${state.look === '' ? '' : ` state-${state.look.replace(' ', ' state-')}`}${shown ? ' selected' : ''}${problems.length > 0 ? ' refused' : warnings.length > 0 ? ' warned' : ''}${side === undefined ? '' : ` card-${side}`}`}
      style={{ height: nodeHeight(view) }}
      aria-label={`node ${title}`}
      aria-disabled={greyed}
    >
      <div className="head">
        <div className="title-line">
          {kind === undefined ? null : (
            <span className="kind-chip" title={`${KIND_INFO[kind].label}: ${KIND_INFO[kind].help}`}>
              <Icon name={kind} label={KIND_INFO[kind].label} />
            </span>
          )}
          <strong className="title">{title}</strong>
          {side === undefined ? null : (
            <span className="side" title={SIDE_HELP[side]}>
              <Icon name={side} label={SIDE_HELP[side]} />
            </span>
          )}
          {view.plugin === view.id ? null : <span className="plugin">{view.plugin}</span>}
          {view.model === true ? (
            <span
              className="model-cost"
              title="A model: each call costs money. Watch its state, and its last 24 hours."
            >
              <Icon name="model" label="a model: it spends money" />
            </span>
          ) : null}
        </div>
        <div className="badges">
          {running ? (
            <span className="visually-hidden">{state.badge}</span>
          ) : (
            <span
              className={`badge ${state.badge.replaceAll(' ', '-')}`}
              {...(state.why === undefined ? {} : { title: state.why })}
            >
              {state.look === 'stopped' ? <Icon name="stopped" label="a stop" /> : null}
              {state.badge}
            </span>
          )}
          {drift === undefined ? null : drifting ? (
            <span className={`badge ${drift.tripped ? 'failed' : 'drift'}`} title="drift (P5)">
              drift {drift.recent}/{drift.unread}
            </span>
          ) : null}
          {connection === undefined ? null : connection.state === 'connected' &&
            connection.phase !== NEEDS_LOGIN ? (
            <span className="visually-hidden">connected</span>
          ) : (
            <span
              className={`badge ${connection.phase === NEEDS_LOGIN ? 'needs-login' : connection.state}`}
              title={`its connection: ${connection.phase}${connection.detail === undefined ? '' : `: ${connection.detail}`}`}
            >
              {/* A connector that needs a login says so on its card (D116): log in from its panel. */}
              {connection.phase === NEEDS_LOGIN ? NEEDS_LOGIN : connection.state}
            </span>
          )}
          {as === undefined ? null : (
            <span className="as" title={`logged in as ${as}`}>
              {as}
            </span>
          )}
        </div>
        {state.why === undefined || state.badge === 'not running' ? (
          live?.summary === undefined ? null : (
            <div className="state-summary" title={live.summary}>
              {live.summary}
            </div>
          )
        ) : (
          <div className="state-why" title={state.why}>
            {state.why}
          </div>
        )}
        {view.widget === undefined ||
        live?.state !== 'running' ||
        live.widget === undefined ? null : (
          <WidgetLine widget={view.widget} reads={view.interface.reads} value={live.widget} />
        )}
        {problems.length > 0 ? (
          <div className="error" title={problems.join('\n')}>
            <Icon name="refused" /> {problems[0]}
          </div>
        ) : warnings.length > 0 ? (
          <div className="warning" title={warnings.join('\n')}>
            <Icon name="warning" /> {warnings[0]}
          </div>
        ) : null}
      </div>
      {inputs.map(([name, port], i) => (
        <Port
          key={name}
          name={name}
          port={port}
          side="in"
          index={i}
          head={headOf(view)}
          info={portTypes[port.type]}
          problems={portProblems[name]}
          warnings={portWarnings[name]}
          note={portNotes[name]}
        />
      ))}
      {outputs.map(([name, port], i) => (
        <Port
          key={name}
          name={name}
          port={port}
          side="out"
          index={i}
          head={headOf(view)}
          info={portTypes[port.type]}
          problems={portProblems[name]}
          warnings={portWarnings[name]}
        />
      ))}
    </div>
  );
}
