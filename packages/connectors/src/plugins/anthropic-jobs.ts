/**
 * The `anthropic` connector's jobs (bot-os.md D207): a request submitted, answered with its id at
 * once, run by the connector, and its end published, so that a caller does not hold a call open
 * for as long as the model takes, and the connector, which pays, decides when each one runs.
 *
 * - **Kept in its store,** each step written before the next: a job's index entry in `jobs` (no
 *   prompt, no answer), its request in `job-<id>` until it has run, its images as files
 *   (`job-<id>-<n>`) until then, and its answer in `job-<id>` once it has one.
 * - **A restart neither loses nor repeats one:** a job still `pending` (never sent) runs after the
 *   restart; one `running` (its request out when the process stopped, perhaps billed) is never sent
 *   again: it fails `interrupted`, for its caller to decide, rather than paying twice.
 * - **An idempotency key:** a caller's `key` names its job; submitting the same key again, from the
 *   same node, answers the job kept under it, whatever its state, rather than a new paid call; a
 *   retry is a new key.
 * - **Waited for** (D209): `wait` resolves with a job's end, and rejects as the connector stops, for
 *   its caller to wait again by its id after the restart; no stop waits on a model.
 * - **When a pending job may start** is the flow rules' (D211, `anthropic-flow.ts`): the owner's
 *   hold, a cost cap over a rolling 24 hours, a parallel limit; the pending jobs start in their
 *   order, the highest priority first, then the oldest. The hold and the costs counted against the
 *   cap are kept with the index, so that a restart keeps both.
 */
import {
  type Clock,
  type Media,
  mediaOfFile,
  type Store,
  type TimerHandle,
} from '@megabottron1999/core';
import crypto from 'node:crypto';
import { z } from 'zod';
import { type Rules, type Spent, type Waits, waits, windowOf } from './anthropic-flow.ts';
import { dollars } from './spend.ts';

/** The index document. */
export const JOBS_DOC = 'jobs';
/**
 * Why a `wait` rejects as the connector stops (D209): it is not drained, and a restart is not held
 * for it; the caller keeps the job's id and waits again once the connector runs.
 */
export const RESTARTING =
  'restarting: the connector stopped before the job ended; wait for it again by its id once it runs';
/** The jobs ended kept (with their answers), the newest; older ones are forgotten. */
export const ENDED_KEPT = 200;
/** Why a job whose request was out when the process stopped failed: it is not sent again. */
export const INTERRUPTED =
  'interrupted: the process stopped while its request was out; it may have been billed, and is not sent again';

/**
 * What an error of the job API is (D213), stable where its message is words: a module branches on
 * `code`, never on the text.
 *
 * Thrown by a call (an `Error` of class `JobError`, its `code` one of these):
 * - `no-job`: `wait` for a job not kept (never submitted, or forgotten);
 * - `restarting`: `wait` as the connector stops (`RESTARTING`): wait again by the id once it runs;
 * - `refused`: `submit` refused the request before keeping it (images the API would refuse, a schema
 *   JSON Schema cannot hold): nothing kept or paid;
 * - `owner-only`: `hold` called by a node.
 *
 * A failed job's (its `code` beside its `error`, in its reads, its answer and `anthropic.failed`):
 * - `interrupted`: its request was out when the process stopped (`INTERRUPTED`), never sent again;
 * - `no-key`: its node has no API key (`NEEDS_KEY`);
 * - `refusal`: the model refused to answer;
 * - `cut-short`: the answer reached its `maxTokens`;
 * - `unreadable`: the answer did not fit its schema;
 * - `api-error`: the API answered an error (a key refused, an image too large, an overload…);
 * - `lost`: its request was not found in the store when it was to run;
 * - `error`: anything else (and a job failed before D213, whose entry kept no code).
 */
export const JOB_ERROR_CODES = [
  'no-job',
  'restarting',
  'refused',
  'owner-only',
  'interrupted',
  'no-key',
  'refusal',
  'cut-short',
  'unreadable',
  'api-error',
  'lost',
  'error',
] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

/** An error the job API throws or rejects with (D213): its message, and its stable `code`. */
export class JobError extends Error {
  readonly code: JobErrorCode;
  constructor(code: JobErrorCode, message: string) {
    super(message);
    this.name = 'JobError';
    this.code = code;
  }
}

/** Whether a value is an error of the job API, with its code (D213). */
export const isJobError = (e: unknown): e is JobError =>
  e instanceof Error && typeof (e as { code?: unknown }).code === 'string' && e.name === 'JobError';

export const JOB_STATES = ['pending', 'running', 'done', 'failed'] as const;
export type JobState = (typeof JOB_STATES)[number];

/** A job, as its index keeps it: who asked, how, where it is; never its prompt or its answer. */
export interface JobEntry {
  id: string;
  /** The calling node (`ActionCall.node`), `(owner)` for the panel. */
  node: string;
  key?: string;
  for?: string;
  priority: number;
  state: JobState;
  /** When it was submitted, and when it entered its state, in milliseconds. */
  submitted: number;
  since: number;
  /** The model asked: the request's, else the configuration's at its submission. */
  model: string;
  /** Its cost in USD once ended, `null` when unknown (no price, or interrupted). */
  usd?: number | null;
  error?: string;
  /** Why it failed, stable (D213); none on a job failed before it. */
  code?: JobErrorCode;
}

/** A request as kept: JSON, its schema as JSON Schema, its images as files. */
export interface KeptRequest {
  system?: string;
  prompt: string;
  model?: string;
  maxTokens?: number;
  effort?: string;
  cacheTtl?: string;
  schema?: Record<string, unknown>;
  /** How many images it has, kept as `job-<id>-<n>`. */
  images?: number;
}

/** A request as a job runs it: the kept one, its schema a zod one again, its images read back. */
export interface JobRequest extends Omit<KeptRequest, 'schema' | 'images'> {
  schema?: z.ZodType;
  images?: readonly Media[];
}

/** What a job's run answered: its answer (`AskResult`), its cost (`undefined` when nothing was called). */
export interface RunResult {
  result:
    | { ok: true; [k: string]: unknown }
    | { ok: false; error: string; code?: JobErrorCode; [k: string]: unknown };
  usd?: number | null;
}

/** A job's view in the reads: its entry, its times as ISO strings, and its answer once ended. */
export const jobView = z.object({
  id: z.string(),
  node: z.string().describe('The node that submitted it, (owner) for the panel'),
  key: z.string().optional(),
  for: z.string().optional(),
  priority: z.number(),
  state: z.enum(JOB_STATES).describe('pending, running (its request out), done, failed'),
  submitted: z.string(),
  since: z.string().describe('In this state since'),
  model: z.string(),
  usd: z.number().nullable().optional().describe('Its cost once ended; null when unknown'),
  error: z.string().optional(),
  code: z.enum(JOB_ERROR_CODES).optional().describe('Why it failed, stable (D213)'),
  waits: z.string().optional().describe('Why it waits, while pending (D211)'),
});
export type JobView = z.infer<typeof jobView>;

/**
 * The flow rules as they stand (D211), its `flow` read: the hold, the parallel limit, the cap and
 * what the window holds, and why the queue waits, if it does.
 */
export const flowView = z.object({
  held: z.boolean().describe('Held by the owner: nothing new starts'),
  parallel: z.number().describe('Running at once, at most'),
  running: z.number().describe('Running'),
  pending: z.number().describe('Pending'),
  cap: z.number().nullable().describe('Cap over 24 h, in USD; null: none'),
  capText: z.string().describe('Cap over 24 h'),
  spent: z.number().describe('Spent in the last 24 h, in USD, an unknown cost at the estimate'),
  spentText: z.string().describe('Spent in 24 h'),
  unknown: z.number().describe('Costs unknown in 24 h'),
  waits: z.string().optional().describe('Why the queue waits'),
  next: z.string().optional().describe('The cap lets the next start at'),
});
export type FlowView = z.infer<typeof flowView>;

const iso = (t: number): string => new Date(t).toISOString();
export const viewOf = (j: JobEntry): JobView => ({
  id: j.id,
  node: j.node,
  ...(j.key === undefined ? {} : { key: j.key }),
  ...(j.for === undefined ? {} : { for: j.for }),
  priority: j.priority,
  state: j.state,
  submitted: iso(j.submitted),
  since: iso(j.since),
  model: j.model,
  ...(j.usd === undefined ? {} : { usd: j.usd }),
  ...(j.error === undefined ? {} : { error: j.error }),
  ...(j.state === 'failed' ? { code: j.code ?? 'error' } : {}),
});

/** A job once ended, as `job` reads it and `wait` resolves with it: its answer as `result`. */
export type Ended = JobView & { result?: RunResult['result'] };

/** What a job's document holds: its request until it has run, then its answer. */
interface JobDoc {
  request?: KeptRequest;
  result?: RunResult['result'];
}

const docOf = (id: string): string => `job-${id}`;
const imageOf = (id: string, n: number): string => `job-${id}-${String(n)}`;
/** A schema as JSON Schema, refused (`refused`, D213) when JSON Schema cannot hold it. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  try {
    return z.toJSONSchema(schema) as Record<string, unknown>;
  } catch (e) {
    throw new JobError('refused', e instanceof Error ? e.message : String(e));
  }
}
const ended = (j: JobEntry): boolean => j.state === 'done' || j.state === 'failed';

export interface JobsOptions {
  store: Store;
  clock: Clock;
  /** The model a request names none of: the configuration's. */
  model: string;
  /** Runs a request for a node: the model's call and its logging (D117). */
  run: (request: JobRequest, node: string) => Promise<RunResult>;
  /** A job ended: its event (`anthropic.done` or `.failed`). */
  ended: (job: Readonly<JobEntry>) => void;
  /** A job its restart failed `interrupted`: its cost unknown, logged as a call (D117). */
  interrupted: (job: Readonly<JobEntry>) => void;
  /** The configuration's rules (D211), read at each use, so that a live change holds at once. */
  rules: () => Omit<Rules, 'held'>;
}

/** The index document: the jobs, the owner's hold, the costs of the last 24 hours (D211). */
interface JobsDoc {
  jobs: JobEntry[];
  held?: boolean;
  spent?: Spent[];
}

export interface Submission {
  request: JobRequest;
  node: string;
  key?: string;
  for?: string;
  priority?: number;
}

/** The connector's jobs, kept in its store. */
export class Jobs {
  readonly #o: JobsOptions;
  readonly #jobs: JobEntry[];
  /** The zod schemas of the jobs submitted in this process; a restart rebuilds them from JSON. */
  readonly #schemas = new Map<string, z.ZodType>();
  /** The jobs interrupted by the last stop, told at `start`. */
  #interrupted: JobEntry[] = [];
  /** The callers waiting for a job's end (D209), by its id; in this process only. */
  readonly #waiting = new Map<
    string,
    { resolve: (j: Ended) => void; reject: (e: Error) => void }[]
  >();
  #started = false;
  #stopped = false;
  /** The owner's hold (D211), kept. */
  #held: boolean;
  /** The costs counted against the cap, the last 24 hours', kept. */
  #spent: Spent[];
  /** When the cap lets the queue go on: its timer. */
  #timer: TimerHandle | undefined;

  constructor(o: JobsOptions) {
    this.#o = o;
    const doc = o.store.read<JobsDoc>(JOBS_DOC);
    this.#jobs = doc?.jobs ?? [];
    this.#held = doc?.held === true;
    this.#spent = doc?.spent ?? [];
    // A request out when the process stopped is not sent again (D207): it may have been billed,
    // so it counts against the cap, its cost unknown, from when it started (D211).
    for (const j of this.#jobs.filter((x) => x.state === 'running')) {
      this.#spent.push({ t: j.since, usd: null });
      this.#end(j, { ok: false, error: INTERRUPTED, code: 'interrupted' }, null);
      this.#interrupted.push(j);
    }
    if (this.#interrupted.length > 0) this.#save();
  }

  /** Running (every node started): the interrupted jobs told, the pending ones started as the rules let them. */
  start(): void {
    this.#started = true;
    for (const j of this.#interrupted) {
      this.#o.interrupted(j);
      this.#told(j);
    }
    this.#interrupted = [];
    this.#pump();
  }

  /**
   * Stopped: what a call answers after it is not written (the next start owns the store), and every
   * wait rejected at once (D209), `RESTARTING`, rather than holding the stop.
   */
  stop(): void {
    this.#stopped = true;
    this.#o.clock.clearTimeout(this.#timer);
    const all = [...this.#waiting.values()].flat();
    this.#waiting.clear();
    for (const w of all) w.reject(new JobError('restarting', RESTARTING));
  }

  /**
   * A job's end (D209): resolves with the job as `job` reads it once ended, its answer as `result`,
   * at once for one ended already; rejects for a job not kept, and as the connector stops
   * (`RESTARTING`), when the caller waits again after the restart, by the id it kept.
   */
  wait(id: string): Promise<Ended> {
    const j = this.#jobs.find((x) => x.id === id);
    if (j === undefined) return Promise.reject(new JobError('no-job', `no job ${id} is kept`));
    if (ended(j)) return Promise.resolve(this.job(id) as Ended);
    if (this.#stopped) return Promise.reject(new JobError('restarting', RESTARTING));
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, [...(this.#waiting.get(id) ?? []), { resolve, reject }]);
    });
  }

  /**
   * The owner's hold (D211), kept across a restart: held, nothing new starts and the running jobs
   * finish; released, the queue goes on at once.
   */
  hold(held: boolean): FlowView {
    this.#held = held;
    this.#save();
    this.#pump();
    return this.flow();
  }

  /** The rules changed (a live config, D205): the queue looked at again. */
  reconsider(): void {
    this.#pump();
  }

  /** The flow rules as they stand: its `flow` read. */
  flow(): FlowView {
    const rules = this.#rules();
    const w = windowOf(this.#spent, this.#o.clock.now());
    const pending = this.#count('pending');
    const why = pending === 0 ? undefined : this.#waits();
    return {
      held: rules.held,
      parallel: rules.parallel,
      running: this.#count('running'),
      pending,
      cap: rules.capUsd ?? null,
      capText: rules.capUsd === undefined ? 'none' : dollars(rules.capUsd),
      spent: w.usd,
      spentText: w.unknown === 0 ? dollars(w.usd) : `${dollars(w.usd)} (${w.unknown} estimated)`,
      unknown: w.unknown,
      ...(why === undefined ? {} : { waits: why.why }),
      ...(why?.next === undefined ? {} : { next: iso(why.next) }),
    };
  }

  /** A job ended: its event, and its waits resolved. */
  #told(j: JobEntry): void {
    this.#o.ended(j);
    const theirs = this.#waiting.get(j.id) ?? [];
    this.#waiting.delete(j.id);
    for (const w of theirs) w.resolve(this.job(j.id) as Ended);
  }

  /**
   * A job submitted, or the one kept under its key: its id, its state, and whether it was there
   * already. Throws for a schema JSON Schema cannot hold; nothing is kept then.
   */
  submit(s: Submission): { id: string; state: JobState; existing: boolean } {
    if (s.key !== undefined) {
      const kept = this.#jobs.find((j) => j.node === s.node && j.key === s.key);
      if (kept !== undefined) return { id: kept.id, state: kept.state, existing: true };
    }
    const r = s.request;
    const kept: KeptRequest = {
      ...(r.system === undefined ? {} : { system: r.system }),
      prompt: r.prompt,
      ...(r.model === undefined ? {} : { model: r.model }),
      ...(r.maxTokens === undefined ? {} : { maxTokens: r.maxTokens }),
      ...(r.effort === undefined ? {} : { effort: r.effort }),
      ...(r.cacheTtl === undefined ? {} : { cacheTtl: r.cacheTtl }),
      ...(r.schema === undefined ? {} : { schema: jsonSchemaOf(r.schema) }),
      ...(r.images === undefined || r.images.length === 0 ? {} : { images: r.images.length }),
    };
    const t = this.#o.clock.now();
    const job: JobEntry = {
      id: crypto.randomUUID(),
      node: s.node,
      ...(s.key === undefined ? {} : { key: s.key }),
      ...(s.for === undefined ? {} : { for: s.for }),
      priority: s.priority ?? 0,
      state: 'pending',
      submitted: t,
      since: t,
      model: r.model ?? this.#o.model,
    };
    // Its request and images first, then its entry: a crash between them leaves no job.
    for (const [n, image] of (r.images ?? []).entries())
      this.#o.store.files.write(imageOf(job.id, n), image.data, { type: image.mime });
    this.#o.store.write(docOf(job.id), { request: kept } satisfies JobDoc);
    if (r.schema !== undefined) this.#schemas.set(job.id, r.schema);
    this.#jobs.push(job);
    this.#save();
    // Started after the caller has its id, so that it hears the end of a job it knows.
    if (this.#started) void Promise.resolve().then(() => this.#pump());
    return { id: job.id, state: job.state, existing: false };
  }

  /** A job and its answer once ended, or null for one not kept. */
  job(id: string): Ended | null {
    const j = this.#jobs.find((x) => x.id === id);
    if (j === undefined) return null;
    const result = ended(j) ? this.#o.store.read<JobDoc>(docOf(id))?.result : undefined;
    return { ...viewOf(j), ...(result === undefined ? {} : { result }) };
  }

  /** The queue: pending in the order they would start, the rest newest first. */
  queue(): Record<JobState, JobView[]> {
    const newest = (a: JobEntry, b: JobEntry): number => b.since - a.since;
    const of = (state: JobState): JobEntry[] => this.#jobs.filter((j) => j.state === state);
    const why = this.#waits();
    return {
      pending: this.#pending().map((j) => ({
        ...viewOf(j),
        ...(why === undefined ? {} : { waits: why.why }),
      })),
      running: of('running').sort(newest).map(viewOf),
      done: of('done').sort(newest).map(viewOf),
      failed: of('failed').sort(newest).map(viewOf),
    };
  }

  /** The pending jobs in the order they start: the highest priority first, then the oldest. */
  #pending(): JobEntry[] {
    return this.#jobs
      .filter((j) => j.state === 'pending')
      .sort((a, b) => b.priority - a.priority || a.submitted - b.submitted);
  }

  #count(state: JobState): number {
    return this.#jobs.filter((j) => j.state === state).length;
  }

  #rules(): Rules {
    return { ...this.#o.rules(), held: this.#held };
  }

  /** Why no pending job may start now, or undefined (D211). */
  #waits(): Waits | undefined {
    return waits(this.#rules(), this.#spent, this.#count('running'), this.#o.clock.now());
  }

  /**
   * Starts the pending jobs in their order while the rules let one start; the first that may not
   * holds the rest. Held by the cap, it looks again when enough has left the window.
   */
  #pump(): void {
    if (this.#stopped || !this.#started) return;
    this.#o.clock.clearTimeout(this.#timer);
    this.#timer = undefined;
    for (const j of this.#pending()) {
      const why = this.#waits();
      if (why === undefined) {
        void this.#run(j);
        continue;
      }
      if (why.next !== undefined)
        this.#timer = this.#o.clock.setTimeout(
          () => this.#pump(),
          Math.max(0, why.next - this.#o.clock.now())
        );
      return;
    }
  }

  /** Runs a job: marked running (kept) before its request goes, its end kept, then told. */
  async #run(j: JobEntry): Promise<void> {
    const request = this.#request(j);
    if (request === undefined) {
      this.#end(j, { ok: false, error: 'its request was lost', code: 'lost' });
      this.#save();
      this.#told(j);
      return;
    }
    this.#enter(j, 'running');
    this.#save();
    let ran: RunResult;
    try {
      ran = await this.#o.run(request, j.node);
    } catch (e) {
      ran = {
        result: { ok: false, error: e instanceof Error ? e.message : String(e), code: 'error' },
      };
    }
    if (this.#stopped) return;
    // What it cost counts against the cap (D211); nothing when nothing was called.
    if (ran.usd !== undefined) this.#spent.push({ t: this.#o.clock.now(), usd: ran.usd });
    this.#end(j, ran.result, ran.usd);
    this.#save();
    this.#told(j);
    this.#pump();
  }

  /** A job's request as it runs: its schema, its images read back; undefined if lost. */
  #request(j: JobEntry): JobRequest | undefined {
    const kept = this.#o.store.read<JobDoc>(docOf(j.id))?.request;
    if (kept === undefined) return undefined;
    const { schema, images, ...rest } = kept;
    const zod =
      this.#schemas.get(j.id) ?? (schema === undefined ? undefined : z.fromJSONSchema(schema));
    const media: Media[] = [];
    for (let n = 0; n < (images ?? 0); n++) {
      const m = mediaOfFile(this.#o.store.files, imageOf(j.id, n));
      if (m === undefined) return undefined;
      media.push(m);
    }
    return {
      ...rest,
      ...(zod === undefined ? {} : { schema: zod }),
      ...(media.length === 0 ? {} : { images: media }),
    };
  }

  #enter(j: JobEntry, state: JobState): void {
    j.state = state;
    j.since = this.#o.clock.now();
  }

  /** Ends a job: its answer kept in place of its request, its images deleted. */
  #end(j: JobEntry, result: RunResult['result'], usd?: number | null): void {
    this.#enter(j, result.ok ? 'done' : 'failed');
    if (usd !== undefined) j.usd = usd;
    if (!result.ok) {
      j.error = result.error;
      j.code = result.code ?? 'error';
    } else if (typeof result['model'] === 'string') j.model = result['model'];
    const images = this.#o.store.read<JobDoc>(docOf(j.id))?.request?.images ?? 0;
    for (let n = 0; n < images; n++) this.#o.store.files.delete(imageOf(j.id, n));
    this.#o.store.write(docOf(j.id), { result } satisfies JobDoc);
    this.#schemas.delete(j.id);
  }

  /**
   * Keeps the index, the oldest ended jobs beyond `ENDED_KEPT` forgotten with their documents, the
   * hold, and the costs still in the cap's window.
   */
  #save(): void {
    this.#spent = windowOf(this.#spent, this.#o.clock.now()).entries;
    const old = this.#jobs.filter(ended).sort((a, b) => a.since - b.since);
    for (const j of old.slice(0, Math.max(0, old.length - ENDED_KEPT))) {
      this.#jobs.splice(this.#jobs.indexOf(j), 1);
      this.#o.store.remove(docOf(j.id));
    }
    this.#o.store.write(JOBS_DOC, {
      jobs: this.#jobs,
      ...(this.#held ? { held: true } : {}),
      ...(this.#spent.length === 0 ? {} : { spent: this.#spent }),
    } satisfies JobsDoc);
  }
}
