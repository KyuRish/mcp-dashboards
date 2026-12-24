// Work an AI review sent back waits for its agent with no claim; also list values in History.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../dist/board/board-store.js";

const { applyOps, createBoard, summarizeBoard, expireClaims, saveBoard, loadBoardLive } = store;

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const BACK = { op: "review", id: "T-1", verdict: "changes", summary: "The legend is missing.", note: "add the legend to the chart" };

function handedIn(boardId) {
  const s = createBoard({ boardId, title: boardId, policy: { aiAutoPick: true } });
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Draw the chart", sections: sec, checks: PROVEN } }], riya);
  const check1 = s.cards["T-1"].checks[0].id;
  applyOps(s, [{ op: "claim", id: "T-1" }, { op: "evidence", id: "T-1", check: check1, text: "test run by the helper: pass" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("helper"));
  return s;
}

let s = handedIn("sb1");
check(!s.cards["T-1"].claim, "a hand-in ends the claim (as before)");
let r = applyOps(s, [BACK], A("reviewer"));
const c = s.cards["T-1"];
check(r.ok && c.column === "in_progress" && c.owner === "helper" && !c.claim && c.waiting?.kind === "returned" && c.waiting.to === "helper", "the send-back leaves the work waiting for its agent, with no claim", { claim: c.claim, waiting: c.waiting });
let dg = summarizeBoard(s, undefined, true, "helper");
check(/WAITING FOR YOUR PICKUP[\s\S]*T-1[^\n]*reviewer sent it back/.test(dg) && !/your claim ends/.test(dg), "the agent's digest shows the send-back as waiting, not as a running claim", dg);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("architect"));
check(!r.ok, "another agent cannot take it", r.message);

const silence = s.policy.claimSilenceHours;
const ended = expireClaims(s, Date.now() + (silence + 0.5) * HOUR);
check(!ended.length && c.column === "in_progress" && c.owner === "helper" && !c.claim, "after any silence the ticket stays where it is, still owned", { column: c.column, owner: c.owner });
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "architect" } }], riya);
check(r.ok && s.cards["T-1"].owner === "architect" && !s.cards["T-1"].claim && s.cards["T-1"].waiting?.to === "architect", "a person reassigns it in one action, and nothing starts", s.cards["T-1"]);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("architect"));
check(r.ok && s.cards["T-1"].claim?.by === "architect" && (r.notes ?? []).some((n) => /sent it back/.test(n)), "the new agent claims it and is told what was asked", { r, claim: s.cards["T-1"].claim });

s = handedIn("sb2");
applyOps(s, [BACK], A("reviewer"));
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "adding the legend" }], A("helper"));
check(!expireClaims(s, Date.now() + (silence - 0.5) * HOUR).length && s.cards["T-1"].owner === "helper", "an agent that writes on its sent-back work keeps it");

s = handedIn("sb3");
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "fine" }], A("reviewer"));
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", note: "the colours are wrong" }], riya);
check(r.ok && !s.cards["T-1"].claim && s.cards["T-1"].waiting?.to === "helper" && s.cards["T-1"].column === "in_progress", "a person's send-back leaves it waiting for the agent", s.cards["T-1"].waiting);
s = handedIn("sb4");
const check1 = s.cards["T-1"].checks[0].id;
r = applyOps(s, [{ op: "evidence", id: "T-1", check: check1, text: "", reason: "the run shows a different chart" }], riya);
check(r.ok && !s.cards["T-1"].claim && s.cards["T-1"].waiting?.to === "helper" && s.cards["T-1"].column === "in_progress", "a rejected proof sends it back to wait for pickup", s.cards["T-1"].waiting);

s = createBoard({ boardId: "sb5", title: "sb5" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "My own work", owner: "riya", sections: sec, checks: PROVEN } }, { op: "move", id: "T-1", column: "review" }], riya);
applyOps(s, [BACK], A("reviewer"));
check(s.cards["T-1"].owner === "riya" && !s.cards["T-1"].claim && !s.cards["T-1"].waiting, "a person's own work gets no claim and no agent to pick it up", s.cards["T-1"]);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-sendback-test-"));
const file = path.join(tmp, "board-state.json");
s = handedIn("sb6");
applyOps(s, [BACK], A("reviewer"));
delete s.cards["T-1"].waiting;
await saveBoard(file, s);
let live = await loadBoardLive(file);
check(live.cards["T-1"].column === "in_progress" && live.cards["T-1"].owner === "helper" && !live.cards["T-1"].claim && live.cards["T-1"].waiting?.to === "helper", "a stored send-back without a claim loads as waiting; no claim is made up and nothing frees it", live.cards["T-1"]);
const saved = JSON.parse(fs.readFileSync(file, "utf-8"));
check(saved.cards["T-1"].column === "in_progress", "and it is not moved");
fs.rmSync(tmp, { recursive: true, force: true });

s = createBoard({ boardId: "sb8", title: "sb8" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "One", sections: sec, checks: [{ text: "the page loads" }] } }], riya);
applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ text: "the page loads" }, { text: "the legend shows" }] } }], riya);
const ch = (s.cards["T-1"].changes ?? []).filter((x) => x.field === "checks").at(-1);
check(ch && !/object Object/.test(`${ch.from} ${ch.to}`) && /"the legend shows"/.test(ch.to ?? ""), "a change to the checks is recorded with their ids and texts", ch);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
