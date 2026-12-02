/**
 * The `anthropic` connector (docs/bot-os-api.md §5, bot-os.md D49): LLM access through the Claude
 * API, implemented once in the shell. It holds the API key, from a login in its node's panel
 * (`anthropic-login.ts`, bot-os.md D185: a key saved under a name in the keyring the `anthropic`
 * nodes share, or one saved already, picked by its name, P9), and runs requests to a model as jobs
 * (below): a prompt, an optional system prompt, and optionally a zod schema that the answer must fit
 * (structured output). A plugin reaches it through an interface input bound to it
 * (`ctx.use(port).actions.submit`), so that the edge is the permission (P6, P17). Nobody gets the
 * key. A request may show the model images (`images`, bot-os.md D152), sent before the prompt's
 * text, checked against the API's limits before the call.
 *
 * A refusal, an answer cut short, an unreadable one or an error of the API is a failed answer
 * (`ok: false`, with why), never an exception, so that a plugin's loop survives the network.
 *
 * A model connector (bot-os.md D117, its manifest's `model`): it logs every call itself, whoever
 * calls (`anthropic.call`: the calling node, the model, the tokens and the cost in USD from its
 * price table, `PRICES`, a model without one logged with its cost unknown and a warning), and keeps the
 * last 30 days by calling node and by model (`spend.ts`; the last 24 hours, 7 and 30 days, D184), on its card, its panel and its view
 * (`anthropic-view`, D177).
 *
 * A service connector (bot-os.md D148, its manifest's `chat: false`): its account has no chat, so
 * its node has no chat-in output and no chat-out input, only its `interface`, and the events output
 * of its jobs.
 *
 * **Jobs** (bot-os.md D207, `anthropic-jobs.ts`): `submit` takes a request (and a `key`, a
 * `priority`, a `for`) and answers a job id at once; the connector runs it, keeps it in
 * its store across a restart, and publishes its end (`anthropic.done`, `anthropic.failed`), whose
 * answer the `job` read gives, or `wait` (D209) resolves with, rejecting as the connector stops;
 * `jobs` reads its queue. When a job starts is its flow rules' (D211, `anthropic-flow.ts`): the
 * owner's hold, a cost cap over a rolling 24 hours, a parallel limit, by priority; `flow` reads
 * them, and its view shows the queue. `ask`, the call that held its caller for as long as the
 * model took, was removed once its callers had moved (D210): a module still bound to it is refused
 * at load, told what replaces it (its manifest's `interface.removed`).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  type ActionCall,
  definePlugin,
  isJobError,
  JOB_ERROR_CODES,
  JobError,
  type JobErrorCode,
  LoginNeeded,
  type ManifestInput,
  type Media,
  mediaRefusal,
  mediaSchema,
  type Plugin,
} from '@megabottron1999/core';
import { z } from 'zod';
import { PARALLEL, PRIORITY } from './anthropic-flow.ts';
import {
  flowView,
  JOB_STATES,
  Jobs,
  jobView,
  RESTARTING,
  type RunResult,
} from './anthropic-jobs.ts';
import { keyAtStart, KeyLogin } from './anthropic-login.ts';
import { ServiceConnector } from './service.ts';
import {
  type CallRecord,
  costOf,
  OWNER_CALLER,
  priceOf,
  type Prices,
  SPEND_WIDGET,
  spendCost,
  SpendLedger,
  spendStatus,
  spendTabs,
} from './spend.ts';

/**
 * What a module bound to the connector uses of its internal files, re-exported so that it imports
 * this module alone: the priorities by convention (D211), why a `wait` rejects as the connector
 * stops (D209), and the job API's errors and their codes (D213), the core's own, re-exported as
 * before they moved there, so that a module importing them from here keeps working.
 */
export { isJobError, JOB_ERROR_CODES, JobError, type JobErrorCode, PRIORITY, RESTARTING };

export const ANTHROPIC = 'anthropic';
/** Its view (bot-os.md D177, D211): its queue and what it spent, at `/v/<path>/`. */
export const ANTHROPIC_VIEW = 'anthropic-view';

/** A table of jobs in the view: the read `jobs`' list at `path`. */
const jobsTable = (label: string, path: string, columns: string[]) => ({
  show: 'table' as const,
  from: 'connector',
  read: 'jobs',
  path,
  label,
  columns: columns.map((c) =>
    c === 'submitted' || c === 'since' ? { path: c, format: 'datetime' as const } : c
  ),
  max: 20,
  empty: 'None',
});

/**
 * The anthropic connector's queue and spend as a view (D170, D177, D184, D211) of the connector
 * node wired to its `connector` input: the flow rules as they stand (held, the cap, spent, why the
 * queue waits), the hold and the rules to set, the jobs pending (in the order they start, with why
 * they wait), running and ended; then what it spent over the last 24 hours, 7 days and 30 days, by
 * calling node and by model.
 */
export const ANTHROPIC_VIEW_PAGE: NonNullable<ManifestInput['view']> = {
  title: 'Claude API',
  sections: [
    {
      show: 'keyValue',
      from: 'connector',
      read: 'flow',
      label: 'Queue',
      fields: [
        { path: 'held', label: 'Held' },
        { path: 'waits', label: 'Waits' },
        { path: 'pending', label: 'Pending' },
        { path: 'running', label: 'Running' },
        { path: 'parallel', label: 'At most' },
        { path: 'spentText', label: 'Spent in 24 h' },
        { path: 'capText', label: 'Cap' },
        { path: 'next', label: 'Next at', format: 'datetime' },
      ],
    },
    // What it spent (D184), as its spend's view showed it.
    spendCost(),
    {
      show: 'tabs',
      tabs: [
        {
          title: 'Queue',
          sections: [
            {
              show: 'form',
              from: 'connector',
              label: 'Hold',
              action: 'hold',
              current: { read: 'flow' },
              submit: 'Set',
            },
            {
              show: 'form',
              from: 'connector',
              label: 'Flow rules',
              config: ['capUsd', 'parallel'],
            },
            jobsTable('Pending', 'pending', ['node', 'for', 'priority', 'submitted', 'waits']),
            jobsTable('Running', 'running', ['node', 'for', 'priority', 'model', 'since']),
            jobsTable('Done', 'done', ['node', 'for', 'model', 'usd', 'since']),
            jobsTable('Failed', 'failed', ['node', 'for', 'error', 'usd', 'since']),
          ],
        },
        ...spendTabs(),
      ],
    },
  ],
};

/**
 * The anthropic connector's queue and spend as a view (`ANTHROPIC_VIEW_PAGE`), of the connector node
 * wired to its `connector` input.
 */
export function anthropicViewPlugin(): Plugin {
  return definePlugin({
    manifest: {
      id: ANTHROPIC_VIEW,
      kinds: ['view'],
      description:
        'A Claude API connector’s queue, its hold and its flow rules, and what it spent over the last 24 hours, 7 days and 30 days, by node and by model',
      inputs: {
        connector: {
          type: 'interface',
          plugin: ANTHROPIC,
          optional: true,
          help: 'The anthropic connector it shows',
        },
      },
      view: ANTHROPIC_VIEW_PAGE,
    },
    create: () => ({}),
  });
}
/** The model when neither the request nor the configuration names one. */
export const DEFAULT_MODEL = 'claude-opus-5-5';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
/** How long the API keeps a cached system prompt: its default five minutes, or an hour. */
export const CACHE_TTLS = ['5m', '1h'] as const;
export type CacheTtl = (typeof CACHE_TTLS)[number];

/** The day the prices were read from Anthropic's published pricing. */
export const PRICES_AS_OF = '2026-11-03';

/** A price whose cache writes cost 1.25 times its input for 5 minutes, and twice for an hour. */
const priced = (input: number, output: number, cacheRead: number) => ({
  input,
  output,
  cacheWrite5m: input * 1.25,
  cacheWrite1h: input * 2,
  cacheRead,
});

/**
 * The current Claude models' prices, in USD per million tokens, as Anthropic publishes them for its
 * own API (`PRICES_AS_OF`): input, output, cache writes (5 minutes: 1.25 times the input; an hour:
 * twice), cache reads. Claude Haiku 5.5's are five times higher for a prompt over 100K tokens.
 * Kept here, not in the config, so that a release updates it (bot-os.md D117); a model not here is
 * logged with its cost unknown. The cache reads marked "derived" are not published per model: they
 * follow the published rule of about a tenth of the input price.
 */
export const PRICES: Prices = {
  'claude-fable-5-2': priced(8, 40, 0.2),
  'claude-mythos-5-2': priced(8, 40, 0.2),
  'claude-fable-5-1': priced(10, 50, 0.25),
  'claude-mythos-5-1': priced(10, 50, 0.25),
  'claude-fable-5': priced(10, 50, 1),
  'claude-mythos-5': priced(10, 50, 1),
  'claude-opus-5-5': priced(4, 20, 0.2),
  'claude-opus-5': priced(5, 25, 0.5), // cache read derived
  'claude-opus-4-8': priced(5, 25, 0.5), // cache read derived
  'claude-opus-4-7': priced(5, 25, 0.5), // cache read derived
  'claude-opus-4-6': priced(5, 25, 0.5), // cache read derived
  'claude-sonnet-5-5': priced(2, 10, 0.1),
  'claude-sonnet-5': priced(2, 10, 0.2), // cache read derived
  'claude-sonnet-4-6': priced(3, 15, 0.3), // cache read derived
  'claude-haiku-5-5': {
    ...priced(0.1, 0.5, 0.01), // cache read derived
    over: { promptTokens: 100_000, ...priced(0.5, 2.5, 0.05) }, // cache read derived
  },
  'claude-haiku-4-5': priced(1, 5, 0.1), // cache read derived
};

export const anthropicConfig = z.object({
  model: z.string().min(1).default(DEFAULT_MODEL).describe('The model asked by default'),
  maxTokens: z
    .number()
    .int()
    .positive()
    .default(16_000)
    .describe('The longest answer, in tokens, by default'),
  effort: z
    .enum(EFFORTS)
    .optional()
    .describe('How hard the model thinks by default; the model’s own default when unset'),
  cacheTtl: z
    .enum(CACHE_TTLS)
    .default('5m')
    .describe(
      'How long the system prompt stays cached: 5m (the API’s default), or 1h for calls further apart (a dearer write)'
    ),
  parallel: z
    .number()
    .int()
    .positive()
    .default(PARALLEL)
    .describe('How many jobs run at once, at most (D211)'),
  capUsd: z
    .number()
    .positive()
    .optional()
    .describe(
      'The most it may spend over a rolling 24 hours, in USD, the same for every caller; none: no cap (D211)'
    ),
  // No `prices`: the price table is the code's (`PRICES`, D117). A config saved when it had one
  // still loads: this schema, not a strict one, drops a key it does not know.
});

/** The media types an image may have (bot-os.md D152): the Messages API's. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/**
 * The Messages API's limits on images, checked before the call (D152), from Anthropic's vision
 * guide, "Request limits" (https://platform.claude.com/docs/en/build-with-claude/vision, read on
 * 2026-11-21), each the lowest that holds for every model, so that a release updates them:
 * - `IMAGES_MAX`: images per request: 100 for a model with a 200K-token context window, 600 for the
 *   others.
 * - `IMAGE_MAX_BASE64`: an image's size, base64-encoded: 10 MB on the Claude API, taken as
 *   10,000,000 bytes.
 * - `REQUEST_MAX`: the whole request: 128 MB on the Claude API, counted as the images base64-encoded
 *   and the prompts' UTF-8, taken as 128,000,000 bytes less a margin for the rest of the request.
 * Not checked here: an image's size in pixels (8000 by 8000 at most, and less in a request of more
 * than 20 images), which only decoding it tells; the API refuses it, and its error is the answer.
 */
export const IMAGES_MAX = 100;
export const IMAGE_MAX_BASE64 = 10_000_000;
export const REQUEST_MAX = 128_000_000 - 1_000_000;

/** What a job asks (`ask` asked it until D210). */
export interface AskRequest<T = unknown> {
  /** The fixed instructions, cached by the API between calls that share them. */
  system?: string;
  prompt: string;
  /**
   * Images the model sees with the prompt (D152), sent before its text in the user's turn: each a
   * `Media` (D153) of `IMAGE_TYPES`, within the API's limits (`IMAGES_MAX`, `IMAGE_MAX_BASE64`,
   * `REQUEST_MAX`); a width and a height are not sent.
   */
  images?: readonly Media[];
  model?: string;
  maxTokens?: number;
  effort?: Effort;
  /** How long the system prompt stays cached; the configuration's `cacheTtl` by default. */
  cacheTtl?: CacheTtl;
  /** The shape the answer must have: it is returned parsed, as `output`. */
  schema?: z.ZodType<T>;
}

export interface AskUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** What a job answers: the text, and the parsed output when a schema was given; or why not. */
export type AskResult<T = unknown> =
  | { ok: true; text: string; output?: T; model: string; usage: AskUsage }
  | { ok: false; error: string; code: JobErrorCode; usage?: AskUsage };

/** The call a job makes (`askWith`). */
export type Ask = <T = unknown>(request: AskRequest<T>) => Promise<AskResult<T>>;

/** The part of the SDK's client that a job's call uses. */
export type AnthropicClient = Pick<Anthropic, 'messages'>;

const askInput = z.object({
  system: z.string().optional(),
  prompt: z.string().min(1),
  images: z.array(mediaSchema).optional(),
  model: z.string().min(1).optional(),
  maxTokens: z.number().int().positive().optional(),
  effort: z.enum(EFFORTS).optional(),
  cacheTtl: z.enum(CACHE_TTLS).optional(),
  schema: z.custom<z.ZodType>((v) => v instanceof z.ZodType, 'a zod schema').optional(),
});

const usage = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
});

const askOutput = z.union([
  z.object({
    ok: z.literal(true),
    text: z.string(),
    output: z.unknown().optional(),
    model: z.string(),
    usage,
  }),
  z.object({
    ok: z.literal(false),
    error: z.string(),
    code: z.enum(JOB_ERROR_CODES).optional().describe('Why it failed, stable (D213)'),
    usage: usage.optional(),
  }),
]);

/** What `submit` takes: the request, and how the job is told apart and ordered (D207). */
const submitInput = askInput.extend({
  key: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Its idempotency key, per calling node: the same key again answers the job kept under it, not a new call'
    ),
  priority: z
    .number()
    .int()
    .optional()
    .describe('Its order among the pending jobs, higher first; 0 by default'),
  for: z
    .string()
    .max(200)
    .optional()
    .describe('Whom or what it is for, in the caller’s words, echoed in its events and reads'),
});

/** What `submit` takes (D207). */
export type SubmitRequest<T = unknown> = AskRequest<T> & {
  key?: string;
  priority?: number;
  for?: string;
};

/** What `submit` answers: the job's id, its state, and whether its key named one already. */
export interface Submitted {
  id: string;
  state: (typeof JOB_STATES)[number];
  existing: boolean;
}

/** `submit`; the core tells it who calls (D117), which a caller does not pass. */
export type Submit = <T = unknown>(request: SubmitRequest<T>, call?: ActionCall) => Submitted;

/** A job as the `job` read gives it, with its answer once it ended (D207). */
export type JobAnswer = z.infer<typeof jobView> & { result?: AskResult };

/**
 * `wait` (D209): a job's end, as `job` reads it once ended; rejects as the connector stops
 * (`RESTARTING`), for the caller to wait again by its id once it runs, and for a job not kept.
 */
export type Wait = (input: { id: string }) => Promise<JobAnswer>;

/** A job's end, its connector's events (D207): who asked, and its cost; never its answer. */
const ending = {
  id: z.string(),
  node: z.string().describe('The node that submitted it'),
  key: z.string().optional(),
  for: z.string().optional(),
  usd: z.number().nullable().describe('Its cost in USD; null when unknown'),
};
export const JOB_DONE = `${ANTHROPIC}.done`;
export const JOB_FAILED = `${ANTHROPIC}.failed`;

/** An image's size base64-encoded, in bytes. */
const base64Size = (n: number): number => 4 * Math.ceil(n / 3);

/** A size in words: `512 B`, `1.2 MB`. */
const mb = (n: number): string => (n < 1_000_000 ? `${n} B` : `${(n / 1_000_000).toFixed(1)} MB`);

/**
 * Why the images of a request cannot go (D152), checked before the call: their number, each one
 * (`mediaRefusal`, D153: a `Media` of `IMAGE_TYPES`, its bytes the type it says), each one's size
 * and the request's; undefined when they can.
 */
export function imagesRefusal(
  r: Pick<AskRequest, 'images' | 'prompt' | 'system'>
): string | undefined {
  const images = r.images ?? [];
  if (images.length > IMAGES_MAX)
    return `${images.length} images, more than the ${IMAGES_MAX} a request may carry`;
  let total = Buffer.byteLength(r.prompt) + Buffer.byteLength(r.system ?? '');
  for (const [i, image] of images.entries()) {
    const which = `image ${i + 1}`;
    const refused = mediaRefusal(image, { mimes: IMAGE_TYPES });
    if (refused !== undefined) return `${which}: ${refused}`;
    const size = base64Size(image.data.byteLength);
    if (size > IMAGE_MAX_BASE64)
      return `${which}: ${mb(size)} base64-encoded, more than the ${mb(IMAGE_MAX_BASE64)} the API takes`;
    total += size;
  }
  if (total > REQUEST_MAX)
    return `the request would be ${mb(total)}, more than the ${mb(REQUEST_MAX)} the API takes`;
  return undefined;
}

/**
 * The user's turn: the prompt's text alone, or the images first, each a base64 image block, then
 * the text (D152).
 */
function contentOf(r: Pick<AskRequest, 'images' | 'prompt'>): Anthropic.MessageParam['content'] {
  if (r.images === undefined || r.images.length === 0) return r.prompt;
  return [
    ...r.images.map((image) => ({
      type: 'image' as const,
      source: {
        type: 'base64' as const,
        media_type: image.mime as ImageType,
        data: Buffer.from(image.data).toString('base64'),
      },
    })),
    { type: 'text' as const, text: r.prompt },
  ];
}

/** A job's call to a client, with the configuration's defaults. */
export function askWith(client: AnthropicClient, defaults: z.infer<typeof anthropicConfig>): Ask {
  return async <T>(r: AskRequest<T>): Promise<AskResult<T>> => {
    const refused = imagesRefusal(r);
    if (refused !== undefined) return { ok: false, error: refused, code: 'refused' };
    const effort = r.effort ?? defaults.effort;
    // The breakpoint after the system prompt: five minutes is the API's own default, so only an
    // hour is written out.
    const ttl = r.cacheTtl ?? defaults.cacheTtl;
    const cache_control =
      ttl === '1h' ? { type: 'ephemeral' as const, ttl } : { type: 'ephemeral' as const };
    const output_config = {
      ...(effort === undefined ? {} : { effort }),
      ...(r.schema === undefined ? {} : { format: zodOutputFormat(r.schema) }),
    };
    try {
      const response = await client.messages.parse({
        model: r.model ?? defaults.model,
        max_tokens: r.maxTokens ?? defaults.maxTokens,
        ...(r.system === undefined
          ? {}
          : { system: [{ type: 'text', text: r.system, cache_control }] }),
        messages: [{ role: 'user', content: contentOf(r) }],
        ...(Object.keys(output_config).length === 0 ? {} : { output_config }),
      });
      const u = response.usage;
      const used: AskUsage = {
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      };
      if (response.stop_reason === 'refusal')
        return { ok: false, error: 'refused', code: 'refusal', usage: used };
      if (response.stop_reason === 'max_tokens')
        return { ok: false, error: 'answer cut short', code: 'cut-short', usage: used };
      const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      if (r.schema === undefined) return { ok: true, text, model: response.model, usage: used };
      if (response.parsed_output === null || response.parsed_output === undefined)
        return { ok: false, error: 'unreadable answer', code: 'unreadable', usage: used };
      return {
        ok: true,
        text,
        output: response.parsed_output as T,
        model: response.model,
        usage: used,
      };
    } catch (error) {
      if (error instanceof Anthropic.APIError)
        return { ok: false, error: `API error ${error.message}`, code: 'api-error' };
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        code: 'error',
      };
    }
  };
}

export interface AnthropicPluginOptions {
  /** The account's name: `anthropic:<name>`; `api` by default. */
  name?: string;
  /** Makes the client from the key: the SDK's by default. */
  client?: (apiKey: string) => AnthropicClient;
  /**
   * Asks the API whether a key works, at the login (D185): a list of the models by default, which
   * spends nothing; rejects with the API's reason for a key it refuses.
   */
  check?: (apiKey: string) => Promise<unknown>;
}

/** What a module still bound to `actions.ask` is told at load (D210): what replaces it. */
export const ASK_REMOVED =
  'submit a job (actions.submit) and wait for its end (actions.wait), or hear it on the anthropic events; D207, D209, D210';

/** What a job answers on a node with no key: it needs a login (D185). */
export const NEEDS_KEY = 'it needs an API key: log in from its node';

/** The plugin: the Claude API's account, and its jobs. */
export function anthropicPlugin(o: AnthropicPluginOptions = {}): Plugin {
  const account = `anthropic:${o.name ?? 'api'}`;
  const makeClient = o.client ?? ((apiKey: string) => new Anthropic({ apiKey }));
  const check =
    o.check ?? ((apiKey: string) => new Anthropic({ apiKey }).models.list({ limit: 1 }));
  // The saved key each running node uses, by node (D185): a deleted key names who used it.
  const using = new Map<string, string>();
  return definePlugin({
    manifest: {
      id: ANTHROPIC,
      kinds: ['connector'],
      description: 'The Claude API: runs jobs that ask a model, with structured output',
      account,
      // A service connector (bot-os.md D148): its interface is its only port to it, no chat; its
      // events output tells its jobs' ends (D207).
      chat: false,
      games: { registers: [ANTHROPIC] },
      events: {
        [JOB_DONE]: z
          .object({ ...ending, model: z.string() })
          .describe('A job answered: its answer is in the job read'),
        [JOB_FAILED]: z
          .object({
            ...ending,
            error: z.string(),
            code: z.enum(JOB_ERROR_CODES).describe('Why it failed, stable (D213)'),
          })
          .describe('A job failed, with why (interrupted: it may have been billed, not resent)'),
      },
      model: true,
      // Its key from its node's panel (D185).
      login: true,
      config: anthropicConfig,
      // Read where they are used (D205, D211): a change holds at once, with no restart.
      configLive: ['parallel', 'capUsd'],
      widget: SPEND_WIDGET,
      interface: {
        state: {
          status: {
            help: 'What it spent over the last 24 hours, 7 days and 30 days, by calling node and by model',
            output: spendStatus,
          },
          job: {
            help: 'A job by its id: where it is, and once ended its answer; none if not kept',
            input: z.object({ id: z.string() }),
            output: jobView.extend({ result: askOutput.optional() }).nullable(),
          },
          flow: {
            help: 'Its flow rules as they stand: held or not, the parallel limit, the cap and what the last 24 hours spent, why the queue waits and when the cap lets it go on',
            output: flowView,
          },
          jobs: {
            help: 'Its queue: the jobs pending (in the order they start, with why they wait), running, and the latest done and failed',
            output: z.object({
              pending: z.array(jobView),
              running: z.array(jobView),
              done: z.array(jobView),
              failed: z.array(jobView),
            }),
          },
        },
        actions: {
          submit: {
            help: 'Submits a job: a prompt, optional images, an optional system prompt and a schema for the answer, and a key, a priority, whom it is for; answers its id at once, its end an event',
            input: submitInput,
            output: z.object({
              id: z.string(),
              state: z.enum(JOB_STATES),
              existing: z.boolean(),
            }),
          },
          wait: {
            help: 'Waits for a job’s end: the job as its read gives it once ended, its answer as result; rejects as the connector stops (restarting: wait again by its id)',
            input: z.object({ id: z.string() }),
            output: jobView.extend({ result: askOutput.optional() }),
          },
          hold: {
            help: 'The owner holds the queue (nothing new starts, the running jobs finish) or lets it go on; kept across a restart',
            input: z.object({ held: z.boolean().describe('Held') }),
            output: flowView,
          },
        },
        // `ask` held its caller for as long as the model took; its callers moved to jobs (D210).
        removed: { 'actions.ask': ASK_REMOVED },
      },
    },
    create: (ctx) => {
      const config = ctx.config as z.infer<typeof anthropicConfig>;
      const log = (line: string): void => ctx.log.info(line);
      // Its key's name in its own sealed store, the key in the keyring the nodes share (D123, D185).
      const kept = ctx.secrets?.store ?? ctx.store;
      const keyring = ctx.secrets?.shared ?? ctx.store;
      const start = keyAtStart(kept, keyring);
      if (start.source === 'store') using.set(ctx.id, start.name);
      const login = new KeyLogin({
        store: kept,
        keyring,
        clock: ctx.clock,
        node: ctx.id,
        start,
        using: () => using,
        claim: (name) => (name === undefined ? using.delete(ctx.id) : using.set(ctx.id, name)),
        check,
        remember: (value) => ctx.secrets?.remember(value),
        log,
      });
      const asked: Ask | undefined =
        start.source === undefined ? undefined : askWith(makeClient(start.key), config);
      const ledger = new SpendLedger(ctx.store, ctx.clock);
      const unpriced = new Set<string>();
      /** Logs a call and counts it; its cost, null for a model of no price. */
      const logged = (r: AskRequest, result: AskResult, node: string): number | null => {
        const model = result.ok ? result.model : (r.model ?? config.model);
        const used = result.usage ?? {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        };
        const price = priceOf(PRICES, model);
        if (price === undefined && !unpriced.has(model)) {
          unpriced.add(model);
          ctx.log.warn(
            `no price for the model ${model}: its calls are logged with their cost unknown until a release prices it`
          );
        }
        const record: CallRecord = {
          node,
          model,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.error }),
          ...used,
          usd: price === undefined ? null : costOf(price, used, r.cacheTtl ?? config.cacheTtl),
        };
        // The images' count and bytes, never their content (D152).
        const images = r.images ?? [];
        ctx.record(`${ANTHROPIC}.call`, {
          ...record,
          ...(images.length === 0
            ? {}
            : {
                images: images.length,
                imageBytes: images.reduce((n, image) => n + image.data.byteLength, 0),
              }),
        });
        ledger.add(record);
        return record.usd;
      };
      /** A call and its log; no cost without a key, when nothing was called. */
      const run = async (r: AskRequest, node: string): Promise<RunResult> => {
        // No key: a failed answer, not a call, so its callers keep running (D185).
        if (asked === undefined) return { result: { ok: false, error: NEEDS_KEY, code: 'no-key' } };
        const result = await asked(r);
        return { result, usd: logged(r, result, node) };
      };
      const jobs = new Jobs({
        store: ctx.store,
        clock: ctx.clock,
        model: config.model,
        run: (r, node) => run(r as AskRequest, node),
        ended: (j) => {
          const who = {
            id: j.id,
            node: j.node,
            ...(j.key === undefined ? {} : { key: j.key }),
            ...(j.for === undefined ? {} : { for: j.for }),
            usd: j.usd ?? null,
          };
          if (j.state === 'done') ctx.bus.publish(JOB_DONE, { ...who, model: j.model });
          else
            ctx.bus.publish(JOB_FAILED, {
              ...who,
              error: j.error ?? 'failed',
              code: j.code ?? 'error',
            });
        },
        // Its request may have been billed: logged as a call of unknown cost (D117, D207).
        interrupted: (j) => {
          const record: CallRecord = {
            node: j.node,
            model: j.model,
            ok: false,
            error: 'interrupted',
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            usd: null,
          };
          ctx.record(`${ANTHROPIC}.call`, { ...record });
          ledger.add(record);
        },
        // The configuration in force at each use (D205), so that a live change holds at once.
        rules: () => {
          const now = ctx.config as z.infer<typeof anthropicConfig>;
          return { parallel: now.parallel, capUsd: now.capUsd };
        },
      });
      const submit: Submit = (r, call) => {
        const { key, priority, for: whom, ...request } = r;
        // Images the API would refuse are refused here, before anything is kept or paid (D152).
        const refused = imagesRefusal(request);
        if (refused !== undefined) throw new JobError('refused', refused);
        return jobs.submit({
          request: request as AskRequest,
          node: call?.node ?? OWNER_CALLER,
          ...(key === undefined ? {} : { key }),
          // The owner's job from the panel goes before the nodes' but a person's waiting (D211).
          ...(priority === undefined
            ? call?.node === undefined
              ? { priority: PRIORITY.owner }
              : {}
            : { priority }),
          ...(whom === undefined ? {} : { for: whom }),
        });
      };
      return {
        connector:
          asked === undefined
            ? new LoginNeeded(ctx.account ?? account, ANTHROPIC)
            : new ServiceConnector(ctx.account ?? account, ANTHROPIC),
        login,
        interface: {
          state: {
            status: () => ledger.status(),
            job: (input: { id: string }): JobAnswer | null =>
              jobs.job(input.id) as JobAnswer | null,
            jobs: () => jobs.queue(),
            flow: () => jobs.flow(),
          },
          actions: {
            submit,
            wait: (input: { id: string }) => jobs.wait(input.id) as Promise<JobAnswer>,
            // The owner's alone (D211): a node bound to it does not hold everyone's queue.
            hold: (input: { held: boolean }, call?: ActionCall) => {
              if (call?.node !== undefined)
                throw new JobError(
                  'owner-only',
                  'only the owner holds the queue, from its node or a view'
                );
              return jobs.hold(input.held);
            },
          },
        },
        cost: () => ({ spend: ledger.spend() }),
        // Once every node has started, so that its callers hear them: a job pending when the process
        // stopped runs now, and one that was running is told failed (D207).
        ready: () => jobs.start(),
        // Its cap or its parallel limit changed (D205): the queue looked at again at once.
        configChanged: () => jobs.reconsider(),
        stop: () => {
          jobs.stop();
          using.delete(ctx.id);
        },
      };
    },
  });
}
