import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createBoard, applyOps, historyFile, saveBoard } from "../dist/board/board-store.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixtures = path.join(root, ".qa", "activity-tests");
fs.mkdirSync(fixtures, { recursive: true });
const tmp = fs.mkdtempSync(path.join(fixtures, "fixture-"));
const stateFile = path.join(tmp, "board-state.json");
const history = historyFile(stateFile);
const client = new Client({ name: "activity-test", version: "1.0.0" });
const sections = { problem: "Problem", solution: "Solution", alternatives: "Alternatives", value: "Value" };
const actor = "builder";
const board = createBoard({ boardId: "timeline", title: "Timeline" });
const ts = "2090-01-01T00:00:00.000Z";
const event = (v, title, fields = {}) => ({ v, ts, actor, op: "progress", id: "T-1", title, ...fields });
const args = { stateFile };
const call = (name, args) => client.callTool({ name, arguments: args });
const read = (extra = {}) => call("get_board_activity", { ...args, ...extra });
const write = () => fs.writeFileSync(stateFile, JSON.stringify(board));
const archive = (...rows) => fs.appendFileSync(history, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
function page(result) {
  assert.ok(!result.isError, JSON.stringify(result));
  const body = result.structuredContent;
  assert.deepEqual(JSON.parse(result.content[0].text), body);
  assert.ok(!("state" in body));
  return body;
}

try {
  const env = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env, stderr: "pipe" }));
  const tool = (await client.listTools()).tools.find((t) => t.name === "get_board_activity");
  assert.equal(tool?.annotations?.readOnlyHint, true, "the dedicated read is discoverable");
  const registered = await call("render_board", { boardId: "registered", stateFile: path.join(tmp, "registered.json"), title: "Registered", actor });
  assert.ok(!registered.isError, JSON.stringify(registered));
  assert.equal(page(await call("get_board_activity", { boardId: "registered" })).nextCursor, null);

  assert.ok(applyOps(board, [{ op: "upsert", card: { id: "T-1", title: "Visible", sections } }, { op: "upsert", card: { id: "H-1", title: "Private title", sections } }, { op: "claim", id: "T-1" }], { actor }).ok);
  board.cards["T-1"].claim.deadline = "2000-01-01T00:00:00.000Z";
  board.cards["H-1"].hiddenFromAi = true;
  board.rooms = { "RM-1": { card: "H-1" } };
  board.requests["R-1"] = { hiddenFromAi: true };
  board.decisions = { D1: { id: "D1", scope: ["T-1", "H-1"] } };
  board.version = 20;
  board.tombstones.push({ id: "D-1", kind: "card", v: 12, shownV: 3 }, { id: "D-2", kind: "card", v: 12, hidden: true }, { id: "D-4", kind: "card", v: 12 });
  const sameA = event(6, "same batch A"), sameB = event(6, "same batch B");
  const mid = event(16, "middle"), latest = event(20, "latest");
  board.activity = [mid, latest];
  write();
  const small = page(await read());
  assert.deepEqual(small.entries.map((x) => x.title), ["latest", "middle"]);
  assert.equal(small.nextCursor, null);
  archive(event(4, "old"), event(4, "deleted but visible", { id: "D-1" }), event(4, "absent ticket", { id: "D-3" }), event(4, "deleted hidden", { id: "D-2" }), event(4, "uncertain visibility", { id: "D-4" }),
    event(5, "do not show private title", { id: "H-1" }), event(5, "mentions H-1"), event(5, "flagged hidden", { hidden: true }),
    event(5, "linked room", { op: "room_post", id: "RM-1" }), event(5, "hidden request", { op: "resolve_request", id: "R-1" }),
    event(5, "mixed choice", { op: "decide", to: "D1" }), sameA, sameB, sameB, mid);
  fs.appendFileSync(history, "{broken\n");
  const snapshot = (p) => [fs.readFileSync(p, "utf8"), fs.statSync(p).mtimeMs];
  const before = [snapshot(stateFile), snapshot(history), fs.readdirSync(tmp)];
  const initial = page(await read({ limit: 2 }));
  assert.deepEqual(initial.entries.map((x) => x.title), ["latest", "middle"]);
  assert.ok(initial.nextCursor);
  assert.ok(initial.warning, "corrupt history is reported");
  assert.deepEqual([snapshot(stateFile), snapshot(history), fs.readdirSync(tmp)], before, "read does not persist housekeeping or receipts");
  assert.doesNotMatch(JSON.stringify(await read()), /private title|H-1|absent ticket|deleted hidden|uncertain visibility|flagged hidden|linked room|RM-1|hidden request|R-1|mixed choice|D1|broken/);
  assert.ok((await read({ cursor: "bogus" })).isError);
  assert.ok((await call("get_board_activity", { boardId: "registered", cursor: initial.nextCursor })).isError);
  const missing = path.join(tmp, "not-created", "board.json");
  assert.ok((await call("get_board_activity", { stateFile: missing })).isError);
  assert.ok(!fs.existsSync(path.dirname(missing)));

  archive(mid, latest);
  board.version++;
  board.activity = [event(21, "new write")];
  write();
  const remainder = [];
  let cursor = initial.nextCursor;
  while (cursor) {
    const next = page(await read({ limit: 2, cursor }));
    assert.notEqual(next.nextCursor, cursor);
    remainder.push(...next.entries);
    cursor = next.nextCursor;
  }
  assert.deepEqual(remainder.map((x) => x.title), ["same batch B", "same batch A", undefined, "deleted but visible", "old"]);
  board.version = 16;
  board.activity = [mid];
  write();
  assert.ok((await read({ cursor: initial.nextCursor })).isError, "a newer checkpoint cannot resume after restore");
  assert.equal(page(await read()).entries[0].title, "middle");

  board.version = 40;
  board.activity = Array.from({ length: 14 }, (_, i) => event(30, `${i}:${"a".repeat(2200)}`));
  write();
  const bounded = page(await read({ limit: 100 }));
  assert.ok(bounded.entries.length < 14 && bounded.nextCursor, "reply size bounds the requested page");
  assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= 24 * 1024);
  const next = page(await read({ limit: 100, cursor: bounded.nextCursor }));
  assert.equal(Number(next.entries[0].title.split(":")[0]), 13 - bounded.entries.length, "a shorter page resumes at the next whole entry");
  const unreadableFile = path.join(tmp, "unreadable.json");
  fs.writeFileSync(unreadableFile, JSON.stringify(board));
  fs.mkdirSync(historyFile(unreadableFile));
  const unreadable = await call("get_board_activity", { stateFile: unreadableFile });
  assert.ok(unreadable.isError && /archive could not be read/.test(unreadable.content[0].text));
  const largeFile = path.join(tmp, "large.json");
  const large = createBoard({ boardId: "large", title: "Large timeline" });
  assert.ok(applyOps(large, [{ op: "upsert", card: { id: "T-1", title: "Visible", sections } }], { actor }).ok);
  large.version = 1250;
  large.activity = Array.from({ length: 1250 }, (_, i) => event(i + 1, `entry ${i + 1}`));
  await saveBoard(largeFile, large);
  const readLarge = async (cursor) => page(await call("get_board_activity", { stateFile: largeFile, limit: 100, ...(cursor ? { cursor } : {}) }));
  let part = await readLarge();
  const activity = part.entries.map((a) => a.v);
  large.version = 1400;
  large.activity.push(...Array.from({ length: 150 }, (_, i) => event(i + 1251, `entry ${i + 1251}`)));
  await saveBoard(largeFile, large);
  for (let i = 0; part.nextCursor && i < 20; i++) {
    part = await readLarge(part.nextCursor);
    activity.push(...part.entries.map((a) => a.v));
  }
  assert.equal(part.nextCursor, null);
  assert.deepEqual(activity, Array.from({ length: 1250 }, (_, i) => 1250 - i), "archive rollover preserves the whole original walk");
  const restored = structuredClone(large);
  restored.version = 300;
  restored.activity = Array.from({ length: 300 }, (_, i) => event(i + 1, `entry ${i + 1}`));
  fs.writeFileSync(largeFile, JSON.stringify(restored));
  restored.version = 1500;
  restored.activity.push(...Array.from({ length: 1200 }, (_, i) => event(i + 301, `replacement ${i + 301}`)));
  await saveBoard(largeFile, restored);
  part = await readLarge();
  const titles = part.entries.map((a) => a.title);
  for (let i = 0; part.nextCursor && i < 22; i++) {
    part = await readLarge(part.nextCursor);
    titles.push(...part.entries.map((a) => a.title));
  }
  assert.equal(part.nextCursor, null);
  const expected = Array.from({ length: 1500 }, (_, i) => `${i < 1200 ? "replacement" : "entry"} ${1500 - i}`);
  assert.equal(titles.length, expected.length, "an old archive branch must not reappear as the new board advances");
  assert.deepEqual(titles, expected);

  const privacyFile = path.join(tmp, "visibility.json");
  const privacy = createBoard({ boardId: "visibility", title: "Visibility" });
  const human = { actor: "owner", actorKind: "human", deviceKey: "visibility-fixture-device-key" };
  const change = (state, ops) => {
    const result = applyOps(state, ops, human);
    assert.ok(result.ok, JSON.stringify(result));
  };
  change(privacy, [{ op: "upsert", card: { id: "H-7", title: "Private draft" } }, { op: "hide_from_ai", id: "H-7", hidden: true }]);
  change(privacy, [{ op: "comment", id: "H-7", text: "Private draft comment" }]);
  change(privacy, [{ op: "hide_from_ai", id: "H-7", hidden: false }]);
  change(privacy, [{ op: "remove", id: "H-7" }]);
  await saveBoard(privacyFile, privacy);
  const deleted = page(await call("get_board_activity", { stateFile: privacyFile }));
  assert.ok(deleted.entries.some((a) => a.op === "remove" && a.id === "H-7"));
  assert.ok(!deleted.entries.some((a) => a.id === "H-7" && ["add", "comment"].includes(a.op)), "deleting a visible ticket must not expose its earlier hidden period");

  const help = await call("get_board_state", { help: "reads" });
  assert.match(help.content[0].text, /get_board_activity.*nextCursor/s);
  assert.match(help.content[0].text, /recent activity only/);
  console.log("Board activity discovery, paging, privacy, restore, reply size and read-only checks passed");
} finally {
  await client.close();
}
