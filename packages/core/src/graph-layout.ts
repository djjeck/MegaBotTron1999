/**
 * The graph editor's layout (docs/bot-os.md D196, bot-os-api.md §2.3): the columns the owner pinned
 * nodes to, by view (`map`, or `subgraph:<group>` for a subgraph drilled into) and by drawn id (a
 * card, a connector's `<id>::out` card, a subgraph's `::deck:<group>`), each a column's number,
 * only their order meaning anything. Kept in `<data>/graph-layout.json`, apart from the graph: the
 * drawing alone reads it, so saving it applies nothing, restarts nothing and is no version of the
 * graph's history. A file that is missing, or does not read, is an empty layout.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const GRAPH_LAYOUT_FILE = 'graph-layout.json';

/** At most this many views, and pins in a view: a layout is the owner's, not a store. */
const MAX_VIEWS = 200;
const MAX_PINS = 2000;

export const graphLayoutSchema = z.strictObject({
  version: z.literal(1),
  views: z
    .record(
      z.string().min(1).max(300),
      z
        .record(z.string().min(1).max(300), z.number().int().min(-1e6).max(1e6))
        .refine((v) => Object.keys(v).length <= MAX_PINS, `at most ${MAX_PINS} pins in a view`)
    )
    .refine((v) => Object.keys(v).length <= MAX_VIEWS, `at most ${MAX_VIEWS} views`),
});

export type GraphLayout = z.infer<typeof graphLayoutSchema>;

export const EMPTY_LAYOUT: GraphLayout = { version: 1, views: {} };

/** The layout's file in a data directory. */
export class GraphLayoutFile {
  readonly file: string;

  constructor(dir: string) {
    this.file = path.join(dir, GRAPH_LAYOUT_FILE);
  }

  /** The layout saved: empty when there is none, or it does not read. */
  read(): GraphLayout {
    try {
      const r = graphLayoutSchema.safeParse(JSON.parse(fs.readFileSync(this.file, 'utf8')));
      return r.success ? r.data : EMPTY_LAYOUT;
    } catch {
      return EMPTY_LAYOUT;
    }
  }

  /** A layout checked and saved (atomically), its views without pins left out; refused if wrong. */
  write(raw: unknown): GraphLayout {
    const parsed = graphLayoutSchema.parse(raw);
    const layout: GraphLayout = {
      version: 1,
      views: Object.fromEntries(
        Object.entries(parsed.views).filter(([, pins]) => Object.keys(pins).length > 0)
      ),
    };
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(layout, null, 2)}\n`);
    fs.renameSync(tmp, this.file);
    return layout;
  }
}
