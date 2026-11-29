// @vitest-environment happy-dom
// A card's tray (docs/design/graph-editor.md §3, §5, D181): its buttons by its state, a view's Open,
// its plugin's quick actions, More and its enabled switch, a change of the draft until Apply.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AvailablePlugin, NodeView, PluginControl } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { AVAILABLE, status, STOP } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { answered, GraphPage } from './GraphPage.tsx';
import { cardState } from './readout.ts';
import { trayOf, waitsOn } from './tray.ts';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const loggedOut = vi.fn();
const slow = { timeout: 5000 };

const ACTIONS: NodeView['interface'] = {
  reads: [],
  commands: [],
  actions: [
    { name: 'wake', help: 'Starts a sitting now' },
    { name: 'nap', help: 'Naps' },
  ],
};
const control = (more: Partial<PluginControl> = {}): PluginControl => ({
  id: 'person',
  plugin: 'attention',
  description: 'a person',
  kinds: ['attention'],
  state: 'running',
  settings: {},
  reads: [],
  actions: [],
  ...more,
});
const tray = (
  live: PluginControl | undefined,
  o: {
    disabled?: boolean;
    savedDisabled?: boolean | undefined;
    cleared?: boolean;
    login?: boolean;
    view?: Partial<NodeView>;
  } = {}
) =>
  trayOf({
    view: { interface: ACTIONS, quickActions: [{ action: 'wake', label: 'Wake now' }], ...o.view },
    state: cardState(live, o.disabled === true, o.cleared === true),
    live,
    login: o.login === true,
    disabled: o.disabled === true,
    savedDisabled: 'savedDisabled' in o ? o.savedDisabled : false,
  });
const labels = (t: ReturnType<typeof tray>) => t.buttons.map((b) => `${b.label}:${b.style}`);

describe('the buttons a card offers', () => {
  it('offers its quick actions while it runs, with their icon or the run icon, and nothing else', () => {
    const t = tray(control(), {
      view: {
        quickActions: [
          { action: 'wake', label: 'Wake now', icon: 'wake' },
          { action: 'nap', label: 'Nap', icon: 'not-an-icon' },
        ],
      },
    });
    expect(t.buttons).toEqual([
      {
        label: 'Wake now',
        icon: 'wake',
        style: 'live',
        do: { call: 'wake' },
        title: 'Starts a sitting now',
      },
      // A second is secondary; an icon the editor does not know, its run icon.
      { label: 'Nap', icon: 'run', style: 'live2', do: { call: 'nap' }, title: 'Naps' },
    ]);
    expect(t).toMatchObject({ enabled: true, pending: false });
    // One its plugin no longer declares is no button.
    expect(
      labels(tray(control(), { view: { quickActions: [{ action: 'x', label: 'X' }] } }))
    ).toEqual([]);
  });

  it('greys its quick actions while it loads', () => {
    expect(labels(tray(control({ state: 'loading' })))).toEqual(['Wake now:off']);
  });

  it('offers its state’s own first: Log in, Clear stop and Undo, Go to, Copy error, Remove', () => {
    expect(labels(tray(control(), { login: true }))).toEqual(['Log in:live', 'Wake now:live2']);
    const stopped = control({ state: 'stopped', reason: STOP.reason, stop: STOP });
    expect(labels(tray(stopped))).toEqual(['Clear stop:draft']);
    expect(labels(tray(stopped, { cleared: true }))).toEqual(['Undo:ghost']);
    expect(tray(stopped, { cleared: true }).buttons[0]?.do).toEqual({ clearStop: false });
    const inactive = control({ state: 'inactive', reason: 'needs tg (disabled)' });
    expect(tray(inactive).buttons).toMatchObject([{ label: 'Go to tg', do: { goTo: 'tg' } }]);
    expect(waitsOn(inactive)).toBe('tg');
    expect(labels(tray(control({ state: 'inactive', reason: 'something else' })))).toEqual([]);
    expect(waitsOn(control())).toBeUndefined();
    const failed = control({
      state: 'unloaded',
      reason: 'it did not load',
      failures: [{ source: 'game', error: 'SyntaxError' }],
    });
    expect(tray(failed).buttons).toMatchObject([
      { label: 'Copy error', do: { copy: 'it did not load\ngame: SyntaxError' } },
    ]);
    expect(tray(control({ state: 'failed' })).buttons[0]?.do).toEqual({ copy: 'no reason given' });
    expect(labels(tray(undefined, { savedDisabled: undefined }))).toEqual(['Remove:ghost']);
    // Disabled in the draft while it runs: Undo enables it again; it runs, its actions too.
    expect(tray(control(), { disabled: true }).buttons).toMatchObject([
      { label: 'Undo', style: 'ghost', do: { enable: true } },
      { label: 'Wake now', style: 'live2' },
    ]);
  });

  it('opens a view’s page while it runs', () => {
    const view = { served: { path: 'sittings', bound: {} }, quickActions: [] };
    expect(tray(control(), { view }).buttons).toEqual([
      {
        label: 'Open',
        icon: 'open',
        style: 'live',
        do: { href: 'v/sittings/' },
        title: 'Its page, /v/sittings/',
      },
    ]);
    expect(labels(tray(control({ state: 'disabled' }), { view, disabled: true }))).toEqual([]);
  });

  it('keeps two buttons at most', () => {
    const t = tray(control(), {
      login: true,
      view: {
        served: { path: 'p', bound: {} },
        quickActions: [
          { action: 'wake', label: 'Wake now' },
          { action: 'nap', label: 'Nap' },
        ],
      },
    });
    expect(labels(t)).toEqual(['Log in:live', 'Open:live2']);
  });

  it('shows its switch pending while the next Apply changes it', () => {
    expect(tray(control(), { disabled: true })).toMatchObject({ enabled: false, pending: true });
    expect(
      tray(control({ state: 'disabled' }), { disabled: true, savedDisabled: true })
    ).toMatchObject({ enabled: false, pending: false });
    // New in the draft: pending once enabled, as it then starts on Apply.
    expect(tray(undefined, { savedDisabled: undefined })).toMatchObject({ pending: true });
    expect(tray(undefined, { savedDisabled: undefined, disabled: true })).toMatchObject({
      pending: false,
    });
  });

  it('says an action’s answer in a line', () => {
    expect(answered('done')).toBe('done');
    expect(answered({ started: true, detail: 'sitting #3' })).toBe('sitting #3');
    expect(answered({ n: 3 })).toBe('{"n":3}');
    expect(answered(undefined)).toBe('done');
  });
});

/** The actor with a quick action, `stay` (its input takes nothing required). */
const AVAILABLE_QUICK: AvailablePlugin[] = AVAILABLE.map((p) =>
  p.id === 'actor' ? { ...p, quickActions: [{ action: 'stay', label: 'Stay now' }] } : p
);

describe('the tray on the map', () => {
  it('calls a quick action on the running node, says its answer, and reads its state again', async () => {
    const core = fakeCore({
      available: AVAILABLE_QUICK,
      routes: {
        'POST /plugins/actor-a/actions/stay': [200, { stayed: 'stayed for 3 turns' }],
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    const actions = within(card).getByRole('group', { name: 'actions of actor-a' });
    const before = core.api.calls.filter((c) => c === 'GET /status').length;
    fireEvent.click(await within(actions).findByRole('button', { name: 'Stay now' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('Stay now (actor-a): stayed for 3 turns')
    );
    expect(core.api.calls).toContain('POST /plugins/actor-a/actions/stay {}');
    await waitFor(() =>
      expect(core.api.calls.filter((c) => c === 'GET /status').length).toBeGreaterThan(before)
    );
    // The click is the button's: the card is not selected, no panel opens.
    expect(screen.queryByLabelText('details of actor-a')).toBeNull();
  });

  it('says why a quick action was refused', async () => {
    fakeCore({
      available: AVAILABLE_QUICK,
      routes: { 'POST /plugins/actor-a/actions/stay': [500, undefined] },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    fireEvent.click(await within(card).findByRole('button', { name: 'Stay now' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('Stay now (actor-a): HTTP 500')
    );
  });

  it('turns a node off in the draft from its switch, pending until Apply', async () => {
    const core = fakeCore();
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    const toggle = within(card).getByRole('switch', { name: 'actor-a enabled' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    const pending = await within(card).findByRole('switch', { name: 'actor-a enabled, on Apply' });
    expect(pending.getAttribute('aria-checked')).toBe('false');
    expect(pending.className).toBe('switch pending');
    await waitFor(() => expect(core.checked.at(-1)?.nodes[2]).toMatchObject({ disabled: true }));
    // Undo, from its tray, enables it again.
    fireEvent.click(within(card).getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(within(card).getByRole('switch', { name: 'actor-a enabled' }).className).toBe(
        'switch on'
      )
    );
    // Off again, and applied: no longer pending.
    fireEvent.click(within(card).getByRole('switch', { name: 'actor-a enabled' }));
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    await waitFor(() =>
      expect(
        (within(review).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(core.file?.nodes[2]).toMatchObject({ disabled: true }));
    await waitFor(() =>
      expect(
        within(screen.getByLabelText('node actor-a')).getByRole('switch', {
          name: 'actor-a enabled',
        }).className
      ).toBe('switch')
    );
  });

  it('clears a stop, goes to its panel with More, and to the node an inactive one waits on', async () => {
    fakeCore({
      status: {
        ...status(true),
        plugins: status(true).plugins.map((p) =>
          p.id === 'parser' ? { ...p, state: 'inactive', reason: 'needs chat (disabled)' } : p
        ),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    fireEvent.click(await within(card).findByRole('button', { name: /^Clear stop/u }));
    expect(await within(card).findByText('Stop clears on Apply')).toBeDefined();
    fireEvent.click(within(card).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(card).queryByText('Stop clears on Apply')).toBeNull());
    fireEvent.click(within(card).getByRole('button', { name: "More: actor-a's panel" }));
    expect(await screen.findByLabelText('details of actor-a')).toBeDefined();
    const parser = screen.getByLabelText('node parser');
    fireEvent.click(within(parser).getByRole('button', { name: 'Go to chat' }));
    expect(await screen.findByLabelText('details of chat')).toBeDefined();
  });

  it('copies a failed node’s error, and removes one added once confirmed', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fakeCore({
      status: {
        ...status(),
        plugins: status()
          .plugins.filter((p) => p.id !== 'chat')
          .map((p) => (p.id === 'parser' ? { ...p, state: 'failed', reason: 'it broke' } : p)),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const parser = await screen.findByLabelText('node parser', {}, slow);
    fireEvent.click(within(parser).getByRole('button', { name: 'Copy error' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('parser: its error copied')
    );
    expect(writeText).toHaveBeenCalledWith('it broke');
    // The chat runs not: drawn as added, its Remove asks first.
    const chat = screen.getByLabelText('node chat · in');
    fireEvent.click(within(chat).getByRole('button', { name: 'Remove' }));
    expect(confirm).toHaveBeenCalledWith(
      'Remove chat? It was added in the draft and never applied.'
    );
    expect(screen.getByLabelText('node chat · in')).toBeDefined();
    confirm.mockReturnValue(true);
    fireEvent.click(within(chat).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByLabelText('node chat · in')).toBeNull());
  });

  it('says why its error was not copied', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: () => Promise.reject(new Error('denied')) },
    });
    fakeCore({
      status: {
        ...status(),
        plugins: status().plugins.map((p) =>
          p.id === 'parser' ? { ...p, state: 'failed', reason: 'it broke' } : p
        ),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const parser = await screen.findByLabelText('node parser', {}, slow);
    fireEvent.click(within(parser).getByRole('button', { name: 'Copy error' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('parser: not copied: denied')
    );
  });
});
