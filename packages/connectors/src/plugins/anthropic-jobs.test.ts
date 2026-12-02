import {
  Core,
  definePlugin,
  GraphFile,
  graphFileControls,
  sharedStoreId,
  Stores,
  VirtualClock,
} from '@megabottron1999/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type AnthropicClient,
  anthropicPlugin,
  type AnthropicPluginOptions,
  JOB_DONE,
  JOB_FAILED,
  type JobAnswer,
  NEEDS_KEY,
  type Submit,
  type Wait,
} from './anthropic.ts';
import { PRIORITY } from './anthropic-flow.ts';
import {
  ENDED_KEPT,
  type FlowView,
  INTERRUPTED,
  isJobError,
  type JobEntry,
  JobError,
  Jobs,
  JOBS_DOC,
  type JobView,
  RESTARTING,
} from './anthropic-jobs.ts';
import { KEY_LOGIN_DOC, KEYRING_DOC } from './anthropic-login.ts';

interface Pending {
  params: Record<string, unknown>;
  resolve: (reply: unknown) => void;
}

/**
 * A client whose `parse` answers `text` (and its parsed output, read with the request's format),
 * or, with `hold`, keeps each call pending in `held` for the test to answer or abandon.
 */
function fakeClient(
  o: { text?: string; fail?: Error; hold?: Pending[] } = {},
  requests: Record<string, unknown>[] = []
): AnthropicClient {
  const reply = (params: Record<string, unknown>): unknown => {
    const text = o.text ?? '{"n":4}';
    const format = (params['output_config'] as { format?: { parse: (s: string) => unknown } })
      ?.format;
    return {
      model: params['model'],
      stop_reason: 'end_turn',
      content: [{ type: 'text', text }],
      parsed_output: format === undefined ? null : format.parse(text),
      usage: { input_tokens: 10, output_tokens: 5 },
    };
  };
  return {
    messages: {
      parse: (params: Record<string, unknown>) => {
        requests.push(params);
        if (o.fail !== undefined) return Promise.reject(o.fail);
        if (o.hold !== undefined)
          return new Promise((resolve) => o.hold?.push({ params, resolve }));
        return Promise.resolve(reply(params));
      },
    },
  } as unknown as AnthropicClient;
}

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** A data directory where the node `anthropic` logged in already (D185). */
function keyedDir(keyed = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anthropic-jobs-'));
  dirs.push(dir);
  if (!keyed) return dir;
  const stores = new Stores(dir);
  stores.open(sharedStoreId('anthropic')).write(KEYRING_DOC, {
    keys: [{ name: 'ExampleBot', key: 'sk-example-key', saved: 0, by: 'anthropic' }],
  });
  stores.open('anthropic').write(KEY_LOGIN_DOC, { key: 'ExampleBot' });
  return dir;
}

/** Lets the promises settle: a job's start, its call and its end. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

type Heard = Record<string, unknown> & { type: string };

/** A node `writer` that submits through its interface and hears the jobs' ends on its events. */
function writerPlugin(heard: Heard[]) {
  let submit: Submit | undefined;
  let read: ((input: { id: string }) => JobAnswer | null) | undefined;
  let wait: Wait | undefined;
  let hold: ((i: { held: boolean }) => unknown) | undefined;
  const plugin = definePlugin({
    manifest: {
      id: 'writer',
      kinds: ['agent'],
      description: 'Writes with Claude',
      inputs: {
        llm: {
          type: 'interface',
          plugin: 'anthropic',
          members: ['actions.submit', 'actions.wait', 'actions.hold', 'state.job'],
        },
        'llm-events': { type: 'events', namespace: 'anthropic' },
      },
    },
    create: (ctx) => ({
      start() {
        const llm = ctx.use<{
          actions: { submit: Submit; wait: Wait; hold: (i: { held: boolean }) => unknown };
          state: { job: (input: { id: string }) => JobAnswer | null };
        }>('llm');
        submit = llm.actions.submit;
        read = llm.state.job;
        wait = llm.actions.wait;
        hold = llm.actions.hold;
        ctx.bus.subscribe('anthropic', (e) => {
          heard.push(e as unknown as Heard);
        });
      },
    }),
  });
  return {
    plugin,
    submit: (...a: Parameters<Submit>) => (submit as Submit)(...a),
    job: (id: string) => (read as (input: { id: string }) => JobAnswer | null)({ id }),
    wait: (id: string) => (wait as Wait)({ id }),
    holdAsNode: (held: boolean) => (hold as (i: { held: boolean }) => unknown)({ held }),
  };
}

async function started(
  dir: string,
  options: AnthropicPluginOptions,
  heard: Heard[],
  records: Record<string, unknown>[] = [],
  config: Record<string, unknown> = {},
  clock = new VirtualClock()
): Promise<{ core: Core; writer: ReturnType<typeof writerPlugin> }> {
  const writer = writerPlugin(heard);
  const core = new Core({
    clock,
    dataDir: dir,
    config: { anthropic: config },
    record: (r) => {
      if (r.type === 'anthropic.call') records.push(r as unknown as Record<string, unknown>);
    },
  });
  core.register(anthropicPlugin(options), writer.plugin);
  await core.start();
  return { core, writer };
}

const Count = z.object({ n: z.number() });

/** A model's answer to a held call. */
const REPLY = {
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: 'ok' }],
  parsed_output: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

describe('the anthropic connector’s jobs (D207)', () => {
  it('answers an id at once, runs the job, tells its end, and its read gives the answer', async () => {
    const heard: Heard[] = [];
    const records: Record<string, unknown>[] = [];
    const requests: Record<string, unknown>[] = [];
    const dir = keyedDir();
    const { core, writer } = await started(
      dir,
      { client: () => fakeClient({}, requests) },
      heard,
      records
    );
    const job = writer.submit({ prompt: 'two and two?', schema: Count, for: 'alice' });
    expect(job).toMatchObject({ state: 'pending', existing: false });
    // Not run before its caller had its id.
    expect(requests).toHaveLength(0);
    await settle();
    expect(requests).toHaveLength(1);
    expect(heard).toEqual([
      expect.objectContaining({
        type: JOB_DONE,
        id: job.id,
        node: 'writer',
        for: 'alice',
        model: 'claude-opus-5-5',
      }),
    ]);
    // Its cost, as D117 logs it, on its event; never its answer.
    expect(heard[0]?.['usd']).toBeCloseTo((10 * 4 + 5 * 20) / 1_000_000);
    expect(JSON.stringify(heard)).not.toContain('"n"');
    expect(records).toEqual([expect.objectContaining({ node: 'writer', ok: true })]);
    expect(writer.job(job.id)).toMatchObject({
      id: job.id,
      node: 'writer',
      for: 'alice',
      priority: 0,
      state: 'done',
      result: { ok: true, text: '{"n":4}', output: { n: 4 }, model: 'claude-opus-5-5' },
    });
    expect(writer.job('no-such-job')).toBeNull();
    // Its request is gone from the store once answered; its answer stays.
    const store = new Stores(dir).open('anthropic');
    expect(store.read(`job-${job.id}`)).toEqual({
      result: expect.objectContaining({ ok: true }),
    });
    await core.stop();
  });

  it('answers the job kept under a key again, rather than a new paid call', async () => {
    const heard: Heard[] = [];
    const requests: Record<string, unknown>[] = [];
    const { core, writer } = await started(
      keyedDir(),
      { client: () => fakeClient({ text: 'hi' }, requests) },
      heard
    );
    const first = writer.submit({ prompt: 'hi', key: 'ad-42' });
    expect(writer.submit({ prompt: 'hi', key: 'ad-42' })).toEqual({
      id: first.id,
      state: 'pending',
      existing: true,
    });
    await settle();
    expect(writer.submit({ prompt: 'hi', key: 'ad-42' })).toEqual({
      id: first.id,
      state: 'done',
      existing: true,
    });
    // A key is the calling node's: the owner's same key is another job.
    const owner = await core.controls.act('anthropic', 'submit', { prompt: 'hi', key: 'ad-42' });
    expect(owner).toMatchObject({ output: { existing: false } });
    await settle();
    expect(requests).toHaveLength(2);
    expect(heard.map((e) => e['node'])).toEqual(['writer', '(owner)']);
    await core.stop();
  });

  it('fails a job with why: an error of the call, no key, and images it refuses at once', async () => {
    const heard: Heard[] = [];
    const records: Record<string, unknown>[] = [];
    const failing = await started(
      keyedDir(),
      { client: () => fakeClient({ fail: new Error('offline') }) },
      heard,
      records
    );
    const job = failing.writer.submit({ prompt: 'hi', key: 'k' });
    await settle();
    expect(heard).toEqual([
      expect.objectContaining({
        type: JOB_FAILED,
        id: job.id,
        key: 'k',
        error: 'offline',
        code: 'error',
        usd: 0,
      }),
    ]);
    expect(failing.writer.job(job.id)).toMatchObject({
      state: 'failed',
      error: 'offline',
      result: { ok: false, error: 'offline' },
    });
    expect(records).toEqual([expect.objectContaining({ ok: false, error: 'offline' })]);
    // A failed job stays under its key: a retry is a new key.
    expect(failing.writer.submit({ prompt: 'hi', key: 'k' })).toMatchObject({
      id: job.id,
      state: 'failed',
      existing: true,
    });
    // Images the API would refuse: refused at once, nothing kept, nothing paid.
    expect(() =>
      failing.writer.submit({
        prompt: 'hi',
        images: [{ data: new Uint8Array([1, 2]), mime: 'image/tiff' }],
      })
    ).toThrow(/image 1/u);
    // Its code says so, whatever the words (D213).
    expect(() =>
      failing.writer.submit({
        prompt: 'hi',
        images: [{ data: new Uint8Array([1, 2]), mime: 'image/tiff' }],
      })
    ).toThrow(expect.objectContaining({ name: 'JobError', code: 'refused' }) as unknown as Error);
    expect(
      (core(failing).controls.read('anthropic', 'jobs') as { value: Record<string, unknown[]> })
        .value['failed']
    ).toHaveLength(1);
    await failing.core.stop();

    const unkeyed: Heard[] = [];
    const none = await started(keyedDir(false), {}, unkeyed);
    const j = none.writer.submit({ prompt: 'hi' });
    await settle();
    expect(unkeyed).toEqual([
      expect.objectContaining({
        type: JOB_FAILED,
        id: j.id,
        error: NEEDS_KEY,
        code: 'no-key',
        usd: null,
      }),
    ]);
    await none.core.stop();
  });

  it('after a restart, runs a job never sent and fails one that was out, never sending it twice', async () => {
    const dir = keyedDir();
    const held: Pending[] = [];
    const requests: Record<string, unknown>[] = [];
    const heard: Heard[] = [];
    // The first run holds every call, and runs one job at once: the other stays pending.
    const first = await started(
      dir,
      { client: () => fakeClient({ hold: held }, requests) },
      heard,
      [],
      { parallel: 1 }
    );
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
    const out = first.writer.submit({ prompt: 'first', key: 'one' });
    const waiting = first.writer.submit({
      prompt: 'second',
      key: 'two',
      schema: Count,
      images: [{ data: PNG, mime: 'image/png' }],
    });
    await settle();
    expect(requests).toHaveLength(1);
    expect(first.writer.job(out.id)?.state).toBe('running');
    expect(first.writer.job(waiting.id)?.state).toBe('pending');
    // The process stops with the first request out; its answer, coming late, is not written.
    await first.core.stop();
    held[0]?.resolve({
      model: 'claude-opus-5-5',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'late' }],
      parsed_output: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    await settle();

    const records: Record<string, unknown>[] = [];
    const again: Heard[] = [];
    const second = await started(
      dir,
      { client: () => fakeClient({ text: '{"n":7}' }, requests) },
      again,
      records
    );
    await settle();
    // The job that was out: failed, not sent again, logged as a call of unknown cost.
    expect(second.writer.job(out.id)).toMatchObject({
      state: 'failed',
      error: INTERRUPTED,
      usd: null,
    });
    // The one never sent: run now, its schema rebuilt from JSON, its image read back.
    expect(requests).toHaveLength(2);
    expect(requests[1]?.['messages']).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoBAg==' },
          },
          { type: 'text', text: 'second' },
        ],
      },
    ]);
    expect(second.writer.job(waiting.id)).toMatchObject({
      state: 'done',
      result: { ok: true, output: { n: 7 } },
    });
    expect(again.map((e) => [e.type, e['id']])).toEqual([
      [JOB_FAILED, out.id],
      [JOB_DONE, waiting.id],
    ]);
    expect(records).toEqual([
      expect.objectContaining({ node: 'writer', ok: false, error: 'interrupted', usd: null }),
      expect.objectContaining({ node: 'writer', ok: true }),
    ]);
    // Its image is deleted once sent.
    const store = new Stores(dir).open('anthropic');
    expect(store.files.list()).toEqual([]);
    // Its key still names it after the restart.
    expect(second.writer.submit({ prompt: 'first', key: 'one' })).toMatchObject({
      id: out.id,
      existing: true,
    });
    await second.core.stop();
  });

  it('waits for a job’s end; a wait rejects as the connector stops, and is made again after the restart (D209)', async () => {
    const dir = keyedDir();
    const held: Pending[] = [];
    const first = await started(dir, { client: () => fakeClient({ hold: held }) }, []);
    const quick = first.writer.submit({ prompt: 'quick', key: 'quick' });
    const slow = first.writer.submit({ prompt: 'slow', key: 'slow' });
    const waited = first.writer.wait(quick.id);
    const twice = [first.writer.wait(slow.id), first.writer.wait(slow.id)];
    await settle();
    expect(held).toHaveLength(2);
    held[0]?.resolve({
      model: 'claude-opus-5-5',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'fast' }],
      parsed_output: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    // Resolved with the job as its read gives it once ended, its answer as result.
    expect(await waited).toMatchObject({
      id: quick.id,
      state: 'done',
      result: { ok: true, text: 'fast' },
    });
    // Ended already: at once.
    expect(await first.writer.wait(quick.id)).toMatchObject({ id: quick.id, state: 'done' });
    // A job not kept.
    await expect(first.writer.wait('no-such-job')).rejects.toThrow('no job no-such-job is kept');
    await expect(first.writer.wait('no-such-job')).rejects.toMatchObject({ code: 'no-job' });
    // The connector stops with the slow one out: every wait rejects at once, saying why.
    await first.core.stop();
    for (const w of twice) await expect(w).rejects.toThrow(RESTARTING);
    for (const w of twice) await expect(w).rejects.toMatchObject({ code: 'restarting' });
    // The caller kept its id, and waits again once the connector runs: the job was out, so it
    // ended interrupted, not sent twice.
    const second = await started(dir, { client: () => fakeClient() }, []);
    expect(await second.writer.wait(slow.id)).toMatchObject({
      id: slow.id,
      state: 'failed',
      error: INTERRUPTED,
      code: 'interrupted',
      result: { ok: false, error: INTERRUPTED, code: 'interrupted' },
    });
    // A job pending at the restart is waited for as it runs.
    const next = second.writer.submit({ prompt: 'next' });
    expect(await second.writer.wait(next.id)).toMatchObject({ state: 'done' });
    await second.core.stop();
  });

  it('starts the highest priority first, then the oldest, within its parallel limit (D211)', async () => {
    const held: Pending[] = [];
    const requests: Record<string, unknown>[] = [];
    const { core, writer } = await started(
      keyedDir(),
      { client: () => fakeClient({ hold: held }, requests) },
      [],
      [],
      { parallel: 2 }
    );
    const queue = () =>
      (core.controls.read('anthropic', 'jobs') as { value: Record<string, JobView[]> }).value;
    // Held by the owner first, so that all four wait together.
    expect(await core.controls.act('anthropic', 'hold', { held: true })).toMatchObject({
      output: { held: true },
    });
    const low = writer.submit({ prompt: 'low' });
    const high = writer.submit({ prompt: 'high', priority: PRIORITY.interactive });
    const later = writer.submit({ prompt: 'later' });
    const mid = writer.submit({ prompt: 'mid', priority: PRIORITY.demand });
    await settle();
    expect(requests).toEqual([]);
    expect(queue()['pending']?.map((j) => [j.id, j.waits])).toEqual([
      [high.id, 'held by the owner'],
      [mid.id, 'held by the owner'],
      [low.id, 'held by the owner'],
      [later.id, 'held by the owner'],
    ]);
    // Let go: two run, the highest first; the rest wait for the parallel limit.
    await core.controls.act('anthropic', 'hold', { held: false });
    await settle();
    expect(requests.map((r) => (r['messages'] as { content: string }[])[0]?.content)).toEqual([
      'high',
      'mid',
    ]);
    expect(queue()['pending']?.map((j) => [j.id, j.waits])).toEqual([
      [low.id, 'parallel limit: 2 of 2 running'],
      [later.id, 'parallel limit: 2 of 2 running'],
    ]);
    expect((core.controls.read('anthropic', 'flow') as { value: FlowView }).value).toMatchObject({
      held: false,
      parallel: 2,
      running: 2,
      pending: 2,
      cap: null,
      waits: 'parallel limit: 2 of 2 running',
    });
    // One ends: the oldest of the rest starts.
    held[0]?.resolve(REPLY);
    await settle();
    expect(requests).toHaveLength(3);
    expect((requests[2]?.['messages'] as { content: string }[])[0]?.content).toBe('low');
    const running = queue()['running'] ?? [];
    expect(running.map((j) => j.id).sort()).toEqual([mid.id, low.id].sort());
    expect(queue()['done']?.map((j) => j.id)).toEqual([high.id]);
    expect(queue()['failed']).toEqual([]);
    expect(
      (core.controls.read('anthropic', 'job', { id: later.id }) as { value: JobView }).value
    ).toMatchObject({ state: 'pending', priority: 0 });
    await core.stop();
  });

  it('keeps the owner’s hold across a restart, and lets only the owner hold it (D211)', async () => {
    const dir = keyedDir();
    const requests: Record<string, unknown>[] = [];
    const first = await started(dir, { client: () => fakeClient({}, requests) }, []);
    await first.core.controls.act('anthropic', 'hold', { held: true });
    const job = first.writer.submit({ prompt: 'later', key: 'later' });
    await settle();
    expect(requests).toEqual([]);
    await first.core.stop();
    const second = await started(dir, { client: () => fakeClient({}, requests) }, []);
    await settle();
    // Still held after the restart: the job pending, not sent.
    expect(requests).toEqual([]);
    expect(
      (second.core.controls.read('anthropic', 'flow') as { value: FlowView }).value
    ).toMatchObject({ held: true, pending: 1, waits: 'held by the owner' });
    // A node bound to it may not hold everyone's queue.
    expect(() => second.writer.holdAsNode(false)).toThrow(/only the owner holds the queue/u);
    expect(() => second.writer.holdAsNode(false)).toThrow(
      expect.objectContaining({ code: 'owner-only' }) as unknown as Error
    );
    await second.core.controls.act('anthropic', 'hold', { held: false });
    await settle();
    expect(requests).toHaveLength(1);
    expect(second.writer.job(job.id)?.state).toBe('done');
    await second.core.stop();
  });

  it('waits once its cost cap is reached, until the rolling 24 hours let it go on (D211)', async () => {
    // 10 input and 5 output tokens at Claude Opus 5.5's prices: $0.00014 a job.
    const cost = (10 * 4 + 5 * 20) / 1_000_000;
    const clock = new VirtualClock(Date.UTC(2026, 11, 1, 12, 0));
    const requests: Record<string, unknown>[] = [];
    const { core, writer } = await started(
      keyedDir(),
      { client: () => fakeClient({}, requests) },
      [],
      [],
      { parallel: 1, capUsd: 0.0002 },
      clock
    );
    const flow = () => (core.controls.read('anthropic', 'flow') as { value: FlowView }).value;
    const a = writer.submit({ prompt: 'a' });
    await settle();
    clock.advance(60_000);
    const b = writer.submit({ prompt: 'b' });
    await settle();
    clock.advance(60_000);
    const c = writer.submit({ prompt: 'c', priority: PRIORITY.interactive });
    await settle();
    // Two ran, under the cap each time; the third waits, interactive or not, until the first
    // job's cost leaves the window, 24 hours after it.
    expect(requests).toHaveLength(2);
    expect(writer.job(a.id)?.state).toBe('done');
    expect(writer.job(b.id)?.state).toBe('done');
    expect(flow()).toMatchObject({
      cap: 0.0002,
      capText: '$0.0002',
      pending: 1,
      waits: 'cap reached ($0.0003 of $0.0002 spent in 24 h): next at 12:00 UTC',
      next: '2026-12-02T12:00:00.000Z',
    });
    expect(flow().spent).toBeCloseTo(2 * cost);
    clock.advance(24 * 3_600_000 - 120_001);
    await settle();
    expect(requests).toHaveLength(2);
    clock.advance(1);
    await settle();
    expect(requests).toHaveLength(3);
    expect(writer.job(c.id)?.state).toBe('done');
    expect(flow()).not.toHaveProperty('waits');
    await core.stop();
  });

  it('takes its cap and parallel limit live, with no restart (D205, D211)', async () => {
    const dir = keyedDir();
    const held: Pending[] = [];
    const requests: Record<string, unknown>[] = [];
    const clock = new VirtualClock();
    const graph = (config: Record<string, unknown>) => ({
      version: 2 as const,
      nodes: [
        { id: 'anthropic', plugin: 'anthropic', config },
        { id: 'writer', plugin: 'writer' },
      ],
      edges: [
        { from: 'anthropic.interface', to: 'writer.llm' },
        { from: 'anthropic.events', to: 'writer.llm-events' },
      ],
    });
    const file = new GraphFile(dir, () => clock.now());
    fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(graph({ parallel: 1 })));
    const writer = writerPlugin([]);
    const core = new Core({ clock, dataDir: dir, graphFile: file });
    core.register(
      anthropicPlugin({ client: () => fakeClient({ hold: held }, requests) }),
      writer.plugin
    );
    await core.start();
    writer.submit({ prompt: 'a' });
    writer.submit({ prompt: 'b' });
    writer.submit({ prompt: 'c' });
    await settle();
    expect(requests).toHaveLength(1);
    const controls = graphFileControls(file, core);
    expect(controls.save(graph({ parallel: 3 }))).toMatchObject({ saved: true, restart: false });
    await settle();
    expect(requests).toHaveLength(3);
    expect(controls.save(graph({ parallel: 3, capUsd: 1 }))).toMatchObject({ restart: false });
    expect((core.controls.read('anthropic', 'flow') as { value: FlowView }).value).toMatchObject({
      cap: 1,
      parallel: 3,
    });
    await core.stop();
  });
});

/** The core of a started pair. */
const core = (s: { core: Core }): Core => s.core;

describe('Jobs, on their own', () => {
  const memory = () => new Stores().open('anthropic');

  it('keeps the latest ended jobs only, their documents forgotten with them', async () => {
    const store = memory();
    const ended: JobEntry[] = [];
    const jobs = new Jobs({
      store,
      clock: new VirtualClock(),
      model: 'm',
      run: () => Promise.resolve({ result: { ok: true, model: 'm2' }, usd: 0 }),
      ended: (j) => ended.push(j),
      interrupted: () => {},
      rules: () => ({ parallel: 1000 }),
    });
    jobs.start();
    const first = jobs.submit({ request: { prompt: 'x' }, node: 'n' });
    for (let i = 0; i < ENDED_KEPT; i++) jobs.submit({ request: { prompt: 'x' }, node: 'n' });
    await settle();
    expect(ended).toHaveLength(ENDED_KEPT + 1);
    expect(jobs.job(first.id)).toBeNull();
    expect(store.read(`job-${first.id}`)).toBeUndefined();
    expect(jobs.queue().done).toHaveLength(ENDED_KEPT);
    expect(jobs.queue().done[0]?.model).toBe('m2');
  });

  it('fails a job whose run throws, or whose request was lost', async () => {
    const store = memory();
    // A job pending at the last stop whose request document is gone.
    store.write(JOBS_DOC, {
      jobs: [
        {
          id: 'lost',
          node: 'n',
          priority: 0,
          state: 'pending',
          submitted: 0,
          since: 0,
          model: 'm',
        },
      ],
    });
    const ended: JobEntry[] = [];
    const jobs = new Jobs({
      store,
      clock: new VirtualClock(),
      model: 'm',
      run: () => Promise.reject(new Error('boom')),
      ended: (j) => ended.push({ ...j }),
      interrupted: () => {},
      rules: () => ({ parallel: 1000 }),
    });
    jobs.start();
    const thrown = jobs.submit({ request: { prompt: 'x' }, node: 'n' });
    // A rejection that is no Error.
    const odd: JobEntry[] = [];
    const other = new Jobs({
      store: memory(),
      clock: new VirtualClock(),
      model: 'm',

      run: () => Promise.reject('odd'),
      ended: (j) => odd.push({ ...j }),
      interrupted: () => {},
      rules: () => ({ parallel: 1000 }),
    });
    other.start();
    other.submit({ request: { prompt: 'x' }, node: 'n' });
    await settle();
    expect(ended.map((j) => [j.id, j.error, j.code])).toEqual([
      ['lost', 'its request was lost', 'lost'],
      [thrown.id, 'boom', 'error'],
    ]);
    expect(odd.map((j) => [j.error, j.code])).toEqual([['odd', 'error']]);
  });

  it('gives every error of its API a stable code beside its words (D213)', async () => {
    const store = memory();
    // A job failed before D213 kept no code: its reads say `error`.
    store.write(JOBS_DOC, {
      jobs: [
        {
          id: 'old',
          node: 'n',
          priority: 0,
          state: 'failed',
          submitted: 0,
          since: 0,
          model: 'm',
          error: 'odd',
        },
      ],
    });
    const jobs = new Jobs({
      store,
      clock: new VirtualClock(),
      model: 'm',
      run: () => Promise.resolve({ result: { ok: true }, usd: 0 }),
      ended: () => {},
      interrupted: () => {},
      rules: () => ({ parallel: 1000 }),
    });
    jobs.start();
    expect(jobs.job('old')).toMatchObject({ state: 'failed', error: 'odd', code: 'error' });
    expect(jobs.queue().failed[0]?.code).toBe('error');
    // A job not failed has none.
    const done = jobs.submit({ request: { prompt: 'x' }, node: 'n' });
    expect(await jobs.wait(done.id)).not.toHaveProperty('code');
    // A schema JSON Schema cannot hold: refused, nothing kept.
    let refused: unknown;
    try {
      jobs.submit({ request: { prompt: 'x', schema: z.bigint() }, node: 'n' });
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(JobError);
    expect(isJobError(refused) && refused.code).toBe('refused');
    expect(jobs.queue().pending).toEqual([]);
    const missing = await jobs.wait('none').catch((e: unknown) => e);
    expect(isJobError(missing) && [missing.code, missing.message]).toEqual([
      'no-job',
      'no job none is kept',
    ]);
    jobs.stop();
    expect(isJobError(new Error('plain'))).toBe(false);
    expect(isJobError('restarting')).toBe(false);
  });

  it('does not write what a call answers after it stopped, nor start a job', async () => {
    const store = memory();
    let finish: (() => void) | undefined;
    const ended: JobEntry[] = [];
    const jobs = new Jobs({
      store,
      clock: new VirtualClock(),
      model: 'm',
      run: () =>
        new Promise((resolve) => {
          finish = () => resolve({ result: { ok: true }, usd: 0 });
        }),
      ended: (j) => ended.push(j),
      interrupted: () => {},
      rules: () => ({ parallel: 1000 }),
    });
    jobs.start();
    const j = jobs.submit({ request: { prompt: 'x' }, node: 'n' });
    await settle();
    jobs.stop();
    finish?.();
    await settle();
    expect(ended).toEqual([]);
    // A wait asked once stopped rejects at once.
    await expect(jobs.wait(j.id)).rejects.toThrow(RESTARTING);
    expect(store.read<{ jobs: JobEntry[] }>(JOBS_DOC)?.jobs[0]).toMatchObject({
      id: j.id,
      state: 'running',
    });
  });
});
