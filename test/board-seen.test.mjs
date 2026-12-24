// Seen receipts: a message counts as seen once a reply carried it; the watcher wakes a chat for the rest, once each.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyOps, createBoard, summarizeBoard, recordSeen, unseenFor, viewFor, boardDelta, saveBoard, seenKey } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const AI = { actor: "ai-impl", actorKind: "ai" };
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let s = createBoard({ boardId: "seen", title: "Seen" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-2", title: "two", sections: sec } }, { op: "upsert", card: { id: "T-3", title: "three", sections: sec } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], AI);
applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", effort: "read", note: "fine" }], { actor: "rev-1", actorKind: "ai" });
const LONG = "Keep the ticks exactly as they are, but let me untick one in the page when the proof does not convince me; say whether that is worth building or overengineering, and why, before you start on it.";
applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", summary: "A plain summary for the person.", note: LONG }], riya);
applyOps(s, [{ op: "request", text: "summarise the week", card: "T-2" }, { op: "pick", id: "T-3" }, { op: "comment", id: "T-1", text: "and keep the chip colours" }], riya);
applyOps(s, [{ op: "comment", id: "T-2", text: "nothing for the agent here" }], riya);
const v0 = s.version;
const unseen = unseenFor(s, "ai-impl");
const back = s.cards["T-1"].reviews.at(-1);
check(unseen.includes(seenKey.back("T-1", back.at)) && unseen.includes("request:R1") && unseen.some((k) => k.startsWith("queue:T-3:")) && unseen.includes("comment:T-1:C1"), "a send-back, a request, a queued ticket and a comment on its ticket are unseen for the agent", unseen);
check(!unseen.some((k) => k.startsWith("comment:T-2:")), "a comment on a ticket the agent has nothing to do with is not for it", unseen);
const delivered = [];
const digest = summarizeBoard(s, undefined, true, "ai-impl", { delivered });
check(digest.includes(LONG), "the digest carries the person's send-back in full", digest.slice(0, 400));
check(delivered.sort().join() === unseen.sort().join(), "the digest reports exactly what it carried");

check(recordSeen(s, "ai-impl", delivered, "2026-09-28T10:42:00.000Z") && !recordSeen(s, "ai-impl", delivered), "a reply stamps its messages once");
check(s.version === v0 && unseenFor(s, "ai-impl").length === 0, "a receipt does not move the board's version, and nothing is unseen now", s.version);
check(boardDelta(s, s.version).seen?.["request:R1"]?.["ai-impl"] === "2026-09-28T10:42:00.000Z" && !viewFor(s, true).seen, "the page's poll carries the receipts; the AI view leaves them out");
check(unseenFor(s, "other-agent").includes("request:R1"), "receipts are per agent: another agent has not seen the request");
applyOps(s, [{ op: "comment", id: "T-1", text: "on it" }], AI);
applyOps(s, [{ op: "comment", id: "T-1", text: "also the legend" }], riya);
check(unseenFor(s, "ai-impl").join() === "comment:T-1:C3", "a new message after the agent's reply is unseen again", unseenFor(s, "ai-impl"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-seen-test-"));
const file = path.join(tmp, "board-state.json");
await saveBoard(file, s);
const watch = (session, extra = []) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(root, "dist", "index.js"), "board-watch", "--state", file, "--actor", "ai-impl", "--interval", "1", ...extra], { stdio: ["pipe", "pipe", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  p.stdin.end(JSON.stringify({ session_id: session, hook_event_name: "Stop" }));
  p.on("exit", (code) => resolve({ code, err, p }));
});
let w = await watch("sess-a");
check(w.code === 2 && /^Check the updates in the project board: call get_board_state with stateFile ".+" and actor "ai-impl"\.\n$/.test(w.err) && !w.err.includes("legend"), "the watcher wakes the chat with the fixed sentence only", w);
w = await watch("sess-a", ["--max-hours", "0.0008"]);
check(w.code === 0 && w.err === "", "the same message does not wake the same chat twice", w);
w = await watch("sess-b", ["--max-hours", "0.0008"]);
check(w.code === 2, "a new chat is told about what its agent has not seen", w);
recordSeen(s, "ai-impl", unseenFor(s, "ai-impl"));
await saveBoard(file, s);
const first = watch("sess-c", ["--max-hours", "0.01"]);
await new Promise((r) => setTimeout(r, 1500));
await watch("sess-c", ["--max-hours", "0.0005"]);
const older = await first;
check(older.code === 0 && older.err === "", "the older watcher of a chat exits when a newer one starts", older);
applyOps(s, [{ op: "comment", id: "T-1", text: "one more thing" }], riya);
const late = watch("sess-d", ["--max-hours", "0.01"]);
await new Promise((r) => setTimeout(r, 1200));
recordSeen(s, "ai-impl", unseenFor(s, "ai-impl"));
applyOps(s, [{ op: "comment", id: "T-1", text: "and the footer" }], riya);
await saveBoard(file, s);
w = await late;
check(w.code === 2, "a message that arrives while the watcher waits wakes the chat", w);

const codex = (mode, input) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(root, "dist", "index.js"), "board-watch", "--state", file, "--actor", "ai-impl", "--for", mode], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  p.stdin.end(JSON.stringify(input));
  p.on("exit", (code) => { let json = null; try { json = JSON.parse(out); } catch { /* not JSON */ } resolve({ code, out, json }); });
});
applyOps(s, [{ op: "comment", id: "T-1", text: "codex, look at the header" }], riya);
await saveBoard(file, s);
let c = await codex("codex-stop", { session_id: "codex-1", hook_event_name: "Stop", stop_hook_active: false });
check(c.code === 0 && c.json?.decision === "block" && /^Check the updates in the project board: call get_board_state with stateFile ".+" and actor "ai-impl"\.$/.test(c.json.reason) && !c.out.includes("header"), "a Codex Stop hook continues the turn with the fixed sentence only", c);
c = await codex("codex-stop", { session_id: "codex-1", hook_event_name: "Stop", stop_hook_active: false });
check(c.code === 0 && c.out === "{}", "the same message does not continue that chat twice (Stop still answers valid JSON)", c);
applyOps(s, [{ op: "comment", id: "T-1", text: "and the footer, codex" }], riya);
await saveBoard(file, s);
c = await codex("codex-stop", { session_id: "codex-1", hook_event_name: "Stop", stop_hook_active: true });
check(c.code === 0 && c.json && Object.keys(c.json).length === 0, "never two continuations in a row (stop_hook_active)", c);
c = await codex("codex-prompt", { session_id: "codex-1", hook_event_name: "UserPromptSubmit", prompt: "hi" });
check(c.code === 0 && c.json?.hookSpecificOutput?.hookEventName === "UserPromptSubmit" && /^Check the updates in the project board/.test(c.json.hookSpecificOutput.additionalContext), "a Codex UserPromptSubmit hook adds the sentence as context", c);
c = await codex("codex-prompt", { session_id: "codex-1", hook_event_name: "UserPromptSubmit", prompt: "hi" });
check(c.code === 0 && c.out === "", "nothing new: the prompt hook adds nothing to the chat", c);

const okScript = path.join(tmp, "wake-ok.mjs"), failScript = path.join(tmp, "wake-fail.mjs"), woke = path.join(tmp, "woke.txt");
fs.writeFileSync(okScript, `import fs from "node:fs"; let d = ""; process.stdin.on("data", (c) => (d += c)); process.stdin.on("end", () => fs.appendFileSync(process.argv[2], d + "|" + (process.env.MCP_DASHBOARDS_WAKE ?? "") + "\\n"));`);
fs.writeFileSync(failScript, `process.exit(3);`);
const runWatch = (script, actor) => new Promise((resolve) => {
  const cmd = `"${process.execPath}" "${script}" "${woke}"`;
  const p = spawn(process.execPath, [path.join(root, "dist", "index.js"), "board-watch", "--state", file, "--actor", actor, "--interval", "1", "--max-hours", "0.0008", "--run", cmd], { stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err += d));
  p.on("exit", (code) => resolve({ code, err }));
});
applyOps(s, [{ op: "request", text: "please check the legend", card: "T-1" }], riya);
await saveBoard(file, s);
let rw = await runWatch(failScript, "agent-run");
check(rw.code === 0 && /exited with 3; trying again in 10 minutes/.test(rw.err) && !fs.existsSync(woke), "a failed wake (an agent at its usage limit) says so and is tried again later", rw);
rw = await runWatch(okScript, "agent-run");
const got = fs.existsSync(woke) ? fs.readFileSync(woke, "utf-8") : "";
check(rw.code === 0 && /^Check the updates in the project board[^|]*actor "agent-run"\.\n\|Check the updates in the project board/.test(got) && !got.includes("legend"), "a later run delivers what the failed one could not: the sentence on stdin and in MCP_DASHBOARDS_WAKE", got);
fs.rmSync(tmp, { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
