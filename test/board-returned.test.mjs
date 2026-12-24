// Work sent back by a reviewer, a person or the screen checker waits for pickup with no claim held.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyOps, createBoard, summarizeBoard, expireClaims, boardHealth, unseenFor, ingestProofImages, saveBoard, loadBoard } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }, { text: "the plate shows the answer", picture: true }];
let recapNo = 0;
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const BACK = { op: "review", id: "T-1", verdict: "changes", summary: "The legend is missing.", note: "add the legend to the chart" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-returned-test-"));
const boardFile = path.join(tmp, "b", "board-state.json");
fs.mkdirSync(path.dirname(boardFile), { recursive: true });
let shotNo = 0;
const shot = () => { const p = path.join(tmp, `shot-${++shotNo}.png`); fs.writeFileSync(p, Buffer.concat([PNG, Buffer.from(`picture ${shotNo}`)])); return p; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function handedIn(boardId, extra = {}, card = {}) {
  const s = createBoard({ boardId, title: boardId, policy: { aiAutoPick: true, ...extra } });
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Draw the chart", sections: sec, checks: PROVEN, ...card } }], riya);
  if (card.owner) applyOps(s, [{ op: "pick", id: "T-1" }], riya);
  applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
  applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "test run by the helper: pass" }, { op: "evidence", id: "T-1", check: "K2", text: "plate reads the answer" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("helper"));
  return s;
}
const waits = (s, label) => {
  const c = s.cards["T-1"];
  check(c.column === "in_progress" && c.owner === "helper" && !c.claim && c.workers.length === 0, `${label}: back in the work column, the owner kept, no claim and no worker`, { col: c.column, owner: c.owner, claim: c.claim, workers: c.workers });
  check(c.waiting?.kind === "returned" && c.waiting.to === "helper", `${label}: it carries a return marker naming who picks it up`, c.waiting);
  const left = expireClaims(s, Date.now() + 200 * HOUR);
  check(!left.length && s.cards["T-1"].column === "in_progress" && s.cards["T-1"].owner === "helper", `${label}: time passing does not free or lapse it`, left);
  const h = boardHealth(s);
  check(h.waiting?.includes("T-1") && h.active === 0 && h.byColumn.in_progress === 1, `${label}: counted as waiting, not as an active worker, still in its column`, { waiting: h.waiting, active: h.active, col: h.byColumn });
  const dg = summarizeBoard(s, undefined, true, "helper");
  check(!/YOUR WORK IN PROGRESS:[\s\S]*T-1/.test(dg) && /WAITING FOR YOUR PICKUP[\s\S]*T-1/.test(dg), `${label}: the agent's digest lists it as waiting for pickup, not as work in progress`, dg);
};

let s = handedIn("r1");
check(!s.cards["T-1"].claim, "a hand-in ends the claim");
let r = applyOps(s, [BACK], A("reviewer"));
check(r.ok, "an AI review sends it back", r.message);
waits(s, "AI review");
check(unseenFor(s, "helper").some((k) => k.startsWith("back:T-1:")), "the return is a new message for the agent, so its watcher wakes it", unseenFor(s, "helper"));

s = handedIn("r2");
applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "fine" }], A("reviewer"));
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", note: "the colours are wrong" }], riya);
check(r.ok, "a person sends it back", r.message);
waits(s, "human review");

s = handedIn("r3");
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "", reason: "the run shows a different chart" }], riya);
check(r.ok, "a person rejects a proof", r.message);
waits(s, "rejected proof");

s = handedIn("r4");
applyOps(s, [{ op: "set_policy", policy: { screenCheckers: ["eye"] } }], riya);
await pause(20);
const lookOp = (await ingestProofImages(boardFile, [{ op: "evidence", id: "T-1", check: "K2", look: "differs", text: "the plate still reads the old answer", images: [shot()] }]))[0];
r = applyOps(s, [lookOp], A("eye"));
check(r.ok, "the screen checker says the screen differs", r.message);
waits(s, "screen differs");

s = handedIn("r5");
applyOps(s, [BACK], A("reviewer"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
let c = s.cards["T-1"];
check(r.ok && c.claim?.by === "helper" && c.claim.attempt === 2 && !c.waiting && c.workers.includes("helper"), "the agent claims the returned work: a new attempt, the marker consumed", { r: r.message, claim: c.claim, waiting: c.waiting });

s = handedIn("r6", { aiAutoPick: false }, { owner: "riya" });
check(s.cards["T-1"].owner === "riya", "a person's queued ticket stays hers when the agent hands in", s.cards["T-1"].owner);
applyOps(s, [BACK], A("reviewer"));
c = s.cards["T-1"];
check(c.owner === "riya" && !c.claim && c.waiting?.to === "helper" && !c.queued, "person-owned returned work is waiting for the agent that did it; nobody queued it again", { owner: c.owner, waiting: c.waiting, queued: c.queued });
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("other"));
check(!r.ok, "another agent still cannot take her ticket", r.message);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
check(r.ok && s.cards["T-1"].claim?.by === "helper" && s.cards["T-1"].owner === "riya", "the agent that did it claims it again on a board that does not auto-pick, and she stays the owner", r.message);

s = handedIn("r7");
applyOps(s, [BACK], A("reviewer"));
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "Blocker", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-1", blockedBy: ["T-2"] } }], riya);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
check(!r.ok && /blocked by T-2/.test(r.message), "a blocker added after the return stops the pickup", r.message);
applyOps(s, [{ op: "upsert", card: { id: "T-1", blockedBy: [] } }, { op: "set_policy", policy: { aiNeedsApproval: true } }], riya);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
check(!r.ok && /not approved/.test(r.message), "so does approval that is not (or no longer) given", r.message);
applyOps(s, [{ op: "set_policy", policy: { aiNeedsApproval: false } }, { op: "upsert", card: { id: "T-3", title: "Other work", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-3" }], A("helper"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
check(!r.ok && /already holds T-3/.test(r.message), "and so does another live claim of the same agent", r.message);

s = handedIn("r8");
applyOps(s, [BACK], A("reviewer"));
r = applyOps(s, [{ op: "progress", id: "T-1", note: "adding the legend" }], A("helper"));
check(r.ok && s.cards["T-1"].claim?.by === "helper" && s.cards["T-1"].progress?.note === "adding the legend" && !s.cards["T-1"].waiting, "a progress note takes back returned work", r);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", notes: "working on it" } }], A("helper"));
check(r.ok && s.cards["T-1"].notes === "working on it", "the holder can edit its returned work", r);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], A("helper"));
check(!r.ok && s.cards["T-1"].column === "in_progress", "nor does handing it in again", r.message);
check(applyOps(s, [{ op: "comment", id: "T-1", text: "on my way" }], A("helper")).ok, "a comment stays open");

s = handedIn("r9");
applyOps(s, [BACK], A("reviewer"));
r = applyOps(s, [{ op: "handoff", id: "T-1", to: "architect", note: "yours now" }], A("helper"));
c = s.cards["T-1"];
check(r.ok && c.owner === "architect" && !c.claim && !c.workers.length && c.waiting?.to === "architect", "the agent hands waiting work on without reclaiming it first, and nobody is said to be working", { r: r.message, owner: c.owner, claim: c.claim, workers: c.workers, waiting: c.waiting });
check(!applyOps(s, [{ op: "claim", id: "T-1" }], A("helper")).ok && applyOps(s, [{ op: "claim", id: "T-1" }], A("architect")).ok, "then only the new holder can claim it");

s = handedIn("r10", { aiAutoPick: false }, { owner: "riya" });
applyOps(s, [BACK], A("reviewer"));
r = applyOps(s, [{ op: "handoff", id: "T-1", to: "architect" }], A("helper"));
c = s.cards["T-1"];
check(r.ok && c.owner === "riya" && !c.claim && !c.workers.length && c.waiting?.to === "architect", "on her ticket the handoff moves the pickup to the other agent and she stays the owner", { r: r.message, owner: c.owner, waiting: c.waiting });
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("architect"));
check(r.ok, "the other agent then claims it", r.message);

s = handedIn("r11");
applyOps(s, [BACK], A("reviewer"));
applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "architect" } }], riya);
check(!applyOps(s, [{ op: "claim", id: "T-1" }], A("helper")).ok && applyOps(s, [{ op: "claim", id: "T-1" }], A("architect")).ok, "a person reassigning waiting work moves the pickup to the new owner");

const BACK_AT = (st) => st.cards["T-1"].reviews.at(-1).at;
const roundTrip = async (b, name) => { const f = path.join(tmp, `${name}.json`); await saveBoard(f, b); return loadBoard(f); };
s = handedIn("r12");
applyOps(s, [BACK], A("reviewer"));
delete s.cards["T-1"].waiting;
let live = await roundTrip(s, "legacy-claimfree");
check(!live.cards["T-1"].claim && live.cards["T-1"].waiting?.kind === "returned" && live.cards["T-1"].waiting.to === "helper" && live.cards["T-1"].column === "in_progress", "a stored return without a claim loads as waiting, with no claim made up", live.cards["T-1"]);

s = handedIn("r13");
applyOps(s, [BACK], A("reviewer"));
const at = BACK_AT(s);
delete s.cards["T-1"].waiting;
s.cards["T-1"].attempts = 2;
s.cards["T-1"].claim = { by: "helper", attempt: 2, at, v: s.version, deadline: new Date(Date.parse(at) + 24 * HOUR).toISOString(), heartbeat: at, from: { column: "in_progress" }, snap: { title: "Draw the chart", sections: s.cards["T-1"].sections } };
live = await roundTrip(s, "legacy-auto");
check(live.cards["T-1"].claim?.by === "helper" && live.cards["T-1"].claim.origin === "unrecorded" && !live.cards["T-1"].waiting, "a timestamp tie without recorded claim provenance preserves the claim and discloses uncertainty", live.cards["T-1"]);

s = handedIn("r14");
applyOps(s, [BACK], A("reviewer"));
await pause(20);
delete s.cards["T-1"].waiting;
applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
delete s.cards["T-1"].waiting;
live = await roundTrip(s, "legacy-real");
check(live.cards["T-1"].claim?.by === "helper" && !live.cards["T-1"].waiting, "a claim the agent made itself is kept", live.cards["T-1"]);

s = handedIn("r15");
applyOps(s, [BACK], A("reviewer"));
const at2 = BACK_AT(s);
delete s.cards["T-1"].waiting;
const beat = new Date(Date.parse(at2) + HOUR).toISOString();
s.cards["T-1"].attempts = 2;
s.cards["T-1"].claim = { by: "helper", attempt: 2, at: at2, v: s.version, deadline: new Date(Date.parse(at2) + 24 * HOUR).toISOString(), heartbeat: beat, from: { column: "in_progress" }, snap: { title: "Draw the chart", sections: s.cards["T-1"].sections } };
s.cards["T-1"].comments = [...(s.cards["T-1"].comments ?? []), { id: "C1", by: "helper", kind: "ai", text: "reading the note", at: beat, v: s.version }];
live = await roundTrip(s, "legacy-acknowledged");
check(live.cards["T-1"].claim?.by === "helper" && !live.cards["T-1"].waiting, "a lease the agent wrote under since is kept, not guessed to be automatic", live.cards["T-1"]);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
