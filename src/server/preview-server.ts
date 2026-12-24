import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { addPasskey, bindWithPasskey, boardDelta, browserHoldsName, getRegisteredBoard, loadBoardLive, mediaDir, passkeysOf, putPasskeyChallenge, readHistory, saveBoard, takePasskeyChallenge, withBoardFile, BoardError, BoardBusyError } from "../board/board-store.js";
import { browserSetup, browserState, finishOwnerSetup, firstOwnerGate } from "../board/board-access.js";
import type { BoardRenderMeta } from "../board/board-store.js";
import { askClips, cardRefs, servedFile } from "../board/board-links.js";
import { applyPageOps, NOTE_MEDIA_BODY_LIMIT } from "../board/board-page-answer.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = __filename.endsWith(".ts") ? path.join(__dirname, "..", "..", "dist") : path.join(__dirname, "..");

export const TEMP_DIR = path.join(os.tmpdir(), "mcp-dashboards");
export const CHART_FILENAME_RE = /^chart-[a-f0-9]{12}\.html$/;
const MAX_CHARTS_IN_MEMORY = 50;
const DEFAULT_RETAIN_DAYS = 7;

const chartStore = new Map<string, any>();
let cachedHtml: string | null = null;
let serverPort: number | null = null;
let cleanupDone = false;

async function loadHtml(): Promise<string> {
  if (cachedHtml) return cachedHtml;
  const htmlPath = path.join(DIST_DIR, "mcp-app.html");
  cachedHtml = await fs.readFile(htmlPath, "utf-8");
  return cachedHtml;
}

function injectChartData(html: string, data: any): string {
  // Escape </ in the JSON payload so chart data containing the literal string
  // "</script>" cannot prematurely terminate the inline <script> block below.
  const payload = JSON.stringify(data).replace(/<\//g, "<\\/");
  return html.replace(
    "</head>",
    `<script>window.__CHART_DATA__=${payload};</script></head>`,
  );
}

function getRetainDays(): number {
  const raw = process.env.MCP_DASHBOARDS_RETAIN_DAYS;
  if (raw === undefined) return DEFAULT_RETAIN_DAYS;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < 0) return DEFAULT_RETAIN_DAYS;
  return n;
}

function storeChart(data: any): string {
  const id = crypto.randomBytes(6).toString("hex");
  chartStore.set(id, data);
  // In-memory eviction only - does not touch on-disk chart files.
  if (chartStore.size > MAX_CHARTS_IN_MEMORY) {
    const firstKey = chartStore.keys().next().value;
    if (firstKey) chartStore.delete(firstKey);
  }
  return id;
}

// Remove a chart from the in-memory store so its localhost URL no longer
// resolves. Called by the delete_chart_files tool to ensure "delete" means
// "gone from both disk and memory" - otherwise the localhost URL would keep
// working from cache and confuse the user.
export function evictChartFromCache(id: string): boolean {
  return chartStore.delete(id);
}

// Lazy age-based cleanup. Runs once per server lifetime on first preview
// request. Only touches files in our own temp subfolder matching the strict
// chart-{hex}.html pattern. Anything else (including unrelated files a user
// might park in /tmp/mcp-dashboards) is left alone.
async function cleanStaleFiles(): Promise<void> {
  if (cleanupDone) return;
  cleanupDone = true;

  const retainDays = getRetainDays();
  if (retainDays === 0) return;

  try {
    const entries = await fs.readdir(TEMP_DIR).catch(() => [] as string[]);
    const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000;
    await Promise.all(entries.map(async (name) => {
      if (!CHART_FILENAME_RE.test(name)) return;
      const full = path.join(TEMP_DIR, name);
      try {
        const stat = await fs.stat(full);
        if (stat.mtimeMs < cutoff) {
          await fs.unlink(full);
        }
      } catch { /* locked file, permission error, etc - skip */ }
    }));
  } catch (err) {
    process.stderr.write(
      `[mcp-dashboards] Cleanup skipped: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
}

const BOARD_BODY_LIMIT = 256 * 1024;
// Routes under /board/:id: page, state, op, passkey, refs, history, file/<signature>, media/<file>.
const BOARD_ROUTE_RE = /^\/board\/([A-Za-z0-9_.:@+-]{1,72})(?:\/(state|op|passkey|refs|history|file\/[a-f0-9]{32}|media\/[a-f0-9]{24}\.(?:png|jpg|webp|gif)))?(?:\?(.*))?$/;
const MEDIA_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function readJsonBody(req: http.IncomingMessage, limit = BOARD_BODY_LIMIT): Promise<any> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > limit) { reject(new BoardError("Body too large")); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) { reject(new BoardError("Body too large")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf-8")) : {}); }
      catch { reject(new BoardError("Body is not valid JSON")); }
    });
    req.on("error", reject);
  });
}

// Other origins are refused; every request also needs the per-board token.
type BoardLookup = (id: string) => Promise<{ file: string; token: string; meta: BoardRenderMeta } | undefined>;
// ports: own port first, then other ports its pages may be opened under.
async function handleBoardRequest(req: http.IncomingMessage, res: http.ServerResponse, ports: number[], lookup: BoardLookup): Promise<boolean> {
  const match = req.url!.match(BOARD_ROUTE_RE);
  if (!match) return false;
  const [, boardId, action, query] = match;
  const port = ports[0];
  res.setHeader("X-Mcpdash-Build", await currentBuild());

  const origin = req.headers.origin;
  const own = new Set(LOCAL_NAMES.flatMap((n) => ports.map((p) => `http://${hostPort(n, p)}`)));
  if (origin && !own.has(origin)) { sendJson(res, 403, { ok: false, error: "forbidden_origin" }); return true; }

  const reg = await lookup(boardId);
  if (!reg) {
    if (!action) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>This board is not open right now</h1><p>No Claude session has opened it since the board server restarted. Ask the AI to look at the board (any board tool does), then reload this page: the link stays the same.</p>");
    } else {
      sendJson(res, 404, { ok: false, error: "unknown_board", message: "This board is not open right now. Ask the AI to look at the board, then reload the page." });
    }
    return true;
  }

  if (!action) {
    if (req.method !== "GET") { res.writeHead(405); res.end("Method Not Allowed"); return true; }
    const html = await loadHtml();
    const payload = { type: "board", boardId, token: reg.token, endpoint: `http://127.0.0.1:${port}`, ...reg.meta };
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(injectChartData(html, payload));
    return true;
  }

  // File links carry no token header; the signature stands in.
  if (action?.startsWith("file/") && req.method === "GET") {
    const abs = new URLSearchParams(query ?? "").get("p") ?? "";
    const f = abs ? await servedFile(reg.file, reg.token, action.slice(5), abs) : null;
    if (!f) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("This file cannot be opened from the board (it moved, or it is not a kind the board shows)."); return true; }
    const headers: Record<string, string | number> = { "Content-Type": f.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Content-Disposition": `inline; filename="${path.basename(f.path).replace(/[^\w.-]/g, "_")}"` };
    // Sandbox pages and text: no scripts.
    if (f.sandbox || f.type.startsWith("text/html")) headers["Content-Security-Policy"] = "sandbox";
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (range && f.size > 0) {
      const start = range[1] ? Number(range[1]) : Math.max(0, f.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), f.size - 1) : f.size - 1;
      if (start > end || start >= f.size) { res.writeHead(416, { "Content-Range": `bytes */${f.size}` }); res.end(); return true; }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${f.size}`, "Content-Length": end - start + 1 });
      createReadStream(f.path, { start, end }).pipe(res);
      return true;
    }
    res.writeHead(200, { ...headers, "Content-Length": f.size });
    createReadStream(f.path).pipe(res);
    return true;
  }

  if (req.headers["x-board-token"] !== reg.token) { sendJson(res, 403, { ok: false, error: "bad_token" }); return true; }

  try {
    if (action === "state" && req.method === "GET") {
      const params = new URLSearchParams(query ?? "");
      const since = params.has("since") ? Number(params.get("since")) : NaN;
      const state = await withBoardFile(reg.file, () => loadBoardLive(reg.file));
      if (!state) { sendJson(res, 404, { ok: false, error: "no_state" }); return true; }
      if (Number.isFinite(since)) sendJson(res, 200, { ok: true, ...boardDelta(state, since), ...browserSetup(state, reg.file) });
      else sendJson(res, 200, { ok: true, state: browserState(state, reg.file) });
      return true;
    }

    if (action === "op" && req.method === "POST") {
      const noteUpload = req.headers["x-board-note-media"] === "1";
      const body = await readJsonBody(req, noteUpload ? NOTE_MEDIA_BODY_LIMIT : BOARD_BODY_LIMIT);
      const ops = Array.isArray(body?.ops) ? body.ops : [];
      if (noteUpload && !(ops.length === 1 && ops[0]?.op === "decide" && ops[0].act === "answer" && Array.isArray(ops[0].noteImages))) throw new BoardError("Send image uploads with one decision answer");
      if (body?.basis !== undefined && (!Array.isArray(body.basis) || body.basis.some((b: unknown) => typeof b !== "string"))) throw new BoardError("basis must be an array of tokens from the ticket read");
      const actor = typeof body?.actor === "string" ? body.actor.trim() : "";
      if (!actor && ops.length) { sendJson(res, 400, { ok: false, error: "no_actor", message: "Tell the board your name first" }); return true; }
      // Each page session holds its own locks; no session gets a throwaway id.
      const session = typeof body?.session === "string" && body.session ? body.session.slice(0, 64) : crypto.randomBytes(8).toString("hex");
      const known = Number.isFinite(Number(body?.known)) ? Number(body.known) : undefined;
      const out = await withBoardFile(reg.file, async () => {
        const state = await loadBoardLive(reg.file);
        if (!state) return { status: 404, payload: { ok: false, error: "no_state" } };
        const setupError = firstOwnerGate(state, ops);
        if (setupError) return { status: 403, payload: { ok: false, ...setupError, ...browserSetup(state, reg.file) } };
        const result = await applyPageOps(state, ops, {
          actor,
          actorKind: "human",
          token: `page:${session}`,
          basis: body?.basis,
          expectedVersion: Number.isFinite(Number(body?.expectedVersion)) ? Number(body.expectedVersion) : undefined,
          deviceKey: typeof body?.key === "string" && body.key.length >= 16 ? body.key.slice(0, 128) : undefined,
        }, reg.file);
        if (result.ok && ops.length) { finishOwnerSetup(state); await saveBoard(reg.file, state); }
        const delta = known !== undefined ? { ...boardDelta(state, known), ...browserSetup(state, reg.file) } : undefined;
        const status = result.ok ? 200 : result.error === "invalid" ? 400 : 409;
        return { status, payload: { ...result, delta } };
      });
      sendJson(res, out.status, out.payload);
      return true;
    }

    if (action === "refs" && req.method === "GET") {
      const id = new URLSearchParams(query ?? "").get("card") ?? "";
      const state = await withBoardFile(reg.file, () => loadBoardLive(reg.file));
      const card = state?.cards[id];
      if (!card) { sendJson(res, 404, { ok: false, error: "no_card" }); return true; }
      sendJson(res, 200, { ok: true, v: card.v, refs: await cardRefs(reg.file, card, reg.token, boardId), ...(await askClips(reg.file, card, reg.token, boardId)) });
      return true;
    }

    if (action === "history" && req.method === "GET") {
      const params = new URLSearchParams(query ?? "");
      const end = params.has("end") ? Number(params.get("end")) : NaN, limit = Number(params.get("limit") ?? 200);
      const out = await withBoardFile(reg.file, () => readHistory(reg.file, Number.isFinite(end) ? end : undefined, Number.isFinite(limit) ? limit : 200));
      sendJson(res, 200, { ok: true, ...out });
      return true;
    }

    if (action.startsWith("media/") && req.method === "GET") {
      const name = action.slice(6);
      const buf = await fs.readFile(path.join(mediaDir(reg.file), name)).catch(() => null);
      if (!buf) { sendJson(res, 404, { ok: false, error: "no_picture", message: "This picture is gone (pictures are removed 3 days after the work is done)" }); return true; }
      res.writeHead(200, { "Content-Type": MEDIA_TYPES[name.split(".").pop()!], "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" });
      res.end(buf);
      return true;
    }

    if (action === "passkey" && req.method === "POST") {
      const out = await passkeyStep(reg.file, ports, origin, await readJsonBody(req));
      sendJson(res, out.status, out.payload);
      return true;
    }

    sendJson(res, 405, { ok: false, error: "method_not_allowed" });
    return true;
  } catch (err) {
    if (err instanceof BoardBusyError) { sendJson(res, 503, { ok: false, error: "busy", message: err.message }); return true; }
    if (err instanceof BoardError) { sendJson(res, 400, { ok: false, error: "invalid", message: err.message.split(reg.file).join("the board file") }); return true; }
    throw err;
  }
}

// -- Passkeys: verified here, then board-store binds the browser --
// Only a page opened under the board name or localhost can use them; a challenge works once, for 5 minutes.
async function passkeyStep(file: string, ports: number[], origin: string | undefined, body: any): Promise<{ status: number; payload: Record<string, unknown> }> {
  const pageOrigins = [BOARD_HOST, "localhost"].flatMap((n) => ports.map((p) => `http://${hostPort(n, p)}`));
  if (!origin || !pageOrigins.includes(origin)) return { status: 400, payload: { ok: false, error: "origin", message: `Passkeys work only on the board opened at its ${BOARD_HOST} link` } };
  const expectedOrigin = origin;
  const rpID = new URL(origin).hostname;
  const actor = typeof body?.actor === "string" ? body.actor.trim().slice(0, 80) : "";
  const key = typeof body?.key === "string" && body.key.length >= 16 ? body.key.slice(0, 128) : "";
  const step = String(body?.step ?? "");
  if (!actor || !key) return { status: 400, payload: { ok: false, error: "invalid", message: "Type your name first" } };
  const wa = await import("@simplewebauthn/server");
  const kind = step.startsWith("add") ? "add" : "use";
  const keepChallenge = (challenge: string) => withBoardFile(file, async () => {
    const live = await loadBoardLive(file);
    if (live) { putPasskeyChallenge(live, actor, kind, challenge); await saveBoard(file, live); }
  });
  const takeChallenge = () => withBoardFile(file, async () => {
    const live = await loadBoardLive(file);
    if (!live?.people?.[actor]?.challenges?.[kind]) return undefined;
    const c = takePasskeyChallenge(live, actor, kind);
    await saveBoard(file, live);
    return c;
  });
  const expired = { status: 400, payload: { ok: false, error: "expired", message: "That took too long; try again" } };
  const state = await withBoardFile(file, () => loadBoardLive(file));
  if (!state) return { status: 404, payload: { ok: false, error: "no_state" } };

  if (step === "add-options") {
    if (!browserHoldsName(state, actor, key)) return { status: 403, payload: { ok: false, error: "forbidden", message: `Only a browser that is ${actor} on this board can add a passkey for that name` } };
    const options = await wa.generateRegistrationOptions({
      rpName: "MCP Dashboards", rpID, userName: actor, userDisplayName: `${actor} on ${state.title}`,
      userID: new Uint8Array(crypto.createHash("sha256").update(`${state.boardId}\n${actor}`).digest().subarray(0, 16)),
      attestationType: "none",
      excludeCredentials: passkeysOf(state, actor).map((p) => ({ id: p.id, transports: p.transports as any })),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    });
    await keepChallenge(options.challenge);
    return { status: 200, payload: { ok: true, options } };
  }
  if (step === "add") {
    const expectedChallenge = await takeChallenge();
    if (!expectedChallenge) return expired;
    const v = await wa.verifyRegistrationResponse({ response: body?.response, expectedChallenge, expectedOrigin, expectedRPID: rpID, requireUserVerification: true }).catch(() => null);
    if (!v?.verified || !v.registrationInfo) return { status: 403, payload: { ok: false, error: "unverified", message: "The passkey could not be verified" } };
    const cred = v.registrationInfo.credential;
    await withBoardFile(file, async () => {
      const live = await loadBoardLive(file);
      if (!live) throw new BoardError("The board file is gone");
      addPasskey(live, actor, key, { id: cred.id, publicKey: Buffer.from(cred.publicKey).toString("base64url"), counter: cred.counter, ...(cred.transports?.length ? { transports: [...cred.transports] } : {}) });
      await saveBoard(file, live);
    });
    return { status: 200, payload: { ok: true } };
  }
  if (step === "use-options") {
    const pks = passkeysOf(state, actor);
    if (!pks.length) return { status: 404, payload: { ok: false, error: "no_passkey", message: `${actor} has no passkey on this board` } };
    const options = await wa.generateAuthenticationOptions({ rpID, allowCredentials: pks.map((p) => ({ id: p.id, transports: p.transports as any })), userVerification: "required" });
    await keepChallenge(options.challenge);
    return { status: 200, payload: { ok: true, options } };
  }
  if (step === "use") {
    const expectedChallenge = await takeChallenge();
    if (!expectedChallenge) return expired;
    const pk = passkeysOf(state, actor).find((p) => p.id === body?.response?.id);
    if (!pk) return { status: 403, payload: { ok: false, error: "forbidden", message: `That passkey is not one of ${actor}'s on this board` } };
    const v = await wa.verifyAuthenticationResponse({
      response: body.response, expectedChallenge, expectedOrigin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: pk.id, publicKey: new Uint8Array(Buffer.from(pk.publicKey, "base64url")), counter: pk.counter, transports: pk.transports as any },
    }).catch(() => null);
    if (!v?.verified) return { status: 403, payload: { ok: false, error: "unverified", message: "That passkey could not be verified" } };
    await withBoardFile(file, async () => {
      const live = await loadBoardLive(file);
      if (!live) throw new BoardError("The board file is gone");
      bindWithPasskey(live, actor, key, pk.id, v.authenticationInfo.newCounter);
      await saveBoard(file, live);
    });
    return { status: 200, payload: { ok: true } };
  }
  return { status: 400, payload: { ok: false, error: "invalid", message: "Unknown passkey step" } };
}

// DNS rebinding guard: checks the Host header.
function hostAllowed(req: http.IncomingMessage, ports: number[]): boolean {
  const host = (req.headers.host ?? "").toLowerCase();
  if (!host) return true;
  return LOCAL_NAMES.some((n) => ports.some((p) => host === `${n}:${p}` || host === hostPort(n, p)));
}

// Lazy-init a tiny same-machine HTTP server on a random port. Its only job is
// to serve the in-memory chart HTML so Claude Code can render a clickable link
// (http:// is the only URL scheme that survives Claude Code's react-markdown
// link stripping - file://, vscode://, command:// are all stripped).
let previewStart: Promise<number> | null = null;
export function ensurePreviewServer(): Promise<number> {
  if (serverPort !== null) return Promise.resolve(serverPort);
  previewStart ??= startPreviewServer().catch((err) => { previewStart = null; throw err; });
  return previewStart;
}

function startPreviewServer(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        if (!req.url) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }

        if (serverPort !== null && !hostAllowed(req, pagePorts(serverPort))) {
          res.writeHead(421, { "Content-Type": "text/plain" });
          res.end("Misdirected request");
          return;
        }
        if (req.url === "/__mcpdash" && req.method === "GET") { sendJson(res, 200, await whoAmI()); return; }
        if (serverPort !== null && await handleBoardRequest(req, res, pagePorts(serverPort), myBoard)) return;

        const match = req.url.match(/^\/chart\/([a-f0-9]+)/);
        if (!match) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }

        const data = chartStore.get(match[1]);
        if (!data) {
          res.writeHead(404, { "Content-Type": "text/html" });
          res.end("<h1>Chart not found</h1><p>It may have been evicted or never existed.</p>");
          return;
        }

        const html = await loadHtml();
        const injected = injectChartData(html, data);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(injected);
      } catch (err) {
        // Log full error server-side for debugging, return generic message to the
        // client. Even though we bind to 127.0.0.1, err.message can leak absolute
        // filesystem paths and other internal details to anything that can reach
        // the loopback (e.g. browser JS in the same machine).
        process.stderr.write(
          `[mcp-dashboards] preview-server error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
        );
        res.writeHead(500);
        res.end("Internal server error");
      }
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (typeof addr === "object" && addr) {
        serverPort = addr.port;
        process.stderr.write(`[mcp-dashboards] Preview server ready at http://localhost:${serverPort}\n`);
        process.on("exit", () => server.close());
        resolve(serverPort);
      } else {
        reject(new Error("Failed to bind preview server"));
      }
    });

    server.on("error", reject);
  });
}

// -- Board address: the first process holds the board port and serves boards from a shared registry; others take over when it exits --

export const BOARD_HOST = "mcp-dashboards.localhost";
// Ports tried in order; MCP_DASHBOARDS_BOARD_PORT overrides ("8080" or "80,47474"), 0 means a random port per process.
const BOARD_PORTS = (() => {
  const raw = process.env.MCP_DASHBOARDS_BOARD_PORT?.trim();
  const ports = (raw || "80,47474").split(",").map((s) => Number(s.trim()));
  return ports.length && ports.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535) ? ports : [80, 47474];
})();
const LOCAL_NAMES = ["localhost", "127.0.0.1", "[::1]", BOARD_HOST];
// host[:port] as a browser writes it (port 80 omitted).
const hostPort = (name: string, port: number) => (port === 80 ? name : `${name}:${port}`);
// Ports a page may be opened under: the given port plus the board ports.
const pagePorts = (port: number) => [...new Set([port, ...BOARD_PORTS.filter((p) => p > 0)])];
const REGISTRY_FILE = path.join(TEMP_DIR, "boards.json");
const MAX_SHARED_BOARDS = 200;
const REPUBLISH_MS = 10 * 60_000;

interface SharedBoard { file: string; token: string; meta: BoardRenderMeta; build: string; port?: number; at: string; }
interface BoardEntry { file: string; token: string; meta: BoardRenderMeta; }

let buildId: string | null = null;
// Hash of the built files; boards are served by the build that listed them last.
async function currentBuild(): Promise<string> {
  if (buildId) return buildId;
  const h = crypto.createHash("sha256");
  for (const f of ["mcp-app.html", "board/board-store.js", "server/preview-server.js"]) h.update(await fs.readFile(path.join(DIST_DIR, f)).catch(() => Buffer.from(f)));
  buildId = h.digest("hex").slice(0, 16);
  return buildId;
}

let registryCache: { mtimeMs: number; boards: Record<string, SharedBoard> } | null = null;
async function readRegistry(): Promise<Record<string, SharedBoard>> {
  const st = await fs.stat(REGISTRY_FILE).catch(() => null);
  if (!st) return {};
  if (registryCache?.mtimeMs === st.mtimeMs) return registryCache.boards;
  let boards: Record<string, SharedBoard> = {};
  try { boards = JSON.parse(await fs.readFile(REGISTRY_FILE, "utf-8"))?.boards ?? {}; } catch { /* unreadable: no shared boards */ }
  registryCache = { mtimeMs: st.mtimeMs, boards };
  return boards;
}

async function sharedBoard(pathId: string): Promise<BoardEntry | undefined> {
  if (BOARD_PORTS[0] === 0) return undefined;
  const b = (await readRegistry())[pathId];
  return b ? { file: b.file, token: b.token, meta: b.meta ?? {} } : undefined;
}

// Board port: the shared registry first, then this process's own boards.
const anyBoard: BoardLookup = async (id) => (await sharedBoard(id)) ?? getRegisteredBoard(id);
// Own server: a registry entry only when this session listed it, else this session's own board.
const myBoard: BoardLookup = async (id) => {
  const b = BOARD_PORTS[0] !== 0 ? (await readRegistry())[id] : undefined;
  return b && b.port === serverPort ? { file: b.file, token: b.token, meta: b.meta ?? {} } : getRegisteredBoard(id);
};
const whoAmI = async () => ({ app: "mcp-dashboards", build: await currentBuild(), route: 1, ports: BOARD_PORTS.filter((p) => p > 0) });

// Port of the session that listed the board last, when it runs another build and answers on this port.
const ownerSeen = new Map<number, { build?: string; ports?: number[]; at: number }>();
async function otherBuildOwner(url: string, holderPort: number): Promise<number | null> {
  const id = url.match(BOARD_ROUTE_RE)?.[1];
  const b = id && BOARD_PORTS[0] !== 0 ? (await readRegistry())[id] : undefined;
  if (!b?.port || b.port === serverPort || b.build === await currentBuild()) return null;
  let seen = ownerSeen.get(b.port);
  if (!seen || Date.now() - seen.at > 3000) {
    const who = await askPort(b.port);
    const ours = who?.app === "mcp-dashboards" && who.route === 1;
    seen = { build: ours ? who.build : undefined, ports: ours && Array.isArray(who.ports) ? who.ports : [], at: Date.now() };
    ownerSeen.set(b.port, seen);
  }
  return seen.build === b.build && !!seen.ports?.includes(holderPort) ? b.port : null;
}

// Forwards the request unchanged, Host and Origin included.
function passOn(port: number, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const up = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers, timeout: 30_000 }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      answer.on("end", () => resolve());
      answer.on("error", () => { res.destroy(); resolve(); });
    });
    up.on("timeout", () => up.destroy(new Error("timeout")));
    up.on("error", () => {
      ownerSeen.delete(port);
      if (res.headersSent) res.destroy();
      else if (!req.url?.match(BOARD_ROUTE_RE)?.[2]) { res.writeHead(502, { "Content-Type": "text/html; charset=utf-8" }); res.end("<h1>The session serving this board did not answer</h1><p>Reload the page.</p>"); }
      else sendJson(res, 502, { ok: false, error: "busy", message: "The session serving this board did not answer; the page tries again" });
      resolve();
    });
    req.pipe(up);
  });
}

// Page token the board already has in the shared registry.
export async function knownBoardToken(file: string): Promise<string | undefined> {
  if (BOARD_PORTS[0] === 0) return undefined;
  return Object.values(await readRegistry()).find((b) => b.file === file)?.token;
}

async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await fs.rename(from, to); return; } catch (err: any) {
      if (i >= 6 || !["EPERM", "EBUSY", "EACCES"].includes(err?.code)) { await fs.unlink(from).catch(() => undefined); throw err; }
      await new Promise((r) => setTimeout(r, 20 * (i + 1)));
    }
  }
}

// Whether the board's registry entry names a live session of this build.
async function servedByThisBuild(pathId: string): Promise<boolean> {
  const b = (await readRegistry())[pathId];
  if (!b?.port || b.build !== await currentBuild()) return false;
  return b.port === serverPort || (await askPort(b.port))?.build === b.build;
}

// Lists a board in the registry; the id gets a file hash suffix when another board has it.
const published = new Map<string, { pathId: string; at: number }>();
async function publishBoard(boardId: string, reg: BoardEntry): Promise<string> {
  const key = `${boardId}\n${reg.file}\n${reg.token}`;
  const known = published.get(key);
  if (known && Date.now() - known.at < REPUBLISH_MS && await servedByThisBuild(known.pathId)) return known.pathId;
  const own = await ensurePreviewServer();
  const pathId = await withBoardFile(REGISTRY_FILE, async () => {
    registryCache = null;
    const boards = { ...(await readRegistry()) };
    const taken = boards[boardId];
    const clash = !!taken && taken.file !== reg.file && await fs.stat(taken.file).then(() => true, () => false);
    const id = clash ? `${boardId}-${crypto.createHash("sha256").update(reg.file).digest("hex").slice(0, 6)}` : boardId;
    boards[id] = { file: reg.file, token: reg.token, meta: reg.meta, build: await currentBuild(), port: own, at: new Date().toISOString() };
    const keep = Object.entries(boards).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, MAX_SHARED_BOARDS);
    await fs.mkdir(TEMP_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${REGISTRY_FILE}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    // Owner-only: holds page tokens.
    await fs.writeFile(tmp, JSON.stringify({ v: 1, boards: Object.fromEntries(keep) }, null, 2), { encoding: "utf-8", mode: 0o600 });
    await renameRetry(tmp, REGISTRY_FILE);
    registryCache = null;
    return id;
  });
  published.set(key, { pathId, at: Date.now() });
  return pathId;
}

let boardServer: Promise<{ port: number; shared: boolean }> | null = null;
// The shared board port, or this process's own port.
export function ensureBoardServer(): Promise<{ port: number; shared: boolean }> {
  boardServer ??= startBoardServer().catch((err) => { boardServer = null; throw err; });
  return boardServer;
}

async function startBoardServer(): Promise<{ port: number; shared: boolean }> {
  if (BOARD_PORTS[0] === 0) return { port: await ensurePreviewServer(), shared: false };
  // Own server first: a holder of another build forwards boards to it.
  await ensurePreviewServer();
  for (const port of BOARD_PORTS) {
    if (await holdBoardPort(port)) return { port, shared: true };
    const holder = await askPort(port);
    if (holder?.app === "mcp-dashboards" && (holder.build === await currentBuild() || holder.route === 1)) {
      takeOverWhenFree(port);
      return { port, shared: true };
    }
    process.stderr.write(`[mcp-dashboards] Port ${port} is used by ${holder?.app === "mcp-dashboards" ? "an older build of mcp-dashboards that cannot pass boards on" : "another program, or reserved by the system"}\n`);
  }
  process.stderr.write("[mcp-dashboards] No board port available; board links use this process's own port\n");
  return { port: await ensurePreviewServer(), shared: false };
}

let boardHttp: { server: http.Server; port: number } | null = null;
function holdBoardPort(port: number): Promise<boolean> {
  if (boardHttp) return Promise.resolve(boardHttp.port === port);
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => { void serveBoardPort(req, res, port); });
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      boardHttp = { server, port };
      server.on("error", (err) => process.stderr.write(`[mcp-dashboards] board server error: ${err.message}\n`));
      process.on("exit", () => server.close());
      process.stderr.write(`[mcp-dashboards] Board server ready at http://${hostPort(BOARD_HOST, port)}\n`);
      resolve(true);
    });
  });
}

async function serveBoardPort(req: http.IncomingMessage, res: http.ServerResponse, port: number): Promise<void> {
  try {
    if (!req.url) { res.writeHead(404); res.end("Not Found"); return; }
    if (!hostAllowed(req, [port])) { res.writeHead(421, { "Content-Type": "text/plain" }); res.end("Misdirected request"); return; }
    if (req.url === "/__mcpdash" && req.method === "GET") { sendJson(res, 200, await whoAmI()); return; }
    const owner = await otherBuildOwner(req.url, port);
    if (owner !== null) { await passOn(owner, req, res); return; }
    if (await handleBoardRequest(req, res, [port], anyBoard)) return;
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  } catch (err) {
    process.stderr.write(`[mcp-dashboards] board server error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    if (!res.headersSent) { res.writeHead(500); res.end("Internal server error"); }
  }
}

function askPort(port: number): Promise<{ app?: string; build?: string; route?: number; ports?: number[] } | null> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/__mcpdash", headers: { Host: `127.0.0.1:${port}` }, timeout: 1500 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => { body += c; if (body.length > 4096) req.destroy(); });
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

// Takes over the board port when its holder exits.
let watchingPort = false;
function takeOverWhenFree(port: number): void {
  if (watchingPort) return;
  watchingPort = true;
  const timer = setInterval(() => { void holdBoardPort(port).then((held) => { if (held) clearInterval(timer); }); }, 3000);
  timer.unref();
}

// At startup, serves boards at once when the registry has any.
export async function startBoardServerIfUsed(): Promise<void> {
  if (BOARD_PORTS[0] === 0 || process.env.MCP_DASHBOARDS_DISABLE_PREVIEW === "1") return;
  if (!Object.keys(await readRegistry()).length) return;
  await ensureBoardServer().catch(() => undefined);
}

// The board link: on the shared board port when held, else this process's own port.
export async function boardLink(boardId: string, reg: BoardEntry): Promise<{ url: string; port: number; pathId: string; stable: boolean }> {
  const { port, shared } = await ensureBoardServer();
  const pathId = shared ? await publishBoard(boardId, reg) : boardId;
  return { url: `http://${hostPort(BOARD_HOST, port)}/board/${encodeURIComponent(pathId)}`, port, pathId, stable: shared };
}

async function writeChartHtml(id: string, data: any): Promise<string> {
  await fs.mkdir(TEMP_DIR, { recursive: true });
  const filePath = path.join(TEMP_DIR, `chart-${id}.html`);
  const html = await loadHtml();
  const injected = injectChartData(html, data);
  await fs.writeFile(filePath, injected, "utf-8");
  return pathToFileURL(filePath).href;
}

export interface PreviewUrls {
  httpUrl: string;
  fileUrl: string;
}

export async function getPreviewUrls(data: any): Promise<PreviewUrls | null> {
  if (process.env.MCP_DASHBOARDS_DISABLE_PREVIEW === "1") return null;

  cleanStaleFiles().catch(() => { /* swallowed internally */ });

  try {
    const id = storeChart(data);
    const port = await ensurePreviewServer();
    const fileUrl = await writeChartHtml(id, data);
    return {
      httpUrl: `http://localhost:${port}/chart/${id}`,
      fileUrl,
    };
  } catch (err) {
    process.stderr.write(
      `[mcp-dashboards] Preview unavailable: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return null;
  }
}
