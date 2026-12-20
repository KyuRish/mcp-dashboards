// `mcp-dashboards board-watch`: tells an agent's chat, once per message, that a person left it something on a board (one fixed sentence, never the board's text).
// Claude Code: asyncRewake Stop hook that waits, then exits 2. Codex: --for codex-stop / codex-prompt check once and answer in JSON.
// Any client: --run "<command>" starts it with the sentence on stdin; --once checks once, counting what waits on a named reviewer or screen checker.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadBoard, nextClaimEnd, unseenFor, waitingFor } from "./board-store.js";

const USAGE = "usage: mcp-dashboards board-watch --state <board-state.json> --actor <agent id> [--for claude|codex-stop|codex-prompt] [--run <command> [--once]] [--interval <seconds>] [--max-hours <hours>]";
const MODES = ["claude", "codex-stop", "codex-prompt"] as const;
type Mode = (typeof MODES)[number];
const RETRY_MS = 10 * 60_000;

interface WatchArgs { state: string; actor: string; intervalMs: number; maxMs: number; mode: Mode; run?: string; once: boolean; }

function parseArgs(argv: string[]): WatchArgs | null {
  const get = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const state = get("--state"), actor = get("--actor")?.trim(), run = get("--run")?.trim();
  const interval = Number(get("--interval") ?? 3), hours = Number(get("--max-hours") ?? 12);
  const mode = (get("--for") ?? "claude") as Mode, once = argv.includes("--once");
  if (once && !run) return null;
  if (!state || !actor || !Number.isFinite(interval) || !Number.isFinite(hours) || !MODES.includes(mode)) return null;
  // --run is its own way of reaching the agent; the Codex hooks answer within the turn.
  if (run !== undefined && (!run || mode !== "claude")) return null;
  return { state: path.resolve(state), actor, intervalMs: Math.max(1, interval) * 1000, maxMs: Math.max(0.0001, hours) * 3_600_000, mode, once, ...(run ? { run } : {}) };
}

// The hook's input (Claude Code and Codex both send JSON on stdin); a manual run sends none.
async function hookInput(): Promise<Record<string, unknown>> {
  if (process.stdin.isTTY) return {};
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve) => {
    process.stdin.on("data", (d: Buffer) => chunks.push(d));
    process.stdin.on("end", () => resolve());
    process.stdin.on("error", () => resolve());
    setTimeout(resolve, 2000).unref();
  });
  await done;
  process.stdin.pause();
  try { const v = JSON.parse(Buffer.concat(chunks).toString("utf-8")); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const parentAlive = () => { try { process.kill(process.ppid, 0); return true; } catch (err: any) { return err?.code === "EPERM"; } };

// Runs the wake command through the shell with the sentence on stdin (and in MCP_DASHBOARDS_WAKE).
function runWake(command: string, sentence: string): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(command, { shell: true, stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, MCP_DASHBOARDS_WAKE: sentence } });
    p.on("error", () => resolve(-1));
    p.on("exit", (code) => resolve(code ?? -1));
    p.stdin.on("error", () => undefined);
    p.stdin.end(`${sentence}\n`);
  });
}

export async function runBoardWatch(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (!args) { process.stderr.write(`${USAGE}\n`); return 1; }
  const input = await hookInput();
  // A launcher (--run) is one per board and agent; a manual run without a hook is its own.
  const session = typeof input.session_id === "string" && input.session_id ? input.session_id : args.run ? "run" : args.mode === "claude" ? `manual-${process.pid}` : "any";
  const sentence = `Check the updates in the project board: call get_board_state with stateFile "${args.state}" and actor "${args.actor}".`;
  const dir = path.join(os.tmpdir(), "mcp-dashboards-watch");
  await fs.mkdir(dir, { recursive: true });
  const id = crypto.createHash("sha256").update(`${session}\n${args.state}\n${args.actor}`).digest("hex").slice(0, 24);
  const lockFile = path.join(dir, `${id}.lock`), nudgedFile = path.join(dir, `${id}.nudged.json`);
  const readNudged = async () => new Set<string>(await fs.readFile(nudgedFile, "utf-8").then((t) => JSON.parse(t) as string[]).catch(() => []));
  const markNudged = async (keys: string[]) => fs.writeFile(nudgedFile, JSON.stringify([...(await readNudged()), ...keys].slice(-500)), "utf-8");
  // What this agent was not told yet, minus what already reached this chat.
  const freshIn = async (state: NonNullable<Awaited<ReturnType<typeof loadBoard>>>) => { const nudged = await readNudged(); return unseenFor(state, args.actor).filter((k) => !nudged.has(k)); };

  if (args.once) {
    const state = await loadBoard(args.state).catch(() => null);
    if (!state) { process.stderr.write(`board-watch: no board at ${args.state}\n`); return 1; }
    const keys = [...new Set([...(await freshIn(state)), ...waitingFor(state, args.actor)])];
    if (!keys.length) return 0;
    const code = await runWake(args.run!, sentence);
    if (code !== 0) { process.stderr.write(`board-watch: the wake command exited with ${code}\n`); return 1; }
    await markNudged(keys);
    return 0;
  }

  if (args.mode !== "claude") {
    // Codex runs these hooks inside its turn: check once and answer now; Stop needs JSON on stdout, UserPromptSubmit says nothing when nothing is new.
    const answer = (o: object | null) => { if (o) process.stdout.write(JSON.stringify(o)); return 0; };
    const none = args.mode === "codex-stop" ? {} : null;
    if (args.mode === "codex-stop" && input.stop_hook_active === true) return answer(none);
    const state = await loadBoard(args.state).catch(() => null);
    const fresh = state ? await freshIn(state) : [];
    if (!fresh.length) return answer(none);
    await markNudged(fresh);
    return answer(args.mode === "codex-stop" ? { decision: "block", reason: sentence } : { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: sentence } });
  }

  // One watcher per session, board and agent: the newest takes over, the older ones leave quietly.
  const token = crypto.randomBytes(12).toString("hex");
  await fs.writeFile(lockFile, token, "utf-8");
  const started = Date.now();
  // A claim ends by the clock, with no change to the file: look again when the earliest one this agent holds is due.
  let lastMtime = -1, retryAt = 0, nextDue = Infinity;
  while (Date.now() - started < args.maxMs) {
    if ((await fs.readFile(lockFile, "utf-8").catch(() => "")) !== token || !parentAlive()) return 0;
    const mtime = await fs.stat(args.state).then((s) => s.mtimeMs).catch(() => -1);
    if (mtime !== -1 && (mtime !== lastMtime || nextDue <= Date.now()) && Date.now() >= retryAt) {
      const state = await loadBoard(args.state).catch(() => null);
      if (state) {
        lastMtime = mtime;
        nextDue = nextClaimEnd(state, args.actor);
        const fresh = await freshIn(state);
        if (fresh.length && !args.run) {
          await markNudged(fresh);
          process.stderr.write(`${sentence}\n`);
          return 2;
        }
        if (fresh.length && args.run) {
          const code = await runWake(args.run, sentence);
          if (code === 0) await markNudged(fresh);
          else {
            // Not delivered (the agent's client may be at a usage limit): try again later.
            process.stderr.write(`board-watch: the wake command exited with ${code}; trying again in ${RETRY_MS / 60_000} minutes\n`);
            retryAt = Date.now() + RETRY_MS;
            lastMtime = -1;
          }
        }
      }
    }
    await sleep(args.intervalMs);
  }
  return 0;
}
