/**
 * One node of the graph editor, drawn as docs/design/graph-editor.md §3–§4 says (bot-os.md D181): a
 * card in its kind's colour family (`kinds.ts`, the `--k-*` tokens of styles.css), a fixed height
 * that its ports alone set, so that the map never moves as nodes start and stop (`nodeHeight`):
 *
 * - **its band:** its kind's icon (or its plugin's own), its id (and its side, for a connector's in
 *   and out cards, D60, with their icon), its plugin, the model's coin (D117), and a pill for an
 *   exception only (D180): a running node, a connected account, carry none, said to a screen reader;
 * - **its stage:** a screen with one readout (`readout.ts`), from its widget while it runs (D112),
 *   else its summary (D72), else whom a connector is logged in as (D120); when the node has an
 *   exception, why, in its place; the check's problem (D89) on its last line. Beside it, its icon as
 *   art;
 * - **its ports,** inputs on the left and outputs on the right, a row each, each a disc (§6,
 *   `ports.ts`): an output in its node's colour, an input in the colour of the kind it needs, events
 *   orange, an optional input hollow while no edge binds it, its name in a tooltip; an edge is dragged from an output to an
 *   input;
 * - **its tray,** its actions (§3, §5, `tray.ts`): up to two buttons for what the owner does to it
 *   most (its state's own, a view's Open, its plugin's quick actions), More (its panel), and its
 *   enabled switch, a change of the draft, dashed until Apply. They are carried out by the page,
 *   through `CardActionsContext`.
 *
 * Zoomed out (§7, `zoom.ts`), it draws less, at its size: under 0.6, compact (its band's colour,
 * its icon large and white, its name on a footer, a live number as a chip, an exception as a corner
 * badge); under 0.35, its icon alone, the badge kept. Its ports and rings stay at every tier.
 *
 * Its state (D64) is drawn over its kind: grey for one disabled or inactive (a node it needs is
 * down), red for one stopped or failed (its plugin not loaded, D143); a change the next Apply makes
 * (disabled, a stop cleared, added) a dashed ring and a tab that names it. The check's refusal and
 * warning ring it too, in their colours, the refusal's tab saying it blocks Apply; selected, a solid
 * ring, which wins. A connector's cards show its account's connection (D111) when it is not
 * connected, a parser its drift (P5) while it is recent, a node its files as they near their limit
 * (D201): amber from 85 %, red from 95 %, with what they take (`241 / 256 MB`), on its pill and its
 * screen's last line, unless the check has something to say there.
 */
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position, useStore } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useContext, useId } from 'react';
import type {
  AccountControl,
  DriftCounts,
  NodeView,
  PluginControl,
  PortView,
} from '#src/ui/api.ts';
import { CardActionsContext } from './card-actions.ts';
import type { CardSide } from './cards.ts';
import { cardTitle } from './cards.ts';
import { filesAlert } from './Files.tsx';
import { Icon } from './Icon.tsx';
import { iconOf, KIND_INFO, kindOf } from './kinds.ts';
import type { PortTone } from './ports.ts';
import { inputNeed, inputTone, outputTone, toneColour } from './ports.ts';
import type { Readout, Tone } from './readout.ts';
import { cardState, widgetReadout } from './readout.ts';
import type { Tray, TrayButton } from './tray.ts';
import { trayOf } from './tray.ts';
import { useNow } from './Widget.tsx';
import { badgeOf, chipOf, tierOf } from './zoom.ts';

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
  /**
   * The colour of each of its inputs, by name: the kind each needs (`ports.ts`), an interface
   * input's from the plugin it names, which the editor knows from the plugins offered.
   */
  inputTones?: Record<string, PortTone>;
  /** Disabled in the draft (D64). */
  disabled?: boolean;
  /** Disabled in the saved graph; undefined, a node new in the draft: its switch pending or not. */
  savedDisabled?: boolean | undefined;
  /** Its stop cleared in the draft, for the next Apply. */
  cleared?: boolean;
  /** The check's problems with the node itself, and with each of its ports by name. */
  problems?: string[];
  portProblems?: Record<string, string[]>;
  /** The check's warnings (D89) on the node, and on each of its ports by name: they refuse nothing. */
  warnings?: string[];
  portWarnings?: Record<string, string[]>;
  /** Its inputs an edge binds, by name: an optional input is hollow only while unbound. */
  bound?: string[];
  /** Its ports that would take the edge being dragged (`in:<port>`, `out:<port>`): drawn larger. */
  candidates?: string[];
  /** A line more about some of its ports, by name: where its commands are served (D109). */
  portNotes?: Record<string, string>;
  /** A connector's in or out card; none for a node of one card. */
  side?: CardSide;
  /** Its node is selected through its other card. */
  twinSelected?: boolean;
  /** Pinned to its column by the owner (D196). */
  pinned?: boolean;
}

export type PluginNodeType = Node<PluginNodeData, 'plugin'>;

/** A card's head (its band, 32, and its stage, 72), each row of ports, and its tray of actions. */
export const HEAD_HEIGHT = 104;
export const PORT_ROW = 22;
export const TRAY_HEIGHT = 44;

/** A card's height, from its ports alone: the same in every state, whatever its widget (D181). */
export const nodeHeight = (view: Pick<NodeView, 'inputs' | 'outputs'>): number =>
  HEAD_HEIGHT +
  PORT_ROW * Math.max(Object.keys(view.inputs).length, Object.keys(view.outputs).length, 1) +
  TRAY_HEIGHT;

/**
 * A port (§6): a disc on the card's edge, in its tone's colour, an events port orange with a bolt,
 * an optional input hollow while no edge binds it, the check's mark a ring around it. Its name and what it takes show in a
 * tooltip on hover and on focus, and are its accessible name; the rest (its type, its help, where its
 * commands are served, the check's lines) under it.
 */
function Port(props: {
  name: string;
  port: PortView;
  side: 'in' | 'out';
  index: number;
  tone: PortTone;
  problems: string[] | undefined;
  warnings: string[] | undefined;
  note?: string | undefined;
  /** An edge binds it. */
  bound?: boolean;
  /** It would take the edge being dragged. */
  candidate?: boolean;
}) {
  const { name, port, side, index, tone, problems = [], warnings = [], note } = props;
  const tip = useId();
  const top = HEAD_HEIGHT + PORT_ROW * index + PORT_ROW / 2;
  const optional = side === 'in' && port.optional;
  const need = side === 'in' ? inputNeed(tone, (k) => KIND_INFO[k].label) : port.label;
  // Hollow only while unbound: wired, an optional input is drawn as any other (its tooltip still
  // says it is optional).
  const hollow = optional && props.bound !== true;
  const more = [
    ...(side === 'in' ? [`${port.label}${optional ? ', optional' : ''}`] : []),
    ...(port.help === undefined ? [] : [port.help]),
    ...(note === undefined ? [] : [note]),
    ...problems.map((p) => `refused: ${p}`),
    ...warnings.map((w) => `warning: ${w}`),
  ];
  const mark = problems.length > 0 ? ' refused' : warnings.length > 0 ? ' warned' : '';
  const candidate = props.candidate === true ? ' candidate' : '';
  return (
    <Handle
      id={name}
      type={side === 'in' ? 'target' : 'source'}
      position={side === 'in' ? Position.Left : Position.Right}
      className={`port tone-${tone}${hollow ? ' optional' : ''}${mark}${candidate}`}
      style={{ top, '--port': toneColour(tone) } as CSSProperties}
      tabIndex={0}
      aria-label={`${name}: ${need}`}
      aria-describedby={tip}
      data-testid={`port ${side} ${name}`}
    >
      {tone === 'events' ? <Icon name="p-events" duo={1} stroke={2.6} /> : null}
      <span className={`port-tip ${side}`} role="tooltip" id={tip}>
        <span className="first">
          <strong>{name}</strong> · {need}
        </span>
        {more.map((m) => (
          <span key={m} className="more">
            {m}
          </span>
        ))}
      </span>
    </Handle>
  );
}

/**
 * A button of a card's tray, or of a deck's row (`DeckNode.tsx`): in its style, carried out by the
 * page (`CardActionsContext`); a view's Open, a link to its page in a new tab.
 */
export function ActButton({ node, button: b }: { node: string; button: TrayButton }) {
  const actions = useContext(CardActionsContext);
  return 'href' in b.do ? (
    <a
      className={`act ${b.style}`}
      href={b.do.href}
      target="_blank"
      rel="noreferrer"
      {...(b.title === undefined ? {} : { title: b.title })}
    >
      <Icon name={b.icon} duo={0.3} stroke={2.25} />
      {b.label}
    </a>
  ) : (
    <button
      type="button"
      className={`act ${b.style}`}
      disabled={b.style === 'off'}
      {...(b.title === undefined ? {} : { title: b.title })}
      onClick={() => actions.run(node, b.do, b.label)}
    >
      <Icon name={b.icon} duo={0.3} stroke={2.25} />
      {b.label}
      {b.style === 'draft' ? <span className="on-apply">on Apply</span> : null}
    </button>
  );
}

/**
 * The tray (§3, §5): its buttons, each in its style (a solid one calls the instance now, a dashed one
 * changes the draft), More, which opens its panel, and its enabled switch. A click on them is theirs,
 * not the card's: it neither drags nor selects it.
 */
function TrayBar(props: { node: string; title: string; tray: Tray }) {
  const { node, title, tray } = props;
  const actions = useContext(CardActionsContext);
  return (
    <div
      className="tray nodrag nopan"
      role="group"
      aria-label={`actions of ${title}`}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {tray.buttons.map((b) => (
        <ActButton key={b.label} node={node} button={b} />
      ))}
      <button
        type="button"
        className="act ghost more"
        aria-label={`More: ${title}'s panel`}
        title="More: its panel"
        onClick={() => actions.run(node, { open: true }, 'More')}
      >
        <Icon name="more" stroke={2.6} />
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={tray.enabled}
        aria-label={`${title} enabled${tray.pending ? ', on Apply' : ''}`}
        title={`${tray.enabled ? 'Enabled' : 'Disabled'}${tray.pending ? ' on Apply' : ''}: a change of the draft`}
        className={`switch${tray.enabled ? ' on' : ''}${tray.pending ? ' pending' : ''}`}
        onClick={() =>
          actions.run(node, { enable: !tray.enabled }, tray.enabled ? 'Disable' : 'Enable')
        }
      >
        <span className="knob" />
      </button>
    </div>
  );
}

/** A pill on the band: an exception, in its tone. */
interface Pill {
  text: string;
  tone: Tone;
  icon?: 'power' | 'link' | 'stopped' | 'refused' | 'spin' | 'login' | 'warning' | undefined;
  /** More, on hover. */
  title?: string | undefined;
}

/** How many characters of words fit the screen's value at its size; past it, two smaller lines. */
const LONG = 16;

/** The screen: one readout, or why the node is not running as it should, and the check's line. */
function Screen(props: {
  readout: Readout | undefined;
  loading: boolean;
  problem: { text: string; all: string[]; tone: 'error' | 'warning' } | undefined;
}) {
  const { readout: r, loading, problem } = props;
  if (loading)
    return (
      <div className="screen loading" role="group" aria-label="its screen">
        <span className="skeleton" />
        <span className="skeleton wide" />
        <span className="skeleton" />
      </div>
    );
  const value = r?.value;
  return (
    <div
      role="group"
      aria-label="its screen"
      className={`screen${r?.bar === undefined ? '' : ' with-bar'}${problem !== undefined || r?.line !== undefined ? ' with-line' : ''}`}
    >
      {r?.caption === undefined ? null : <div className="caption">{r.caption}</div>}
      {value === undefined ? null : (
        <div
          className={`value ${r?.as ?? 'text'}${(r?.as ?? 'text') === 'text' && value.length > LONG ? ' long' : ''}`}
          title={value}
        >
          {value}
        </div>
      )}
      {problem !== undefined ? (
        <div className={problem.tone} title={problem.all.join('\n')}>
          <Icon name={problem.tone === 'error' ? 'refused' : 'warning'} /> {problem.text}
        </div>
      ) : r?.line === undefined ? null : (
        <div className="line" title={r.line}>
          {r.line}
        </div>
      )}
      {r?.bar === undefined ? null : (
        <div className="bar" aria-hidden="true">
          <span style={{ width: `${Math.round(r.bar * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * A node pinned to its column (D196): a pushpin at its card's top middle, standing out of it, as
 * one in a board.
 */
export function PinBadge() {
  return (
    <span
      className="pin-badge"
      title="Pinned to its column: drag it past the outer columns to unpin it"
    >
      <Icon name="pin" label="pinned to its column" duo={0.35} stroke={2.2} />
    </span>
  );
}

export function PluginNode({ data, selected }: NodeProps<PluginNodeType>) {
  const {
    view,
    live,
    drift,
    connection,
    as,
    inputTones = {},
    problems = [],
    portProblems = {},
    warnings = [],
    portWarnings = {},
    portNotes = {},
    bound = [],
    candidates = [],
    side,
  } = data;
  const state = cardState(live, data.disabled === true, data.cleared === true);
  const title = cardTitle(view.id, side);
  const shown = selected || data.twinSelected === true;
  const inputs = Object.entries(view.inputs);
  const outputs = Object.entries(view.outputs);
  const kind = kindOf(view);
  // Its status's own while it runs (D249), else its plugin's, else its kind's.
  const icon = iconOf(view, live?.state === 'running' ? live.status : undefined);
  const widget = view.widget;
  const now = useNow(widget?.show === 'until' && live?.state === 'running');
  // Its tier, from the map's zoom: it is drawn again only when its tier changes.
  const tier = useStore((s) => tierOf(s.transform[2]));
  const login = connection?.phase === NEEDS_LOGIN;
  const drifting = drift !== undefined && (drift.tripped || drift.recent > 0);
  // Its files near their limit (D201), as its control says.
  const full = filesAlert(live?.files);
  // One pill, for the first exception: its state's, then its account's, then its drift.
  const pill: Pill | undefined =
    state.pill ??
    (login
      ? { text: 'Needs login', tone: 'warn', icon: 'login', title: 'log in from its panel' }
      : connection !== undefined && connection.state !== 'connected'
        ? {
            text: connection.state,
            tone: connection.state === 'closed' ? 'warn' : 'neutral',
            title: `its connection: ${connection.phase}${connection.detail === undefined ? '' : `: ${connection.detail}`}`,
          }
        : drifting
          ? {
              text: `drift ${drift.recent}/${drift.unread}`,
              tone: drift.tripped ? 'bad' : 'warn',
              title: 'drift (P5): messages its parser could not read, of late and unread',
            }
          : full !== undefined
            ? {
                text: full.text,
                tone: full.tone === 'error' ? 'bad' : 'warn',
                icon: full.tone === 'error' ? 'refused' : 'warning',
                title: full.title,
              }
            : undefined);
  const readout: Readout | undefined =
    state.screen ??
    (login
      ? {
          caption: 'Account',
          value: 'Not signed in',
          as: 'text',
          line: connection.detail ?? 'log in from its panel',
        }
      : widget !== undefined && live?.state === 'running' && live.widget !== undefined
        ? widgetReadout(widget, view.interface.reads, live.widget, now)
        : live?.summary !== undefined
          ? { value: live.summary, as: 'text' }
          : as !== undefined
            ? { caption: 'Logged in as', value: as, as: 'text' }
            : undefined);
  const problem =
    problems.length > 0
      ? { text: problems[0] ?? '', all: problems, tone: 'error' as const }
      : warnings.length > 0
        ? { text: warnings[0] ?? '', all: warnings, tone: 'warning' as const }
        : full !== undefined
          ? { text: `files ${full.text}`, all: [full.title], tone: full.tone }
          : undefined;
  // One ring at a time: selected, then the check's refusal, its warning, then the draft's change.
  const ring = shown
    ? 'selected'
    : problems.length > 0
      ? 'refused'
      : warnings.length > 0
        ? 'warned'
        : state.tab !== undefined
          ? 'draft'
          : undefined;
  const tab =
    problems.length > 0
      ? { text: 'Blocks Apply', tone: 'bad' as const }
      : state.tab === undefined
        ? undefined
        : { text: state.tab, tone: 'draft' as const };
  const classes = [
    'plugin-node',
    kind === undefined ? 'kind-none' : `kind-${kind}`,
    `look-${state.look}`,
    `state-${state.name}`,
    state.cleared === true ? 'state-cleared' : '',
    state.added === true ? 'added' : '',
    ring === undefined ? '' : ring,
    side === undefined ? '' : `card-${side}`,
  ].filter((c) => c !== '');
  const lead = state.lead ?? icon;
  const ports = (
    <>
      {inputs.map(([name, port], i) => (
        <Port
          key={name}
          name={name}
          port={port}
          side="in"
          index={i}
          tone={inputTones[name] ?? inputTone(port, () => undefined)}
          problems={portProblems[name]}
          warnings={portWarnings[name]}
          note={portNotes[name]}
          bound={bound.includes(name)}
          candidate={candidates.includes(`in:${name}`)}
        />
      ))}
      {outputs.map(([name, port], i) => (
        <Port
          key={name}
          name={name}
          port={port}
          side="out"
          index={i}
          tone={outputTone(port, kind, state.look === 'grey')}
          problems={portProblems[name]}
          warnings={portWarnings[name]}
          candidate={candidates.includes(`out:${name}`)}
        />
      ))}
    </>
  );
  if (tier !== 'full') {
    const badge = badgeOf({
      state,
      refused: problems.length > 0,
      warned: warnings.length > 0,
      login,
      files: full?.tone,
    });
    const chip = tier === 'compact' ? chipOf(readout) : undefined;
    return (
      <div
        className={[...classes, `tier-${tier}`, chip === undefined ? '' : 'with-chip']
          .filter((c) => c !== '')
          .join(' ')}
        style={{ height: nodeHeight(view) }}
        aria-label={`node ${title}`}
        aria-disabled={state.look === 'grey'}
      >
        {data.pinned === true ? <PinBadge /> : null}
        {lead === undefined ? null : (
          <div className="emblem" aria-hidden="true">
            <Icon name={lead} duo={0.3} stroke={1.8} />
          </div>
        )}
        {chip === undefined ? null : (
          <span
            className="chip"
            {...(readout?.caption === undefined ? {} : { title: readout.caption })}
          >
            {chip}
          </span>
        )}
        {tier === 'compact' ? (
          <div className="footer">
            <strong className="title">{title}</strong>
          </div>
        ) : null}
        <span className="visually-hidden">
          {kind === undefined ? '' : `${KIND_INFO[kind].label}, `}
          {badge?.word ?? state.word}
        </span>
        {badge === undefined ? null : (
          <span className={`corner tone-${badge.tone}`} aria-hidden="true">
            <Icon name={badge.icon} stroke={2.4} />
          </span>
        )}
        {ports}
      </div>
    );
  }
  return (
    <div
      className={classes.join(' ')}
      style={{ height: nodeHeight(view) }}
      aria-label={`node ${title}`}
      aria-disabled={state.look === 'grey'}
    >
      {data.pinned === true ? <PinBadge /> : null}
      {icon === undefined ? null : (
        <div className="art" aria-hidden="true">
          <Icon name={icon} duo={0.2} stroke={1.6} />
        </div>
      )}
      <div className="band">
        {lead === undefined ? null : <Icon name={lead} duo={0.3} stroke={2.25} />}
        <strong className="title">{title}</strong>
        {kind === undefined ? null : (
          <span className="visually-hidden">{KIND_INFO[kind].label}</span>
        )}
        {/* Always there, empty for a node named after its plugin: it pushes the rest right. */}
        <span className="plugin">{view.plugin === view.id ? '' : view.plugin}</span>
        {side === undefined ? null : (
          <span className="side" title={SIDE_HELP[side]}>
            <Icon name={side} label={SIDE_HELP[side]} stroke={2.25} />
          </span>
        )}
        {view.model === true ? (
          <span
            className="model-cost"
            title="A model: each call costs money. Watch its state, and its last 24 hours."
          >
            <Icon name="model" label="a model: it spends money" stroke={2.25} />
          </span>
        ) : null}
        {pill === undefined ? (
          <span className="visually-hidden">
            {state.word}
            {connection?.state === 'connected' ? ', connected' : ''}
          </span>
        ) : (
          <span
            className={`pill tone-${pill.tone}`}
            {...(pill.title === undefined ? {} : { title: pill.title })}
          >
            {pill.icon === undefined ? null : <Icon name={pill.icon} stroke={2.4} />}
            {pill.text}
          </span>
        )}
      </div>
      <Screen readout={readout} loading={state.loading === true} problem={problem} />
      {ports}
      <TrayBar
        node={view.id}
        title={title}
        tray={trayOf({
          view,
          state,
          live,
          login,
          disabled: data.disabled === true,
          savedDisabled: data.savedDisabled,
        })}
      />
      {tab === undefined ? null : (
        <span className={`tab tone-${tab.tone}`}>
          <Icon name={tab.tone === 'bad' ? 'refused' : 'clock'} stroke={2.4} />
          {tab.text}
        </span>
      )}
    </div>
  );
}
