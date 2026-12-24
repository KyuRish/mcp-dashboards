// Shared board port: the first process holds it, others pass boards on or take it over when the holder exits.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { issueOwnerSetup } from "../dist/board/board-access.js";
import { loadBoard, saveBoard, withBoardFile } from "../dist/board/board-store.js";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""}`));
const textOf = (r) => (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Its own temp folder (so its own board registry) and its own port: never the user's live board server.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-port-test-"));
const port = 41000 + Math.floor(Math.random() * 15000);
const envFor = (p) => ({ ...process.env, MCP_DASHBOARDS_BOARD_PORT: String(p), TEMP: tmp, TMP: tmp, TMPDIR: tmp });
async function session(name, p = port, entry = path.join(root, "dist", "index.js")) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [entry, "--stdio"], env: envFor(p), stderr: "pipe" });
  const client = new Client({ name, version: "0.0.1" });
  await client.connect(transport);
  return client;
}
const render = async (client, boardId, dir) => {
  const r = await client.callTool({ name: "render_board", arguments: { boardId, title: boardId, stateFile: path.join(tmp, dir, "board-state.json"), actor: "tester" } });
  return textOf(r).match(/http:\/\/mcp-dashboards\.localhost(?::\d+)?\/board\/[^\s)]+/)?.[0];
};
const get = (url, token, host) => new Promise((resolve) => {
  const u = new URL(url);
  http.get({ host: "127.0.0.1", port: u.port, path: u.pathname, headers: { Host: host ?? `localhost:${u.port}`, ...(token ? { "X-Board-Token": token } : {}) } }, (res) => {
    let body = "";
    res.on("data", (d) => (body += d));
    res.on("end", () => resolve({ status: res.statusCode, body, build: res.headers["x-mcpdash-build"] }));
  }).on("error", (e) => resolve({ status: 0, body: String(e) }));
});
// A page's write, as the browser sends it from the board's own address.
const post = (url, token, body, origin) => new Promise((resolve) => {
  const u = new URL(url);
  const data = JSON.stringify(body);
  const req = http.request({ host: "127.0.0.1", port: u.port, path: u.pathname, method: "POST", headers: { Host: u.host, Origin: origin ?? `http://${u.host}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data), "X-Board-Token": token } }, (res) => {
    let out = "";
    res.on("data", (d) => (out += d));
    res.on("end", () => resolve({ status: res.statusCode, body: out, build: res.headers["x-mcpdash-build"] }));
  });
  req.on("error", (e) => resolve({ status: 0, body: String(e) }));
  req.end(data);
});
const tokenOf = (html) => { try { return JSON.parse(html.match(/window\.__CHART_DATA__=(.*?);<\/script>/)[1]).token; } catch { return undefined; } };

const a = await session("a");
const b = await session("b");
const la = await render(a, "alpha", "a");
const lb = await render(b, "beta", "b");
check(la === `http://mcp-dashboards.localhost:${port}/board/alpha` && lb === `http://mcp-dashboards.localhost:${port}/board/beta`, "both sessions' links use the one board port", [la, lb]);

let page = await get(lb);
const tokB = tokenOf(page.body);
check(page.status === 200 && !!tokB, "the session holding the port serves the other session's board page", page.status);
const st = await get(`http://mcp-dashboards.localhost:${port}/board/beta/state`, tokB);
check(st.status === 200 && JSON.parse(st.body).state?.boardId === "beta", "and its state, with that board's token", st.status);
check((await get(`http://mcp-dashboards.localhost:${port}/board/beta/state`, "wrong-token")).status === 403, "a wrong token is still refused");

const lc = await render(b, "alpha", "c");
check(!!lc && lc.startsWith(`http://mcp-dashboards.localhost:${port}/board/alpha-`) && lc !== la, "a second board with the same id gets a link of its own", lc);
check(await render(a, "alpha", "a") === la, "rendering a board again gives the same link");

const tokA = tokenOf((await get(la)).body);
await a.close();
let after = { status: 0 };
for (let i = 0; i < 20 && after.status !== 200; i++) { await sleep(500); after = await get(la); }
check(after.status === 200 && tokenOf(after.body) === tokA, "after the holder exits, the same link works with the same token", after.status);
check((await get(`http://mcp-dashboards.localhost:${port}/board/beta/state`, tokB)).status === 200, "and the board open in the other session keeps working");

const blockedPort = port + 1;
const blocker = http.createServer((q, r) => r.end("someone else"));
await new Promise((r) => blocker.listen(blockedPort, "127.0.0.1", r));
const d = await session("d", blockedPort);
const ld = await render(d, "delta", "d");
check(!!ld && !ld.includes(`:${blockedPort}/`) && (await get(ld)).status === 200, "when another program holds the port, the link uses the session's own port", ld);
const ld2 = await render(d, "alpha", "d2");
const own2 = await get(ld2);
check(own2.status === 200 && !!tokenOf(own2.body) && tokenOf(own2.body) !== tokenOf((await get(la)).body), "and that link opens its own board, not another project's board listed under the same id", ld2);

const e = await session("e", `${blockedPort},${port}`);
const le = await render(e, "echo", "e");
check(le === `http://mcp-dashboards.localhost:${port}/board/echo` && (await get(le)).status === 200, "with several ports it takes the first free one, here the shared board port", le);
await b.close(); await d.close(); await e.close(); blocker.close();
await sleep(500);
const f = await session("f");
let fresh = { status: 0 };
for (let i = 0; i < 20 && fresh.status !== 200; i++) { await sleep(300); fresh = await get(la); }
check(fresh.status === 200 && tokenOf(fresh.body) === tokA, "a session that just started serves the boards at once, same link and token", fresh.status);

const other = path.join(tmp, "build-b");
fs.cpSync(path.join(root, "dist"), path.join(other, "dist"), { recursive: true });
fs.copyFileSync(path.join(root, "package.json"), path.join(other, "package.json"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(other, "node_modules"), "junction");
const MARK = "<!-- build b -->";
fs.appendFileSync(path.join(other, "dist", "mcp-app.html"), MARK);
const g = await session("g", port, path.join(other, "dist", "index.js"));
const lg = await render(g, "golf", "g");
check(lg === `http://mcp-dashboards.localhost:${port}/board/golf`, "a session of another build keeps the one address", lg);
const pageG = await get(lg);
const pageA = await get(la);
const buildA = pageA.build, buildB = pageG.build;
check(pageG.status === 200 && pageG.body.includes(MARK) && !!buildB, "its board's page comes from its own build", pageG.status);
check(pageA.status === 200 && !pageA.body.includes(MARK) && !!buildA && buildA !== buildB, "while the holder's boards come from the holder's build", [buildA, buildB]);
const tokG = tokenOf(pageG.body);
const RIYA = { actor: "Riya", key: "k-riya-0123456789abcdef", session: "s1" };
const setupCode = await withBoardFile(path.join(tmp, "g", "board-state.json"), async () => {
  const file = path.join(tmp, "g", "board-state.json");
  const state = await loadBoard(file);
  const code = issueOwnerSetup(state);
  await saveBoard(file, state);
  return code;
});
const joined = await post(`${lg}/op`, tokG, { ...RIYA, ops: [{ op: "join", setupCode }] });
check(joined.status === 200 && joined.build === buildB && JSON.parse(joined.body).ok === true && !!JSON.parse(fs.readFileSync(path.join(tmp, "g", "board-state.json"), "utf-8")).people?.Riya, "a person's write through the one address is handled by that board's build", joined.body.slice(0, 200));
const pk = await post(`${lg}/passkey`, tokG, { ...RIYA, step: "use-options" });
check(pk.status === 404 && pk.build === buildB && /no_passkey/.test(pk.body), "passkeys accept the address the page was opened under", pk.body.slice(0, 200));
check((await post(`${lg}/op`, tokG, { ...RIYA, ops: [{ op: "join" }] }, "http://localhost:3000")).status === 403, "another origin is still refused");
check((await get(lg, undefined, `evil.example:${port}`)).status === 421, "and so is a foreign Host (DNS rebinding)");
const g2 = await session("g2", port + 5, path.join(other, "dist", "index.js"));
await render(g2, "kilo", "k");
const kilo = await get(`http://mcp-dashboards.localhost:${port}/board/kilo`);
check(kilo.status === 200 && kilo.build === buildA, "a session of another build on other board ports: the holder serves its board itself, not a refusal", kilo.status);
await g2.close();
const addOpts = await post(`${lg}/passkey`, tokG, { ...RIYA, step: "add-options" });
await render(f, "golf", "g");
const followed = await get(lg);
check(followed.status === 200 && !followed.body.includes(MARK) && followed.build === buildA, "when a session of another build opens the board, its page follows that session");
const added = await post(`${lg}/passkey`, tokG, { ...RIYA, step: "add", response: { id: "x", rawId: "x", type: "public-key", response: {} } });
check(addOpts.build === buildB && added.build === buildA && added.status === 403 && /unverified/.test(added.body), "a passkey started under one session's build is checked by the other's (its challenge is kept with the board)", [addOpts.status, added.body.slice(0, 120)]);
await g.callTool({ name: "get_board_state", arguments: { boardId: "golf", actor: "tester" } });
const back = await get(lg);
check(back.status === 200 && back.body.includes(MARK) && back.build === buildB, "and comes back as soon as the first session works on it again");
await f.close();
let took = { status: 0, body: "" };
for (let i = 0; i < 20 && !(took.status === 200 && took.body.includes(MARK)); i++) { await sleep(500); took = await get(la); }
check(took.status === 200 && took.body.includes(MARK) && tokenOf(took.body) === tokA, "when the holder's session ends, the other build takes the port over and serves every board, same link and token", took.status);
check((await get(lg)).status === 200, "and its own board keeps working");
await g.close();

const oldPort = port + 2, nextPort = port + 3;
const oldHolder = http.createServer((q, r) => { r.setHeader("Content-Type", "application/json"); r.end(JSON.stringify({ app: "mcp-dashboards", build: "0000000000000000" })); });
await new Promise((r) => oldHolder.listen(oldPort, "127.0.0.1", r));
const h = await session("h", `${oldPort},${nextPort}`);
const lh = await render(h, "hotel", "h");
check(lh === `http://mcp-dashboards.localhost:${nextPort}/board/hotel` && (await get(lh)).status === 200, "an older build on the port that cannot pass boards on: the next port is used", lh);
await h.close(); oldHolder.close();
fs.rmSync(path.join(other, "node_modules"));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
