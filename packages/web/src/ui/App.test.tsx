// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer } from '#test/fake-api.ts';
import { fakeApi } from '#test/fake-api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { stubPhone } from '#test/phone.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { App, health, NOTICE_MS, PAGES, release } from './App.tsx';

/** A page's entry script, as the built page names it; typed once in, as happy-dom runs none. */
function loaded(src: string): void {
  const script = document.createElement('script');
  script.setAttribute('type', 'text/plain');
  script.setAttribute('src', src);
  document.head.append(script);
  script.setAttribute('type', 'module');
}

const HEALTH = {
  off: false,
  version: '1.2.3',
  commit: 'abcdef0123456789',
  uptimeS: 90_061,
  node: 'v24.0.0',
  memoryMb: { rss: 80, heap: 30 },
  plugins: { running: 3, paused: 1 },
  accounts: { connected: 1 },
};

/** The graph editor's routes, as the fake core answers them. */
const GRAPH = (): Record<string, Answer> => fakeCore().api.routes;

let restore: () => void;
beforeEach(() => {
  window.location.hash = '';
  localStorage.clear();
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

describe('release', () => {
  it('names the release, its commit when known, and nothing for an older instance', () => {
    const { version, commit, ...older } = HEALTH;
    expect(release(HEALTH)).toBe('v1.2.3 (abcdef0)');
    expect(release({ ...older, version })).toBe('v1.2.3');
    expect(release({ ...older, commit })).toBeUndefined();
  });

  it('says how long the instance has run, and its memory', () => {
    expect(health(HEALTH)).toBe('up 1d 1h · 80 MB');
  });
});

describe('App', () => {
  it('asks for the password, says why a login failed, then shows the graph', async () => {
    const api = fakeApi({
      ...GRAPH(),
      'GET /session': [200, { authenticated: false }],
      'POST /login': (body) =>
        (body as { password: string }).password === 'right password'
          ? [200, { authenticated: true }]
          : [401, { error: 'wrong password' }],
    });
    render(<App />);
    const field = await screen.findByLabelText('Password');
    fireEvent.change(field, { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'wrong password');
    fireEvent.change(field, { target: { value: 'right password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'Graph' })).toBeDefined();
    expect(await screen.findByLabelText('node actor-a', {}, { timeout: 5000 })).toBeDefined();
    expect(api.calls).toContain('POST /login {"password":"right password"}');
  });

  it('says when the instance was upgraded under the page, and reloads it on the owner’s word (#74)', async () => {
    fakeApi({
      ...GRAPH(),
      'GET /session': [200, { authenticated: true }],
      'GET /instance': [200, HEALTH],
    });
    // The page loaded one app; the instance, upgraded since, serves another.
    loaded('./assets/index-OLD.js');
    const api = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === './'
        ? Promise.resolve(
            new Response('<script type="module" crossorigin src="./assets/index-NEW.js"></script>')
          )
        : api(url, init)
    );
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload, hash: '' });
    try {
      render(<App />);
      const banner = await screen.findByText(/The instance was upgraded/u);
      fireEvent.click(within(banner).getByRole('button', { name: 'Reload the page' }));
      expect(reload).toHaveBeenCalled();
    } finally {
      document.head.innerHTML = '';
    }
  });

  it('shows the login when the session cannot be read', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    render(<App />);
    expect(await screen.findByLabelText('Password')).toBeDefined();
  });

  it('goes to each page by the hash, marks it in its menu, and logs out', async () => {
    const api = fakeApi({
      ...GRAPH(),
      'GET /session': [200, { authenticated: true }],
      'GET /modules': [200, { installed: [], failures: [], restart: false }],
      'GET /instance': [200, HEALTH],
      'GET /accounts': [200, []],
      'GET /drift': [200, []],
      'GET /events?type=core.drift&limit=50&hours=168': [200, []],
      'GET /events?limit=100&type=': [200, []],
      'POST /logout': [200, { authenticated: false }],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Graph' });
    // One menu, every page in it: the whole app is the owner's console.
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(
      within(screen.getByRole('navigation', { name: 'main' }))
        .getAllByRole('link')
        .map((l) => l.textContent)
    ).toEqual(['Graph', 'Views', 'Modules', 'History', 'Drift', 'Events']);
    // The bottom bar, for small print, stays on every page: the release the instance runs, how
    // long it has run and its memory (D111).
    const bar = screen.getByRole('contentinfo');
    expect(await within(bar).findByText('v1.2.3 (abcdef0)')).toBeDefined();
    expect(within(bar).getByText('up 1d 1h · 80 MB').getAttribute('title')).toBe(
      'Node v24.0.0; 30 MB of JavaScript heap, of 80 MB in all'
    );
    for (const page of PAGES) {
      window.location.hash = `#/${page.route}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(await screen.findByRole('heading', { name: page.title, level: 1 })).toBeDefined();
      expect(screen.getByRole('link', { name: page.title }).getAttribute('aria-current')).toBe(
        'page'
      );
    }
    // The admin page's section keeps its route, which leads to it, scrolled to the section.
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    window.location.hash = '#/graph-history';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() =>
      expect(scrolled.mock.contexts.at(-1)).toBe(document.getElementById('graph-history'))
    );
    expect(screen.getByRole('heading', { name: 'History', level: 1 })).toBeDefined();
    scrolled.mockRestore();
    // The old routes of what moved into the editor (D111) lead to it, the side sheet they name
    // open.
    for (const old of ['instance', 'accounts', 'plugins']) {
      window.location.hash = `#/${old}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(await screen.findByRole('heading', { name: 'Graph', level: 1 })).toBeDefined();
      expect(screen.getByRole('link', { name: 'Graph' }).getAttribute('aria-current')).toBe('page');
    }
    for (const [old, sheet] of [
      ['resources', 'Costs'],
      ['graph-text', 'Text'],
    ] as const) {
      window.location.hash = `#/${old}`;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await waitFor(
        () =>
          expect(screen.getByRole('button', { name: sheet }).getAttribute('aria-expanded')).toBe(
            'true'
          ),
        { timeout: 5000 }
      );
    }
    window.location.hash = '#/nowhere';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { name: 'Graph' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByLabelText('Password')).toBeDefined();
    expect(api.calls).toContain('POST /logout {}');
  });

  it('collapses its top bar to the page’s title: on a phone at first, and once a tab is followed', async () => {
    fakeApi({
      ...GRAPH(),
      'GET /session': [200, { authenticated: true }],
      'GET /instance': [200, HEALTH],
      'GET /drift': [200, []],
      'GET /events?type=core.drift&limit=50&hours=168': [200, []],
    });
    stubPhone();
    render(<App />);
    const bar = await screen.findByRole('banner');
    expect(bar.textContent).toBe('Graph');
    expect(within(bar).queryByRole('navigation')).toBeNull();
    const open = within(bar).getByRole('button', { name: 'Show the menu' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(open);
    expect(within(bar).getByRole('button', { name: 'Log out' })).toBeDefined();
    expect(
      within(bar).getByRole('button', { name: 'Hide the menu' }).getAttribute('aria-expanded')
    ).toBe('true');
    fireEvent.click(within(bar).getByRole('link', { name: 'Drift' }));
    window.location.hash = '#/drift';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await waitFor(() => expect(bar.textContent).toBe('Drift'));
    expect(localStorage.getItem('mbt.header')).toBe('closed');
    cleanup();
    // On a desktop it opens at first, and a tab followed leaves it open.
    localStorage.clear();
    stubPhone(false);
    render(<App />);
    const wide = await screen.findByRole('banner');
    fireEvent.click(within(wide).getByRole('link', { name: 'Drift' }));
    expect(within(wide).getByRole('navigation', { name: 'main' })).toBeDefined();
    fireEvent.click(within(wide).getByRole('button', { name: 'Hide the menu' }));
    expect(within(wide).queryByRole('navigation')).toBeNull();
    expect(localStorage.getItem('mbt.header')).toBe('closed');
  });

  it('comes back to the page after a restart, still logged in, and says so', async () => {
    const core = fakeCore();
    core.running = { version: 2, nodes: [], edges: [] };
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Apply (restart)' }, { timeout: 5000 })
    );
    const said = await screen.findByText(
      /^The instance restarted: it runs the saved graph/u,
      {},
      { timeout: 5000 }
    );
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(core.api.calls).toContain('POST /restart {}');
    fireEvent.click(within(said).getByRole('button', { name: 'dismiss' }));
    expect(screen.queryByText(/^The instance restarted/u)).toBeNull();
  });

  it('takes a restart’s note away by itself after 30 seconds', async () => {
    // Fake timers that still advance with the clock, so that the restart's waits run as they do.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const core = fakeCore();
      core.running = { version: 2, nodes: [], edges: [] };
      render(<App />);
      fireEvent.click(
        await screen.findByRole('button', { name: 'Apply (restart)' }, { timeout: 5000 })
      );
      await screen.findByText(/^The instance restarted: it runs/u, {}, { timeout: 5000 });
      // Halfway, it stays. Real time also moves the fake clock (and a loaded machine may let the
      // restart's last update land after the note showed), so no check sits on the boundary: once
      // a full NOTICE_MS has passed since the halfway check, it has gone.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTICE_MS / 2);
      });
      expect(screen.queryByText(/^The instance restarted/u)).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(NOTICE_MS);
      });
      await waitFor(() => expect(screen.queryByText(/^The instance restarted/u)).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it('shows the login with why, when the session did not survive the restart', async () => {
    const api = fakeApi({ ...GRAPH(), 'GET /session': [200, { authenticated: true }] });
    let restarted = false;
    api.routes['POST /restart'] = () => {
      restarted = true;
      return [200, { restarting: true }];
    };
    api.routes['GET /session'] = () => [200, { authenticated: !restarted, boot: 'boot-1' }];
    api.routes['GET /graph/file'] = [
      200,
      { exists: true, graph: { version: 2, nodes: [], edges: [] }, differs: true },
    ];
    render(<App />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Apply (restart)' }, { timeout: 5000 })
    );
    expect(
      await screen.findByText(
        'The instance restarted, but this session ended (the password changed?): log in again.',
        {},
        { timeout: 5000 }
      )
    ).toBeDefined();
    expect(screen.getByLabelText('Password')).toBeDefined();
  });

  it('shows the login again when the session expires', async () => {
    fakeApi({
      'GET /session': [200, { authenticated: true }],
      'GET /status': [401, { error: 'log in first' }],
    });
    render(<App />);
    expect(await screen.findByLabelText('Password')).toBeDefined();
  });
});
