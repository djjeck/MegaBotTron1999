/**
 * The errors of a job API (bot-os.md D213), shared: a plugin that runs requests as jobs (the
 * `anthropic` connector's, D207, or a module's node that runs its own) throws and rejects with
 * them, and a caller branches on their stable `code`, never on their words. In the core, so that
 * neither needs the other's code to tell one.
 *
 * Every code is the core's: none names a service, each a way that a job, or a call about one, ends
 * badly. A plugin whose failure fits none uses `error`; a new cause is added here, with its
 * decision.
 */

/**
 * What an error of a job API is (D213), stable where its message is words.
 *
 * Thrown by a call (an `Error` of class `JobError`, its `code` one of these):
 * - `no-job`: a wait for a job not kept (never submitted, or forgotten);
 * - `restarting`: a wait as the plugin stops: wait again by the id once it runs;
 * - `refused`: a submit refused the request before keeping it (an input the service would refuse):
 *   nothing kept or paid;
 * - `owner-only`: a call that only the owner may make, called by a node.
 *
 * A failed job's (its `code` beside its `error`, in its reads, its answer and its failure event):
 * - `interrupted`: its request was out when the process stopped, never sent again;
 * - `no-key`: its node has no credential to call the service with;
 * - `refusal`: the model refused to answer;
 * - `cut-short`: the answer reached its length limit;
 * - `unreadable`: the answer did not fit its schema;
 * - `api-error`: the service answered an error (a key refused, an input too large, an overload…);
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

/** An error a job API throws or rejects with (D213): its message, and its stable `code`. */
export class JobError extends Error {
  readonly code: JobErrorCode;
  constructor(code: JobErrorCode, message: string) {
    super(message);
    this.name = 'JobError';
    this.code = code;
  }
}

/**
 * Whether a value is an error of a job API, with its code (D213). By its name and its code, not
 * `instanceof`, so that it tells one from another copy of the core too.
 */
export const isJobError = (e: unknown): e is JobError =>
  e instanceof Error && typeof (e as { code?: unknown }).code === 'string' && e.name === 'JobError';
