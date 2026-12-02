/**
 * What a model connector spends (docs/bot-os.md D117), for any connector whose manifest says
 * `model`: each call's cost from a price table per model, a record of it in the event log, and the
 * last 30 days kept in its store, by calling node and by model (the last 24 hours by the hour, the
 * days before by the day, D184), so that the figures survive a restart without reading the log
 * back. Its `status` read says the last 24 hours, 7 days and 30 days; the connector's widget shows
 * them (D112), a view of it the rest (`SPEND_VIEW`, D177), and its `Instance.cost` gives the Costs
 * sheet the last 24 hours (D77).
 */
import {
  type Clock,
  type ManifestInput,
  type Spend,
  type Store,
  type Widget,
} from '@megabottron1999/core';
import { z } from 'zod';

/** An hour, the ledger's grain for the last day, and a day, its grain before it. */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** The windows it sums: the last day (24 hours), week and month (30 days), in days. */
export const WINDOW_DAYS = { day: 1, week: 7, month: 30 } as const;
/** Its document in the connector's store. */
export const SPEND_DOC = 'spend';
/** The caller of a call from the owner's controls (the panel's actions), which no node id can be. */
export const OWNER_CALLER = '(owner)';

/** One model's prices, in USD per million tokens. */
export interface Rates {
  input: number;
  output: number;
  /** Tokens written to the cache for 5 minutes. */
  cacheWrite5m: number;
  /** Tokens written to the cache for an hour. */
  cacheWrite1h: number;
  cacheRead: number;
}

/** A model's prices, and its dearer ones for a prompt over so many tokens, where they differ. */
export interface ModelPrice extends Rates {
  over?: Rates & { promptTokens: number };
}

/**
 * The price table, by model id: kept in the connector's code, not its config, so that a release
 * updates it (D117).
 */
export type Prices = Readonly<Record<string, ModelPrice>>;

/** What a call used, in tokens. */
export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * A model's price: its own, or that of the id it is a dated snapshot of (`<id>-20251001`); none
 * for a model the table has not.
 */
export function priceOf(prices: Prices, model: string): ModelPrice | undefined {
  if (Object.hasOwn(prices, model)) return prices[model];
  const dated = /^(.+)-\d{8}$/u.exec(model)?.[1];
  return dated !== undefined && Object.hasOwn(prices, dated) ? prices[dated] : undefined;
}

/** A call's cost in USD, its cache writes priced for how long they are kept. */
export function costOf(price: ModelPrice, used: CallUsage, cacheTtl: '5m' | '1h' = '5m'): number {
  const prompt = used.inputTokens + used.cacheReadTokens + used.cacheWriteTokens;
  const p = price.over !== undefined && prompt > price.over.promptTokens ? price.over : price;
  const write = cacheTtl === '1h' ? p.cacheWrite1h : p.cacheWrite5m;
  return (
    (used.inputTokens * p.input +
      used.outputTokens * p.output +
      used.cacheReadTokens * p.cacheRead +
      used.cacheWriteTokens * write) /
    1_000_000
  );
}

/** A call, as the connector logs it (`<plugin>.call`) and counts it. */
export interface CallRecord extends CallUsage {
  /** The node that called, or `(owner)` for the owner's controls. */
  node: string;
  model: string;
  ok: boolean;
  error?: string;
  /** Its cost in USD; null for a model with no price, its cost unknown. */
  usd: number | null;
}

/** An hour's (or, for a day's, a day's) calls of one node to one model. */
interface Bucket extends CallUsage {
  /** The start of its hour, or of its day (UTC). */
  hour: number;
  node: string;
  model: string;
  calls: number;
  unpriced: number;
  usd: number;
}

/** A money amount in words: `$0.42`, `$0.0031` below a cent, `$0`. */
export function dollars(usd: number): string {
  if (usd === 0) return '$0';
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/** An amount, and the calls whose cost is unknown: `$0.42 + 2 unpriced`. */
const costText = (usd: number, unpriced: number): string =>
  unpriced === 0 ? dollars(usd) : `${dollars(usd)} + ${unpriced} unpriced`;

const counts = {
  calls: z.number().describe('Calls'),
  cost: z.string().describe('Cost'),
  usd: z.number().describe('USD'),
  unpriced: z.number().describe('Calls of no price'),
  inputTokens: z.number().describe('Input'),
  outputTokens: z.number().describe('Output'),
  cacheWriteTokens: z.number().describe('Cache write'),
  cacheReadTokens: z.number().describe('Cache read'),
};

/** A window's totals, from `since`, and by node and by model. */
const spendWindow = z.object({
  ...counts,
  since: z.number().describe('Since (ms)'),
  byNode: z.array(z.object({ node: z.string().describe('Node'), ...counts })).describe('By node'),
  byModel: z
    .array(z.object({ model: z.string().describe('Model'), ...counts }))
    .describe('By model'),
});
export type SpendWindow = z.infer<typeof spendWindow>;

/**
 * The `status` read of a model connector: the last 24 hours at its top (as it was before D184),
 * the last 7 days in `week` and the last 30 in `month`.
 */
export const spendStatus = spendWindow.extend({
  week: spendWindow.describe('Last 7 days'),
  month: spendWindow.describe('Last 30 days'),
});
export type SpendStatus = z.infer<typeof spendStatus>;

/** On its card: `Last 24 h: $0.42`, and `7 days $2.10 · 30 days $8.75` under it. */
export const SPEND_WIDGET: Widget = {
  show: 'keyValue',
  read: 'status',
  label: 'Spend',
  fields: [
    { path: 'cost', label: 'Last 24 h' },
    { path: 'week.cost', label: '7 days' },
    { path: 'month.cost', label: '30 days' },
  ],
};

const COLUMNS = [
  'calls',
  'cost',
  'inputTokens',
  'outputTokens',
  'cacheWriteTokens',
  'cacheReadTokens',
];

/** A window's sections in the view: its totals, then by node and by model. */
function windowSections(title: string, prefix: string) {
  return {
    title,
    sections: [
      {
        show: 'keyValue' as const,
        from: 'connector',
        read: 'status',
        label: title,
        fields: ['cost', 'calls', 'unpriced'].map((f) => `${prefix}${f}`),
      },
      {
        show: 'table' as const,
        from: 'connector',
        read: 'status',
        label: 'By node',
        path: `${prefix}byNode`,
        columns: ['node', ...COLUMNS],
      },
      {
        show: 'table' as const,
        from: 'connector',
        read: 'status',
        label: 'By model',
        path: `${prefix}byModel`,
        columns: ['model', ...COLUMNS],
      },
    ],
  };
}

/**
 * A model connector's spend as a view (bot-os.md D177, D184): the cost of the last 24 hours, 7 days
 * and 30 days, then a tab for each, by calling node and by model, of the node bound to the view's
 * `connector` input; the connector's page until 0.1.80.
 */
export const SPEND_VIEW: NonNullable<ManifestInput['view']> = {
  title: 'Spend',
  sections: [spendCost(), { show: 'tabs', tabs: spendTabs() }],
};

/** The spend's cost over the three windows, its view's first section. */
export function spendCost() {
  return {
    show: 'keyValue' as const,
    from: 'connector',
    read: 'status',
    label: 'Cost',
    fields: [
      { path: 'cost', label: 'Last 24 h' },
      { path: 'week.cost', label: 'Last 7 days' },
      { path: 'month.cost', label: 'Last 30 days' },
    ],
  };
}

/** The spend's tabs, a window each, for a view that has tabs of its own beside them (D211). */
export function spendTabs() {
  return [
    windowSections('Last 24 h', ''),
    windowSections('Last 7 days', 'week.'),
    windowSections('Last 30 days', 'month.'),
  ];
}

type Row = Omit<z.infer<(typeof spendStatus.shape.byNode)['element']>, 'node'>;

const zero = (): Row => ({
  calls: 0,
  cost: '$0',
  usd: 0,
  unpriced: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
});

function add(row: Row, b: Bucket): void {
  row.calls += b.calls;
  row.usd += b.usd;
  row.unpriced += b.unpriced;
  row.inputTokens += b.inputTokens;
  row.outputTokens += b.outputTokens;
  row.cacheWriteTokens += b.cacheWriteTokens;
  row.cacheReadTokens += b.cacheReadTokens;
  row.cost = costText(row.usd, row.unpriced);
}

const empty = (hour: number, node: string, model: string): Bucket => ({
  hour,
  node,
  model,
  calls: 0,
  unpriced: 0,
  usd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
});

/** Adds a bucket's counts into another's. */
function fold(into: Bucket, b: Bucket): void {
  into.calls += b.calls;
  into.unpriced += b.unpriced;
  into.usd += b.usd;
  into.inputTokens += b.inputTokens;
  into.outputTokens += b.outputTokens;
  into.cacheWriteTokens += b.cacheWriteTokens;
  into.cacheReadTokens += b.cacheReadTokens;
}

const kept = (v: unknown): Bucket[] => (Array.isArray(v) ? (v as Bucket[]) : []);

/**
 * The last 30 days of a model connector's calls, in its store (D184): each call counted in its
 * hour's bucket of its node and model; an hour that leaves the last 24 folded into its day's
 * bucket (UTC), and a day out of the last 30 dropped, as it is written. A window is the hours (for
 * the last 24 hours) or the days (for 7 and 30) that overlap it: up to 25 hours, 8 days or 31 days
 * of calls. A store from before D184, its hours alone, reads as it is.
 */
export class SpendLedger {
  private readonly store: Store;
  private readonly clock: Clock;
  private hours: Bucket[];
  private days: Bucket[];

  constructor(store: Store, clock: Clock) {
    this.store = store;
    this.clock = clock;
    const doc = store.read<{ buckets?: unknown; days?: unknown }>(SPEND_DOC);
    this.hours = kept(doc?.buckets);
    this.days = kept(doc?.days);
  }

  /**
   * The start of a window of so many days, now: of the hour 24 hours ago falls in, for one; of the
   * day so many days ago falls in, for more.
   */
  private since(days: number): number {
    const grain = days === 1 ? HOUR_MS : DAY_MS;
    return Math.floor((this.clock.now() - days * DAY_MS) / grain) * grain;
  }

  /**
   * The buckets in a window. A day's bucket holds only hours before the last 24 hours' window, so
   * the last 24 hours count none of them; each call is in one bucket, so none is counted twice.
   */
  private within(days: number): Bucket[] {
    const since = this.since(days);
    return [...this.hours, ...this.days].filter((b) => b.hour >= since);
  }

  /** Folds the hours out of the last 24 hours into their days, and drops the days out of 30. */
  private keep(): void {
    const since = this.since(WINDOW_DAYS.day);
    for (const h of this.hours.filter((b) => b.hour < since)) {
      const day = Math.floor(h.hour / DAY_MS) * DAY_MS;
      let d = this.days.find((x) => x.hour === day && x.node === h.node && x.model === h.model);
      if (d === undefined) this.days.push((d = empty(day, h.node, h.model)));
      fold(d, h);
    }
    this.hours = this.hours.filter((b) => b.hour >= since);
    const month = this.since(WINDOW_DAYS.month);
    this.days = this.days.filter((b) => b.hour >= month);
  }

  /** Counts a call, now, and keeps the windows. */
  add(call: CallRecord): void {
    const hour = Math.floor(this.clock.now() / HOUR_MS) * HOUR_MS;
    this.keep();
    let b = this.hours.find(
      (x) => x.hour === hour && x.node === call.node && x.model === call.model
    );
    if (b === undefined) this.hours.push((b = empty(hour, call.node, call.model)));
    b.calls += 1;
    if (call.usd === null) b.unpriced += 1;
    else b.usd += call.usd;
    b.inputTokens += call.inputTokens;
    b.outputTokens += call.outputTokens;
    b.cacheWriteTokens += call.cacheWriteTokens;
    b.cacheReadTokens += call.cacheReadTokens;
    this.store.write(SPEND_DOC, { buckets: this.hours, days: this.days });
  }

  /** A window's totals, and by node and by model, the dearest first. */
  private window(days: number): SpendWindow {
    const total = zero();
    const nodes = new Map<string, Row>();
    const models = new Map<string, Row>();
    for (const b of this.within(days)) {
      add(total, b);
      for (const [map, key] of [
        [nodes, b.node],
        [models, b.model],
      ] as const) {
        let row = map.get(key);
        if (row === undefined) map.set(key, (row = zero()));
        add(row, b);
      }
    }
    const order = (a: Row, b: Row): number => b.usd - a.usd || b.calls - a.calls;
    return {
      ...total,
      since: this.since(days),
      byNode: [...nodes].map(([node, r]) => ({ node, ...r })).sort(order),
      byModel: [...models].map(([model, r]) => ({ model, ...r })).sort(order),
    };
  }

  /** The last 24 hours, and the last 7 days (`week`) and 30 days (`month`). */
  status(): SpendStatus {
    return {
      ...this.window(WINDOW_DAYS.day),
      week: this.window(WINDOW_DAYS.week),
      month: this.window(WINDOW_DAYS.month),
    };
  }

  /** The last 24 hours' spend, for the Costs sheet (`Instance.cost`). */
  spend(): Spend {
    const s = this.window(WINDOW_DAYS.day);
    return { usd: s.usd, calls: s.calls, unpriced: s.unpriced };
  }
}
