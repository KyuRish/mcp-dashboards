// The board file keeps the newest 1000 activity entries; older ones go to a history file the page reads.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { applyOps, createBoard, historyFile, loadBoard, readHistory, saveBoard, versionCheck } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const key = (a) => `${a.v}|${a.ts}|${a.actor}|${a.op}|${a.id}`;
const AI = { actor: "agent-a" };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-history-test-"));
const stateFile = path.join(tmp, "hist-board.json");

const small = createBoard({ boardId: "small", title: "Small" });
applyOps(small, [{ op: "upsert", card: { id: "S-1", title: "one", sections: sec } }], AI);
await saveBoard(path.join(tmp, "small.json"), small);
check(!fs.existsSync(historyFile(path.join(tmp, "small.json"))), "a board under the cap has no history file");
check(historyFile(stateFile) === path.join(tmp, "hist-board.history.jsonl"), "the history file sits next to the board file", historyFile(stateFile));

const s = createBoard({ boardId: "hist", title: "History" });
applyOps(s, [{ op: "upsert", card: { id: "H-1", title: "busy ticket", sections: sec } }], AI);
for (let i = 0; i < 1249; i++) { const result = applyOps(s, [{ op: "progress", id: "H-1", note: `note ${i}` }], AI); if (!result.ok) fail(`activity write ${i}: ${result.message}`); }
const everything = s.activity.map(key);
check(everything.length === 1250, "every op is in memory until the board is written", everything.length);

await saveBoard(stateFile, s);
const onDisk = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
let h = await readHistory(stateFile, undefined, 1000);
check(onDisk.activity.length === 1000 && s.activity.length === 1000, "the board file keeps the newest 1000 entries", { disk: onDisk.activity.length, mem: s.activity.length });
check(h.total === 250 && h.unreadable === 0, "the 250 older entries are in the history file", h);
check(JSON.stringify([...h.entries, ...onDisk.activity].map(key)) === JSON.stringify(everything), "history file plus board file hold every entry, in order");

for (let i = 0; i < 10; i++) applyOps(s, [{ op: "progress", id: "H-1", note: `later ${i}` }], AI);
everything.push(...s.activity.slice(-10).map(key));
await saveBoard(stateFile, s);
h = await readHistory(stateFile, undefined, 1000);
const again = await loadBoard(stateFile);
check(h.total === 260 && JSON.stringify([...h.entries, ...again.activity].map(key)) === JSON.stringify(everything), "a later write moves only the new overflow, nothing twice", h.total);

const lines = fs.readFileSync(historyFile(stateFile), "utf-8").split("\n").filter(Boolean);
fs.appendFileSync(historyFile(stateFile), lines.slice(-5).join("\n") + "\n");
h = await readHistory(stateFile, undefined, 1000);
check(h.total === 260 && h.unreadable === 0, "entries written twice are read once", h.total);

fs.appendFileSync(historyFile(stateFile), "this is not json\n{\"v\":1,\"ts\":");
for (let i = 0; i < 3; i++) applyOps(s, [{ op: "progress", id: "H-1", note: `after the cut ${i}` }], AI);
everything.push(...s.activity.slice(-3).map(key));
await saveBoard(stateFile, s);
h = await readHistory(stateFile, undefined, 1000);
const final = await loadBoard(stateFile);
check(h.total === 263 && h.unreadable === 2, "a broken line is counted and the next entries still read", { total: h.total, unreadable: h.unreadable });
check(JSON.stringify([...h.entries, ...final.activity].map(key)) === JSON.stringify(everything), "after all of that every entry is still there exactly once");

let page = await readHistory(stateFile, undefined, 100);
check(page.start === 163 && page.entries.length === 100 && key(page.entries.at(-1)) === everything[262], "the first page is the newest 100 archived entries", { start: page.start, n: page.entries.length });
const seen = [...page.entries];
while (page.start > 0) { page = await readHistory(stateFile, page.start, 100); seen.unshift(...page.entries); }
check(seen.length === 263 && JSON.stringify(seen.map(key)) === JSON.stringify(everything.slice(0, 263)), "paging back by start reaches the first entry with no gap or repeat", seen.length);
page = await readHistory(stateFile, 0, 100);
check(page.entries.length === 0 && page.start === 0 && page.total === 263, "a page before the first entry is empty", page);
page = await readHistory(path.join(tmp, "small.json"));
check(page.total === 0 && page.entries.length === 0, "a board with no history file reads as empty history", page);

check(versionCheck(final, final.activity[0].v) === undefined && typeof versionCheck(final, final.version) === "string", "the version check skips the cut version and answers for the newest");

const isolated = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" });
const client = new Client({ name: "board-history-test", version: "0.0.1" });
await client.connect(transport);
function request(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: "127.0.0.1", port: u.port, path: u.pathname + u.search, method: "GET", headers }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => { let json; try { json = JSON.parse(data); } catch { /* not json */ } resolve({ status: res.statusCode, json }); });
    });
    req.on("error", reject);
    req.end();
  });
}
try {
  const r = await client.callTool({ name: "render_board", arguments: { boardId: "hist", title: "History", stateFile, actor: "agent-a" } });
  const text = (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const link = text.match(/http:\/\/mcp-dashboards\.localhost:\d+\/board\/hist/)?.[0];
  const token = r._meta?.["mcp-dashboards/board"]?.token;
  check(!r.isError && link && token, "the board opens on its own server", text.slice(0, 300));
  const base = link.replace("mcp-dashboards.localhost", "127.0.0.1");
  const denied = await request(`${base}/history`);
  check(denied.status === 403 && denied.json?.error === "bad_token", "history needs the board's token", denied);
  const first = await request(`${base}/history?limit=50`, { "X-Board-Token": token });
  check(first.status === 200 && first.json?.ok && first.json.total === 263 && first.json.start === 213 && first.json.entries.length === 50 && key(first.json.entries.at(-1)) === everything[262], "the route answers with the newest archived page", first.json && { total: first.json.total, start: first.json.start, n: first.json.entries?.length });
  const next = await request(`${base}/history?limit=50&end=${first.json.start}`, { "X-Board-Token": token });
  check(next.status === 200 && next.json.start === 163 && key(next.json.entries.at(-1)) === everything[212], "end= continues from where the last page started", next.json && { start: next.json.start });
} finally {
  await client.close();
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
