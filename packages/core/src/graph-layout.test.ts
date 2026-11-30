/**
 * The graph editor's layout (D196): the columns its nodes are pinned to, by view, kept apart from
 * the graph in `<data>/graph-layout.json`, read and saved through the control API.
 */
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VirtualClock } from './clock.ts';
import { controlServer } from './control-server.ts';
import { Core } from './core.ts';
import { EMPTY_LAYOUT, GRAPH_LAYOUT_FILE, GraphLayoutFile } from './graph-layout.ts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the layout file', () => {
  it('is empty when missing or unreadable, and keeps what it is given, views with pins alone', () => {
    const file = new GraphLayoutFile(dir);
    expect(file.read()).toEqual(EMPTY_LAYOUT);
    fs.writeFileSync(path.join(dir, GRAPH_LAYOUT_FILE), '{not json');
    expect(file.read()).toEqual(EMPTY_LAYOUT);
    fs.writeFileSync(path.join(dir, GRAPH_LAYOUT_FILE), '{"version":2}');
    expect(file.read()).toEqual(EMPTY_LAYOUT);
    const saved = file.write({
      version: 1,
      views: { map: { chat: 0, 'chat::out': 3, '::deck:Quest': 1 }, 'subgraph:Ops': {} },
    });
    expect(saved).toEqual({
      version: 1,
      views: { map: { chat: 0, 'chat::out': 3, '::deck:Quest': 1 } },
    });
    expect(file.read()).toEqual(saved);
    expect(() => file.write({ version: 1, views: { map: { a: 1.5 } } })).toThrow();
  });
});

describe('the layout routes', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('reads the layout, saves one, and refuses what is no layout', async () => {
    const core = new Core({ clock: new VirtualClock(0), dataDir: dir, print: () => undefined });
    await core.start();
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      graphLayout: new GraphLayoutFile(dir),
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const call = async (method: string, payload?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/graph/layout`, {
        method,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      return [res.status, await res.json()] as const;
    };
    expect(await call('GET')).toEqual([200, EMPTY_LAYOUT]);
    const layout = { version: 1, views: { map: { a: 2 } } };
    expect(await call('PUT', layout)).toEqual([200, layout]);
    expect(await call('GET')).toEqual([200, layout]);
    const [status, refused] = await call('PUT', { version: 1, views: { map: { a: 'x' } } });
    expect(status).toBe(400);
    expect(refused).toHaveProperty('error');
    // A POST is no route of the layout.
    expect((await call('POST'))[0]).toBe(404);
    await core.stop();
  });
});
