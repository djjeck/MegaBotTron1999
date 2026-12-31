/**
 * A node added to the draft (D55, bot-os-api.md §2.2; #97): its plugin drawn as in the list, its
 * tile and kind, then its id, and the instance whose kept state it runs on, one of two:
 *
 * - **fresh**: a new instance, by default named as the node, made at its first start;
 * - **existing**: an instance of the same plugin kept already (`GET /instances`), with whether a
 *   node uses it and when one last did.
 *
 * Add is the panel's live button (graph-editor.md §5); Cancel goes back to the list, and the ✕
 * closes the panel.
 */
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { AvailablePlugin, InstanceInfo } from '#src/ui/api.ts';
import { CloseButton } from '#src/ui/CloseButton.tsx';
import { freeId, idProblem, NODE_ID } from './draft.ts';
import { Icon } from './Icon.tsx';
import { kindOf } from './kinds.ts';
import { kindLabel, PluginTile } from './Palette.tsx';

const when = (t: number | undefined): string =>
  t === undefined ? 'never' : new Date(t).toISOString().slice(0, 16).replace('T', ' ');

export interface NewNode {
  id: string;
  plugin: string;
  /** The instance; the node's id when the same. */
  instance: string;
}

export function AddNode(props: {
  plugin: AvailablePlugin;
  /** The draft's node ids, and the instances its nodes name. */
  nodes: ReadonlySet<string>;
  usedInstances: ReadonlySet<string>;
  instances: readonly InstanceInfo[];
  add: (node: NewNode) => void;
  /** Back to the list of plugins. */
  cancel: () => void;
  close: () => void;
}) {
  const { plugin } = props;
  const [id, setId] = useState(() => freeId(plugin.id, props.nodes));
  const [kind, setKind] = useState<'fresh' | 'existing'>('fresh');
  const [fresh, setFresh] = useState<string>();
  const ofPlugin = props.instances.filter((i) => i.plugin === plugin.id);
  const free = ofPlugin.filter((i) => !props.usedInstances.has(i.id));
  const [existing, setExisting] = useState(free[0]?.id ?? '');
  const instance = kind === 'fresh' ? (fresh ?? id) : existing;

  const kept = new Map(props.instances.map((i) => [i.id, i]));
  const other = kept.get(instance);
  // A fresh one named as an instance this plugin kept (a node removed, added again by its name):
  // the node takes it up, as an existing one, in place of its old version (D187).
  const replaces =
    kind === 'fresh' && other?.plugin === plugin.id && !props.usedInstances.has(instance);
  const problem = ((): string | undefined => {
    const bad = idProblem(id, props.nodes);
    if (bad !== undefined) return `node id: ${bad}`;
    if (kind === 'existing' && instance === '') return 'no instance of this plugin to take up';
    if (!NODE_ID.test(instance)) return 'instance: lower-case words and dashes';
    if (props.usedInstances.has(instance)) return `another node runs on the instance ${instance}`;
    if (kind === 'fresh' && other !== undefined && !replaces)
      return `an instance ${instance} is kept already, of ${other.plugin ?? 'no plugin'}: name another`;
    return undefined;
  })();

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (problem !== undefined) return;
    props.add({ id, plugin: plugin.id, instance });
  };

  const keptNote =
    ofPlugin.length === 0
      ? 'none kept'
      : `${ofPlugin.length} kept, ${free.length === 0 ? 'none' : free.length} free`;

  return (
    <aside className="details add-node" aria-label={`add ${plugin.id}`}>
      <div className={`panel-head kind-${kindOf(plugin) ?? 'none'}`}>
        <PluginTile plugin={plugin} />
        <div className="add-title">
          <h2>Add {plugin.id}</h2>
          <span className="kind-tag">{kindLabel(plugin)}</span>
          {plugin.module === undefined ? null : (
            <span className="muted"> from module {plugin.module}</span>
          )}
        </div>
        <CloseButton close={props.close} />
      </div>
      <p className="lede">{plugin.description}</p>
      <form onSubmit={submit}>
        <label className="add-field">
          <span className="add-label">Node id</span>
          <input aria-label="node id" value={id} onChange={(e) => setId(e.target.value.trim())} />
          <small className="muted">How the graph names it: lower-case words and dashes.</small>
        </label>
        <fieldset className="instance-choice">
          <legend className="add-label">Its instance: the state it keeps</legend>
          <label className={kind === 'fresh' ? 'option on' : 'option'}>
            <input
              type="radio"
              name="instance"
              checked={kind === 'fresh'}
              onChange={() => setKind('fresh')}
            />
            <span>
              <strong>A fresh one</strong>
              <small className="muted">made at its first start</small>
            </span>
          </label>
          {kind === 'fresh' ? (
            <input
              aria-label="fresh instance"
              value={fresh ?? id}
              onChange={(e) => setFresh(e.target.value.trim())}
            />
          ) : null}
          <label
            className={[
              'option',
              kind === 'existing' ? 'on' : '',
              ofPlugin.length === 0 ? 'off' : '',
            ]
              .filter((c) => c !== '')
              .join(' ')}
          >
            <input
              type="radio"
              name="instance"
              checked={kind === 'existing'}
              disabled={ofPlugin.length === 0}
              onChange={() => setKind('existing')}
            />
            <span>
              <strong>One kept of {plugin.id}</strong>
              <small className="muted">{keptNote}</small>
            </span>
          </label>
          {kind === 'existing' ? (
            <select
              aria-label="existing instance"
              value={existing}
              onChange={(e) => setExisting(e.target.value)}
            >
              <option value="" />
              {ofPlugin.map((i) => (
                <option key={i.id} value={i.id} disabled={props.usedInstances.has(i.id)}>
                  {i.id}: {i.used ? `used${i.node === undefined ? '' : ` by ${i.node}`}` : 'unused'}
                  , last referenced {when(i.referenced)}
                </option>
              ))}
            </select>
          ) : null}
        </fieldset>
        {problem !== undefined ? (
          <p className="error add-problem">{problem}</p>
        ) : replaces ? (
          <p className="add-problem replaces">
            An instance {instance} of {plugin.id} is kept from an earlier node (last referenced{' '}
            {when(other?.referenced)}): {id} replaces that old version of itself, and runs on what
            it kept (its login, its settings, its data). To start empty, name another instance.
          </p>
        ) : null}
        <div className="add-actions">
          <button type="submit" className="live" disabled={problem !== undefined}>
            <Icon name="plus" />
            {replaces ? `Add ${id}, replacing its old version` : `Add ${id}`}
          </button>
          <button type="button" className="ghost" onClick={props.cancel}>
            Cancel
          </button>
        </div>
        <p className="muted add-after">
          It joins the draft disabled, for you to set it up first, each port that one node alone can
          serve already wired.
        </p>
      </form>
    </aside>
  );
}
