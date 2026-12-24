// Drives the built server as a client does: MCP tools over stdio and the board page's HTTP routes.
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
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const textOf = (r) => (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-server-test-"));
const stateFile = path.join(tmp, "board-state.json");

// Every server this test starts gets its own port and temp folder: never the person's board port or board list.
const isolated = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" });
const client = new Client({ name: "board-server-test", version: "0.0.1" });
await client.connect(transport);

function request(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: "127.0.0.1", port: u.port, path: u.pathname + u.search, method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers } }, (res) => {
      let data = "";
      res.on("data", (d) => (data += d));
      res.on("end", () => { let json; try { json = JSON.parse(data); } catch { /* html or text */ } resolve({ status: res.statusCode, json, text: data }); });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

try {
  const r1 = await client.callTool({ name: "render_board", arguments: {
    boardId: "srvtest", title: "Server test", stateFile, actor: "test-agent", estimateUnit: "hours",
    cards: [{ id: "T-1", title: "First", sections: sec, checks: PROVEN }, { id: "T-2", title: "Second", sections: sec, checks: PROVEN, priority: "high" }],
  } });
  const t1 = textOf(r1);
  const link = t1.match(/http:\/\/mcp-dashboards\.localhost:\d+\/board\/srvtest/)?.[0];
  const token = r1._meta?.["mcp-dashboards/board"]?.token;
  check(!r1.isError && !!link, "render_board answers with the board link", t1.slice(0, 300));
  check(typeof r1.structuredContent?.digest === "string" && r1.structuredContent?.link === link, "structuredContent carries the link and the digest");
  check(typeof token === "string" && token.length >= 16 && !JSON.stringify(r1.structuredContent).includes(token) && !t1.includes(token), "the page token is in _meta only, never in what the model reads");
  const setupCode = await withBoardFile(stateFile, async () => {
    const state = await loadBoard(stateFile);
    const code = issueOwnerSetup(state);
    await saveBoard(stateFile, state);
    return code;
  });
  const joined = await request(`${link}/op`, { method: "POST", headers: { host: `localhost:${new URL(link).port}`, "x-board-token": token }, body: { actor: "riya", key: "a".repeat(32), ops: [{ op: "join", setupCode }] } });
  check(joined.status === 200 && joined.json?.ok, "the first named browser joins with its terminal setup code", joined.json);
  const add = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "upsert", card: { title: "No id given", sections: sec, checks: PROVEN } }] } });
  check(!add.isError && /created T-3/.test(textOf(add)), "a ticket filed without an id gets the next one from the board", textOf(add).slice(0, 300));

  const r2 = await client.callTool({ name: "render_board", arguments: {
    boardId: "srvtest", title: "Renamed by a re-render", stateFile, actor: "test-agent", boardMode: "shared", estimateUnit: "days", policy: { aiCanComplete: true },
    cards: [{ id: "T-9", title: "Ninth", sections: sec, checks: PROVEN }],
  } });
  const t2 = textOf(r2);
  const after = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
  check(/Not changed/.test(t2) && after.title === "Server test" && after.mode === "personal" && after.estimateUnit === "hours" && after.policy.aiCanComplete === false, "a re-render adds tickets but leaves title, mode, unit and policy alone", t2.slice(-400));
  check(!!after.cards["T-9"], "the re-render added the new ticket");
  const r3 = await client.callTool({ name: "render_board", arguments: { boardId: "srvtest2", title: "x", stateFile: path.join(tmp, "b2.json"), actor: "same", admin: "same", boardMode: "shared" } });
  check(r3.isError && /admin/i.test(textOf(r3)), "an AI cannot name itself the admin", textOf(r3));
  check(!fs.existsSync(path.join(tmp, "b2.json")), "a refused render leaves no board file behind");

  const u1 = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "claim", id: "T-2" }] } });
  const tu = textOf(u1);
  check(!u1.isError && /YOUR WORK IN PROGRESS[\s\S]*T-2/.test(tu) && !tu.trim().startsWith("{"), "claim answers with a text digest that lists the claimed ticket", tu.slice(0, 400));
  const u2 = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", expectedVersion: 1, ops: [{ op: "progress", id: "T-2", note: "x" }] } });
  check(u2.isError && /version/i.test(textOf(u2)), "a write from a stale read is refused", textOf(u2).slice(0, 300));
  const g1 = await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "other-agent", cards: ["T-1"] } });
  check(!g1.isError && /T-1 "First" \(v\d+\)/.test(textOf(g1)), "get_board_state shows a ticket with its version", textOf(g1).slice(-500));

  const handedIn = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "review-impl", ops: [
    { op: "claim", id: "T-9" },
    { op: "recap", id: "T-9", result: "solved", lookedFor: "Whether the work does what was asked.", found: "The work is ready for review.", next: "A person can check the result." },
    { op: "move", id: "T-9", column: "review" },
  ] } });
  check(!handedIn.isError, "review fixture is handed in through the real transport", textOf(handedIn));
  const reviewed = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "review-helper", ops: [
    { op: "review", id: "T-9", verdict: "pass", confidence: "high", effort: "glance", summary: "The result matches what was asked.", note: "Checked the evidence against the request." },
  ] } });
  check(!reviewed.isError, "another actor reviews the transport fixture", textOf(reviewed));
  const reviewRead = textOf(await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "reader", cards: ["T-9"] } }));
  check(/quick look advised/.test(reviewRead) && /same chat/.test(reviewRead) && !/no human read needed|freshness not verified|same chat \(fresh context\)/.test(reviewRead), "ticket reads report advice and known provenance without promising safety or freshness", reviewRead);

  // 3b. A column renamed by a re-render is logged by name; an edit from an old read is refused.
  await client.callTool({ name: "render_board", arguments: { boardId: "srvtest", title: "Server test", stateFile, actor: "test-agent",
    columns: [{ id: "todo", label: "Backlog of work", kind: "unstarted" }, { id: "in_progress", label: "In Progress", kind: "started" }, { id: "ai_review", label: "AI Review", kind: "started", review: "ai" }, { id: "review", label: "Human Review", kind: "started", review: "human" }, { id: "done", label: "Done", kind: "done" }] } });
  const cols = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
  check(cols.activity.some((a) => a.op === "meta" && /Backlog of work/.test(a.detail ?? "")), "a column renamed by a re-render gets its own history row", cols.activity.filter((a) => a.op === "meta").map((a) => a.detail));
  await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent", cards: ["T-1"] } });
  const tok0 = r1._meta["mcp-dashboards/board"].token;
  const port0 = new URL(link).port;
  await request(`${link.replace("mcp-dashboards.localhost", "127.0.0.1")}/op`, { method: "POST", headers: { host: `localhost:${port0}`, "x-board-token": tok0 }, body: { actor: "riya", key: "a".repeat(32), ops: [{ op: "upsert", card: { id: "T-1", notes: "riya's notes" } }] } });
  const stale = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "upsert", card: { id: "T-1", notes: "agent's notes" } }] } });
  check(stale.isError && /Changed since you read it: notes on T-1 \(by riya\)/.test(textOf(stale)), "an agent's edit from an older read of the ticket is refused", textOf(stale).slice(0, 300));
  await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent", cards: ["T-1"] } });
  const fresh = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "upsert", card: { id: "T-1", notes: "agent's notes, after reading riya's" } }] } });
  check(!fresh.isError, "after reading it again, the edit goes through", textOf(fresh).slice(0, 200));

  const base = link.replace("mcp-dashboards.localhost", "127.0.0.1");
  const port = new URL(link).port;
  const good = { host: `localhost:${port}`, "x-board-token": token };
  let h = await request(`${base}/state`, { headers: { ...good, host: `evil.example:${port}` } });
  check(h.status === 421, "a request with a foreign Host header is refused (DNS rebinding)", h.status);
  h = await request(`${base}/state`, { headers: { host: `localhost:${port}` } });
  check(h.status === 403 && h.json?.error === "bad_token", "a request without the board token is refused", h);
  h = await request(`${base}/state`, { headers: { ...good, origin: "http://localhost:1" } });
  check(h.status === 403 && h.json?.error === "forbidden_origin", "a request from another origin is refused", h.status);
  h = await request(`${base}/state`, { headers: good });
  check(h.status === 200 && h.json?.state?.cards?.["T-1"] && !("people" in h.json.state), "the page reads the board, without anyone's browser keys", Object.keys(h.json?.state ?? {}));
  h = await request(`${base}/op`, { method: "POST", headers: good, body: { ops: [{ op: "join" }] } });
  check(h.status === 400 && h.json?.error === "no_actor", "a page write without a name is refused", h.status);
  h = await request(`${base}/op`, { method: "POST", headers: good, body: { actor: "riya", key: "a".repeat(32), ops: [{ op: "join" }] } });
  check(h.status === 200 && h.json?.ok, "a named browser joins", h.json);
  h = await request(`${base}/op`, { method: "POST", headers: good, body: { actor: "test-agent", key: "b".repeat(32), ops: [{ op: "comment", id: "T-1", text: "hi" }] } });
  check(!h.json?.ok && /AI|agent/i.test(h.json?.message ?? ""), "the page cannot write under an AI's name", h.json);
  h = await request(`${base}/op`, { method: "POST", headers: good, body: { actor: "riya", key: "c".repeat(32), ops: [{ op: "comment", id: "T-1", text: "hi" }] } });
  check(!h.json?.ok, "another browser cannot write under riya's name", h.json);

  const many = Array.from({ length: 300 }, (_, i) => ({ id: `B-${i + 1}`, title: `Ticket ${i + 1} with a reasonably long title for the digest`, sections: sec, checks: PROVEN, priority: ["low", "medium", "high"][i % 3] }));
  const r4 = await client.callTool({ name: "render_board", arguments: { boardId: "big", title: "Big", stateFile: path.join(tmp, "big.json"), actor: "test-agent", cards: many } });
  const g2 = await client.callTool({ name: "get_board_state", arguments: { boardId: "big", actor: "test-agent" } });
  const digest = textOf(g2);
  console.log(`     300-ticket digest: ${digest.length} characters; render result ${textOf(r4).length}`);
  check(!r4.isError && digest.length < 12000 && textOf(r4).length < 16000, "a 300-ticket board answers with a digest under 12k characters", digest.length);

  // 5b. An admin that is the caller in another case is still the caller; a re-render does not bring back what a human removed.
  const r5 = await client.callTool({ name: "render_board", arguments: { boardId: "srvtest3", title: "x", stateFile: path.join(tmp, "b3.json"), actor: "test-agent", admin: "Test-Agent", boardMode: "shared" } });
  check(r5.isError && /admin/i.test(textOf(r5)), "an AI cannot name itself admin by changing letter case", textOf(r5).slice(0, 160));
  const port5 = new URL(link).port;
  await request(`${link.replace("mcp-dashboards.localhost", "127.0.0.1")}/op`, { method: "POST", headers: { host: `localhost:${port5}`, "x-board-token": r1._meta["mcp-dashboards/board"].token }, body: { actor: "riya", key: "a".repeat(32), ops: [{ op: "label_add", name: "obs" }, { op: "upsert", card: { id: "T-9", labels: ["obs"] } }, { op: "label_remove", name: "obs" }, { op: "remove", id: "T-3" }] } });
  const r6 = await client.callTool({ name: "render_board", arguments: { boardId: "srvtest", title: "Server test", stateFile, actor: "test-agent", labels: ["obs"], cards: [{ id: "T-3", title: "No id given", sections: sec, checks: PROVEN }, { id: "T-9", title: "Ninth", labels: ["obs"], sections: sec, checks: PROVEN }] } });
  const st5 = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
  check(!r6.isError && !st5.labels.obs && !st5.cards["T-3"] && !(st5.cards["T-9"].labels ?? []).includes("obs"), "a re-render brings back neither the removed label nor the removed ticket", { labels: Object.keys(st5.labels), t3: !!st5.cards["T-3"], t9: st5.cards["T-9"].labels });
  check(/Not re-created[^\n]*label "obs"[^\n]*T-3/.test(textOf(r6)) && /Left as they are[^\n]*T-9/.test(textOf(r6)), "and the reply says what it left out", textOf(r6).split("\n").filter((l) => /Not re-created|Left as they are/.test(l)));

  const st6 = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
  const cl6 = st6.cards["T-2"].claim;
  check(cl6?.by === "test-agent", "the claimed ticket carries a lease", cl6);
  const past = new Date(Date.now() - 6 * 3_600_000).toISOString();
  st6.cards["T-2"].claim = { ...cl6, at: past, heartbeat: past };
  fs.writeFileSync(stateFile, JSON.stringify(st6));
  const g6 = await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent" } });
  const after6 = JSON.parse(fs.readFileSync(stateFile, "utf-8"));
  check(!after6.cards["T-2"].claim && after6.cards["T-2"].expired?.[0]?.by === "test-agent" && after6.cards["T-2"].column === "in_progress" && after6.cards["T-2"].waiting?.kind === "ended", "a read ends the expired claim and saves it, keeping the work in its column", after6.cards["T-2"]);
  check(/YOUR CLAIM ENDED[\s\S]*T-2/.test(textOf(g6)), "the holder's next read says its claim ended", textOf(g6).slice(0, 400));
  const late = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "move", id: "T-2", column: "done" }] } });
  check(late.isError && /before handing it in, with op recap/.test(textOf(late)), "and reclaiming does not waive the recap requirement", textOf(late).slice(0, 260));

  const u7 = await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "test-agent", ops: [{ op: "upsert", card: { id: "NOPE-1", title: "x", sections: sec, checks: PROVEN } }] } });
  check(u7.isError && /No card "NOPE-1" to edit\. To file a new ticket, leave the id out/.test(textOf(u7)), "an unknown id is refused with 'No card', not created", textOf(u7).slice(0, 160));

  await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent" } });
  const backup = fs.readFileSync(stateFile, "utf-8");
  await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "other-agent", ops: [{ op: "upsert", card: { title: "made after the backup", sections: sec, checks: PROVEN } }] } });
  await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent" } });
  const old = JSON.parse(backup);
  fs.writeFileSync(stateFile, backup);
  for (let i = 0; i < 4; i++) await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "other-agent", ops: [{ op: "upsert", card: { title: `later ${i}`, sections: sec, checks: PROVEN } }] } });
  const g8 = await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent", sinceVersion: old.version + 1 } });
  check(/THE BOARD WENT BACK/.test(textOf(g8)), "a reader is told the board went back even after later writes passed its version", textOf(g8).slice(0, 200));

  const backup9 = fs.readFileSync(stateFile, "utf-8");
  for (let i = 0; i < 2; i++) await client.callTool({ name: "update_board", arguments: { boardId: "srvtest", actor: "other-agent", ops: [{ op: "upsert", card: { title: `before the read ${i}`, sections: sec, checks: PROVEN } }] } });
  const g9 = await client.callTool({ name: "get_board_state", arguments: { boardId: "srvtest", actor: "test-agent" } });
  const m9 = textOf(g9).match(/sinceVersion=(\d+), sinceCheck="([^"]+)"/);
  check(!!m9, "a read ends with its version and a check for the next read", textOf(g9).slice(-160));
  const client2 = new Client({ name: "board-server-test-2", version: "0.0.1" });
  await client2.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" }));
  try {
    const same9 = await client2.callTool({ name: "get_board_state", arguments: { stateFile, actor: "test-agent", sinceVersion: Number(m9?.[1]), sinceCheck: m9?.[2] } });
    check(!/WENT BACK/.test(textOf(same9)), "a new session reading an unchanged board is not warned", textOf(same9).slice(0, 160));
    fs.writeFileSync(stateFile, backup9);
    for (let i = 0; i < 4; i++) await client2.callTool({ name: "update_board", arguments: { stateFile, actor: "other-agent", ops: [{ op: "upsert", card: { title: `after the restore ${i}`, sections: sec, checks: PROVEN } }] } });
    const back9 = await client2.callTool({ name: "get_board_state", arguments: { stateFile, actor: "test-agent", sinceVersion: Number(m9?.[1]), sinceCheck: m9?.[2] } });
    check(JSON.parse(fs.readFileSync(stateFile, "utf-8")).version > Number(m9?.[1]) && /THE BOARD WENT BACK/.test(textOf(back9)), "a new session is told the board went back, from the check alone", textOf(back9).slice(0, 200));
  } finally { await client2.close().catch(() => undefined); }

  const tools = (await client.listTools()).tools;
  const rb = tools.find((t) => t.name === "render_board");
  check(!/AI Review|Human Review/.test(JSON.stringify(rb)) && /To Do, In Progress, Review, Done/.test(rb.description), "render_board describes To Do, In Progress, Review, Done", rb.description.match(/Default columns[^.]*/)?.[0]);

  const r10 = await client.callTool({ name: "render_board", arguments: { boardId: "srvtest4", title: "x", stateFile: path.join(tmp, "b4.json"), actor: `peer-${"q".repeat(80)}`, admin: `PEER-${"Q".repeat(80)}`.slice(0, 80), boardMode: "shared" } });
  check(r10.isError && /admin/i.test(textOf(r10)) && !fs.existsSync(path.join(tmp, "b4.json")), "an admin equal to the caller after the board's 80-character cut is refused", textOf(r10).slice(0, 120));
  const r11 = await client.callTool({ name: "render_board", arguments: { boardId: "srvtest5", title: "x", stateFile: path.join(tmp, "b5.json"), actor: "zw-agent", admin: "zw\u200b-agent", boardMode: "shared" } });
  check(r11.isError && /admin/i.test(textOf(r11)), "and so is one that differs only by an invisible character", textOf(r11).slice(0, 120));

  const s12 = path.join(tmp, "b12.json");
  const two = [{ text: "the first thing shows" }, { text: "the second thing shows" }];
  await client.callTool({ name: "render_board", arguments: { boardId: "short", title: "Short", stateFile: s12, actor: "a1", cards: [{ id: "S-1", title: "One", sections: sec, checks: two }] } });
  const c12 = await client.callTool({ name: "update_board", arguments: { stateFile: s12, actor: "a1", ops: [{ op: "claim", id: "S-1" }] } });
  check(!c12.isError && /YOUR WORK IN PROGRESS: S-1/.test(textOf(c12)), "a write reply lists the work in progress", textOf(c12));
  const no12 = await client.callTool({ name: "update_board", arguments: { stateFile: s12, actor: "a1", ops: [{ op: "move", id: "S-1", column: "review" }] } });
  check(no12.isError && /Nothing was applied/.test(textOf(no12)) && !/YOUR WORK IN PROGRESS/.test(textOf(no12)), "a refused write repeats none of it", textOf(no12));
  await client.callTool({ name: "update_board", arguments: { stateFile: s12, actor: "a1", ops: [{ op: "evidence", id: "S-1", check: "K1", text: "the first panel renders in the page test" }, { op: "evidence", id: "S-1", check: "K2", unproven: "no browser in this session" }] } });
  const read12 = textOf(await client.callTool({ name: "get_board_state", arguments: { stateFile: s12, actor: "a1", cards: ["S-1"] } }));
  check(/K1[^\n]*the first panel renders in the page test/.test(read12) && !/Changed[^\n]*checks:K/.test(read12) && !/Changed[^\n]*created/.test(read12) && /Changed[^\n]*column/.test(read12),
    "a ticket read prints each proof once, and keeps the other changes", read12);
  const full12 = textOf(await client.callTool({ name: "get_board_state", arguments: { stateFile: s12, actor: "a1" } }));
  const m12 = full12.match(/sinceVersion=(\d+), sinceCheck="([^"]+)"/);
  const same12 = textOf(await client.callTool({ name: "get_board_state", arguments: { stateFile: s12, actor: "a1", sinceVersion: Number(m12?.[1]), sinceCheck: m12?.[2] } }));
  check(/No changes since v\d+\./.test(same12) && same12.length < 400 && /Next read/.test(same12), "a read since an unchanged version is a few lines", same12);
} finally {
  await client.close().catch(() => undefined);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
