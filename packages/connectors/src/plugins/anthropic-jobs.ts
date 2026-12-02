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
 * - **When a pending job may start** is the policy's (`MayStart`): in phase 1 every job starts at
 *   once, as `ask` did; a spending cap, a hold or priorities decide it there later.
 */
import { type Clock, type Media, mediaOfFile, type Store } from '@megabottron1999/core';
import crypto from 'node:crypto';
import { z } from 'zod';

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
  result: { ok: true; [k: string]: unknown } | { ok: false; error: string; [k: string]: unknown };
  usd?: number | null;
}

/**
 * Whether a pending job may start now (D207's seam for the flow rules): given the job and those
 * running. Phase 1's starts every job at once.
 */
export type MayStart = (job: Readonly<JobEntry>, running: readonly Readonly<JobEntry>[]) => boolean;
export const startAtOnce: MayStart = () => true;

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
});
export type JobView = z.infer<typeof jobView>;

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
  mayStart?: MayStart;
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
  readonly #waits = new Map<
    string,
    { resolve: (j: Ended) => void; reject: (e: Error) => void }[]
  >();
  #started = false;
  #stopped = false;

  constructor(o: JobsOptions) {
    this.#o = o;
    this.#jobs = o.store.read<{ jobs: JobEntry[] }>(JOBS_DOC)?.jobs ?? [];
    // A request out when the process stopped is not sent again (D207): it may have been billed.
    for (const j of this.#jobs.filter((x) => x.state === 'running')) {
      this.#end(j, { ok: false, error: INTERRUPTED }, null);
      this.#interrupted.push(j);
    }
    if (this.#interrupted.length > 0) this.#save();
  }

  /** Running (every node started): the interrupted jobs told, the pending ones started as the policy lets them. */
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
    const waits = [...this.#waits.values()].flat();
    this.#waits.clear();
    for (const w of waits) w.reject(new Error(RESTARTING));
  }

  /**
   * A job's end (D209): resolves with the job as `job` reads it once ended, its answer as `result`,
   * at once for one ended already; rejects for a job not kept, and as the connector stops
   * (`RESTARTING`), when the caller waits again after the restart, by the id it kept.
   */
  wait(id: string): Promise<Ended> {
    const j = this.#jobs.find((x) => x.id === id);
    if (j === undefined) return Promise.reject(new Error(`no job ${id} is kept`));
    if (ended(j)) return Promise.resolve(this.job(id) as Ended);
    if (this.#stopped) return Promise.reject(new Error(RESTARTING));
    return new Promise((resolve, reject) => {
      this.#waits.set(id, [...(this.#waits.get(id) ?? []), { resolve, reject }]);
    });
  }

  /** A job ended: its event, and its waits resolved. */
  #told(j: JobEntry): void {
    this.#o.ended(j);
    const waits = this.#waits.get(j.id) ?? [];
    this.#waits.delete(j.id);
    for (const w of waits) w.resolve(this.job(j.id) as Ended);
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
      ...(r.schema === undefined
        ? {}
        : { schema: z.toJSONSchema(r.schema) as Record<string, unknown> }),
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
    return {
      pending: this.#pending().map(viewOf),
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

  /** Starts each pending job the policy lets start. */
  #pump(): void {
    if (this.#stopped) return;
    const mayStart = this.#o.mayStart ?? startAtOnce;
    for (const j of this.#pending()) {
      const running = this.#jobs.filter((x) => x.state === 'running');
      if (mayStart(j, running)) void this.#run(j);
    }
  }

  /** Runs a job: marked running (kept) before its request goes, its end kept, then told. */
  async #run(j: JobEntry): Promise<void> {
    const request = this.#request(j);
    if (request === undefined) {
      this.#end(j, { ok: false, error: 'its request was lost' });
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
      ran = { result: { ok: false, error: e instanceof Error ? e.message : String(e) } };
    }
    if (this.#stopped) return;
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
    if (!result.ok) j.error = result.error;
    else if (typeof result['model'] === 'string') j.model = result['model'];
    const images = this.#o.store.read<JobDoc>(docOf(j.id))?.request?.images ?? 0;
    for (let n = 0; n < images; n++) this.#o.store.files.delete(imageOf(j.id, n));
    this.#o.store.write(docOf(j.id), { result } satisfies JobDoc);
    this.#schemas.delete(j.id);
  }

  /** Keeps the index, the oldest ended jobs beyond `ENDED_KEPT` forgotten with their documents. */
  #save(): void {
    const old = this.#jobs.filter(ended).sort((a, b) => a.since - b.since);
    for (const j of old.slice(0, Math.max(0, old.length - ENDED_KEPT))) {
      this.#jobs.splice(this.#jobs.indexOf(j), 1);
      this.#o.store.remove(docOf(j.id));
    }
    this.#o.store.write(JOBS_DOC, { jobs: this.#jobs });
  }
}
