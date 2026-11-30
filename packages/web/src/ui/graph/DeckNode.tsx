/**
 * A subgraph collapsed into one card, a deck (docs/design/graph-editor.md §8, bot-os.md D181; `deck.ts`
 * chooses what it holds): drawn in the subgraph's colour with an offset card behind it, its header (its
 * name, its size, the worst it holds as a corner badge, Open to drill into it, Expand to draw its
 * nodes on the map again), its health bar and its line, its boundary ports (the edges that cross
 * it, one disc per port type and colour, with how many, inputs left and outputs right, so that chats
 * still flow left to right through it), its systems, and three lists: what needs the owner, what
 * comes next, its nodes' quick actions, each row with the action its node's own card offers, three
 * rows then "+n more". Zoomed out (§7), it is a tile: its icon, its name and size, its health bar,
 * its badge. Its buttons are carried out by the page, through `CardActionsContext`.
 *
 * A stub (`StubNode`) ends an edge that leaves a subgraph drilled into, at the frame's edge, labelled
 * with the card at its other end.
 */
import type { Node, NodeProps } from '@xyflow/react';
import { Handle, Position, useStore } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useContext } from 'react';
import { CardActionsContext } from './card-actions.ts';
import type { Deck, DeckRow } from './deck.ts';
import { DECK_HEAD, DECK_HEALTH, DECK_PORT_ROW, DECK_ROWS, healthLine } from './deck.ts';
import { Icon, isIconName } from './Icon.tsx';
import { ActButton } from './PluginNode.tsx';
import type { PortTone } from './ports.ts';
import { toneColour } from './ports.ts';
import { countdown } from './readout.ts';
import { useNow } from './Widget.tsx';
import { tierOf } from './zoom.ts';

export interface DeckNodeData extends Record<string, unknown> {
  deck: Deck;
  /** The subgraph's colour, `r g b`. */
  colour: string;
  height: number;
}

export type DeckNodeType = Node<DeckNodeData, 'deck'>;

const BADGE_ICON = { bad: 'stopped', warn: 'warning', grey: 'power', draft: 'clock' } as const;
const BADGE_WORD = {
  bad: 'something is stopped or refused',
  warn: 'something needs you',
  grey: 'all off',
  draft: 'changes pending',
} as const;

/** The health bar: a segment per state, sized by its count. */
function HealthBar({ deck }: { deck: Deck }) {
  const h = deck.health;
  const total = Math.max(1, deck.count);
  const parts = (
    [
      ['running', h.running],
      ['needs', h.needs],
      ['stopped', h.stopped],
      ['pending', h.pending],
      ['off', h.off],
    ] as const
  ).filter(([, n]) => n > 0);
  return (
    <div className="health-bar" aria-hidden="true">
      {parts.map(([k, n]) => (
        <span key={k} className={k} style={{ flexGrow: n / total }} />
      ))}
    </div>
  );
}

/** A list's row: the node's emblem, its name and why, and its card's action. */
function Row({ row, now }: { row: DeckRow; now: number }) {
  const icon = row.icon !== undefined && isIconName(row.icon) ? row.icon : undefined;
  return (
    <li className={`deck-row ${row.kind} tone-${row.tone}`}>
      <span className="mini" aria-hidden="true">
        {icon === undefined ? null : <Icon name={icon} duo={0.3} />}
      </span>
      <span className="who">
        <strong>{row.node}</strong>
        <span className="why" title={row.why}>
          {row.at === undefined ? row.why : `in ${countdown(row.at, now)}`}
        </span>
      </span>
      {row.button === undefined ? null : <ActButton node={row.node} button={row.button} />}
    </li>
  );
}

/** A list: its heading, three rows, then "+n more", which drills into the subgraph. */
function List(props: { title: string; rows: readonly DeckRow[]; name: string; now: number }) {
  const actions = useContext(CardActionsContext);
  const { rows } = props;
  if (rows.length === 0) return null;
  return (
    <section className="deck-list" aria-label={props.title}>
      <h4>
        {props.title}
        {rows.length > DECK_ROWS ? (
          <button
            type="button"
            className="link more-rows"
            onClick={() => actions.subgraph(props.name, 'drill')}
          >
            +{rows.length - DECK_ROWS} more
          </button>
        ) : null}
      </h4>
      <ul>
        {rows.slice(0, DECK_ROWS).map((r) => (
          <Row key={`${r.node} ${r.button?.label ?? r.why}`} row={r} now={props.now} />
        ))}
      </ul>
    </section>
  );
}

/** A boundary port: a disc on the deck's edge, with how many edges it stands for. */
function BoundaryPort(props: {
  id: string;
  side: 'in' | 'out';
  tone: PortTone;
  type: string;
  count: number;
  row: number;
}) {
  const { id, side, tone, type, count, row } = props;
  return (
    <Handle
      id={id}
      type={side === 'in' ? 'target' : 'source'}
      position={side === 'in' ? Position.Left : Position.Right}
      className={`port tone-${tone}`}
      style={
        {
          top: DECK_HEAD + DECK_HEALTH + DECK_PORT_ROW * row + DECK_PORT_ROW / 2,
          '--port': toneColour(tone),
        } as CSSProperties
      }
      isConnectable={false}
      aria-label={`${count} ${type} ${side === 'in' ? 'in' : 'out'}`}
    >
      {tone === 'events' ? <Icon name="p-events" duo={1} stroke={2.6} /> : null}
    </Handle>
  );
}

export function DeckNode({ data }: NodeProps<DeckNodeType>) {
  const { deck, colour, height } = data;
  const actions = useContext(CardActionsContext);
  const tier = useStore((s) => tierOf(s.transform[2]));
  const now = useNow(deck.next.length > 0);
  const ins = deck.ports.filter((p) => p.side === 'in');
  const outs = deck.ports.filter((p) => p.side === 'out');
  const size = `${deck.count} node${deck.count === 1 ? '' : 's'}${deck.systems.length > 0 ? ` · ${deck.systems.length} systems` : ''}`;
  const badge =
    deck.worst === undefined ? null : (
      <span className={`corner tone-${deck.worst}`} role="img" aria-label={BADGE_WORD[deck.worst]}>
        <Icon name={BADGE_ICON[deck.worst]} stroke={2.4} />
      </span>
    );
  const ports = (
    <>
      {ins.map((p, i) => (
        <BoundaryPort key={p.id} {...p} row={i} />
      ))}
      {outs.map((p, i) => (
        <BoundaryPort key={p.id} {...p} row={i} />
      ))}
    </>
  );
  const style = { '--subgraph': colour, height } as CSSProperties;
  if (tier !== 'full')
    return (
      <div
        className={`deck tile tier-${tier}`}
        style={style}
        role="group"
        aria-label={`subgraph ${deck.name}, collapsed: ${size}`}
      >
        <div className="emblem" aria-hidden="true">
          <Icon name="layers" duo={0.3} stroke={1.8} />
        </div>
        {tier === 'compact' ? (
          <div className="footer">
            <strong className="title">{deck.name}</strong>
            <span className="size">{deck.count} nodes</span>
            <HealthBar deck={deck} />
          </div>
        ) : null}
        {badge}
        {ports}
      </div>
    );
  return (
    <div
      className="deck"
      style={style}
      role="group"
      aria-label={`subgraph ${deck.name}, collapsed: ${size}`}
    >
      <div className="deck-head">
        <span className="art" aria-hidden="true">
          <Icon name="layers" duo={0.25} stroke={1.6} />
        </span>
        <span className="names">
          <strong className="title">{deck.name}</strong>
          <span className="size">{size}</span>
        </span>
        <button
          type="button"
          className="deck-btn nodrag"
          title={`Draw ${deck.name}'s nodes on the map`}
          aria-label={`Expand ${deck.name}`}
          onClick={() => actions.subgraph(deck.name, 'expand')}
        >
          <Icon name="chev-d" stroke={2.4} />
        </button>
        <button
          type="button"
          className="deck-btn nodrag"
          title={`Open ${deck.name}: its nodes alone, fitted to the screen`}
          aria-label={`Open ${deck.name}`}
          onClick={() => actions.subgraph(deck.name, 'drill')}
        >
          <Icon name="expand" stroke={2.4} />
        </button>
      </div>
      {badge}
      <div className="deck-health">
        <HealthBar deck={deck} />
        <div className="line">{healthLine(deck.health)}</div>
      </div>
      <div className="deck-ports" aria-hidden="true">
        {Array.from({ length: Math.max(ins.length, outs.length, 1) }, (_, i) => (
          <div key={i} className="deck-port-row">
            <span>{ins[i] === undefined ? '' : `×${ins[i].count}`}</span>
            <span>{outs[i] === undefined ? '' : `×${outs[i].count}`}</span>
          </div>
        ))}
      </div>
      <div className="deck-body nodrag">
        {deck.systems.length === 0 ? null : (
          <section className="deck-list" aria-label="Systems">
            <h4>Systems</h4>
            <ul className="chips">
              {deck.systems.map((s) => (
                <li key={s.name} className={s.needs ? 'needs' : ''} title={s.nodes.join(', ')}>
                  <Icon name="layers" stroke={2.2} />
                  {s.name}
                  {s.needs ? <span className="dot" aria-label="needs you" role="img" /> : null}
                </li>
              ))}
            </ul>
          </section>
        )}
        <List title="Needs you" rows={deck.needs} name={deck.name} now={now} />
        <List title="Up next" rows={deck.next} name={deck.name} now={now} />
        <List title="Actions" rows={deck.actions} name={deck.name} now={now} />
      </div>
      {ports}
    </div>
  );
}

export interface StubNodeData extends Record<string, unknown> {
  /** `from tg · in`, `to tg · out`. */
  label: string;
  side: 'in' | 'out';
  tone: PortTone;
}

export type StubNodeType = Node<StubNodeData, 'stub'>;

/**
 * An edge's end outside a subgraph drilled into (§8): a dashed label at the frame's edge, its edge
 * leaving from it (`from`) on the left, or reaching it (`to`) on the right.
 */
export function StubNode({ data }: NodeProps<StubNodeType>) {
  return (
    <div
      className={`stub ${data.side}`}
      style={{ '--port': toneColour(data.tone) } as CSSProperties}
    >
      <span className="stub-label" title={data.label}>
        {data.label}
      </span>
      <Handle
        id="stub"
        type={data.side === 'in' ? 'source' : 'target'}
        position={data.side === 'in' ? Position.Right : Position.Left}
        className="stub-port"
        isConnectable={false}
      />
    </div>
  );
}
