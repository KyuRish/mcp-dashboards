// Recap result, picture proof for screen checks, picture retention and file links.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { applyOps, createBoard, ingestProofImages, pruneProofImages, saveBoard, loadBoardLive, mediaDir } from "../dist/board/board-store.js";
import { cardRefs, servedFile } from "../dist/board/board-links.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PLAIN = { lookedFor: "What the ticket asked for.", found: "It does what was asked.", next: "Nothing is left to do." };
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-proof-test-"));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const shot1 = path.join(tmp, "shot-one.png"), shot2 = path.join(tmp, "shot-two.png"), notPic = path.join(tmp, "notes.txt"), big = path.join(tmp, "big.png");
fs.writeFileSync(shot1, PNG); fs.writeFileSync(shot2, Buffer.concat([PNG, Buffer.from("second")])); fs.writeFileSync(notPic, "just text");
fs.writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]));
const refused = (r, re) => !r.ok && re.test(r.message ?? "");

let s = createBoard({ boardId: "pr1", title: "Proof", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: [{ text: "it works", evidence: "ran it" }] } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("impl"));
let r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], A("impl"));
check(refused(r, /result: "solved"[\s\S]*"recommends"[\s\S]*"unsolved"/), "an agent's recap without its result is refused, with the five results explained", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", result: "done-ish", ...PLAIN }], A("impl"));
check(refused(r, /Say what the work came to/), "an unknown result is refused", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", result: "recommends", ...PLAIN }], A("impl"));
check(r.ok && s.cards["T-1"].recap.result === "recommends", "a recommendation is recorded as the result", s.cards["T-1"].recap);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], riya);
check(r.ok && !s.cards["T-1"].recap.result, "a person's recap needs no result");

s = createBoard({ boardId: "pr2", title: "Pictures", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "The home page", sections: sec, checks: [{ text: "the home shows the three cards", picture: true }, "the tests pass"] } }], riya);
check(s.cards["T-1"].checks[0].picture === true && !s.cards["T-1"].checks[1].picture, "a check can be marked as shown with a picture");
applyOps(s, [{ op: "claim", id: "T-1" }], A("impl"));
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "the home renders the three cards" }], A("impl"));
check(r.ok && (r.notes ?? []).some((n) => /T-1 K1 is about the screen: attach a screenshot \(images\) if you can take one/.test(n)), "without a screenshot tool the agent may still prove it; the reply asks for a picture, in one line", r);
applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: null }], riya);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "x", images: [shot1] }], A("impl"));
check(refused(r, /picture files on this computer: an agent attaches them with update_board/), "a raw path that did not go through update_board is refused (the page cannot send pictures)", r.message);
const before = fs.existsSync(mediaDir(path.join(tmp, "b", "board-state.json")));
const boardFile = path.join(tmp, "b", "board-state.json");
fs.mkdirSync(path.dirname(boardFile), { recursive: true });
let ops = await ingestProofImages(boardFile, [{ op: "evidence", id: "T-1", check: "K1", text: "the home renders the three cards (laptop width)", images: [shot1] }]);
const media = mediaDir(boardFile);
check(!before && Array.isArray(ops[0].images) && /^[a-f0-9]{24}\.png$/.test(ops[0].images[0].file) && fs.existsSync(path.join(media, ops[0].images[0].file)), "update_board copies the picture into the board's media folder, named by its content", ops[0].images);
r = applyOps(s, ops, A("impl"));
check(r.ok && s.cards["T-1"].checks[0].evidence.images?.[0].file === ops[0].images[0].file, "with its picture the proof is accepted", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K2", text: "a person checked it" }], riya);
check(r.ok, "a check without the mark needs no picture");
const again = await ingestProofImages(boardFile, [{ op: "evidence", id: "T-1", check: "K1", text: "y", images: [shot1, shot2] }]);
check(fs.readdirSync(media).length === 2 && again[0].images[0].file === ops[0].images[0].file, "the same picture is stored once; two pictures are allowed", fs.readdirSync(media));
const bad = async (images, re, m) => { try { await ingestProofImages(boardFile, [{ op: "evidence", id: "T-1", check: "K1", text: "z", images }]); fail(`${m} (no refusal)`); } catch (e) { check(re.test(e.message), m, e.message); } };
await bad([shot1, shot2, shot1], /at most 2 pictures \(one is best\)/, "three pictures are refused: one is best, two at most");
await bad(["shot-one.png"], /full path of an image file/, "a relative path is refused");
await bad([path.join(tmp, "missing.png")], /No picture at .*save the screenshot first/, "a missing file is refused");
await bad([notPic], /not a png, jpg, webp or gif picture/, "a file that is not a picture is refused");
await bad([big], /the limit is 4 MB/, "a picture over 4 MB is refused");

applyOps(s, [{ op: "recap", id: "T-1", result: "solved", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("impl"));
applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "ok" }], A("rev"));
applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
const done = Date.parse(s.cards["T-1"].movedAt);
const v0 = s.version;
check(!(await pruneProofImages(s, boardFile, done + 71 * HOUR)) && !s.cards["T-1"].checks[0].evidence.images[0].removed, "within 3 days of being done the picture stays");
const orphanNew = path.join(media, `${"a".repeat(24)}.png`);
fs.writeFileSync(orphanNew, PNG);
check(await pruneProofImages(s, boardFile, done + 73 * HOUR), "after 3 days the board removes it");
const img = s.cards["T-1"].checks[0].evidence.images[0];
check(!!img.removed && s.version === v0 + 1 && !fs.existsSync(path.join(media, img.file)), "the file is gone, the ticket says when, and the version moved", { img, v: s.version, v0 });
check(!fs.existsSync(path.join(media, again[0].images[1].file)) && !fs.existsSync(orphanNew), "files no ticket uses, older than a day, are swept", fs.readdirSync(media));
const young = path.join(media, `${"b".repeat(24)}.png`);
fs.writeFileSync(young, PNG);
await pruneProofImages(s, boardFile, Date.now() + 2 * HOUR);
check(fs.existsSync(young), "a file written in the last day is kept (a write may still be on its way)");
const s2 = createBoard({ boardId: "pr3", title: "Live" });
applyOps(s2, [{ op: "upsert", card: { id: "T-1", title: "old", sections: sec, checks: ["shown"] } }], riya);
const liveFile = path.join(tmp, "live", "board-state.json");
fs.mkdirSync(path.dirname(liveFile), { recursive: true });
const ing = await ingestProofImages(liveFile, [{ op: "evidence", id: "T-1", check: "K1", text: "a picture", images: [shot1] }]);
applyOps(s2, ing, riya);
applyOps(s2, [{ op: "move", id: "T-1", column: "done" }], riya);
s2.cards["T-1"].movedAt = new Date(Date.now() - 80 * HOUR).toISOString();
await saveBoard(liveFile, s2);
const loaded = await loadBoardLive(liveFile);
const saved = JSON.parse(fs.readFileSync(liveFile, "utf-8"));
check(!!loaded.cards["T-1"].checks[0].evidence.images[0].removed && !!saved.cards["T-1"].checks[0].evidence.images[0].removed && !fs.existsSync(path.join(mediaDir(liveFile), ing[0].images[0].file)), "every reader of the board removes due pictures and saves it");

const proj = path.join(tmp, "proj");
const stateFile = path.join(proj, ".board", "board-state.json");
for (const [rel, body] of [["tests/test_home.py", "def test(): pass"], [".verify/shots/home laptop.png", PNG], [".verify/shots/home_phone.png", PNG], ["research/notes.md", "# notes"], ["research/secrets.md", "x"], ["out/run1/receipt.json", "{}"]]) {
  fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true });
  fs.writeFileSync(path.join(proj, rel), body);
}
const card = {
  id: "T-1", title: "x", sections: { problem: { text: "" }, solution: { text: "see research/notes.md" }, alternatives: { text: "" }, value: { text: "" } },
  checks: [{ id: "K1", text: "home", evidence: { text: `tests/test_home.py::test_cards PASSED; shot ${path.join(proj, ".verify", "shots", "home laptop.png")} and home_phone.png; receipt out/run1/receipt.json:3; docs https://example.com/a/b.md; research/secrets.md; gone/missing.py`, by: "impl", at: "x" } }],
  comments: [],
};
const refs = await cardRefs(stateFile, card, "tok-0123456789abcdef", "proofs");
const by = (name) => refs.find((x) => x.name === name);
check(by("test_home.py")?.kind === "code" && /^vscode:\/\/file\/.*tests\/test_home\.py$/.test(by("test_home.py").editor) && !by("test_home.py").view, "a test file opens in the editor, not in the browser", by("test_home.py"));
check(by("home laptop.png")?.kind === "image" && /^\/board\/proofs\/file\/[a-f0-9]{32}\?p=/.test(by("home laptop.png").view), "a screenshot path with a space in it opens in the browser", by("home laptop.png"));
check(by("home_phone.png")?.view, "a screenshot named without its folder is found in the project", by("home_phone.png"));
check(by("receipt.json")?.view && by("receipt.json").line === 3 && /receipt\.json:3$/.test(by("receipt.json").editor), "a report opens in the browser, and in the editor at its line", by("receipt.json"));
check(by("notes.md")?.view && by("notes.md")?.editor, "a note named in the description opens too", by("notes.md"));
check(by("secrets.md") && !by("secrets.md").view, "a file whose name says it holds secrets is never shown in the browser", by("secrets.md"));
check(!refs.some((x) => x.name === "b.md" || x.name === "missing.py"), "web addresses stay web links, and files that do not exist get no link", refs.map((x) => x.name));
const shotRef = by("home laptop.png");
const p = new URLSearchParams(shotRef.view.split("?")[1]).get("p");
const sig = shotRef.view.match(/file\/([a-f0-9]{32})/)[1];
check((await servedFile(stateFile, "tok-0123456789abcdef", sig, p))?.type === "image/png", "a signed link opens its file");
check(await servedFile(stateFile, "tok-0123456789abcdef", sig.replace(/^./, sig[0] === "a" ? "b" : "a"), p) === null, "a changed signature opens nothing");
check(await servedFile(stateFile, "another-token-012345", sig, p) === null, "a link from another board's token opens nothing");
check(await servedFile(stateFile, "tok-0123456789abcdef", sig, path.join(proj, "research", "notes2.md")) === null, "a signature opens only the file it was made for");
process.env.MCP_DASHBOARDS_EDITOR = "none";
check((await cardRefs(stateFile, card, "tok-0123456789abcdef", "proofs")).every((x) => !x.editor), "MCP_DASHBOARDS_EDITOR=none turns editor links off");
delete process.env.MCP_DASHBOARDS_EDITOR;

const isolated = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" });
const client = new Client({ name: "board-proof-test", version: "0.0.1" });
await client.connect(transport);
const textOf = (x) => (x.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
const get = (url, headers = {}) => new Promise((resolve, reject) => {
  const u = new URL(url);
  http.get({ host: "127.0.0.1", port: u.port, path: u.pathname + u.search, headers }, (res) => {
    const chunks = []; res.on("data", (d) => chunks.push(d));
    res.on("end", () => { const buf = Buffer.concat(chunks); let json; try { json = JSON.parse(buf.toString("utf-8")); } catch { /* binary */ } resolve({ status: res.statusCode, headers: res.headers, buf, json }); });
  }).on("error", reject);
});
try {
  const r1 = await client.callTool({ name: "render_board", arguments: { boardId: "proofs", title: "Proofs", stateFile, actor: "lead", cards: [{ id: "P-1", title: "Home cards", sections: sec, checks: [{ text: "the home shows the three cards", picture: true }] }] } });
  const link = textOf(r1).match(/http:\/\/mcp-dashboards\.localhost:(\d+)\/board\/proofs/);
  const token = r1._meta?.["mcp-dashboards/board"]?.token;
  const base = `http://127.0.0.1:${link?.[1]}/board/proofs`;
  await client.callTool({ name: "update_board", arguments: { boardId: "proofs", actor: "impl", ops: [{ op: "claim", id: "P-1" }] } });
  let w = await client.callTool({ name: "update_board", arguments: { boardId: "proofs", actor: "impl", ops: [{ op: "evidence", id: "P-1", check: "K1", text: "the three cards at laptop width; tests/test_home.py passes", images: [path.join(tmp, "nope.png")] }] } });
  check(w.isError && /No picture at/.test(textOf(w)), "a picture that is not there refuses the whole write", textOf(w).slice(0, 200));
  w = await client.callTool({ name: "update_board", arguments: { boardId: "proofs", actor: "impl", ops: [{ op: "evidence", id: "P-1", check: "K1", text: "the three cards at laptop width; tests/test_home.py passes", images: [shot1] }] } });
  check(!w.isError, "an agent attaches a screenshot to its proof", textOf(w).slice(0, 300));
  const read = await client.callTool({ name: "get_board_state", arguments: { boardId: "proofs", actor: "rev", cards: ["P-1"] } });
  const media2 = mediaDir(stateFile);
  check(/Check K1 revision 1 \(picture asked\)[^\n]*pictures: [a-f0-9]{24}\.png/.test(textOf(read)) && /Pictures are in .*media \(open one only if a check depends on what it shows\)/.test(textOf(read)), "a reviewer reading the ticket gets the picture folder once, and is told to open one only when needed", textOf(read).slice(0, 700));
  const file = fs.readdirSync(media2).find((n) => n.endsWith(".png"));
  const m1 = await get(`${base}/media/${file}`, { "X-Board-Token": token });
  check(m1.status === 200 && m1.headers["content-type"] === "image/png" && m1.buf.equals(PNG), "the page fetches the picture with its token", { status: m1.status, type: m1.headers["content-type"] });
  check((await get(`${base}/media/${file}`)).status === 403, "without the token there is no picture");
  const rf = await get(`${base}/refs?card=P-1`, { "X-Board-Token": token });
  const testRef = rf.json?.refs?.find((x) => x.name === "test_home.py");
  check(rf.status === 200 && testRef?.editor, "the page asks which files the ticket names", rf.json);
  const md = (await cardRefs(stateFile, { ...card }, token, "proofs")).find((x) => x.name === "notes.md");
  const f1 = await get(`http://127.0.0.1:${link?.[1]}${md.view}`);
  check(f1.status === 200 && f1.buf.toString() === "# notes" && /sandbox/.test(f1.headers["content-security-policy"] ?? ""), "a file link opens in its own tab without the token, text shown without scripts", { status: f1.status, csp: f1.headers["content-security-policy"] });
  const f2 = await get(`http://127.0.0.1:${link?.[1]}${md.view.replace(/file\/[a-f0-9]{32}/, `file/${"0".repeat(32)}`)}`);
  check(f2.status === 404, "a link with a wrong signature opens nothing", f2.status);
  const rec = await client.callTool({ name: "update_board", arguments: { boardId: "proofs", actor: "impl", ops: [{ op: "recap", id: "P-1", lookedFor: "a", found: "b", next: "c" }] } });
  check(rec.isError && /Say what the work came to in result: "solved"/.test(textOf(rec)), "update_board explains the result when a recap leaves it out", textOf(rec).slice(0, 200));
} finally {
  await client.close().catch(() => undefined);
}
fs.rmSync(tmp, { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
