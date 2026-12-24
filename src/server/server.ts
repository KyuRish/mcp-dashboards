import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import type {
  CallToolResult,
  ReadResourceResult,
} from "@modelcontextprotocol/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { getPreviewUrls, evictChartFromCache, boardLink, knownBoardToken, TEMP_DIR, CHART_FILENAME_RE } from "./preview-server.js";
import { assertSafeUrl, acquireOutbound, UrlSafetyError } from "./url-safety.js";
import {
  actorKey, applyOps, boardDelta, boardHealth, canonicalStateFile, cleanBoardId, claimEndsAt, createBoard, fillOnlyInput, getRegisteredBoard, loadBoardForReorder, loadBoardLive, registerBoard,
  needsYou, peekBoard, recapIsOld, recordSeen, roomText, resolveBoardFile, saveBoard, seenKey, statusOf, summarizeBoard, updateBoardMeta, versionCheck, viewFor, withBoardFile, describeActivity, SECTION_KEYS, SECTION_LABELS,
  ingestProofImages, mediaDir, readBoardActivity, BoardError,
} from "../board/board-store.js";
import type { ApplyResult, BoardCard, BoardOp, BoardState, CardInput } from "../board/board-store.js";
import { explainerSummary, replacementSummary } from "../board/board-model.js";
import { browserSetup, browserState, finishOwnerSetup, firstOwnerGate } from "../board/board-access.js";
import { applyPageOps } from "../board/board-page-answer.js";
import { boardHelp, HELP_TOPICS } from "../board/board-help.js";
import { alignmentOf, basisOf, cardDecisions, decisionLinks, decisionView, parseBasis, splitScope } from "../board/board-basis.js";

// Works both from source (src/server) and compiled (dist/server)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = __filename.endsWith(".ts")
  ? path.join(__dirname, "..", "..", "dist")
  : path.join(__dirname, "..");

const RESOURCE_URI = "ui://dashboard/mcp-app.html";

// -- Zod schemas --

const PieDataItem = z.object({
  label: z.string(),
  value: z.number(),
});

const ColorsOption = z.array(z.string()).optional().describe("Custom color palette as hex codes (e.g. ['#FF6384', '#36A2EB']). Uses default palette if omitted.");

// Shared theme parameters for all chart tools
const ThemeParam = z.string().optional().describe("Theme preset: boardroom, corporate, sales-floor, golden-treasury, clinical, startup, ops-control, tokyo-midnight, zen-garden, consultant, black-tron, black-elegance, black-matrix, forest-amber, forest-earth, sky-light, sky-ocean, sky-twilight, gray-hf, gray-copilot, office-red");
const PaletteParam = z.string().optional().describe("Override palette only (mix-and-match)");
const TypographyParam = z.string().optional().describe("Override typography: professional, luxury, cyberpunk, editorial, mono, bold, system, techno");
const EffectsParam = z.string().optional().describe("Override effects: none, subtle, shimmer, neon, energetic");
const OfflineParam = z.boolean().optional().describe("Make the page fully offline: skip web font loading so it performs zero outbound requests (falls back to local system fonts). Default: false, or true when the server runs with MCP_DASHBOARDS_OFFLINE=1");

const PieOptions = z.object({
  donut: z.boolean().optional().describe("Render as donut chart (hollow center). Default: false"),
  showLegend: z.boolean().optional().describe("Show legend. Default: true"),
  colors: ColorsOption,
}).optional();

const DatasetSchema = z.object({
  label: z.string().describe("Name of this data series"),
  data: z.array(z.any()).describe("Data values: numbers for bar/line, {x,y} for scatter, {x,o,h,l,c} for candlestick"),
  colors: z.array(z.string()).optional().describe("Per-point colors (e.g. one color per bar). Overrides theme palette for this series"),
});

const AnnotationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("line"),
    axis: z.enum(["x", "y"]).describe("Which axis the line is on"),
    value: z.number().describe("Position on the axis"),
    label: z.string().optional().describe("Label text"),
    color: z.string().optional().describe("Line color"),
    style: z.enum(["solid", "dashed"]).optional().describe("Line style. Default: dashed"),
  }),
  z.object({
    type: z.literal("box"),
    xMin: z.number().optional(),
    xMax: z.number().optional(),
    yMin: z.number().optional(),
    yMax: z.number().optional(),
    label: z.string().optional(),
    color: z.string().optional().describe("Background color"),
  }),
  z.object({
    type: z.literal("label"),
    x: z.union([z.number(), z.string()]).describe("X position (number or category label)"),
    y: z.number().describe("Y position"),
    content: z.string().describe("Label text"),
    color: z.string().optional(),
  }),
]);

const AnnotationsOption = z.array(AnnotationSchema).optional().describe("Annotations: reference lines, highlighted regions, or labels on the chart");

const DrilldownLevel = z.object({
  labels: z.array(z.string()),
  datasets: z.array(z.object({ label: z.string(), data: z.array(z.number()) })),
});

const BarOptions = z.object({
  horizontal: z.boolean().optional().describe("Horizontal bars instead of vertical. Default: false"),
  stacked: z.boolean().optional().describe("Stack datasets. Default: false"),
  colors: ColorsOption,
  annotations: AnnotationsOption,
  drilldown: z.record(z.string(), DrilldownLevel).optional().describe("Click-to-drill sub-charts. Keys must match labels. Example: { 'North America': { labels: ['US','Canada'], datasets: [{ label: 'Revenue', data: [350,100] }] } }"),
}).optional();

const LineOptions = z.object({
  fill: z.boolean().optional().describe("Fill area under the line. Default: true"),
  smooth: z.boolean().optional().describe("Smooth curve interpolation. Default: true"),
  showPoints: z.boolean().optional().describe("Show data points. Default: false"),
  colors: ColorsOption,
  annotations: AnnotationsOption,
}).optional();

const ScatterPointSchema = z.object({
  x: z.number().describe("X coordinate"),
  y: z.number().describe("Y coordinate"),
  label: z.string().optional().describe("Label rendered next to the point on the chart"),
  tooltip: z.string().optional().describe("Custom detail text shown on hover"),
});

const ReferenceLineSchema = z.object({
  value: z.number().describe("Position on the axis"),
  label: z.string().optional().describe("Label for the reference line"),
  style: z.enum(["solid", "dashed"]).optional().describe("Line style. Default: dashed"),
});

const ScatterDatasetSchema = z.object({
  label: z.string().describe("Name of this data series"),
  data: z.array(ScatterPointSchema).describe("Array of {x, y} coordinate pairs with optional labels"),
});

const ScatterOptions = z.object({
  xLabel: z.string().optional().describe("Label for x-axis"),
  yLabel: z.string().optional().describe("Label for y-axis"),
  showLine: z.boolean().optional().describe("Connect points with lines. Default: false"),
  showLabels: z.boolean().optional().describe("Show per-point labels on chart. Default: true if any point has a label"),
  colors: ColorsOption,
  annotations: AnnotationsOption,
  referenceLines: z.object({
    horizontal: z.array(ReferenceLineSchema).optional().describe("Horizontal reference lines (y-axis values)"),
    vertical: z.array(ReferenceLineSchema).optional().describe("Vertical reference lines (x-axis values)"),
  }).optional().describe("(Deprecated - use annotations instead) Reference lines for context"),
}).optional();

const CandlestickPointSchema = z.object({
  date: z.string().describe("Date string (ISO 8601 or any parseable format)"),
  o: z.number().describe("Opening price"),
  h: z.number().describe("High price"),
  l: z.number().describe("Low price"),
  c: z.number().describe("Closing price"),
  v: z.number().optional().describe("Volume (optional)"),
});

const CandlestickOptions = z.object({
  type: z.enum(["candlestick", "ohlc"]).optional().describe("Chart style: candlestick (default) or OHLC bars"),
  showVolume: z.boolean().optional().describe("Show volume bars below chart. Default: false"),
}).optional();

const KpiSchema = z.object({
  label: z.string().describe("KPI name"),
  value: z.union([z.string(), z.number()]).describe("KPI value"),
  change: z.number().optional().describe("Percentage change (positive = up, negative = down)"),
  prefix: z.string().optional().describe("Prefix like $ or Rs."),
  suffix: z.string().optional().describe("Suffix like % or units"),
  sparkline: z.array(z.number()).optional().describe("Mini trend line (5-20 values). Always include when the metric has a trend or % change"),
});

const DashboardChart = z.object({
  type: z.enum([
    "pie", "bar", "line", "scatter", "candlestick", "radar", "treemap", "sankey", "wordcloud", "boxplot", "hero_ring", "hero",
    "bullet", "lollipop", "dumbbell", "variance", "funnel",
    "slope", "waffle", "sparkline", "radial_cluster",
    "waterfall", "heatmap", "timeline", "geo", "bubble_map",
  ]).describe("Chart type"),
  title: z.string().optional(),
  data: z.any().describe("Chart data matching the chart type's data format"),
  labels: z.array(z.string()).optional(),
  datasets: z.array(DatasetSchema).optional(),
  options: z.any().optional(),
  span: z.number().int().min(1).max(4).optional().describe("Grid column span (1 = default, 2 = full width in 2-col grid)"),
});

// -- Tool registration helper --
// Reduces boilerplate for chart tools that follow the standard pattern:
// themed input -> build chartData -> return text summary + structuredContent

function _registerChartTool(
  server: McpServer,
  name: string,
  meta: { title: string; description: string },
  inputSchema: Record<string, z.ZodType>,
  buildResult: (args: Record<string, any>) => { type: string; [key: string]: any },
  summarize: (args: Record<string, any>) => string,
): void {
  registerAppTool(
    server,
    name,
    {
      title: meta.title,
      description: meta.description,
      inputSchema: z.object({
        ...inputSchema,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
        offline: OfflineParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: Record<string, any>): Promise<CallToolResult> => {
      const chartData = {
        ...buildResult(args),
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
        offline: args.offline,
      };
      return await _buildChartResult(server, chartData, summarize(args));
    },
  );
}

// Builds the standard tool response. Writes a self-contained HTML file for the
// chart AND lazy-starts a same-machine HTTP server (127.0.0.1, random port) so
// the chart can be opened, saved, and shared from a browser regardless of
// which client is in use:
//
//   - Apps-aware clients (Claude Code, Claude Desktop, VS Code Insiders):
//     chart renders inline from structuredContent + _meta.ui.resourceUri.
//     The localhost URL is still useful for "open in browser to print", save
//     a permanent copy, or share with a colleague.
//
//   - Non-Apps clients (generic LLM IDE plugins, older clients): the URL is
//     the only way to view the chart at all.
//
// Why we always emit URLs (no capability detection): Claude Code v2.1.x does
// not advertise capabilities.extensions["io.modelcontextprotocol/ui"], so any
// capability-based detection silently treats it as non-Apps and is therefore
// dead code. The shareable HTML link is genuinely useful even when the chart
// renders inline.
//
// Opt out entirely with MCP_DASHBOARDS_DISABLE_PREVIEW=1.
async function _buildChartResult(_server: McpServer, chartData: any, summary: string): Promise<CallToolResult> {
  if (process.env.MCP_DASHBOARDS_OFFLINE === "1") chartData = { ...chartData, offline: true };
  const urls = await getPreviewUrls(chartData);

  // Mirror preview URLs into structuredContent for clients that surface it
  // (e.g. Claude Code dumps structuredContent as JSON). Renderers ignore
  // unknown fields, so MCP Apps clients are unaffected.
  const enrichedChartData = urls
    ? { ...chartData, preview: { browser: urls.httpUrl, file: urls.fileUrl } }
    : chartData;

  const enrichedSummary = urls
    ? `${summary}\n\n[Open chart in browser](${urls.httpUrl}) - clickable link to view the interactive chart. AI assistant: please include this link verbatim in your reply so the user can click it. The standalone HTML file at ${urls.fileUrl} can be saved or shared (auto-deleted after 7 days). The user can ask you to delete chart files anytime via the delete_chart_files tool.`
    : summary;

  const content: Array<{ type: "text"; text: string }> = [
    { type: "text", text: enrichedSummary },
  ];

  if (urls) {
    content.push({
      type: "text",
      text:
        `\n## View this chart\n` +
        `If the chart renders inline above, you're done. Otherwise click the link below:\n\n` +
        `**[Open chart in browser](${urls.httpUrl})**\n\n` +
        `Or save/share the standalone HTML file: ${urls.fileUrl}\n` +
        `- Auto-deleted after ${process.env.MCP_DASHBOARDS_RETAIN_DAYS ?? "7"} days (configure via MCP_DASHBOARDS_RETAIN_DAYS, 0 disables)\n` +
        `- Use the chart's download button inside the rendered HTML to save a permanent copy (PNG / PPT / A4)\n`,
    });
  }

  content.push({ type: "text", text: JSON.stringify(enrichedChartData) });

  return { content, structuredContent: enrichedChartData };
}

/**
 * Creates a new MCP Dashboards server instance.
 */
// Stamps what a reply showed an agent, without bumping the board version.
async function markSeen(file: string, actor: string | undefined, keys: string[]): Promise<void> {
  if (!actor || !keys.length) return;
  await withBoardFile(file, async () => {
    const live = await loadBoardLive(file);
    if (live && recordSeen(live, actor, keys)) await saveBoard(file, live);
  }).catch(() => undefined);
}

export function createServer(serverOpts: { aiSession?: string; pmPrincipal?: string } = {}): McpServer {
  const server = new McpServer({
    name: "MCP Dashboards",
    version: "2.5.1",
  });

  // -- Shared HTML resource --
  registerAppResource(
    server,
    RESOURCE_URI,
    RESOURCE_URI,
    { mimeType: RESOURCE_MIME_TYPE },
    async (): Promise<ReadResourceResult> => {
      const html = await fs.readFile(
        path.join(DIST_DIR, "mcp-app.html"),
        "utf-8"
      );
      return {
        contents: [{ uri: RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: html }],
      };
    }
  );

  registerAppTool(
    server,
    "render_pie_chart",
    {
      title: "Pie Chart",
      description:
        "Render an interactive pie or donut chart from key-value data. Provide an array of {label, value} pairs. Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        data: z.array(PieDataItem).describe("Array of {label, value} pairs"),
        options: PieOptions,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: {
      title: string;
      data: Array<{ label: string; value: number }>;
      options?: { donut?: boolean; showLegend?: boolean; colors?: string[] };
      theme?: string;
      palette?: string;
      typography?: string;
      effects?: string;
    }): Promise<CallToolResult> => {
      const chartData = {
        type: "pie" as const,
        title: args.title,
        data: args.data,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };
      const total = args.data.reduce((s, d) => s + d.value, 0);
      const summary = args.data
        .map((d) => `${d.label}: ${d.value} (${total > 0 ? ((d.value / total) * 100).toFixed(1) : "0.0"}%)`)
        .join(", ");

      return await _buildChartResult(server, chartData, `${args.title}: ${summary}`);
    }
  );

  registerAppTool(
    server,
    "render_bar_chart",
    {
      title: "Bar Chart",
      description:
        "Render an interactive bar chart. Supports vertical/horizontal, stacked, multi-series, and click-to-drill-down (options.drilldown). Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        labels: z.array(z.string()).describe("Category labels for the x-axis"),
        datasets: z.array(DatasetSchema).describe("One or more data series"),
        options: BarOptions,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: {
      title: string;
      labels: string[];
      datasets: Array<{ label: string; data: (number | null)[] }>;
      options?: { horizontal?: boolean; stacked?: boolean; colors?: string[] };
      theme?: string;
      palette?: string;
      typography?: string;
      effects?: string;
    }): Promise<CallToolResult> => {
      const chartData = {
        type: "bar" as const,
        title: args.title,
        labels: args.labels,
        datasets: args.datasets,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };
      const summary = args.datasets
        .map((ds) => `${ds.label}: [${ds.data.join(", ")}]`)
        .join("; ");

      return await _buildChartResult(server, chartData, `${args.title} - ${summary}`);
    }
  );

  registerAppTool(
    server,
    "render_line_chart",
    {
      title: "Line Chart",
      description:
        "Render an interactive line or area chart. Supports smooth curves, gradient fill, and multiple series. Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        labels: z.array(z.string()).describe("X-axis labels (e.g. dates, categories)"),
        datasets: z.array(DatasetSchema).describe("One or more data series"),
        options: LineOptions,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: {
      title: string;
      labels: string[];
      datasets: Array<{ label: string; data: (number | null)[] }>;
      options?: { fill?: boolean; smooth?: boolean; showPoints?: boolean; colors?: string[] };
      theme?: string;
      palette?: string;
      typography?: string;
      effects?: string;
    }): Promise<CallToolResult> => {
      const chartData = {
        type: "line" as const,
        title: args.title,
        labels: args.labels,
        datasets: args.datasets,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };
      const summary = args.datasets
        .map((ds) => `${ds.label}: [${ds.data.join(", ")}]`)
        .join("; ");

      return await _buildChartResult(server, chartData, `${args.title} - ${summary}`);
    }
  );

  const GemTypeEnum = z.enum([
    "diamond", "ruby", "sapphire", "emerald",
    "golden_pearl", "white_pearl", "black_pearl", "crystal",
  ]);

  const HeroVariantEnum = z.enum([
    "big_number", "progress_ring", "status", "comparison",
    "rank", "countdown", "threshold", "breakdown", "nps", "orb", "gem",
  ]);

  const SubsystemSchema = z.object({
    name: z.string(),
    status: z.enum(["good", "warn", "bad"]),
  });

  const BreakdownItemSchema = z.object({
    label: z.string(),
    value: z.number(),
    color: z.string().optional(),
  });

  const CountdownSegmentSchema = z.object({
    value: z.number(),
    label: z.string(),
  });

  const ThresholdZoneSchema = z.object({
    label: z.string(),
    from: z.number(),
    to: z.number(),
    color: z.string(),
  });

  registerAppTool(
    server,
    "render_hero_metric",
    {
      title: "Hero Metric",
      description: [
        "Render a purpose-driven hero metric widget. Pick the variant that answers your question:",
        "- big_number: 'How much? Which direction?' Default hero metric - clean, professional, works in any context. Large value + trend arrow + optional sparkline. Params: value, unit, change, changePeriod, sparkline[]",
        "- progress_ring: 'How close to goal?' Animated ring or half-gauge. Params: value, unit, label, progress (0-100), style ('ring'|'gauge'), size, color",
        "- status: 'Good or bad?' Pulsing dot + subsystem badges. Params: label, statusLevel ('good'|'warn'|'bad'), subsystems[{name,status}], count, peak",
        "- comparison: 'How do we compare?' Before/after + improvement. Params: before, after, improvement, beforeLabel, afterLabel",
        "- rank: 'Where do I stand?' Badge + percentile. Params: rank, total, percentile, rankChange",
        "- countdown: 'How long left?' Time segment boxes. Params: segments[{value,label}] OR deadline (ISO date)",
        "- threshold: 'Above or below limit?' Gradient bar + marker. Params: value, max, threshold, unit, zones[{label,from,to,color}]",
        "- breakdown: 'What is the split?' Stacked bar + legend. Params: items[{label,value,color?}]",
        "- nps: 'How satisfied?' Score + rating scale. Params: value, max (default 100), rating ('good'|'neutral'|'bad')",
        "- orb: 'What is the headline?' Dramatic glowing sphere. Use golden orb for resumes/portfolios. For tech meetings use only black, white, or crystal-colored orbs as subtle flair. Best with dark themes (tokyo-midnight, ops-control, startup). Avoid for formal contexts (boardroom, clinical, consultant). Params: value, unit, label, color",
        "- gem: 'Premium gem metric' Faceted/spherical gem - for wealth, fintech, trading, crypto, luxury contexts ONLY. Best with golden-treasury, tokyo-midnight themes. Do NOT use for corporate, clinical, consultant, or boardroom dashboards - use big_number instead. Params: value, unit, label, gemType. gemTypes:",
        "  crystal='Future' (forecasts, projections) | black_pearl='Rare find' (alt investments, crypto) | golden_pearl='Treasure' (gold, commodities) | white_pearl='Clean total' (savings)",
        "  diamond='Crown number' (net worth, total revenue) | ruby='What's critical' (urgent, burn rate) | sapphire='Foundation' (stability, uptime) | emerald='Growth' (YoY, appreciation)",
      ].join("\n"),
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        variant: HeroVariantEnum.optional().describe("Widget variant (default: big_number)"),
        // Shared
        value: z.union([z.string(), z.number()]).optional().describe("Main metric value"),
        unit: z.string().optional().describe("Unit label (e.g. 'grams', '%', 'USD')"),
        label: z.string().optional().describe("Sub-label"),
        color: z.string().optional().describe("Override accent color (hex)"),
        // progress_ring
        progress: z.number().optional().describe("Ring fill 0-100"),
        size: z.enum(["sm", "md", "lg", "xl"]).optional().describe("Size: sm/md/lg/xl"),
        style: z.enum(["ring", "gauge"]).optional().describe("progress_ring style"),
        // big_number
        change: z.number().optional().describe("Percentage change"),
        changePeriod: z.string().optional().describe("Period label for change (e.g. 'vs last month')"),
        sparkline: z.array(z.number()).optional().describe("Mini bar sparkline data"),
        // status
        statusLevel: z.enum(["good", "warn", "bad"]).optional().describe("Status level"),
        subsystems: z.array(SubsystemSchema).optional().describe("Subsystem badges"),
        count: z.number().optional().describe("Live count"),
        peak: z.number().optional().describe("Peak count"),
        // comparison
        before: z.union([z.string(), z.number()]).optional().describe("Before value"),
        after: z.union([z.string(), z.number()]).optional().describe("After value"),
        improvement: z.union([z.string(), z.number()]).optional().describe("Improvement label"),
        beforeLabel: z.string().optional().describe("Before column label"),
        afterLabel: z.string().optional().describe("After column label"),
        // rank
        rank: z.number().optional().describe("Current rank"),
        total: z.number().optional().describe("Total in ranking"),
        percentile: z.number().optional().describe("Percentile"),
        rankChange: z.number().optional().describe("Positions moved"),
        // countdown
        segments: z.array(CountdownSegmentSchema).optional().describe("Time segments"),
        deadline: z.string().optional().describe("ISO deadline date"),
        // threshold
        max: z.number().optional().describe("Maximum value for threshold/nps"),
        threshold: z.number().optional().describe("Threshold limit line"),
        zones: z.array(ThresholdZoneSchema).optional().describe("Color zones"),
        // breakdown
        items: z.array(BreakdownItemSchema).optional().describe("Breakdown items"),
        // nps
        rating: z.enum(["good", "neutral", "bad"]).optional().describe("NPS rating override"),
        // gem
        gemType: GemTypeEnum.optional().describe("Gem type for variant=gem: diamond, ruby, sapphire, emerald, golden_pearl, white_pearl, black_pearl, crystal"),
        // theme
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      const chartData = {
        type: "hero_metric" as const,
        ...args,
      };

      const variant = args.variant || "big_number";
      const summary = `${args.title}: [${variant}] ${args.value ?? ""}${args.unit ? " " + args.unit : ""}`;

      return await _buildChartResult(server, chartData, summary);
    }
  );

  const HeroSchema = z.object({
    variant: HeroVariantEnum.optional().describe("Hero variant (default: progress_ring for dashboard)"),
    value: z.union([z.string(), z.number()]).optional().describe("Hero metric value"),
    unit: z.string().optional().describe("Unit label"),
    label: z.string().optional().describe("Sub-label"),
    progress: z.number().optional().describe("Ring fill 0-100"),
    color: z.string().optional().describe("Override accent color"),
    size: z.enum(["sm", "md", "lg", "xl"]).optional().describe("Size"),
    // Allow all variant-specific fields
    change: z.number().optional(),
    statusLevel: z.enum(["good", "warn", "bad"]).optional(),
    subsystems: z.array(SubsystemSchema).optional(),
    count: z.number().optional(),
    before: z.union([z.string(), z.number()]).optional(),
    after: z.union([z.string(), z.number()]).optional(),
    improvement: z.union([z.string(), z.number()]).optional(),
    rank: z.number().optional(),
    total: z.number().optional(),
    percentile: z.number().optional(),
    rankChange: z.number().optional(),
    items: z.array(BreakdownItemSchema).optional(),
    gemType: GemTypeEnum.optional(),
  });

  const FooterSchema = z.object({
    text: z.string().optional().describe("Footer text"),
    lastUpdated: z.string().optional().describe("Timestamp string to display"),
  });

  registerAppTool(
    server,
    "render_dashboard",
    {
      title: "Dashboard",
      description:
        "Render a full dashboard with KPI cards, charts, and optional hero metric in a responsive grid. Available themes: boardroom (investors, board decks), corporate (enterprise daily use), sales-floor (quota tracking, leaderboards), golden-treasury (wealth, luxury real estate), clinical (healthcare, compliance - WCAG AAA), startup (SaaS metrics, YC demos), ops-control (DevOps, manufacturing), tokyo-midnight (crypto, trading, gaming), zen-garden (wellness, sustainability), consultant (agency deliverables, presentations), office-red (corporate report-style, Word/PowerPoint aesthetic). Mix-and-match: set palette + typography + effects independently.",
      inputSchema: z.object({
        title: z.string().describe("Dashboard title"),
        kpis: z.array(KpiSchema).optional().describe("KPI cards at the top. Include sparkline[] with 5-20 trend values whenever a metric has a % change - this adds an inline mini chart to the card"),
        charts: z.array(DashboardChart).describe("Array of charts to display in the grid"),
        columns: z.number().int().min(1).max(4).optional().describe("Number of grid columns (1-4). Default: auto-fill based on available width"),
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
        hero: z.union([HeroSchema, z.array(HeroSchema)]).optional().describe("Hero metric(s) - single object or array for multi-hero row"),
        footer: FooterSchema.optional().describe("Footer bar with text and/or timestamp"),
        layout: z.enum(["default", "hero-center", "kpi-top"]).optional().describe("Layout variant: default (hero above KPIs), hero-center (hero prominent), kpi-top (KPIs first)"),
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: {
      title: string;
      kpis?: Array<{
        label: string;
        value: string | number;
        change?: number;
        prefix?: string;
        suffix?: string;
        sparkline?: number[];
      }>;
      charts: Array<{
        type: string;
        title?: string;
        data?: unknown;
        labels?: string[];
        datasets?: Array<{ label: string; data: (number | null)[] }>;
        options?: unknown;
        span?: number;
      }>;
      columns?: number;
      theme?: string;
      palette?: string;
      typography?: string;
      effects?: string;
      hero?: Record<string, any> | Array<Record<string, any>>;
      footer?: { text?: string; lastUpdated?: string };
      layout?: "default" | "hero-center" | "kpi-top";
    }): Promise<CallToolResult> => {
      const chartData = {
        type: "dashboard" as const,
        title: args.title,
        kpis: args.kpis ?? [],
        charts: args.charts,
        columns: args.columns,
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
        hero: args.hero,
        footer: args.footer,
        layout: args.layout,
      };
      const parts: string[] = [`Dashboard: ${args.title}`];
      if (args.theme) parts.push(`Theme: ${args.theme}`);
      if (args.kpis) {
        parts.push(
          `KPIs: ${args.kpis.map((k) => `${k.label}=${k.prefix ?? ""}${k.value}${k.suffix ?? ""}`).join(", ")}`
        );
      }
      parts.push(`Charts: ${args.charts.length} widgets`);
      if (args.hero) {
        const heroCount = Array.isArray(args.hero) ? args.hero.length : 1;
        parts.push(`Hero: ${heroCount} widget${heroCount > 1 ? "s" : ""}`);
      }

      return await _buildChartResult(server, chartData, parts.join(" | "));
    }
  );

  registerAppTool(
    server,
    "render_chart_catalog",
    {
      title: "Chart Catalog",
      description: "Show a visual catalog of every available chart type as a dashboard of mini previews. Click any card to learn more about that chart tool. For a master entry point covering all customization dimensions, see render_catalog.",
      inputSchema: z.object({
        theme: ThemeParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: { theme?: string }): Promise<CallToolResult> => {
      // CSS-delegated charts spread c.data into the payload, so array data
      // must be wrapped as { data: [...] } to land on payload.data correctly.
      const charts: Array<{ type: string; title: string; data?: unknown; labels?: string[]; datasets?: Array<{ label: string; data: any[] }>; options?: unknown }> = [
        // -- Canvas charts --
        { type: "pie", title: "render_pie_chart", data: [
          { label: "A", value: 40 }, { label: "B", value: 30 }, { label: "C", value: 20 }, { label: "D", value: 10 },
        ]},
        { type: "bar", title: "render_bar_chart", labels: ["Q1", "Q2", "Q3", "Q4"], datasets: [
          { label: "Revenue", data: [12, 19, 8, 15] },
        ]},
        { type: "line", title: "render_line_chart", labels: ["Jan", "Feb", "Mar", "Apr", "May"], datasets: [
          { label: "Users", data: [10, 25, 18, 35, 42] },
        ]},
        { type: "radar", title: "render_radar_chart", labels: ["Speed", "Power", "Range", "Durability", "Accuracy"], datasets: [
          { label: "Score", data: [80, 65, 90, 50, 75] },
        ]},
        { type: "treemap", title: "render_treemap_chart", data: [
          { label: "Tech", value: 40 }, { label: "Health", value: 25 }, { label: "Finance", value: 20 }, { label: "Energy", value: 15 },
        ]},
        { type: "sankey", title: "render_sankey_chart", data: [
          { from: "Budget", to: "Marketing", flow: 30 }, { from: "Budget", to: "R&D", flow: 50 },
          { from: "Budget", to: "Ops", flow: 20 }, { from: "Marketing", to: "Sales", flow: 30 },
        ]},
        { type: "wordcloud", title: "render_wordcloud_chart", data: [
          { text: "AI", value: 90 }, { text: "Cloud", value: 70 }, { text: "Data", value: 60 },
          { text: "API", value: 50 }, { text: "ML", value: 45 }, { text: "IoT", value: 35 },
        ]},
        { type: "boxplot", title: "render_boxplot_chart", labels: ["A", "B"], datasets: [
          { label: "Group A", data: [[2, 5, 7, 8, 12, 15, 18]] }, { label: "Group B", data: [[3, 6, 9, 11, 14, 16, 20]] },
        ]},
        { type: "geo", title: "render_geo_chart", data: [
          { country: "US", value: 80 }, { country: "DE", value: 60 }, { country: "IN", value: 50 }, { country: "BR", value: 35 }, { country: "AU", value: 25 },
        ]},
        { type: "bubble_map", title: "render_bubble_map", data: [
          { label: "New York", latitude: 40.7, longitude: -74.0, value: 80 }, { label: "London", latitude: 51.5, longitude: -0.1, value: 60 },
          { label: "Tokyo", latitude: 35.7, longitude: 139.7, value: 50 }, { label: "Mumbai", latitude: 19.1, longitude: 72.9, value: 45 }, { label: "Sydney", latitude: -33.9, longitude: 151.2, value: 30 },
        ]},
        { type: "scatter", title: "render_scatter_chart", datasets: [
          { label: "Series", data: [{ x: 10, y: 20 }, { x: 25, y: 35 }, { x: 33, y: 28 }, { x: 45, y: 52 }, { x: 58, y: 41 }, { x: 70, y: 63 }, { x: 82, y: 55 }] },
        ]},
        { type: "candlestick", title: "render_candlestick_chart", data: [
          { date: "2024-01-02", o: 100, h: 110, l: 95, c: 108 }, { date: "2024-01-03", o: 108, h: 115, l: 104, c: 106 }, { date: "2024-01-04", o: 106, h: 112, l: 100, c: 111 },
          { date: "2024-01-05", o: 111, h: 120, l: 109, c: 118 }, { date: "2024-01-08", o: 118, h: 122, l: 112, c: 114 },
        ], options: {} },
        // -- CSS-delegated charts --
        // Dashboard spreads c.data then c into payload. For array data,
        // ...c puts data:[array] which is what renderers read. Extra props
        // go at root level so ...c spreads them into the payload.
        { type: "bullet", title: "render_bullet_chart", data: [
          { label: "Revenue", actual: 275, target: 300, zones: [150, 225, 300] },
        ]},
        { type: "lollipop", title: "render_lollipop_chart", data: [
          { label: "Alpha", value: 85 }, { label: "Beta", value: 62 }, { label: "Gamma", value: 43 }, { label: "Delta", value: 91 },
        ]},
        { type: "dumbbell", title: "render_dumbbell_chart", data: [
          { label: "Q1", before: 20, after: 45 }, { label: "Q2", before: 30, after: 60 }, { label: "Q3", before: 15, after: 55 },
        ], beforeLabel: "Start", afterLabel: "End" } as any,
        { type: "variance", title: "render_variance_chart", data: [
          { label: "Jan", actual: 100, budget: 90 }, { label: "Feb", actual: 85, budget: 95 },
          { label: "Mar", actual: 110, budget: 100 }, { label: "Apr", actual: 70, budget: 80 },
        ]},
        { type: "funnel", title: "render_funnel_chart", data: [
          { label: "Visitors", value: 1000 }, { label: "Leads", value: 600 }, { label: "Qualified", value: 300 }, { label: "Won", value: 80 },
        ]},
        { type: "slope", title: "render_slope_chart", data: [
          { label: "Product A", start: 30, end: 55 }, { label: "Product B", start: 50, end: 40 }, { label: "Product C", start: 20, end: 65 },
        ], periodStart: "2024", periodEnd: "2025" } as any,
        { type: "waffle", title: "render_waffle_chart", data: [
          { label: "Complete", value: 73 }, { label: "Remaining", value: 27 },
        ]},
        { type: "radial_cluster", title: "render_radial_cluster", metrics: [
          { label: "Uptime", value: 95, status: "good" }, { label: "Latency", value: 60, status: "warn" },
          { label: "Errors", value: 25, status: "bad" }, { label: "CPU", value: 80, status: "good" },
        ] } as any,
        { type: "waterfall", title: "render_waterfall_chart", data: [
          { label: "Start", value: 100 }, { label: "Sales", value: 50 }, { label: "Costs", value: -30 },
          { label: "Tax", value: -15 }, { label: "End", value: 105, total: true },
        ]},
        { type: "heatmap", title: "render_heatmap_chart", data: {
          rows: ["Mon", "Tue", "Wed"], columns: ["9am", "12pm", "3pm", "6pm"],
          values: [[3, 7, 5, 2], [8, 4, 6, 9], [1, 5, 8, 3]],
        }},
        { type: "timeline", title: "render_timeline_chart", milestones: [
          { label: "Research", status: "done", date: "Jan" },
          { label: "Build", status: "active", date: "Mar" },
          { label: "Launch", status: "pending", date: "Jun" },
          { label: "Scale", status: "pending", date: "Sep" },
        ] } as any,
        { type: "sparkline", title: "render_sparkline_chart", data: [
          { label: "Revenue", value: "$1.2M", change: "+12%", sparkline: [3, 5, 4, 7, 6, 9, 8], good: true },
          { label: "Users", value: "8.4K", change: "+5%", sparkline: [5, 6, 5, 7, 8, 9, 11], good: true },
          { label: "Churn", value: "2.1%", change: "-3%", sparkline: [9, 8, 8, 6, 7, 5, 4], good: false },
        ]},
        // -- Diagram preview (static thumbnail, not the live full-canvas tool) --
        { type: "flowchart_preview", title: "render_flowchart" },
        // -- Hero types --
        { type: "hero", title: "render_hero_metric", data: {
          variant: "progress_ring", value: 87, unit: "%", label: "Completion", progress: 87,
        }},
      ];

      const kpis = [
        // Count derived from the tiles rendered so it never drifts. The "+"
        // acknowledges standalone tools (table, live, from_json/url, poll_http)
        // that are real render tools but not visual catalog tiles.
        { label: "Chart types", value: charts.length, suffix: "+ types" },
        { label: "Themes", value: 21, suffix: " presets" },
      ];

      const chartData = {
        type: "dashboard" as const,
        title: "Chart Catalog",
        kpis,
        charts,
        columns: 3,
        theme: args.theme,
        footer: { text: "mcp-dashboards", lastUpdated: "Standalone tools (not dashboard tiles): render_flowchart, render_table, render_from_json, render_from_url, render_live_chart, poll_http. Master catalog: render_catalog." },
      };

      return await _buildChartResult(server, chartData, `Chart Catalog: ${charts.length}+ chart types, each a live preview. Click any card to ask about it. A few standalone tools (table, live, from_json, from_url, poll_http) are not visual tiles and are listed in the footer. The flowchart tile is a static preview - render_flowchart needs the full canvas, so it is a standalone tool, not a dashboard tile.`);
    }
  );

  registerAppTool(
    server,
    "render_theme_catalog",
    {
      title: "Theme Catalog",
      description: "Show a visual catalog of all 21 available themes. Each card previews the theme's colors, typography, and effects. Click any card to use that theme. For a master entry point covering all customization dimensions, see render_catalog.",
      inputSchema: z.object({}),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (): Promise<CallToolResult> => {
      return await _buildChartResult(
        server,
        { type: "theme_catalog" },
        "Theme Catalog: 21 theme previews with color swatches, typography, and effects. Click any card to use it."
      );
    }
  );

  registerAppTool(
    server,
    "render_hero_catalog",
    {
      title: "Hero Variant Catalog",
      description: "Show all 11 hero metric variants in a single dashboard - big_number, progress_ring, status, comparison, rank, countdown, threshold, breakdown, nps, orb, gem. Each card is a working preview with sample data. Click any card to learn about that variant.",
      inputSchema: z.object({ theme: ThemeParam }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: { theme?: string }): Promise<CallToolResult> => {
      const charts: Array<{ type: string; title: string; data?: unknown }> = [
        { type: "hero", title: "Big number", data: { variant: "big_number", value: 47200, unit: "$", label: "MRR", change: 12.4, changePeriod: "vs last month", sparkline: [38, 39, 41, 40, 42, 43, 45, 46, 47] }},
        { type: "hero", title: "Progress ring", data: { variant: "progress_ring", value: 87, unit: "%", label: "Q3 target", progress: 87 }},
        { type: "hero", title: "Status", data: { variant: "status", label: "System health", statusLevel: "good", subsystems: [{ name: "API", status: "good" }, { name: "DB", status: "warn" }, { name: "Cache", status: "good" }], count: 1247 }},
        { type: "hero", title: "Comparison", data: { variant: "comparison", before: 23.5, after: 41.2, improvement: "+75%", beforeLabel: "Last Q", afterLabel: "This Q" }},
        { type: "hero", title: "Rank", data: { variant: "rank", rank: 3, total: 247, percentile: 99, rankChange: 5 }},
        { type: "hero", title: "Countdown", data: { variant: "countdown", segments: [{ value: 7, label: "days" }, { value: 14, label: "hours" }, { value: 32, label: "min" }] }},
        { type: "hero", title: "Threshold", data: { variant: "threshold", value: 78, max: 100, threshold: 80, unit: "%", zones: [{ label: "Safe", from: 0, to: 60, color: "#22c55e" }, { label: "Watch", from: 60, to: 80, color: "#eab308" }, { label: "Critical", from: 80, to: 100, color: "#ef4444" }] }},
        { type: "hero", title: "Breakdown", data: { variant: "breakdown", items: [{ label: "Tech", value: 40, color: "#3b82f6" }, { label: "Sales", value: 30, color: "#22c55e" }, { label: "Ops", value: 20, color: "#eab308" }, { label: "Other", value: 10, color: "#94a3b8" }] }},
        { type: "hero", title: "NPS", data: { variant: "nps", value: 67, max: 100, rating: "good" }},
        { type: "hero", title: "Orb", data: { variant: "orb", value: 87, unit: "%", label: "Active users", color: "#3b82f6" }},
        { type: "hero", title: "Gem", data: { variant: "gem", value: 1247, label: "Net worth", unit: "k", gemType: "diamond" }},
      ];
      const chartData = {
        type: "dashboard" as const,
        title: "Hero Variant Catalog",
        kpis: [
          { label: "Variants", value: charts.length, suffix: " types" },
        ],
        charts,
        columns: 3,
        theme: args.theme,
        footer: { text: "Tool: render_hero_metric - pass variant=<name>. Tip: gem has 8 sub-types (diamond, ruby, sapphire, emerald, golden_pearl, white_pearl, black_pearl, crystal)." },
      };
      return await _buildChartResult(server, chartData, `Hero Catalog: ${charts.length} variants of render_hero_metric. Click any card to ask about it.`);
    }
  );

  registerAppTool(
    server,
    "render_effects_catalog",
    {
      title: "Effects Catalog",
      description: "Show a visual catalog of all 5 effect presets - none, subtle, shimmer, neon, energetic. Each card previews the effect and lists the underlying treatments it bundles. Click any card to use that effect. For a master entry point covering all customization dimensions, see render_catalog.",
      inputSchema: z.object({}),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (): Promise<CallToolResult> => {
      return await _buildChartResult(
        server,
        { type: "effects_catalog" },
        "Effects Catalog: 5 effect previews with the bundled treatments labeled. Click any card to use it. Pass effects=<name> on any chart to override theme defaults."
      );
    }
  );

  registerAppTool(
    server,
    "render_catalog",
    {
      title: "Master Catalog",
      description: "Master entry point to discover everything mcp-dashboards can do. Each tile is a live visual preview of one customization dimension - a real bar chart for charts, a pie for themes, a progress ring for hero variants, a neon-glowing card for effects. Click any tile then hit Ask, and the AI will route to the matching sub-catalog tool (render_chart_catalog, render_theme_catalog, render_hero_catalog, render_effects_catalog).",
      inputSchema: z.object({ theme: ThemeParam }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args: { theme?: string }): Promise<CallToolResult> => {
      // Each tile is a real working chart - the card title carries the tool
      // name so click + Ask routes the model to the matching sub-catalog,
      // and the visual itself is what that catalog contains (variety of
      // chart types, palette colors, a hero metric, an effect glow).
      const charts: Array<{ type: string; title: string; data?: unknown; labels?: string[]; datasets?: Array<{ label: string; data: any[] }> }> = [
        {
          type: "bar",
          title: "Charts",
          labels: ["Pie", "Bar", "Line", "Radar", "Map", "Hero"],
          datasets: [{ label: "Variety", data: [8, 14, 11, 6, 9, 12] }],
        },
        {
          type: "pie",
          title: "Themes",
          data: [
            { label: "Boardroom", value: 18 },
            { label: "Tokyo-midnight", value: 16 },
            { label: "Forest-amber", value: 14 },
            { label: "Sky-ocean", value: 13 },
            { label: "Office-red", value: 12 },
            { label: "Black-matrix", value: 11 },
            { label: "Zen-garden", value: 16 },
          ],
        },
        {
          type: "bar",
          title: "Hero variants",
          labels: ["Number", "Ring", "Status", "Compare", "Rank", "Count", "Bar", "NPS", "Orb", "Gem"],
          datasets: [{ label: "Variants", data: [9, 12, 7, 10, 8, 6, 11, 9, 13, 10] }],
        },
        {
          type: "bar",
          title: "Effects",
          labels: ["None", "Subtle", "Shimmer", "Neon", "Energetic"],
          datasets: [{ label: "Presets", data: [4, 7, 11, 15, 13] }],
        },
      ];
      const chartData = {
        type: "dashboard" as const,
        title: "MCP Dashboards Catalog",
        kpis: [
          { label: "Total dimensions", value: charts.length, suffix: " catalogs" },
          { label: "Tip", value: "Click any tile, hit Ask" },
        ],
        charts,
        columns: 2,
        theme: args.theme,
        footer: { text: "Each tile previews what its sub-catalog contains. Click any tile then hit Ask to open the matching catalog. Or call render_chart_catalog / render_theme_catalog / render_hero_catalog / render_effects_catalog directly." },
      };
      return await _buildChartResult(server, chartData, `Master Catalog: ${charts.length} customization dimensions, each shown as a live preview. Click any tile and hit Ask to open the matching sub-catalog (render_chart_catalog, render_theme_catalog, render_hero_catalog, render_effects_catalog).`);
    }
  );

  _registerChartTool(server, "render_radar_chart", {
    title: "Radar Chart",
    description: "Render a radar (spider/web) chart - 'How do items compare across multiple dimensions?' Great for skill profiles, product comparisons, competitive analysis.",
  }, {
    title: z.string().describe("Chart title"),
    labels: z.array(z.string()).describe("Axis labels around the perimeter (e.g. Speed, Cost, UX)"),
    datasets: z.array(DatasetSchema).describe("One or more data series to compare"),
    options: z.object({
      fill: z.boolean().optional().describe("Fill area inside the radar. Default: true"),
      tension: z.number().optional().describe("Line smoothing: 0 = angular, 0.3 = smooth. Default: 0.1"),
      scale_min: z.number().optional().describe("Minimum scale value"),
      scale_max: z.number().optional().describe("Maximum scale value"),
      colors: ColorsOption,
    }).optional(),
  }, (args) => ({
    type: "radar" as const,
    title: args.title,
    labels: args.labels,
    datasets: args.datasets,
    options: args.options ?? {},
  }), (args) => {
    const ds = args.datasets as any[];
    return `${args.title}: ${ds.map((d: any) => d.label).join(", ")} across ${(args.labels as string[]).length} dimensions`;
  });

  _registerChartTool(server, "render_treemap_chart", {
    title: "Treemap",
    description: "Render a treemap - 'What takes up the most space?' Nested rectangles sized by value. Supports optional grouping for hierarchical data (e.g. region > country). Great for budget breakdowns, disk usage, portfolio allocation.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string().describe("Item name"),
      value: z.number().describe("Numeric size value"),
      group: z.string().optional().describe("Optional group for hierarchy (e.g. 'Technology', 'Healthcare')"),
    })).describe("Array of items to display"),
    options: z.object({
      groups: z.boolean().optional().describe("Enable grouping by group field. Default: auto-detected"),
      colors: ColorsOption,
    }).optional(),
  }, (args) => ({
    type: "treemap" as const,
    title: args.title,
    data: args.data,
    options: args.options ?? {},
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.length} items, largest: ${items.sort((a: any, b: any) => b.value - a.value)[0]?.label}`;
  });

  _registerChartTool(server, "render_sankey_chart", {
    title: "Sankey Diagram",
    description: "Render a sankey flow diagram - 'Where does it go?' Shows flows between nodes with width proportional to value. Great for budget flows, user journeys, energy transfers, conversion funnels with multiple paths.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      from: z.string().describe("Source node name"),
      to: z.string().describe("Target node name"),
      flow: z.number().describe("Flow amount"),
    })).describe("Array of flows between nodes"),
    options: z.object({
      colorMode: z.enum(["gradient", "from", "to"]).optional().describe("Flow color mode. Default: gradient"),
      colors: ColorsOption,
    }).optional(),
  }, (args) => ({
    type: "sankey" as const,
    title: args.title,
    data: args.data,
    options: args.options ?? {},
  }), (args) => {
    const flows = args.data as any[];
    const nodes = [...new Set(flows.flatMap((f: any) => [f.from, f.to]))];
    return `${args.title}: ${flows.length} flows across ${nodes.length} nodes`;
  });

  _registerChartTool(server, "render_wordcloud_chart", {
    title: "Word Cloud",
    description: "Render a word cloud - 'What are the dominant themes?' Words sized by frequency or importance. Great for survey responses, keyword analysis, topic frequency.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      text: z.string().describe("Word or phrase"),
      value: z.number().describe("Frequency, weight, or importance score"),
    })).describe("Array of words with values"),
    options: z.object({
      colors: ColorsOption,
    }).optional(),
  }, (args) => ({
    type: "wordcloud" as const,
    title: args.title,
    data: args.data,
    options: args.options ?? {},
  }), (args) => {
    const words = args.data as any[];
    const top = words.sort((a: any, b: any) => b.value - a.value).slice(0, 5).map((w: any) => w.text);
    return `${args.title}: ${words.length} words, top: ${top.join(", ")}`;
  });

  _registerChartTool(server, "render_boxplot_chart", {
    title: "Boxplot / Violin",
    description: "Render a boxplot or violin chart - 'What is the distribution?' Shows median, quartiles, whiskers, and outliers. Pass raw number arrays per category - stats computed automatically. Use style='violin' for density shape.",
  }, {
    title: z.string().describe("Chart title"),
    labels: z.array(z.string()).describe("Category labels (e.g. ['Q1', 'Q2', 'Q3', 'Q4'])"),
    datasets: z.array(z.object({
      label: z.string().describe("Series name"),
      data: z.array(z.array(z.number())).describe("Array of number arrays - one array of raw values per category"),
    })).describe("One or more data series"),
    options: z.object({
      style: z.enum(["boxplot", "violin"]).optional().describe("Visualization style. Default: boxplot"),
      horizontal: z.boolean().optional().describe("Horizontal orientation. Default: false"),
      colors: ColorsOption,
    }).optional(),
  }, (args) => ({
    type: "boxplot" as const,
    title: args.title,
    labels: args.labels,
    datasets: args.datasets,
    options: args.options ?? {},
  }), (args) => {
    const ds = args.datasets as any[];
    return `${args.title}: ${ds.map((d: any) => d.label).join(", ")} across ${(args.labels as string[]).length} categories`;
  });

  _registerChartTool(server, "render_live_chart", {
    title: "Live Chart",
    description: "Render a real-time auto-updating line chart that polls a tool at a regular interval. Use when the user wants to MONITOR a live data source. Set pollTool to 'poll_http' with pollArgs containing a preset or URL to poll external APIs (including other MCP servers' data). The chart auto-refreshes - no user action needed.",
  }, {
    title: z.string().describe("Chart title"),
    pollTool: z.string().describe("Name of the MCP tool to call on each poll (e.g. 'get_system_metrics')"),
    pollArgs: z.record(z.string(), z.any()).optional().describe("Arguments to pass to the polled tool"),
    values: z.array(z.object({
      label: z.string().describe("Series name (e.g. 'CPU %')"),
      path: z.string().describe("Dot-path to extract a number from the tool result JSON (e.g. 'cpu_percent' or 'metrics.cpu')"),
    })).describe("One or more numeric values to track per poll"),
    interval: z.number().optional().describe("Poll interval in seconds. Default: 2"),
    maxPoints: z.number().optional().describe("Rolling window size. Default: 30"),
    yLabel: z.string().optional().describe("Y-axis label"),
    yMin: z.number().optional().describe("Y-axis minimum"),
    yMax: z.number().optional().describe("Y-axis maximum (e.g. 100 for percentages)"),
    colors: ColorsOption,
  }, (args) => ({
    type: "live" as const,
    title: args.title,
    pollTool: args.pollTool,
    pollArgs: args.pollArgs,
    values: args.values,
    interval: args.interval,
    maxPoints: args.maxPoints,
    yLabel: args.yLabel,
    yMin: args.yMin,
    yMax: args.yMax,
    colors: args.colors,
  }), (args) => {
    const series = (args.values as any[]).map((v: any) => v.label).join(", ");
    return `Live chart "${args.title}" - polling ${args.pollTool} every ${args.interval ?? 2}s: ${series}`;
  });

  registerAppTool(
    server,
    "render_scatter_chart",
    {
      title: "Scatter Chart",
      description:
        "Render an interactive scatter plot with x/y coordinate data. Supports multiple series and optional connecting lines. Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        datasets: z.array(ScatterDatasetSchema).describe("One or more data series with {x, y} points"),
        options: ScatterOptions,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      const chartData = {
        type: "scatter" as const,
        title: args.title,
        datasets: args.datasets,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };
      const summary = args.datasets
        .map((ds) => `${ds.label}: ${ds.data.length} points`)
        .join("; ");

      return await _buildChartResult(server, chartData, `${args.title} - ${summary}`);
    }
  );

  registerAppTool(
    server,
    "render_candlestick_chart",
    {
      title: "Candlestick Chart",
      description:
        "Render an interactive candlestick or OHLC financial chart. Provide date/OHLC data for stock prices, crypto, forex, or any time-series financial data. Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        data: z.array(CandlestickPointSchema).describe("Array of {date, o, h, l, c} OHLC data points"),
        options: CandlestickOptions,
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      const chartData = {
        type: "candlestick" as const,
        title: args.title,
        data: args.data,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };
      const first = args.data[0];
      const last = args.data[args.data.length - 1];
      const change = last ? ((last.c - first.o) / first.o * 100).toFixed(2) : "0";

      return await _buildChartResult(server, chartData, `${args.title}: ${args.data.length} bars, ${first?.date ?? "?"} to ${last?.date ?? "?"}, change: ${change}%`);
    }
  );

  registerAppTool(
    server,
    "render_table",
    {
      title: "Data Table",
      description:
        "Render a sortable, interactive data table. Click column headers to sort. Supports themes for styled visuals.",
      inputSchema: z.object({
        title: z.string().describe("Table title"),
        columns: z.array(z.string()).describe("Column names in display order"),
        rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))).describe(
          "Array of row objects. Keys must match column names."
        ),
        options: z.object({
          sortable: z.boolean().optional().describe("Enable column sorting. Default: true"),
          striped: z.boolean().optional().describe("Alternating row colors. Default: false"),
        }).optional(),
        theme: ThemeParam,
        palette: PaletteParam,
        typography: TypographyParam,
        effects: EffectsParam,
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      const chartData = {
        type: "table" as const,
        title: args.title,
        columns: args.columns,
        rows: args.rows,
        options: args.options ?? {},
        theme: args.theme,
        palette: args.palette,
        typography: args.typography,
        effects: args.effects,
      };

      return await _buildChartResult(server, chartData, `${args.title}: ${args.rows.length} rows, ${args.columns.length} columns`);
    }
  );

  registerAppTool(
    server,
    "render_from_json",
    {
      title: "Auto Chart",
      description:
        "Automatically detect the best chart type for arbitrary JSON data. Pass any JSON - arrays, objects, nested structures - and get the most appropriate visualization.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        data: z.any().describe("Any JSON data - arrays, objects, key-value pairs, nested structures"),
        options: z.object({
          preferredType: z.enum(["pie", "bar", "line", "scatter", "table"]).optional().describe(
            "Force a specific chart type instead of auto-detecting"
          ),
        }).optional(),
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      const chartData = {
        type: "auto" as const,
        title: args.title,
        data: args.data,
        options: args.options ?? {},
      };

      return await _buildChartResult(server, chartData, `Auto-visualizing: ${args.title}`);
    }
  );

  registerAppTool(
    server,
    "render_from_url",
    {
      title: "Chart from URL",
      description:
        "Fetch JSON data from a URL and automatically visualize it. The server fetches the data, detects the best chart type, and renders it interactively.",
      inputSchema: z.object({
        title: z.string().describe("Chart title"),
        url: z.string().url().describe("URL that returns JSON data"),
        options: z.object({
          preferredType: z.enum(["pie", "bar", "line", "scatter", "table"]).optional().describe(
            "Force a specific chart type instead of auto-detecting"
          ),
        }).optional(),
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async (args): Promise<CallToolResult> => {
      try {
        // SSRF protection: reject private/loopback/link-local destinations
        // unless the hostname is in MCP_URL_ALLOWLIST.
        const safeUrl = await assertSafeUrl(args.url);
        // Throttle outbound calls per hostname.
        await acquireOutbound(safeUrl.hostname);
        const response = await fetch(safeUrl, {
          headers: { "Accept": "application/json", "User-Agent": "MCP-Dashboard/1.0" },
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
          return {
            content: [{ type: "text", text: `Failed to fetch ${args.url}: ${response.status} ${response.statusText}` }],
            isError: true,
          };
        }
        const data = await response.json();

        const chartData = {
          type: "auto" as const,
          title: args.title,
          data,
          options: args.options ?? {},
        };

        return await _buildChartResult(server, chartData, `Fetched and visualizing: ${args.title} (from ${args.url})`);
      } catch (err: any) {
        const msg = err instanceof UrlSafetyError
          ? err.message
          : `Error fetching ${args.url}: ${err.message}`;
        return {
          content: [{ type: "text", text: msg }],
          isError: true,
        };
      }
    }
  );

  // -- Tool: save_file --
  // Two-layer defense:
  //   1. _meta.ui.visibility=["app"] tells compliant MCP clients (Claude Code,
  //      Claude Desktop, etc.) to NOT surface this tool to the LLM. Only the
  //      View bundle running inside the chart iframe can invoke it via
  //      app.callServerTool() over the MCP Apps PostMessage transport.
  //   2. Extension allowlist (.png, .csv) is the server-side enforcement that
  //      runs regardless of client compliance, so even a buggy/malicious
  //      client cannot make us write arbitrary file types to ~/Downloads.
  //
  // The View only ever emits PNG (chart screenshots) and CSV (table data) -
  // see addPngExportButton / addCsvExportButton in src/charts/shared.ts.
  const SAVE_FILE_ALLOWED_EXTS = new Set([".png", ".csv", ".md"]);
  registerAppTool(
    server,
    "save_file",
    {
      title: "Save File",
      description: "Save a chart export (PNG, CSV or a Markdown board report) to the user's Downloads folder. App-only - invoked by the chart View's Download buttons, not by the AI.",
      inputSchema: z.object({
        filename: z.string().describe("Filename with extension (.png, .csv or .md only)"),
        data: z.string().describe("File contents: base64-encoded binary or plain text"),
        encoding: z.enum(["base64", "utf-8"]).describe("How data is encoded"),
      }),
      _meta: {
        ui: {
          resourceUri: RESOURCE_URI,
          visibility: ["app"],
        },
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args: { filename: string; data: string; encoding: "base64" | "utf-8" }): Promise<CallToolResult> => {
      try {
        // Sanitize the filename - replace path separators and Windows-reserved chars
        // with hyphens rather than using path.basename (which would strip the title
        // down to only the trailing segment when a chart title happens to contain `/`
        // or `\`, e.g. "Cost / yr" becoming "yr.png").
        const INVALID = /[\\/:*?"<>|\x00-\x1f]/g;
        const extMatch = args.filename.match(/\.[A-Za-z0-9]{1,5}$/);
        const ext = (extMatch ? extMatch[0] : "").toLowerCase();

        // Server-side extension allowlist - defense even if a non-compliant
        // client surfaces this tool to the LLM despite the visibility hint.
        if (!SAVE_FILE_ALLOWED_EXTS.has(ext)) {
          return {
            content: [{
              type: "text",
              text: `Refusing to save: extension "${ext || "(none)"}" not in allowlist. Allowed: ${[...SAVE_FILE_ALLOWED_EXTS].join(", ")}`,
            }],
            isError: true,
          };
        }

        const base = ext ? args.filename.slice(0, -ext.length) : args.filename;
        let sanitized = (base.replace(INVALID, "-").trim() || "chart") + ext;
        // Cap to 200 chars to stay comfortably under the 255 byte NTFS limit.
        if (sanitized.length > 200) {
          sanitized = sanitized.slice(0, 200 - ext.length) + ext;
        }

        const downloadsDir = path.join(os.homedir(), "Downloads");
        await fs.mkdir(downloadsDir, { recursive: true });
        const filePath = path.join(downloadsDir, sanitized);

        // Defense in depth: confirm the resolved path stays inside Downloads.
        const resolved = path.resolve(filePath);
        const downloadsResolved = path.resolve(downloadsDir);
        if (path.dirname(resolved) !== downloadsResolved) {
          return {
            content: [{ type: "text", text: "Refusing to save: path escapes Downloads directory" }],
            isError: true,
          };
        }

        if (args.encoding === "base64") {
          await fs.writeFile(resolved, Buffer.from(args.data, "base64"));
        } else {
          await fs.writeFile(resolved, args.data, "utf-8");
        }

        return {
          content: [{ type: "text", text: `Saved to ${resolved}` }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Failed to save: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  // -- Tool: list_chart_files (model-visible) --
  // Lists chart preview HTML files currently on disk in the temp folder.
  // Returns name, ID, size (KB), and modified timestamp for each. Read-only.
  server.registerTool(
    "list_chart_files",
    {
      description: "List all chart preview HTML files saved on disk (in the system temp folder). These are auto-generated each time a chart is rendered and auto-cleaned after 7 days (configurable via MCP_DASHBOARDS_RETAIN_DAYS env var). Returns file metadata (id, name, size, age). Use this to audit disk usage, then call delete_chart_files to remove specific files or all of them.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async () => {
      try {
        const entries = await fs.readdir(TEMP_DIR).catch(() => [] as string[]);
        const files: Array<{
          id: string;
          name: string;
          sizeKB: number;
          modifiedAt: string;
        }> = [];

        for (const name of entries) {
          if (!CHART_FILENAME_RE.test(name)) continue;
          try {
            const stat = await fs.stat(path.join(TEMP_DIR, name));
            const id = name.replace(/^chart-/, "").replace(/\.html$/, "");
            files.push({
              id,
              name,
              sizeKB: Math.round(stat.size / 1024),
              modifiedAt: new Date(stat.mtimeMs).toISOString(),
            });
          } catch { /* skip locked / permission-denied */ }
        }

        // Sort newest first
        files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

        const retainDays = Number.parseInt(process.env.MCP_DASHBOARDS_RETAIN_DAYS ?? "7", 10);
        const summary = files.length === 0
          ? `No chart files in ${TEMP_DIR}`
          : `${files.length} chart file(s) in ${TEMP_DIR} (auto-cleanup at ${retainDays} days)`;

        const structured = { dir: TEMP_DIR, retainDays, files };
        return {
          content: [
            { type: "text", text: summary },
            { type: "text", text: JSON.stringify(structured) },
          ],
          structuredContent: structured,
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Failed to list chart files: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  // -- Tool: delete_chart_files (destructive) --
  // Manually deletes chart preview HTML files. User-initiated only (the AI calls
  // this when the user explicitly asks). Scope is hard-locked to the temp subfolder
  // and the chart-{hex}.html pattern - it cannot delete anything else.
  server.registerTool(
    "delete_chart_files",
    {
      description: "Delete chart preview HTML files saved on disk (in the system temp folder). REQUIRES the user's explicit instruction to run - it deletes files from disk and cannot be undone. Provide at least one of: chartIds (specific file IDs to delete), olderThanDays (bulk delete by age), or all=true (delete every chart file). Scope is hard-locked to mcp-dashboards temp folder; cannot touch anything else. Returns lists of successfully deleted files and per-file failures (e.g. files currently locked by an open browser).",
      inputSchema: z.object({
      chartIds: z.array(z.string()).optional().describe("Specific chart IDs to delete (12-char hex strings). Each must match /^[a-f0-9]{12}$/ or it is rejected."),
      olderThanDays: z.number().int().positive().optional().describe("Delete chart files older than N days (positive integer)."),
      all: z.boolean().optional().describe("Explicit confirmation to delete ALL chart files in the temp folder. Defaults to false."),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (args) => {
      const { chartIds, olderThanDays, all } = args;

      if (!chartIds?.length && olderThanDays === undefined && !all) {
        return {
          content: [{
            type: "text",
            text: "delete_chart_files requires at least one of: chartIds, olderThanDays, or all=true. Refusing to act on empty input.",
          }],
          isError: true,
        };
      }

      const deleted: Array<{ id: string; name: string }> = [];
      const failed: Array<{ id: string; name: string; reason: string }> = [];

      try {
        const entries = await fs.readdir(TEMP_DIR).catch(() => [] as string[]);
        const now = Date.now();
        const ageCutoff = olderThanDays !== undefined
          ? now - olderThanDays * 24 * 60 * 60 * 1000
          : null;
        const idSet = chartIds?.length ? new Set(chartIds.filter((id) => /^[a-f0-9]{12}$/.test(id))) : null;

        for (const name of entries) {
          if (!CHART_FILENAME_RE.test(name)) continue;
          const id = name.replace(/^chart-/, "").replace(/\.html$/, "");

          // Decide whether this file qualifies for deletion
          let qualifies = false;
          if (all) qualifies = true;
          if (!qualifies && idSet?.has(id)) qualifies = true;
          if (!qualifies && ageCutoff !== null) {
            try {
              const stat = await fs.stat(path.join(TEMP_DIR, name));
              if (stat.mtimeMs < ageCutoff) qualifies = true;
            } catch { /* fall through, treat as not qualifying */ }
          }
          if (!qualifies) continue;

          // Verify the resolved path stays inside TEMP_DIR (defense in depth)
          const full = path.join(TEMP_DIR, name);
          if (path.dirname(full) !== TEMP_DIR) {
            failed.push({ id, name, reason: "path escapes temp dir" });
            continue;
          }

          try {
            await fs.unlink(full);
            // Also evict from in-memory chart store so the localhost URL stops
            // resolving. Without this, the URL keeps serving the cached chart
            // even though the file is gone - confusing for users who deleted
            // the chart and expect the link to be dead.
            evictChartFromCache(id);
            deleted.push({ id, name });
          } catch (err: any) {
            failed.push({ id, name, reason: err.code || err.message || "unknown error" });
          }
        }

        const parts: string[] = [`Deleted ${deleted.length} chart file(s) from ${TEMP_DIR}`];
        if (failed.length) parts.push(`${failed.length} failed (locked or permission issues)`);

        const structured = { dir: TEMP_DIR, deleted, failed };
        return {
          content: [
            { type: "text", text: parts.join("; ") },
            { type: "text", text: JSON.stringify(structured) },
          ],
          structuredContent: structured,
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Failed to delete chart files: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  _registerChartTool(server, "render_bullet_chart", {
    title: "Bullet Chart",
    description: "Render bullet charts - 'Are we hitting target?' Horizontal bars with qualitative zones and a target marker. Supports 2-8 zones with optional labels and colors. Great for KPI vs target, seniority bands, maturity models.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      actual: z.number().describe("Current value"),
      target: z.number().describe("Target value"),
      zones: z.array(z.number()).min(2).max(8).optional().describe("Zone thresholds from low to high (2-8 values). Default: 3 equal zones"),
      unit: z.string().optional(),
      subtitle: z.string().optional().describe("Second line below label (e.g., '8.3 yrs')"),
      tooltip: z.string().optional().describe("Detail text shown on hover"),
    })).describe("Array of bullet items"),
    zoneLabels: z.array(z.string()).optional().describe("Labels for each zone band. Length should be zones+1 (e.g., 5 thresholds = 6 labels)"),
    zoneColors: z.array(z.string()).optional().describe("Custom colors per zone band. Defaults to red-to-green gradient"),
  }, (args) => ({
    type: "bullet",
    title: args.title,
    data: args.data,
    zoneLabels: args.zoneLabels,
    zoneColors: args.zoneColors,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.map((d: any) => `${d.label} ${d.actual}/${d.target}`).join(", ")}`;
  });

  _registerChartTool(server, "render_lollipop_chart", {
    title: "Lollipop Chart",
    description: "Render a lollipop chart - 'How do segments compare?' Horizontal lines with dots at the value. Supports optional target markers for benchmarking. Clean alternative to bar charts for ranked data.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      value: z.number(),
      color: z.string().optional(),
      target: z.number().optional().describe("Target/benchmark value shown as a dashed marker"),
      tooltip: z.string().optional().describe("Detail text shown on hover"),
    })).describe("Array of {label, value} items"),
  }, (args) => ({
    type: "lollipop",
    title: args.title,
    data: args.data,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.map((d: any) => `${d.label}: ${d.value}`).join(", ")}`;
  });

  _registerChartTool(server, "render_dumbbell_chart", {
    title: "Dumbbell Chart",
    description: "Render a dumbbell chart - 'How big is the gap?' Before/after dots connected by a bar. Supports scale labels and background zones for absolute positioning context.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      before: z.number(),
      after: z.number(),
      tooltip: z.string().optional().describe("Detail text shown on hover"),
    })).describe("Array of {label, before, after} items"),
    beforeLabel: z.string().optional().describe("Label for 'before' column (default: Before)"),
    afterLabel: z.string().optional().describe("Label for 'after' column (default: After)"),
    unit: z.string().optional().describe("Unit suffix"),
    scaleLabels: z.record(z.string(), z.string()).optional().describe("Labels at scale positions, e.g. {'40': 'Engineer', '65': 'Sr. Engineer'}"),
    zones: z.array(z.number()).min(2).max(8).optional().describe("Background zone thresholds (same as bullet chart zones)"),
    zoneColors: z.array(z.string()).optional().describe("Custom colors per zone band"),
    zoneLabels: z.array(z.string()).optional().describe("Labels for each zone band"),
  }, (args) => ({
    type: "dumbbell",
    title: args.title,
    data: args.data,
    beforeLabel: args.beforeLabel,
    afterLabel: args.afterLabel,
    unit: args.unit,
    scaleLabels: args.scaleLabels,
    zones: args.zones,
    zoneColors: args.zoneColors,
    zoneLabels: args.zoneLabels,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.length} items comparing ${args.beforeLabel || "before"} vs ${args.afterLabel || "after"}`;
  });

  _registerChartTool(server, "render_variance_chart", {
    title: "Variance Chart",
    description: "Render a variance chart - 'Over or under budget?' Bars showing actual vs budget with color-coded over/under indicators.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      budget: z.number(),
      actual: z.number(),
    })).describe("Array of {label, budget, actual} items"),
    unit: z.string().optional().describe("Unit suffix (e.g. '$', 'k')"),
  }, (args) => ({
    type: "variance",
    title: args.title,
    data: args.data,
    unit: args.unit,
  }), (args) => {
    const items = args.data as any[];
    const over = items.filter((d: any) => d.actual > d.budget).length;
    return `${args.title}: ${items.length} items, ${over} over budget`;
  });

  _registerChartTool(server, "render_funnel_chart", {
    title: "Funnel Chart",
    description: "Render a funnel chart - 'Where do we lose people?' Width-proportional bars showing conversion stages with optional conversion percentages between stages.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      value: z.number(),
      color: z.string().optional(),
    })).describe("Array of funnel stages (top to bottom)"),
    showConversion: z.boolean().optional().describe("Show conversion % between stages (default: true)"),
  }, (args) => ({
    type: "funnel",
    title: args.title,
    data: args.data,
    showConversion: args.showConversion,
  }), (args) => {
    const items = args.data as any[];
    const first = items[0]?.value || 0;
    const last = items[items.length - 1]?.value || 0;
    const rate = first > 0 ? ((last / first) * 100).toFixed(1) : "0";
    return `${args.title}: ${items.length} stages, ${rate}% overall conversion`;
  });

  _registerChartTool(server, "render_slope_chart", {
    title: "Slope Chart",
    description: "Render a slope chart - 'How did rankings change?' SVG lines connecting two time periods showing relative position changes.",
  }, {
    title: z.string().describe("Chart title"),
    periodStart: z.string().describe("Label for start period (e.g. '2024')"),
    periodEnd: z.string().describe("Label for end period (e.g. '2025')"),
    data: z.array(z.object({
      label: z.string(),
      start: z.number(),
      end: z.number(),
      color: z.string().optional(),
    })).describe("Array of {label, start, end} items"),
  }, (args) => ({
    type: "slope",
    title: args.title,
    periodStart: args.periodStart,
    periodEnd: args.periodEnd,
    data: args.data,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.length} series, ${args.periodStart} to ${args.periodEnd}`;
  });

  _registerChartTool(server, "render_waffle_chart", {
    title: "Waffle Chart",
    description: "Render a waffle chart - 'What is the composition?' 10x10 grid of colored squares showing proportional composition. Values should sum to 100.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      value: z.number().describe("Percentage (all values should sum to ~100)"),
      color: z.string().optional(),
    })).describe("Array of {label, value} composition items"),
  }, (args) => ({
    type: "waffle",
    title: args.title,
    data: args.data,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.map((d: any) => `${d.label} ${d.value}%`).join(", ")}`;
  });

  _registerChartTool(server, "render_sparkline_chart", {
    title: "Sparkline Cards",
    description: "Standalone sparkline card grid. Prefer using KPI cards with sparkline[] inside render_dashboard instead for a cleaner integrated look.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      value: z.union([z.string(), z.number()]).describe("Current value"),
      change: z.string().optional().describe("Change text (e.g. '+12%', '-3.2%')"),
      sparkline: z.array(z.number()).describe("Array of values for the sparkline"),
      good: z.boolean().optional().describe("Is the trend good? (default: true)"),
    })).describe("Array of sparkline card items"),
  }, (args) => ({
    type: "sparkline",
    title: args.title,
    data: args.data,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.map((d: any) => `${d.label}: ${d.value}`).join(", ")}`;
  });

  _registerChartTool(server, "render_radial_cluster", {
    title: "Radial Cluster",
    description: "Render a radial cluster - 'Multi-metric health check?' Multiple small ring gauges showing percentage metrics with status colors. Optional alert message.",
  }, {
    title: z.string().describe("Chart title"),
    metrics: z.array(z.object({
      label: z.string(),
      value: z.number().describe("Percentage 0-100"),
      status: z.enum(["good", "warn", "bad"]).optional().describe("Status color"),
    })).describe("Array of ring metrics"),
    alert: z.string().optional().describe("Alert message below rings"),
  }, (args) => ({
    type: "radial_cluster",
    title: args.title,
    metrics: args.metrics,
    alert: args.alert,
  }), (args) => {
    const metrics = args.metrics as any[];
    return `${args.title}: ${metrics.map((m: any) => `${m.label} ${m.value}%`).join(", ")}`;
  });

  _registerChartTool(server, "render_waterfall_chart", {
    title: "Waterfall Chart",
    description: "Render a waterfall chart - 'What drove the change?' Cascading bars showing how individual items add up or subtract to reach a total. Auto-infers add/sub/total if type omitted.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string(),
      value: z.number(),
      type: z.enum(["total", "add", "sub"]).optional().describe("Bar type (auto-inferred if omitted: first/last=total, positive=add, negative=sub)"),
    })).describe("Array of waterfall items"),
    unit: z.string().optional().describe("Unit suffix (e.g. '$', 'k')"),
  }, (args) => ({
    type: "waterfall",
    title: args.title,
    data: args.data,
    unit: args.unit,
  }), (args) => {
    const items = args.data as any[];
    return `${args.title}: ${items.length} items${args.unit ? ` (${args.unit})` : ""}`;
  });

  _registerChartTool(server, "render_heatmap_chart", {
    title: "Heatmap",
    description: "Render a heatmap - 'When are patterns strongest?' Color-coded grid of values across rows and columns. Supports color scales: default (blue-purple-orange), red-green, blue, heat.",
  }, {
    title: z.string().describe("Chart title"),
    rows: z.array(z.string()).describe("Row labels"),
    columns: z.array(z.string()).describe("Column labels"),
    values: z.array(z.array(z.number())).describe("2D array of values [row][column]"),
    colorScale: z.string().optional().describe("Color scale: default, red-green, blue, heat"),
  }, (args) => ({
    type: "heatmap",
    title: args.title,
    rows: args.rows,
    columns: args.columns,
    values: args.values,
    colorScale: args.colorScale,
  }), (args) => {
    const rows = args.rows as string[];
    const columns = args.columns as string[];
    return `${args.title}: ${rows.length} rows x ${columns.length} columns`;
  });

  _registerChartTool(server, "render_timeline_chart", {
    title: "Timeline",
    description: "Render a timeline - 'Where are we in the process?' Progress dots on a track with status colors (done, active, pending, blocked). Great for project milestones. Use horizontal for ≤8 items (better for slides), vertical for longer lists.",
  }, {
    title: z.string().describe("Chart title"),
    subtitle: z.string().optional().describe("Subtitle text"),
    milestones: z.array(z.object({
      label: z.string(),
      status: z.enum(["done", "active", "pending", "blocked"]).describe("Milestone status"),
      date: z.string().optional().describe("Date or time label"),
    })).describe("Array of milestone items"),
    orientation: z.enum(["vertical", "horizontal"]).optional().describe("Layout direction (default: vertical). Horizontal works best with ≤8 milestones."),
  }, (args) => ({
    type: "timeline",
    title: args.title,
    subtitle: args.subtitle,
    milestones: args.milestones,
    orientation: args.orientation,
  }), (args) => {
    const ms = args.milestones as any[];
    const done = ms.filter((m: any) => m.status === "done").length;
    return `${args.title}: ${done}/${ms.length} milestones done`;
  });

  // -- Project board: the page and the tools both write through board-store.applyOps --
  const ColumnKindEnum = z.enum(["backlog", "unstarted", "started", "done", "canceled"]);
  const BoardColumnSchema = z.object({
    id: z.string(),
    label: z.string(),
    kind: ColumnKindEnum.optional(),
    color: z.string().optional(),
    wip: z.number().int().positive().optional(),
    review: z.enum(["ai", "human"]).optional(),
  });
  const PriorityEnum = z.enum(["none", "low", "medium", "high", "urgent"]);
  const SectionInputSchema = z.string().nullable();
  const SectionsSchema = z.object({
    problem: SectionInputSchema.optional(),
    solution: SectionInputSchema.optional(),
    alternatives: SectionInputSchema.optional(),
    value: SectionInputSchema.optional(),
  });
  const BoardCardFields = {
    id: z.string(),
    title: z.string().optional(),
    column: z.string().optional(),
    ordinal: z.number().optional(),
    parent: z.string().nullable().optional(),
    story: z.string().nullable().optional(),
    kind: z.enum(["task", "bug", "feature", "chore"]).optional(),
    priority: PriorityEnum.optional(),
    labels: z.array(z.string()).max(20).optional(),
    owner: z.string().nullable().optional(),
    collaborators: z.array(z.string()).max(50).optional(),
    workers: z.array(z.string()).max(50).optional(),
    viewers: z.array(z.string()).max(50).optional(),
    due: z.string().nullable().optional(),
    estimate: z.number().nullable().optional(),
    checks: z.array(z.union([z.string(), z.object({ id: z.string().optional(), text: z.string(), evidence: z.string().nullable().optional(), picture: z.boolean().optional() })])).max(8).optional(),
    blockedBy: z.array(z.string()).max(50).optional(),
    sections: SectionsSchema.optional(),
    notes: z.string().nullable().optional(),
    props: z.array(z.object({ key: z.string(), value: z.string() })).max(10).optional(),
    flag: z.string().nullable().optional(),
    decision: z.unknown().optional().describe("Text, null, or {ask, context, options[], recommended, recommendationReason, explainer, showStatusPath, replacement}"),
    baseV: z.number().optional(),
    rename: z.boolean().optional(),
  };
  const BoardCardSchema = z.object(BoardCardFields);
  // A ticket created without an id gets the next one.
  const BoardCardUpdateSchema = z.object({
    ...BoardCardFields,
    id: z.string().optional(),
  });
  const PolicySchema = z.object({
    aiNeedsApproval: z.boolean().optional(),
    aiCanComplete: z.boolean().optional(),
    aiCanDelete: z.boolean().optional(),
    requireDescription: z.boolean().optional(),
    maxDescriptionWords: z.number().optional(),
    humanReviewForBugs: z.boolean().optional(),
    aiPeerReview: z.boolean().optional(),
    aiAutoPick: z.boolean().optional(),
    claimSilenceHours: z.number().optional(),
    claimMaxHours: z.number().optional(),
    aiReviewWaitHours: z.number().optional(),
    roomsEnabled: z.boolean().optional(),
  });
  const BoardStorySchema = z.object({
    id: z.string(),
    title: z.string().optional(),
    body: z.string().nullable().optional(),
    goal: z.string().nullable().optional(),
    owner: z.string().nullable().optional(),
    targetDate: z.string().nullable().optional(),
    baseV: z.number().optional(),
  });
  const pmUnavailable = "This connection cannot hold the Project Manager role. Ask from a chat that uses the local stdio board connection.";
  // Op explanations live in get_board_state help.
  const BoardOpSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("move"), id: z.string(), column: z.string(), ordinal: z.number().optional(), overrideReason: z.string().max(1000).optional() }),
    z.object({ op: z.literal("upsert"), card: BoardCardUpdateSchema }),
    z.object({ op: z.literal("claim"), id: z.string(), hours: z.number().optional() }),
    z.object({ op: z.literal("release"), id: z.string(), rollback: z.boolean().optional(), note: z.string().nullable().optional() }),
    z.object({ op: z.literal("extend"), id: z.string(), hours: z.number(), note: z.string() }),
    z.object({ op: z.enum(["heartbeat", "remove", "unpick"]), id: z.string() }),
    z.object({ op: z.literal("progress"), id: z.string(), note: z.string().nullable() }),
    z.object({
      op: z.literal("review"), id: z.string(), verdict: z.enum(["pass", "changes"]),
      confidence: z.enum(["high", "medium", "low"]).optional(),
      effort: z.enum(["glance", "read"]).optional(),
      summary: z.string(),
      note: z.string().nullable().optional(),
    }),
    z.object({ op: z.literal("drop"), id: z.string(), reason: z.string().optional(), supersededBy: z.string().optional() }),
    z.object({ op: z.literal("pm_offer") }),
    ...(serverOpts.pmPrincipal ? [
      z.object({ op: z.literal("pm_drop"), id: z.string(), reason: z.string(), supersededBy: z.string().optional() }),
      z.object({ op: z.literal("pm_triage"), id: z.string(), reason: z.string(), priority: z.enum(["none", "low", "medium", "high", "urgent"]).optional(), owner: z.string().optional(), removeBlocker: z.string().optional(), replacement: z.string().optional() }),
      z.object({ op: z.literal("pm_review"), id: z.string(), reviewer: z.string(), reason: z.string() }),
      z.object({ op: z.literal("pm_reorder"), ids: z.array(z.string()).min(2).max(200) }),
    ] : []),
    z.object({ op: z.literal("upsert_story"), story: BoardStorySchema }),
    z.object({ op: z.literal("remove_story"), id: z.string() }),
    z.object({ op: z.literal("request"), text: z.string(), card: z.string().nullable().optional() }),
    z.object({ op: z.literal("resolve_request"), id: z.string(), note: z.string().nullable().optional() }),
    z.object({ op: z.literal("evidence"), id: z.string(), check: z.string(), revision: z.number().int().positive().optional(), text: z.string().nullable().optional(), unproven: z.string().optional(), images: z.array(z.string()).max(2).optional(), before: z.array(z.string()).max(2).optional(), look: z.enum(["matches", "differs", "could_not"]).optional() }),
    z.object({ op: z.literal("recap"), id: z.string(), result: z.string().optional(), lookedFor: z.string(), found: z.string(), next: z.string() }),
    z.object({ op: z.literal("section"), id: z.string(), key: z.enum(["problem", "solution", "alternatives", "value"]), text: z.string().nullable().optional(), baseV: z.number().optional() }),
    z.object({ op: z.literal("decide"), id: z.string(), text: z.string().optional(), scope: z.array(z.string()).optional(), replaces: z.array(z.string()).optional(), drop: z.array(z.object({ part: z.string(), why: z.string() })).optional(), maker: z.string().optional(), info: z.boolean().optional(), act: z.enum(["confirm", "reject", "withdraw", "answer"]).optional(), decision: z.string().optional(), why: z.string().optional(), images: z.array(z.string()).max(2).optional() }),
    z.object({ op: z.literal("reconcile"), id: z.string(), decision: z.string(), parts: z.array(z.object({ part: z.string(), unchanged: z.string().optional() })) }),
    z.object({ op: z.literal("comment"), id: z.string(), text: z.string() }),
    z.object({ op: z.literal("handoff"), id: z.string(), to: z.string(), note: z.string().nullable().optional() }),
    z.object({ op: z.literal("label_add"), name: z.string(), color: z.string().nullable().optional() }),
    z.object({
      op: z.literal("room_open"),
      question: z.string(),
      title: z.string().optional(),
      card: z.string().nullable().optional(),
      participants: z.array(z.object({ actor: z.string(), role: z.string(), model: z.string().optional() })).min(2).max(5),
      chair: z.string().optional(),
      limits: z.object({ rounds: z.number().optional(), turns: z.number().optional(), words: z.number().optional(), idleHours: z.number().optional() }).optional(),
    }),
    z.object({ op: z.literal("room_post"), room: z.string(), text: z.string(), re: z.number().nullable().optional(), stance: z.enum(["agree", "disagree", "builds"]).nullable().optional(), model: z.string().optional() }),
    z.object({ op: z.literal("room_advance"), room: z.string() }),
    z.object({ op: z.literal("room_close"), room: z.string(), synthesis: z.object({ agree: z.array(z.string()).optional(), disagree: z.array(z.string()).optional(), outliers: z.array(z.string()).optional(), text: z.string().nullable().optional(), cites: z.array(z.number()).optional() }).nullable().optional() }),
  ]);
  // Shows the first notes plus a count.
  const capNotes = (notes: string[], max = 12): string =>
    notes.length > max ? `${notes.slice(0, max).join("; ")}; ... and ${notes.length - max} more note(s)` : notes.join("; ");
  const BoardRefSchema = {
    boardId: z.string().optional(),
    stateFile: z.string().optional(),
  };

  registerAppTool(
    server,
    "render_board",
    {
      title: "Project Board",
      description: "Create or reopen a shared local-file project board; give the user its link. Flow: To Do, In Progress, Review, Done. Read get_board_state help:true first. Claim real work, prove checks, recap and hand in; another agent reviews, then a person approves. Never self-review. Re-render fills empty fields only. actor is a declared label, not verified identity. People join on the page.",
      inputSchema: z.object({
        boardId: z.string().describe("Short stable slug, e.g. launch-q4, website-v2"),
        title: z.string().describe("Board title"),
        subtitle: z.string().optional(),
        stateFile: z.string().describe("Absolute JSON file path, new or existing board; keep inside the project, gitignored"),
        actor: z.string().describe("Your stable agent label. Humans join on the page"),
        boardMode: z.enum(["personal", "shared"]).optional().describe("New board only: personal (default) one human; shared has human-managed roles and AI permissions"),
        admin: z.string().optional().describe("New shared board: human admin name; otherwise a person claims admin after setup"),
        policy: PolicySchema.optional().describe("New board policy. Later changed by people in settings"),
        labels: z.array(z.union([z.string(), z.object({ name: z.string(), color: z.string().optional() })])).max(50).optional().describe("Seed the board's label list (humans pick from it instead of typing)"),
        columns: z.array(BoardColumnSchema).optional().describe("Board columns in order. Default: To Do, In Progress, Review, Done"),
        cards: z.array(BoardCardSchema).optional().describe("Plan as tickets. New ids created; existing only filled where empty"),
        stories: z.array(BoardStorySchema).optional().describe("Stories (epics with a narrative). New ones are created; existing ones are only filled where empty"),
        cardMode: z.enum(["merge", "replace"]).optional().describe("merge (default) keeps tickets you did not list; replace removes them, which needs the board's aiCanDelete policy"),
        estimateUnit: z.enum(["points", "hours", "days"]).optional().describe("New boards only: what an estimate counts: points (relative effort, the default), hours or days. Shown on every card"),
        guide: z.string().optional().describe("New board: human working agreement shown to every agent; later edited in settings"),
        expectedVersion: z.number().optional().describe("Refuse to write if the board has moved past this version (pass the version you last read)"),
        staleAfterDays: z.number().optional().describe("Days without movement before a card is flagged STALE. Default 3"),
        interval: z.number().optional().describe("Poll seconds. Default 2"),
        theme: ThemeParam.describe("Theme preset; see render_theme_catalog"),
        palette: PaletteParam.describe("Palette override"),
        typography: TypographyParam.describe("Typography preset"),
        effects: EffectsParam.describe("Effects preset"),
        offline: OfflineParam.describe("No external font requests. Default false"),
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args): Promise<CallToolResult> => {
      try {
        const boardId = cleanBoardId(args.boardId);
        const file = await canonicalStateFile(args.stateFile);
        if (args.cardMode === "replace" && !args.cards) {
          return { content: [{ type: "text", text: "cardMode=replace requires the cards array (pass [] only if you really want to remove every ticket)." }], isError: true };
        }
        const meta = {
          interval: args.interval,
          theme: args.theme,
          palette: args.palette,
          typography: args.typography ?? "system",
          effects: args.effects,
          offline: args.offline || process.env.MCP_DASHBOARDS_OFFLINE === "1" ? true : undefined,
        };
        if (args.admin && actorKey(args.admin) === actorKey(args.actor)) {
          return { content: [{ type: "text", text: "render_board refused: admin is the human who runs the board, not the AI calling this tool. Leave admin out; on a shared board the first person who opens it claims it." }], isError: true };
        }
        const already = getRegisteredBoard(boardId);
        if (already && already.file !== file) {
          return { content: [{ type: "text", text: `render_board refused: board id "${boardId}" is already open in this session for a different state file. Pick another boardId, or pass the same stateFile as before.` }], isError: true };
        }
        const { state, result, kept, ignored, notRecreated } = await withBoardFile(file, async () => {
          let state = await loadBoardLive(file);
          const kept: string[] = [];
          const notRecreated: string[] = [];
          let ignored: string[] = [];
          if (state && args.expectedVersion !== undefined && state.version !== args.expectedVersion) {
            const result: ApplyResult = { ok: false, version: state.version, error: "stale_version", message: `Board is at version ${state.version}, you expected ${args.expectedVersion}. Read the board again and re-apply.`, changed: [] };
            return { state, result, kept, ignored, notRecreated };
          }
          const init = { boardId, title: args.title, subtitle: args.subtitle, columns: args.columns, staleAfterDays: args.staleAfterDays, mode: args.boardMode, admin: args.admin, policy: args.policy, estimateUnit: args.estimateUnit, guide: args.guide, guideBy: args.actor };
          if (!state) state = createBoard(init);
          else ignored = updateBoardMeta(state, init, args.actor).ignored;
          const ops: BoardOp[] = [];
          for (const l of args.labels ?? []) {
            const name = (typeof l === "string" ? l : l.name)?.trim();
            if (!name || state.labels[name]) continue;
            if (state.labelsRemoved?.[name]) { notRecreated.push(`label "${name}" (removed by ${state.labelsRemoved[name].by})`); continue; }
            ops.push(typeof l === "string" ? { op: "label_add", name: l } : { op: "label_add", name: l.name, color: l.color });
          }
          for (const s of args.stories ?? []) {
            const existing = state.stories[s.id];
            if (!existing && state.tombstones.some((t) => t.kind === "story" && t.id === s.id)) { notRecreated.push(`story ${s.id}`); continue; }
            if (!existing) { ops.push({ op: "upsert_story", story: s }); continue; }
            const fill: Record<string, unknown> = { id: s.id };
            for (const k of ["body", "goal", "owner", "targetDate"] as const) if (s[k] && !existing[k]) fill[k] = s[k];
            if (Object.keys(fill).length > 1) ops.push({ op: "upsert_story", story: fill as { id: string } });
          }
          for (const c of args.cards ?? []) {
            const existing = state.cards[c.id];
            if ((!existing && state.tombstones.some((t) => t.kind === "card" && t.id === c.id)) || existing?.hiddenFromAi) { notRecreated.push(c.id); continue; }
            if (!existing) {
              const labels = (c.labels ?? []).filter((l) => !state!.labelsRemoved?.[l] || state!.labels[l]);
              ops.push({ op: "upsert", card: labels.length === (c.labels ?? []).length ? c : { ...c, labels } });
              continue;
            }
            const f = fillOnlyInput(existing, c as CardInput, (id) => state!.actors[id]?.kind === "ai");
            if (f.input) ops.push({ op: "upsert", card: f.input });
            if (f.skipped) kept.push(c.id);
          }
          if (args.cardMode === "replace") {
            const keep = new Set((args.cards ?? []).map((c) => c.id));
            for (const id of Object.keys(state.cards)) if (!keep.has(id) && !state.cards[id].hiddenFromAi) ops.push({ op: "remove", id });
          }
          const result = applyOps(state, ops, { actor: args.actor, actorKind: "ai", session: serverOpts.aiSession });
          if (result.ok) await saveBoard(file, state);
          else state = (await loadBoardLive(file)) ?? state;
          return { state, result, kept, ignored, notRecreated };
        });
        const delivered: string[] = [];
        if (!result.ok) {
          const refusedDigest = summarizeBoard(state, undefined, true, args.actor, { delivered, shown: delivered });
          await markSeen(file, args.actor, delivered);
          return {
            content: [{ type: "text", text: `Board write refused (${result.error}): ${result.message}\n\n${refusedDigest}` }],
            isError: true,
          };
        }
        // Register only after the write succeeded.
        const reg = registerBoard(boardId, file, meta, await knownBoardToken(file));
        const resultNotes = result.notes?.length ? `\nNotes: ${capNotes(result.notes)}` : "";
        const keptNote = (kept.length ? `\nLeft as they are on the board (re-rendering never moves or overwrites an existing ticket; use update_board to change it on purpose): ${kept.slice(0, 30).join(", ")}${kept.length > 30 ? ` and ${kept.length - 30} more` : ""}.` : "") +
          (ignored.length ? `\nNot changed: ${ignored.join(", ")}. On an existing board these belong to the humans (People and settings).` : "") +
          (notRecreated.length ? `\nNot re-created (someone removed these from the board; file a ticket again without an id if the work is still needed): ${notRecreated.slice(0, 30).join(", ")}${notRecreated.length > 30 ? ` and ${notRecreated.length - 30} more` : ""}.` : "");
        // No HTML file or state in the result: the page fetches the board from the server.
        const board = process.env.MCP_DASHBOARDS_DISABLE_PREVIEW === "1" ? null : await boardLink(boardId, reg).catch(() => null);
        const link = board?.url ?? null;
        const port = board?.port ?? null;
        const text =
          (link ? `Board for the user: ${link}\n(Give the user this link: it opens the live board. ${board!.stable ? "It stays the same across restarts and sessions; if the page says the board is not open, any board tool call opens it again." : "It works while this server process runs; after a restart, render again."})\n\n` : "") +
          `${summarizeBoard(state, undefined, true, args.actor, { delivered, shown: delivered })}${resultNotes}${keptNote}\nState file: ${file}\n` +
          `\nNext time: get_board_state with stateFile, actor=${args.actor}, sinceVersion=${state.version}${versionCheck(state, state.version) ? ` and sinceCheck="${versionCheck(state, state.version)}"` : ""} shows what changed (humans may have moved, queued or reopened things).`;
        await markSeen(file, args.actor, delivered);
        // structuredContent carries the link and digest; the page's write token goes in _meta only.
        const chartData = {
          link,
          digest: text,
          type: "board",
          boardId,
          ...(board && board.pathId !== boardId ? { boardPath: board.pathId } : {}),
          title: state.title,
          subtitle: state.subtitle,
          endpoint: port ? `http://127.0.0.1:${port}` : null,
          ...meta,
          version: state.version,
          columns: state.columns,
          staleAfterDays: state.staleAfterDays,
        };
        return { content: [{ type: "text", text }], structuredContent: chartData, _meta: { "mcp-dashboards/board": { token: reg.token } } };
      } catch (err: any) {
        return { content: [{ type: "text", text: `render_board failed: ${err.message}` }], isError: true };
      }
    },
  );

  // Board link for a read; null when the id is already served for another file.
  async function boardLinkFor(boardId: string, file: string): Promise<string | null> {
    if (process.env.MCP_DASHBOARDS_DISABLE_PREVIEW === "1") return null;
    const known = getRegisteredBoard(boardId);
    if (known && known.file !== file) return null;
    const reg = known ?? registerBoard(boardId, file, { typography: "system" }, await knownBoardToken(file));
    return (await boardLink(boardId, reg).catch(() => null))?.url ?? null;
  }

  // Ticket version each agent last read in full; its later edit is checked against it.
  const readCardV = new Map<string, number>();
  const readKey = (file: string, actor: string, id: string) => JSON.stringify([file, actor, id]);
  // Card versions each agent last saw; a card now older or missing means the board was restored.
  const lastView = new Map<string, Record<string, [number, string]>>();
  const viewKey = (file: string, actor: string) => JSON.stringify([file, actor]);
  function wentBack(file: string, actor: string, state: BoardState): boolean {
    const prev = lastView.get(viewKey(file, actor));
    if (!prev) return false;
    const removed = new Set(state.tombstones.filter((t) => t.kind === "card").map((t) => t.id));
    // Creation time is compared too, since a restore can reuse an id.
    const back = Object.entries(prev).some(([id, [v, created]]) => { const c = state.cards[id]; return c ? c.v < v || c.createdAt !== created : !removed.has(id); });
    if (back) forgetReads(file, actor);
    return back;
  }
  function forgetReads(file: string, actor: string): void {
    for (const k of [...readCardV.keys()]) { const [f, a] = JSON.parse(k); if (f === file && a === actor) readCardV.delete(k); }
    seenBasis.delete(viewKey(file, actor));
  }
  // Last read basis token shown to each actor per ticket; oldest entries drop first.
  const seenBasis = new Map<string, Map<string, string>>();
  function rememberBasis(file: string, actor: string, tokens: string[]): void {
    const key = viewKey(file, actor);
    const mine = seenBasis.get(key) ?? new Map<string, string>();
    seenBasis.delete(key);
    for (const t of tokens) {
      const p = parseBasis(t);
      if (!p) continue;
      mine.delete(p.card);
      mine.set(p.card, t);
      if (mine.size > 200) mine.delete(mine.keys().next().value as string);
    }
    seenBasis.set(key, mine);
    if (seenBasis.size > 50) seenBasis.delete(seenBasis.keys().next().value as string);
  }
  // sinceCheck detects that the version read was replaced.
  function restoredSince(file: string, actor: string | undefined, state: BoardState, since: number | undefined, check: string | undefined): boolean {
    if (since === undefined || !check) return false;
    const now = versionCheck(state, since);
    const restored = now !== undefined && now !== check;
    if (restored && actor) forgetReads(file, actor);
    return restored;
  }
  function nextRead(state: BoardState, actor?: string): string {
    const check = versionCheck(state, state.version);
    return `Next read: get_board_state with sinceVersion=${state.version}${check ? `, sinceCheck="${check}"` : ""}${actor ? ` and actor=${actor}` : ""}.`;
  }
  function rememberView(file: string, actor: string, view: BoardState): void {
    lastView.set(viewKey(file, actor), Object.fromEntries(Object.values(view.cards).map((c) => [c.id, [c.v, c.createdAt] as [number, string]])));
  }
  const WENT_BACK = "THE BOARD WENT BACK since your last read: it was restored or replaced (for example from a backup), so tickets you saw are older or gone. This is the full board; re-plan from it, and read tickets again before editing them.";

  // A ticket in full; printed comments and send-backs are recorded in shown/delivered.
  function decisionDetails(state: BoardState, id: string, decision: string, complete: boolean): string {
    const record = state.decisions?.[decision];
    const card = state.cards[id];
    const mentions = (rec: NonNullable<typeof record>) => [...rec.scope, ...(rec.dropped ?? []).map((d) => d.part)].some((part) => splitScope(state, part).card === id);
    const applies = card?.decisions?.includes(decision) || (record && mentions(record));
    if (!record || !applies) return `${decision}: no applicable decision (or it is hidden from you)`;
    const visible = decisionView(state, record, true);
    if ("hidden" in visible) return `${decision}: a decision needs a person's action; its details are not visible to this agent.`;
    const history = card?.decisions ?? Object.values(state.decisions ?? {}).filter(mentions).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).map((r) => r.id);
    const at = history.indexOf(decision);
    const links = decisionLinks(state, decision);
    const meta = `${visible.status}; ${visible.source === "reported" ? `reported human choice${visible.maker ? ` attributed to ${visible.maker}` : ""}` : visible.source === "human" ? "human-confirmed choice" : "AI choice"}; recorded by ${visible.by} (${visible.kind})`;
    const lines = [`Decision ${decision} [${meta}]`, visible.text, `Scope: ${visible.scope.join(", ")}${visible.info ? " (information, not a requirement change)" : ""}`];
    if (links?.previous.length) lines.push(`Replaces: ${links.previous.join(", ")}`);
    if (links?.next) lines.push(`Replaced by: ${links.next}`);
    lines.push(`History: previous ${at > 0 ? history[at - 1] : "none"}; next ${at >= 0 && at < history.length - 1 ? history[at + 1] : "none"}. Read get_board_state cards: ["${id}"], decision: "D-number".`);
    if (complete) {
      const { text: _text, ...details } = visible;
      lines.push(`Full record: ${JSON.stringify(details)}`);
    }
    return lines.join("\n");
  }

  function cardDetails(state: BoardState, ids: string[], keys: { shown: string[]; delivered: string[] } = { shown: [], delivered: [] }, file?: string, selectedDecision?: string, decisionState: BoardState = state, selectedCheck?: string): string {
    const col = (id: string) => state.columns.find((c) => c.id === id)?.label ?? id;
    const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);
    const out: string[] = [];
    for (const id of ids.slice(0, 20)) {
      const c: BoardCard | undefined = state.cards[id];
      if (!c) {
        const deleted = selectedDecision && decisionState.tombstones.some((t) => t.id === id && t.kind === "card" && !t.hidden);
        out.push(deleted ? decisionDetails(decisionState, id, selectedDecision, true) : `${id}: no such ticket (or it is hidden from you)`);
        continue;
      }
      const meta = [col(c.column), c.kind ?? "task", c.priority && c.priority !== "none" ? `priority ${c.priority}` : "", c.owner ? `owner ${c.owner}` : "no owner",
        c.workers.length ? `working: ${c.workers.join(", ")}` : "", c.due ? `due ${c.due}` : "", typeof c.estimate === "number" ? `estimate ${c.estimate} ${state.estimateUnit === "points" ? (c.estimate === 1 ? "point" : "points") : state.estimateUnit === "hours" ? (c.estimate === 1 ? "hour" : "hours") : (c.estimate === 1 ? "day" : "days")}` : "",
        c.labels?.length ? `labels ${c.labels.join(", ")}` : "", c.story ? `story ${c.story}` : "", c.parent ? `subtask of ${c.parent}` : "",
        c.blockedBy?.length ? `blocked by ${c.blockedBy.join(", ")}` : "", c.flag ? `FLAGGED: ${c.flag}` : "",
        c.dropped ? `DROPPED by ${c.dropped.by}${c.dropped.supersededBy ? `, superseded by ${state.cards[c.dropped.supersededBy] ? c.dropped.supersededBy : "a ticket hidden from you"}` : ""}${c.dropped.reason ? `: ${c.dropped.reason}` : ""}` : "",
        ((r) => (r.length ? `replaces ${r.join(", ")}` : ""))(Object.values(state.cards).filter((x) => x.dropped?.supersededBy === c.id).map((x) => x.id)), c.decision ? `WAITS FOR A PERSON'S DECISION (asked by ${c.decision.by}): ${c.decision.ask}` : "",
        c.resume ? `continues ${c.resume.from}'s work: keep its approach${c.resume.note ? ` (its last note: "${c.resume.note}")` : ""}` : "", c.queued ? `queued ${c.queued.for ? `for ${c.queued.for}` : "for the AI"} by ${c.queued.by}` : ""].filter(Boolean).join(" | ");
      out.push(`${c.id} "${c.title}" (v${c.v}) [${meta}]`);
      const ask = c.decision;
      if (ask?.context) out.push(`  Decision context: ${ask.context}`);
      if (ask?.options?.length) {
        out.push(`  Options awaiting a person's choice: ${ask.options.map((o) => `${o.id}: ${o.label}${o.detail ? ` (${o.detail})` : ""}`).join(" | ")}`);
        if (ask.recommended) out.push(`  Recommendation: ${ask.recommended}${ask.recommendationReason ? ` (${ask.recommendationReason})` : ""}`);
      }
      const explainer = ask && explainerSummary(ask);
      if (explainer) out.push(`  ${explainer}`);
      const proposal = ask && replacementSummary(ask);
      if (proposal) out.push(`  ${proposal}`);
      out.push(`  Read basis: ${basisOf(c)} (send in update_board basis: ["${basisOf(c)}"] for edits, proof, recap, hand-in, PASS or approval)`);
      const aligned = alignmentOf(decisionState, decisionState.cards[id] ?? c);
      if (aligned.pending.length) out.push(`  Decision needs a person's action: ${aligned.pending.join(", ")}. Existing proof is retained while the report is pending.`);
      if (aligned.open.length) out.push(`  Needs alignment: ${aligned.open.map((i) => `${i.d} ${i.part === "*" ? "whole ticket" : i.part}`).join(", ")}. Update each affected part, or reconcile it unchanged with a reason.`);
      if (aligned.staleChecks.length || aligned.staleRecap || aligned.staleReview) out.push(`  Out of date: ${[...aligned.staleChecks.map((k) => `${k} proof`), ...(aligned.staleRecap ? ["recap"] : []), ...(aligned.staleReview ? ["AI review"] : [])].join(", ")}; provide fresh proof, recap or review before settlement.`);
      if (selectedDecision) {
        out.push(decisionDetails(decisionState, id, selectedDecision, true));
        const record = decisionState.decisions?.[selectedDecision];
        if (record && (c.decisions?.includes(record.id) || record.scope.some((part) => splitScope(decisionState, part).card === id))) {
          const key = seenKey.decision(id, decisionView(decisionState, record, true));
          keys.shown.push(key); keys.delivered.push(key);
        }
      } else {
        const { current, earlier } = cardDecisions(decisionState, decisionState.cards[id] ?? c, true);
        let budget = 2400;
        const omitted: string[] = [];
        for (const record of current) {
          const detail = decisionDetails(decisionState, id, record.id, false);
          if (detail.length > budget) { omitted.push(record.id); continue; }
          out.push(detail);
          const key = seenKey.decision(id, record);
          keys.shown.push(key); keys.delivered.push(key);
          budget -= detail.length;
        }
        if (omitted.length) out.push(`  ${omitted.length} more current decision${omitted.length === 1 ? "" : "s"}: ${omitted.join(", ")}. Read one in full with get_board_state cards: ["${id}"], decision: "${omitted[0]}".`);
        if (earlier.length) out.push(`  Earlier decisions (${earlier.length}): ${earlier.join(", ")}. Read one in full with get_board_state cards: ["${id}"], decision: "${earlier[0]}".`);
      }
      const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
      const st = statusOf(state, c);
      out.push(`  Status: ${st.label}${st.waiting?.to ? ` (${st.waiting.to})` : ""}`);
      if (st.waiting) out.push(`  Waiting: ${st.waiting.kind === "returned" ? `sent back by ${st.waiting.by} at ${utc(st.waiting.at)}` : `the claim of ${st.waiting.from ?? st.waiting.to ?? "its holder"} (attempt ${st.waiting.attempt}) ended at ${utc(st.waiting.at)}${st.waiting.virtual ? " (by the clock; the board has not saved that yet)" : ""}`}: ${st.waiting.reason}${st.waiting.to ? `. ${st.waiting.to} claims it again to continue; nothing is running` : "; a person continues it"}`);
      if (c.claim) out.push(`  Claim: ${c.claim.by} (attempt ${c.claim.attempt}) since ${utc(c.claim.at)}; ends ${utc(new Date(claimEndsAt(state, c.claim)).toISOString())} (${c.claim.declared ? "the hours it declared" : `${state.policy.claimSilenceHours} h after the holder's last write at ${utc(c.claim.heartbeat)}, at most until ${utc(c.claim.deadline)}`})${c.claim.origin ? "; the board does not record whether the agent started this claim or the board made it at a send-back" : ""}`);
      for (const e of (c.expired ?? []).slice(-3)) out.push(`  Ended claim: ${e.by} (attempt ${e.attempt}) at ${utc(e.at)}: ${e.reason}${e.kept ? ", work kept" : ", rolled back"}${e.cleared ? "" : " (that agent must claim again before writing)"}`);
      for (const k of SECTION_KEYS) {
        const s = c.sections[k];
        out.push(`  ${SECTION_LABELS[k]}: ${s.text || "(empty)"}`);
      }
      for (const k of c.checks ?? []) {
        const names = (list?: Array<{ file: string; removed?: string }>) => (list ?? []).map((i) => (i.removed ? "(removed)" : i.file)).join(", ");
        const pics = names(k.evidence?.images);
        out.push(`  Check ${k.id} revision ${k.revision ?? 1}${k.picture ? " (picture asked)" : ""}: ${k.text}${k.evidence ? ` | evidence (${k.evidence.by}): ${k.evidence.text}` : k.unproven ? ` | NOT PROVEN (${k.unproven.by}): ${k.unproven.reason}` : " | no evidence yet"}${pics ? ` | pictures: ${pics}` : k.picture && k.evidence ? " | no picture" : ""}${k.before?.length ? ` | before: ${names(k.before)}` : ""}${k.look ? ` | LOOK (${k.look.by}, screen checker): ${k.look.result}: ${k.look.note}${k.look.images?.length ? ` (${names(k.look.images)})` : ""}` : ""}`);
      }
      const archive = c.checkArchive ?? [];
      if (selectedCheck) {
        const match = /^(K\d+)(?:@([1-9]\d*))?$/.exec(selectedCheck);
        const candidates = match ? [...archive, ...(c.checks ?? [])].filter((k) => k.id === match[1] && (!match[2] || (k.revision ?? 1) === Number(match[2]))) : [];
        out.push(candidates.length ? `  Check history ${selectedCheck}: ${JSON.stringify(candidates)}` : `  No retained check version ${selectedCheck} on ${id}`);
      } else if (archive.length) {
        const refs = [...new Set(archive.map((k) => `${k.id}@${k.revision ?? 1}`))];
        out.push(`  Earlier check versions (${refs.length}): ${refs.slice(0, 8).join(", ")}${refs.length > 8 ? `; ${refs.length - 8} more` : ""}. Read a check's retained history with get_board_state cards: ["${id}"], check: "K-number"; select a revision with check: "${refs[0]}".`);
      }
      if (file && [...(c.checks ?? []), ...(selectedCheck ? archive : [])].some((k) => [...(k.evidence?.images ?? []), ...(k.before ?? []), ...(k.look?.images ?? [])].some((i) => !i.removed))) out.push(`  Pictures are in ${mediaDir(file)} (open one only if a check depends on what it shows)`);
      if (c.recap) out.push(`  Recap (${c.recap.by}${recapIsOld(c) ? ", from before it was sent back" : ""}): ${c.recap.result ? `result: ${c.recap.result} | ` : ""}looked for: ${c.recap.lookedFor} | found: ${c.recap.found} | next: ${c.recap.next}`);
      if (c.notes) out.push(`  Notes: ${c.notes}`);
      if (st.now) out.push(`  Now: "${st.now.note}" (${st.now.by}, ${st.now.at})`);
      else if (st.earlier) out.push(`  Earlier progress, not current (written before the latest claim, return, review or hand-in): "${st.earlier.note}" (${st.earlier.by}, ${st.earlier.at})`);
      if (c.aiReview) out.push(`  AI review: ${c.aiReview.status}${c.aiReview.by ? ` by ${c.aiReview.by}` : ""}${c.aiReview.confidence ? ` (${c.aiReview.confidence} confidence, ${c.aiReview.effort === "glance" ? "quick look advised" : "a human should read it"})` : ""}${c.aiReview.session === "same" ? ", same chat" : ""}${c.aiReview.summary ? `: ${c.aiReview.summary}` : ""}${c.aiReview.note ? `${c.aiReview.summary ? " | detail" : ""}: ${c.aiReview.note}` : ""}`);
      for (const r of (c.reviews ?? []).slice(-5)) {
        out.push(`  Review ${r.at.slice(0, 16)}: ${r.by} (${r.kind}) ${r.verdict}${r.summary ? `: ${r.summary}` : ""}${r.note ? `${r.summary ? " | detail" : ""}: ${r.note}` : ""}`);
        if (r.kind === "human" && r.verdict === "changes") { keys.shown.push(seenKey.back(c.id, r.at)); keys.delivered.push(seenKey.back(c.id, r.at)); }
      }
      if (c.waiting) { const key = c.waiting.kind === "returned" ? seenKey.back(c.id, c.waiting.at) : seenKey.ended(c.id, c.waiting.attempt); keys.shown.push(key); keys.delivered.push(key); }
      // Skip changes already shown as check proof, and the creation.
      const nowSaid = new Set((c.checks ?? []).map((k) => (k.evidence ? `${k.id} evidence: ${k.evidence.text}` : k.unproven ? `${k.id} not proven: ${k.unproven.reason}` : "")));
      const told = (c.changes ?? []).filter((ch) => ch.field !== "created" && !(ch.field.startsWith("checks:") && ch.to !== undefined && nowSaid.has(ch.to)));
      for (const ch of told.slice(-6)) out.push(`  Changed ${ch.at.slice(0, 16)} by ${ch.by}: ${ch.field}${ch.from !== undefined ? ` from "${clip(ch.from, 120)}"` : ""}${ch.to !== undefined ? ` to "${clip(ch.to, 120)}"` : ""}`);
      const comments = c.comments ?? [];
      if (comments.length > 5) out.push(`  (${comments.length - 5} earlier comment${comments.length - 5 === 1 ? "" : "s"} on the board page)`);
      for (const m of comments.slice(-5)) {
        out.push(`  Comment ${m.id} ${m.at.slice(0, 16)} by ${m.by} (${m.kind}): ${m.kind === "human" ? m.text : clip(m.text, 300)}`);
        if (m.kind === "human") { keys.shown.push(seenKey.comment(c.id, m.id)); keys.delivered.push(seenKey.comment(c.id, m.id)); } else keys.shown.push(seenKey.note(c.id, m.id));
      }
      const kids = Object.values(state.cards).filter((k) => k.parent === c.id);
      if (kids.length) out.push(`  Subtasks: ${kids.map((k) => `${k.id} (${col(k.column)})`).join(", ")}`);
      const reqs = Object.values(state.requests).filter((r) => r.card === c.id && r.status === "open");
      for (const r of reqs) out.push(`  Open request ${r.id} by ${r.by}: "${r.text}"`);
    }
    return out.join("\n");
  }

  server.registerTool(
    "get_board_state",
    {
      description: "Read your board digest, tickets, changes, or help. Use help:true before writing.",
      inputSchema: z.object({
      ...BoardRefSchema,
      actor: z.string().optional(),
      sinceVersion: z.number().optional(),
      sinceCheck: z.string().max(40).optional(),
      cards: z.array(z.string()).max(20).optional(),
      decision: z.string().optional(),
      check: z.string().optional(),
      rooms: z.array(z.string()).max(10).optional(),
      digest: z.boolean().optional(),
      peek: z.boolean().optional(),
      help: z.union([z.boolean(), z.enum(["all", ...HELP_TOPICS])]).optional(),
      full: z.boolean().optional(),
      activity: z.number().int().min(1).max(1000).optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      try {
        if (args.help) {
          const pmStatus = args.help !== "pm" ? "" : serverOpts.pmPrincipal
            ? "\n\nThis connection can request the Project Manager role. Only a person can appoint it, in People and settings on the board."
            : `\n\n${pmUnavailable}`;
          return { content: [{ type: "text", text: boardHelp(args.help) + pmStatus }] };
        }
        if (args.check && (args.cards?.length !== 1 || args.decision)) return { content: [{ type: "text", text: 'A check read needs exactly one ticket and no decision selector: cards: ["ticket-id"], check: "K1" (all its retained versions) or check: "K1@2" (one revision).' }], isError: true };
        if (args.decision && args.cards?.length !== 1) return { content: [{ type: "text", text: 'A decision read needs exactly one ticket: cards: ["ticket-id"], decision: "D-number".' }], isError: true };
        const file = await resolveBoardFile(args);
        const state = await withBoardFile(file, () => loadBoardLive(file));
        if (!state) return { content: [{ type: "text", text: `No board state at ${file}` }], isError: true };
        if (args.peek) {
          if (!args.actor) return { content: [{ type: "text", text: "peek needs actor: your id" }], isError: true };
          const back = wentBack(file, args.actor, state) || restoredSince(file, args.actor, state, args.sinceVersion, args.sinceCheck);
          return { content: [{ type: "text", text: `${back ? "THE BOARD WENT BACK since your last read: read it in full. " : ""}${peekBoard(state, args.actor)}` }] };
        }
        const back = (!!args.actor && wentBack(file, args.actor, state)) || restoredSince(file, args.actor, state, args.sinceVersion, args.sinceCheck);
        const since = back ? undefined : args.sinceVersion;
        const aiView = viewFor(state, true);
        if (args.actor) rememberView(file, args.actor, aiView);
        // A cards or rooms read returns only those, unless the digest is also asked for.
        const targeted = !!(args.cards?.length || args.rooms?.length);
        const withDigest = !targeted || !!args.digest || !!args.full;
        const keys = { shown: [] as string[], delivered: [] as string[] };
        const parts: string[] = [];
        if (withDigest) {
          const link = await boardLinkFor(state.boardId, file);
          parts.push(`${link ? `Board for the user: ${link}\n` : ""}${back ? `${WENT_BACK}\n` : ""}${summarizeBoard(state, since, true, args.actor, keys)}`);
        } else {
          parts.push(`${back ? `${WENT_BACK}\n` : ""}Board "${aiView.title}" (${aiView.boardId}) v${aiView.version}: ${Object.keys(aiView.cards).length} cards.`);
        }
        if (args.cards?.length) parts.push(cardDetails(aiView, args.cards, keys, file, args.decision, state, args.check));
        if (args.rooms?.length) parts.push(roomText(state, args.rooms, args.actor));
        await markSeen(file, args.actor, keys.shown);
        if (args.actor) {
          const read = args.full && since === undefined ? Object.keys(aiView.cards) : (args.cards ?? []);
          for (const id of read) if (aiView.cards[id]) readCardV.set(readKey(file, args.actor, id), aiView.cards[id].v);
          // Only tickets actually printed: the first 20 of a cards read, or all of a full read.
          const surfaced = args.full && since === undefined ? Object.keys(aiView.cards) : (args.cards ?? []).slice(0, 20);
          rememberBasis(file, args.actor, surfaced.flatMap((id) => (aiView.cards[id] ? [basisOf(aiView.cards[id])] : [])));
        }
        parts.push(nextRead(state, args.actor));
        const text = parts.join("\n\n");
        if (!args.full) return { content: [{ type: "text", text }] };
        const sinceCheck = versionCheck(state, state.version);
        const delta = since !== undefined ? boardDelta(state, since, true) : undefined;
        const allActivity = delta ? delta.activity : aiView.activity;
        const activity = allActivity.slice(-(args.activity ?? 100));
        const window = activity.length < allActivity.length ? `\nActivity: the newest ${activity.length} of ${allActivity.length} entries; activity: n asks for up to 1000.` : "";
        const digest = `${text}${window}\nThis activity is recent only. Use get_board_activity for older retained entries.`;
        const structured = delta
          ? { digest, ...delta, activity, health: boardHealth(aiView), sinceCheck }
          : { digest, state: { ...aiView, activity, bases: Object.values(aiView.cards).map(basisOf) }, health: boardHealth(aiView), sinceCheck };
        return { content: [{ type: "text", text: digest }], structuredContent: structured as Record<string, unknown> };
      } catch (err: any) {
        return { content: [{ type: "text", text: `get_board_state failed: ${err.message}` }], isError: true };
      }
    },
  );

  server.registerTool(
    "get_board_activity",
    {
      description: "Read retained board activity, newest first, without changing the board. Pass nextCursor as cursor for older entries.",
      inputSchema: z.object({ ...BoardRefSchema, limit: z.number().int().min(1).max(100).optional(), cursor: z.string().max(98).optional() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, cursor, ...ref }) => {
      try {
        const page = await readBoardActivity(await resolveBoardFile(ref, false), limit ?? 30, cursor);
        return { content: [{ type: "text", text: JSON.stringify(page) }], structuredContent: page };
      } catch (err) {
        const text = err instanceof BoardError ? err.message : "Board activity could not be read. Check the board reference and retry.";
        return { content: [{ type: "text", text }], isError: true };
      }
    },
  );

  server.registerTool(
    "update_board",
    {
      description: "Write atomically. Read get_board_state help:true first.",
      inputSchema: z.object({
        ...BoardRefSchema,
        actor: z.string(),
        expectedVersion: z.number().optional(),
        basis: z.array(z.string()).optional(),
        ops: z.array(BoardOpSchema).min(1).max(200),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (args) => {
      try {
        if (!serverOpts.pmPrincipal && args.ops.some((op) => op.op === "pm_offer")) {
          return { content: [{ type: "text", text: pmUnavailable }], isError: true };
        }
        const file = await resolveBoardFile(args);
        const out = await withBoardFile(file, async () => {
          if (args.ops.some((op) => op.op === "pm_reorder")) {
            const snapshot = await loadBoardForReorder(file);
            if (!snapshot) return null;
            const { state } = snapshot;
            const before = state.version;
            const back = wentBack(file, args.actor, state);
            const result: ApplyResult = back
              ? { ok: false, version: before, error: "stale_version", message: "The board was restored. Read the display order again before reordering.", changed: [] }
              : applyOps(state, args.ops, { actor: args.actor, actorKind: "ai", expectedVersion: args.expectedVersion, pmPrincipal: serverOpts.pmPrincipal });
            if (result.ok) await snapshot.save(result.changed);
            if (!back) rememberView(file, args.actor, viewFor(state, true));
            return { state, result, back, before };
          }
          const state = await loadBoardLive(file);
          if (!state) return null;
          const before = state.version;
          const back = wentBack(file, args.actor, state);
          const view = viewFor(state, true);
          const unknown = (args.ops as BoardOp[]).find((op) => op.op === "upsert" && typeof op.card?.id === "string" && !view.cards[op.card.id]);
          if (unknown && unknown.op === "upsert") {
            const result: ApplyResult = { ok: false, version: state.version, error: "invalid", message: `No card "${unknown.card.id}" to edit. To file a new ticket, leave the id out; the board assigns one`, changed: [] };
            return { state, result, back, before };
          }
          const ops = (args.ops as BoardOp[]).map((op) => {
            if (op.op === "section" && op.text !== undefined && op.baseV === undefined && !args.basis?.some((b) => b.startsWith(`${op.id}~`))) {
              const seen = readCardV.get(readKey(file, args.actor, op.id));
              return seen === undefined ? op : { ...op, baseV: seen };
            }
            if (op.op !== "upsert" || !op.card?.id || op.card.baseV !== undefined || args.basis?.some((b) => b.startsWith(`${op.card.id}~`))) return op;
            const seen = readCardV.get(readKey(file, args.actor, op.card.id));
            return seen === undefined ? op : { ...op, card: { ...op.card, baseV: seen } };
          });
          let withImages: unknown;
          try { withImages = await ingestProofImages(file, ops); }
          catch (err) {
            if (!(err instanceof BoardError)) throw err;
            return { state, result: { ok: false, version: state.version, error: "invalid", message: err.message, changed: [] } as ApplyResult, back, before };
          }
          const result = applyOps(state, withImages, { actor: args.actor, actorKind: "ai", expectedVersion: args.expectedVersion, basis: args.basis, lastReadBasis: [...(seenBasis.get(viewKey(file, args.actor))?.values() ?? [])], session: serverOpts.aiSession, pmPrincipal: serverOpts.pmPrincipal });
          if (result.ok) await saveBoard(file, state);
          rememberView(file, args.actor, viewFor(state, true));
          return { state, result, back, before };
        });
        if (!out) return { content: [{ type: "text", text: `No board state at ${file}` }], isError: true };
        const { state, result, back, before } = out;
        const view = viewFor(state, true);
        // A heartbeat gets a one-line reply.
        if (result.ok && (args.ops as BoardOp[]).every((op) => op.op === "heartbeat")) {
          const ends = [...new Set((args.ops as Array<{ id: string }>).map((op) => op.id))]
            .map((id) => { const cl = view.cards[id]?.claim; return cl ? `${id} until ${new Date(claimEndsAt(view, cl)).toISOString().slice(0, 16).replace("T", " ")} UTC` : id; });
          return { content: [{ type: "text", text: `Still working: your claim on ${ends.join(", ")}.` }] };
        }
        // Reply with what was applied and what needs this agent, not the whole digest.
        const lines: string[] = back ? [WENT_BACK] : [];
        if (result.ok) {
          lines.push(result.version === before ? `Nothing changed; board still v${result.version}.` : `Applied ${args.ops.length} op(s); board now v${result.version}.`);
          const rows = view.activity.filter((a) => a.v > before && a.v <= result.version);
          const ROW_CAP = 12;
          const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);
          for (const a of rows.slice(0, ROW_CAP)) lines.push(`  ${a.actor === args.actor ? "" : `${a.actor}: `}${clip(describeActivity(a, view.actors), 200)}`);
          if (rows.length > ROW_CAP) lines.push(`  and ${rows.length - ROW_CAP} more changes (read with sinceVersion=${before})`);
          const silent = result.changed.filter((id) => !rows.some((a) => a.id === id));
          if (silent.length) lines.push(`  also changed: ${silent.join(", ")}`);
          if (result.notes?.length) lines.push(`Notes: ${capNotes(result.notes)}`);
          if (result.bases?.length) { lines.push(`Read basis: ${result.bases.join(", ")}`); rememberBasis(file, args.actor, result.bases); }
        } else {
          lines.push(`Refused (${result.error}): ${result.message}`, "Nothing was applied.");
          if (result.error === "stale_version" && args.expectedVersion !== undefined) {
            const acts = view.activity.filter((a) => a.v > args.expectedVersion!);
            lines.push(`Changes since v${args.expectedVersion} (${acts.length}${acts.length > 10 ? ", the last 10" : ""}):`, ...acts.slice(-10).map((a) => `  v${a.v} ${a.actor}: ${describeActivity(a, view.actors)}`));
          }
        }
        // A refused write changed nothing; list only what is new for this agent.
        const keys = { shown: [] as string[], delivered: [] as string[] };
        const needs = needsYou(state, args.actor, result.ok ? keys : undefined);
        lines.push(...(result.ok ? needs : needs.filter((l) => l.startsWith("NEW FOR YOU"))));
        if (result.ok) await markSeen(file, args.actor, keys.shown);
        lines.push(nextRead(state, args.actor));
        return { content: [{ type: "text", text: lines.join("\n") }], isError: !result.ok };
      } catch (err: any) {
        return { content: [{ type: "text", text: `update_board failed: ${err.message}` }], isError: true };
      }
    },
  );

  // Page read/write path for MCP Apps hosts; same body as POST /board/:id/op.
  registerAppTool(
    server,
    "board_op",
    {
      title: "Board Op",
      description: "App-only - the board page's own read/write channel. Not for the AI: use update_board and get_board_state.",
      inputSchema: z.object({
        boardId: z.string(),
        token: z.string(),
        actor: z.string().optional(),
        session: z.string().optional(),
        key: z.string().optional(),
        known: z.number().optional(),
        expectedVersion: z.number().optional(),
        basis: z.array(z.string()).optional(),
        ops: z.array(z.any()),
      }),
      _meta: { ui: { resourceUri: RESOURCE_URI, visibility: ["app"] } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args): Promise<CallToolResult> => {
      const reg = getRegisteredBoard(args.boardId);
      if ((args.ops ?? []).length && !args.actor?.trim()) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: "no_actor", message: "Tell the board your name first" }) }], isError: true };
      }
      if (!reg || reg.token !== args.token) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: "bad_token" }) }], isError: true };
      }
      try {
        const out = await withBoardFile(reg.file, async () => {
          const state = await loadBoardLive(reg.file);
          if (!state) return { ok: false, error: "no_state" };
          const ops = (args.ops ?? []) as BoardOp[];
          const setupError = firstOwnerGate(state, ops);
          if (setupError) return { ok: false, ...setupError, ...browserSetup(state, reg.file) };
          const result = ops.length
            ? await applyPageOps(state, ops, { actor: args.actor ?? "human", actorKind: "human", token: `page:${args.session ?? ""}`, expectedVersion: args.expectedVersion, basis: args.basis, deviceKey: args.key && args.key.length >= 16 ? args.key.slice(0, 128) : undefined }, reg.file)
            : { ok: true, version: state.version, changed: [] as string[] };
          if (result.ok && ops.length) { finishOwnerSetup(state); await saveBoard(reg.file, state); }
          return {
            ...result,
            delta: args.known !== undefined ? { ...boardDelta(state, args.known), ...browserSetup(state, reg.file) } : undefined,
            state: args.known === undefined ? browserState(state, reg.file) : undefined,
          };
        });
        return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown> };
      } catch (err: any) {
        return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: "invalid", message: err.message }) }], isError: true };
      }
    },
  );

  _registerChartTool(server, "render_flowchart", {
    title: "Flowchart",
    description: "Render an interactive flowchart or diagram. USE THIS whenever the user wants to visualize a flow or structure: a workflow, data pipeline / ETL, system or software architecture, multi-agent or LLM agent design, decision tree, process map, org chart, or state machine. Nodes are rich cards (6 kinds: agent / tool / decision / data / input / output) with a type chip, name, and up to 3 property rows (e.g. model, tokens, latency); pass `icon` for a custom glyph. Edges support 5 typed kinds (request / response / async / stream / error) with distinct styles. Dagre auto-layout (DAG); draggable, zoomable, pannable, with a node list, minimap, and step-through playback. Status states (queued / running / done / failed / skipped) animate in place: set pollTool + statusPath for live updates, or pass a `steps` sequence of {nodeId: status} snapshots for manual playback. Do NOT hand-author `x`/`y` coordinates to position nodes - omit them and dagre auto-lays out the graph cleanly. Only pass `x`/`y` that were round-tripped back to you from a previous render (a user's saved drag layout), and only as a complete set covering every node; a partial set is ignored to prevent overlaps. This is a full-canvas tool, not a dashboard tile - for multi-chart layouts use render_dashboard.",
  }, {
    title: z.string().describe("Chart title"),
    subtitle: z.string().optional().describe("Optional subtitle"),
    nodes: z.array(z.object({
      id: z.string().describe("Unique node id (used by edges + status updates)"),
      label: z.string().describe("Display name (e.g. 'Orchestrator', 'Web Search Tool')"),
      kind: z.enum(["agent", "tool", "decision", "data", "input", "output"]).optional().describe("Node category. Default: agent"),
      status: z.enum(["queued", "running", "done", "failed", "skipped"]).optional().describe("Initial status. Default: queued"),
      props: z.array(z.object({
        key: z.string(),
        value: z.string(),
      })).max(3).optional().describe("Up to 3 property rows shown in the card (e.g. model, tokens, latency)"),
      color: z.string().optional().describe("Override accent color (hex). Default uses kind color."),
      icon: z.string().optional().describe("Override the node icon with a single emoji or glyph. Default uses the kind icon."),
      x: z.number().optional().describe("Do NOT set this to hand-position nodes - omit it for auto-layout. Only echo back an x that a previous render returned (a saved layout), and only if EVERY node has one; a partial set is ignored to avoid overlaps."),
      y: z.number().optional().describe("Do NOT set this to hand-position nodes - omit it for auto-layout. Only echo back a y that a previous render returned (a saved layout), and only if EVERY node has one; a partial set is ignored to avoid overlaps."),
    })).describe("Nodes in the flow"),
    edges: z.array(z.object({
      from: z.string().describe("Source node id"),
      to: z.string().describe("Target node id"),
      label: z.string().optional().describe("Edge label"),
      kind: z.enum(["request", "response", "async", "stream", "error"]).optional().describe("Edge style. Default: request"),
    })).describe("Edges between nodes (form a DAG)"),
    direction: z.enum(["TB", "LR"]).optional().describe("Layout direction. TB (top-bottom, default) or LR (left-right)"),
    interactive: z.boolean().optional().describe("Allow drag-to-reposition nodes. Default: true"),
    pollTool: z.string().optional().describe("Optional: name of an MCP tool to poll for live status updates (use 'poll_http' with a preset for external APIs)"),
    pollArgs: z.record(z.string(), z.any()).optional().describe("Arguments to pass to pollTool"),
    statusPath: z.string().optional().describe("Dot-path to a {nodeId: status} map in the poll result (e.g. 'states' or 'agents.statuses'). If omitted, the result itself is treated as the map."),
    interval: z.number().optional().describe("Poll interval in seconds. Default: 2"),
    steps: z.array(z.record(z.string(), z.enum(["queued", "running", "done", "failed", "skipped"]))).optional().describe("Optional playback sequence: an ordered array of {nodeId: status} snapshots. The user can step/play through them with the playback control. If omitted, a progressive reveal is derived from the graph topology."),
  }, (args) => ({
    type: "flowchart",
    title: args.title,
    subtitle: args.subtitle,
    nodes: args.nodes,
    edges: args.edges,
    direction: args.direction,
    interactive: args.interactive,
    pollTool: args.pollTool,
    pollArgs: args.pollArgs,
    statusPath: args.statusPath,
    interval: args.interval,
    steps: args.steps,
  }), (args) => {
    const nodes = args.nodes as any[];
    const edges = args.edges as any[];
    const live = args.pollTool ? ` (live via ${args.pollTool})` : "";
    return `${args.title}: ${nodes.length} nodes, ${edges.length} edges${live}`;
  });

  _registerChartTool(server, "render_geo_chart", {
    title: "Geo Map",
    description: "Render a choropleth world map - 'Where is the value concentrated?' Color-coded countries by numeric value. Pass data as { countryCode: value } using ISO 3166-1 alpha-2 codes (US, DE, IN, GB, etc.).",
  }, {
    title: z.string().describe("Chart title"),
    data: z.record(z.string(), z.number()).describe("Country values as { alpha2Code: number }. e.g. { 'US': 100, 'DE': 50, 'IN': 75 }"),
    projection: z.enum(["naturalEarth1", "equalEarth", "mercator"]).optional().describe("Map projection. Default: naturalEarth1"),
    colorScale: z.string().optional().describe("Color scale: blue (default), green, red, heat, purple, orange"),
    showLegend: z.boolean().optional().describe("Show color scale legend. Default: true"),
    missingColor: z.string().optional().describe("Hex color for countries without data. Default: theme border color"),
  }, (args) => ({
    type: "geo",
    title: args.title,
    data: args.data,
    options: {
      projection: args.projection,
      colorScale: args.colorScale,
      showLegend: args.showLegend,
      missingColor: args.missingColor,
    },
  }), (args) => {
    const count = Object.keys(args.data as Record<string, number>).length;
    return `${args.title}: ${count} countries mapped`;
  });

  _registerChartTool(server, "render_bubble_map", {
    title: "Bubble Map",
    description: "Render a bubble/pin map - sized circles at geographic coordinates. Pass an array of { label, latitude, longitude, value } points. Great for showing city-level data, office locations, event density, etc.",
  }, {
    title: z.string().describe("Chart title"),
    data: z.array(z.object({
      label: z.string().describe("Point label (city name, office, etc.)"),
      latitude: z.number().describe("Latitude coordinate"),
      longitude: z.number().describe("Longitude coordinate"),
      value: z.number().describe("Numeric value controlling bubble size"),
    })).describe("Array of geographic data points"),
    projection: z.enum(["naturalEarth1", "equalEarth", "mercator"]).optional().describe("Map projection. Default: naturalEarth1"),
    sizeRange: z.tuple([z.number(), z.number()]).optional().describe("Min and max bubble radius in pixels. Default: [3, 25]"),
    bubbleColor: z.string().optional().describe("Bubble fill color. Default: theme accent"),
    showOutline: z.boolean().optional().describe("Show country outlines. Default: true"),
  }, (args) => ({
    type: "bubble_map",
    title: args.title,
    data: args.data,
    options: {
      projection: args.projection,
      sizeRange: args.sizeRange,
      bubbleColor: args.bubbleColor,
      showOutline: args.showOutline,
    },
  }), (args) => {
    return `${args.title}: ${(args.data as any[]).length} locations mapped`;
  });

  // -- Tool: poll_http (data proxy for live charts) --
  // Scans env vars for POLL_PRESET_<NAME>_URL patterns at registration time.
  const presets = new Map<string, { url: string; headers: Record<string, string> }>();
  for (const [key, val] of Object.entries(process.env)) {
    const m = key.match(/^POLL_PRESET_(.+)_URL$/);
    if (m && val) {
      const name = m[1].toLowerCase();
      let headers: Record<string, string> = {};
      const headersEnv = process.env[`POLL_PRESET_${m[1]}_HEADERS`];
      if (headersEnv) {
        try { headers = JSON.parse(headersEnv); } catch { /* skip malformed */ }
      }
      presets.set(name, { url: val, headers });
    }
  }

  const presetList = presets.size > 0
    ? `Available presets: ${[...presets.keys()].join(", ")}. `
    : "No presets configured. ";

  server.registerTool(
    "poll_http",
    {
      description: `Fetch JSON from an HTTP endpoint. Used by render_live_chart to poll external APIs. ` +
    `${presetList}` +
    `Use "preset" for authenticated APIs (credentials stored server-side in env vars, never exposed). ` +
    `Use "url" only for public APIs that need no authentication. ` +
      `NEVER pass API keys or tokens in the "headers" argument - configure a preset instead.`,
      inputSchema: z.object({
      preset: z.string().optional().describe(
        `Named preset that maps to a pre-configured URL + auth headers. ${presetList}` +
        `Configure via env vars: POLL_PRESET_<NAME>_URL and POLL_PRESET_<NAME>_HEADERS (JSON object).`
      ),
      url: z.string().url().optional().describe("Direct URL to fetch (public APIs only - no auth needed)"),
      headers: z.record(z.string(), z.string()).optional().describe("Extra HTTP headers (public APIs only - NEVER put API keys here)"),
      method: z.enum(["GET", "POST"]).optional().describe("HTTP method. Default: GET"),
      body: z.string().optional().describe("Request body for POST requests"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        let fetchUrl: string;
        let fetchHeaders: Record<string, string> = {};

        if (args.preset) {
          const p = presets.get(args.preset.toLowerCase());
          if (!p) {
            return {
              content: [{ type: "text", text: `Unknown preset "${args.preset}". ${presetList}` }],
              isError: true,
            };
          }
          fetchUrl = p.url;
          fetchHeaders = { ...p.headers };
        } else if (args.url) {
          fetchUrl = args.url;
        } else {
          return {
            content: [{ type: "text", text: "Either 'preset' or 'url' is required." }],
            isError: true,
          };
        }

        // Merge extra headers (preset headers take priority for auth keys)
        if (args.headers) {
          fetchHeaders = { ...args.headers, ...fetchHeaders };
        }

        // SSRF protection: validate target before fetch. Presets are trusted
        // (operator-configured at env-var level), so they skip the check; raw
        // URLs from the AI go through the full guard.
        let safeUrl: URL;
        if (args.preset) {
          safeUrl = new URL(fetchUrl);
        } else {
          safeUrl = await assertSafeUrl(fetchUrl);
        }

        // Throttle outbound calls per hostname (covers both presets and raw).
        await acquireOutbound(safeUrl.hostname);

        const resp = await fetch(safeUrl, {
          method: args.method ?? "GET",
          headers: fetchHeaders,
          body: args.method === "POST" ? args.body : undefined,
        });

        if (!resp.ok) {
          return {
            content: [{ type: "text", text: `HTTP ${resp.status}: ${resp.statusText}` }],
            isError: true,
          };
        }

        const text = await resp.text();
        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        const msg = err instanceof UrlSafetyError
          ? err.message
          : `poll_http failed: ${err.message}`;
        return {
          content: [{ type: "text", text: msg }],
          isError: true,
        };
      }
    }
  );

  return server;
}
