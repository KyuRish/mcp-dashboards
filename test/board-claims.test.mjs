// Claims as leases: declared hours, silence, run-out, release, handoff and rollback.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyOps, createBoard, summarizeBoard, expireClaims, claimEndsAt, saveBoard, loadBoard } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const HOUR = 3_600_000;
const sec = (p = "p") => ({ problem: p, solution: "s", alternatives: "a", value: "v" });
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const A = (actor) => ({ actor, actorKind: "ai" });
const H = (actor) => ({ actor, actorKind: "human", deviceKey: `k-${actor}-0123456789abcdef` });
const riya = H("riya");

let s = createBoard({ boardId: "c1", title: "C1" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "T-2", title: "two", sections: sec(), checks: PROVEN } }], riya);
let r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
let cl = s.cards["T-1"].claim;
check(r.ok && cl?.by === "agent-a" && cl.attempt === 1 && !cl.declared && Math.abs(Date.parse(cl.deadline) - Date.parse(cl.at) - 24 * HOUR) < 1000 && claimEndsAt(s, cl) - Date.parse(cl.heartbeat) === 5 * HOUR, "a claim without hours declares nothing: 5 h of silence end it, 24 h at most", cl);
r = applyOps(s, [{ op: "claim", id: "T-2", hours: 30 }], A("agent-b"));
check(!r.ok && /at most 24/.test(r.message), "a claim longer than the board allows is refused", r.message);
r = applyOps(s, [{ op: "claim", id: "T-2", hours: 2 }], A("agent-b"));
check(r.ok && s.cards["T-2"].claim.declared && Math.abs(Date.parse(s.cards["T-2"].claim.deadline) - Date.parse(s.cards["T-2"].claim.at) - 2 * HOUR) < 1000, "a declared 2 h claim ends 2 h after it began");
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
check(r.ok && s.cards["T-1"].claim.attempt === 1 && r.notes?.some((n) => /already hold it/.test(n)), "claiming a ticket you already hold is a no-op, not a new attempt", r);

s.cards["T-1"].claim.heartbeat = new Date(Date.now() - 4 * HOUR).toISOString();
applyOps(s, [{ op: "progress", id: "T-1", note: "halfway" }], A("agent-a"));
check(Date.now() - Date.parse(s.cards["T-1"].claim.heartbeat) < 5000, "a progress note renews the heartbeat");

s = createBoard({ boardId: "c3", title: "C3" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "checkout", priority: "medium", notes: "human notes", sections: sec("original problem"), checks: PROVEN } }, { op: "pick", id: "T-1" }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
applyOps(s, [
  { op: "upsert", card: { id: "T-1", notes: "agent notes, half done", priority: "high", sections: { solution: "agent's half-written solution" } } },
  { op: "upsert", card: { title: "sub by agent", parent: "T-1", sections: sec(), checks: PROVEN } },
  { op: "upsert", card: { title: "sub the human touched", parent: "T-1", sections: sec(), checks: PROVEN } },
], A("agent-a"));
const subs = Object.values(s.cards).filter((c) => c.parent === "T-1").map((c) => c.id);
applyOps(s, [{ op: "section", id: "T-1", key: "value", text: "riya's value, written during the claim" }, { op: "comment", id: subs[1], text: "keep this one" }], riya);
const v0 = s.version;
const hb = Date.parse(s.cards["T-1"].claim.heartbeat);
check(expireClaims(s, hb + 4.9 * HOUR).length === 0, "nothing expires before the silence limit");
const ids = expireClaims(s, hb + 6 * HOUR);
const t1 = s.cards["T-1"];
check(ids.join() === "T-1" && s.version === v0 + 1, "the claim ends after 5 h of silence, in one new version", { ids, v: s.version, v0 });
check(t1.column === "in_progress" && t1.owner === "agent-a" && t1.workers.length === 0 && !t1.claim, "the ticket stays in its column and keeps its owner, with nobody holding it", { col: t1.column, owner: t1.owner, workers: t1.workers });
check(t1.waiting?.queued?.by === "riya" && !t1.queued, "its delegation is kept in the wait marker, not put back on the queue", { q: t1.queued, w: t1.waiting });
check(t1.notes === "agent notes, half done" && t1.priority === "high" && t1.sections.solution.text === "agent's half-written solution", "the holder's edits stay: nothing is rolled back", { notes: t1.notes, prio: t1.priority, sol: t1.sections.solution.text });
check(t1.sections.value.text === "riya's value, written during the claim", "a field someone else changed during the claim keeps their change", t1.sections.value.text);
check(!!s.cards[subs[0]] && !!s.cards[subs[1]], "subtasks the holder created stay", { subs, left: Object.keys(s.cards) });
check(!(t1.changes ?? []).some((c) => c.by === "board" && c.field.startsWith("section:")), "the board changed no content", (t1.changes ?? []).filter((c) => c.by === "board"));
const act = s.activity.find((a) => a.op === "claim_expired");
check(act?.ts === new Date(hb + 5 * HOUR).toISOString() && /work kept/.test(act.detail), "the history row is stamped at the moment the claim ended, not when it was noticed", act);
check(t1.comments?.some((c) => c.kind === "board" && /nothing was rolled back/.test(c.text)), "a board comment says the claim ended and the work stayed");

const s3 = createBoard({ boardId: "c3b", title: "C3b" });
applyOps(s3, [{ op: "upsert", card: { id: "T-1", title: "long run", sections: sec(), checks: ["the export opens"] } }], riya);
applyOps(s3, [{ op: "claim", id: "T-1", hours: 10 }, { op: "evidence", id: "T-1", check: "K1", text: "export.test pass" }, { op: "recap", id: "T-1", ...PLAIN }], A("agent-a"));
const at3 = Date.parse(s3.cards["T-1"].claim.at);
check(expireClaims(s3, at3 + 9.9 * HOUR).length === 0 && s3.cards["T-1"].claim?.by === "agent-a", "nearly 10 h without a write: the declared claim still holds");
check(expireClaims(s3, at3 + 10.1 * HOUR).join() === "T-1" && s3.cards["T-1"].expired.at(-1).cause === "deadline", "it ends when its declared hours run out");
const t3 = s3.cards["T-1"];
check(t3.checks[0].evidence?.text === "export.test pass" && /^It does what was asked/.test(t3.recap?.found ?? "") && t3.column === "in_progress" && t3.owner === "agent-a", "kept in place, with its evidence and recap", { ev: t3.checks[0].evidence, recap: !!t3.recap, col: t3.column });

r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "done" }], A("agent-a"));
check(!r.ok && /proof of K1/.test(r.message) && !s.cards["T-1"].claim, "an unproven hand-in is refused without retaining the reclaim", r.message);
check(applyOps(s, [{ op: "comment", id: "T-1", text: "my session ran out" }], A("agent-a")).ok, "it can still comment");
const dg = summarizeBoard(s, undefined, true, "agent-a");
check(/YOUR CLAIM ENDED[\s\S]*T-1[^\n]*your work is still on it/.test(dg), "its digest says the claim ended and the work is still there", dg.split("\n").filter((l) => /CLAIM ENDED|T-1/.test(l)).slice(0, 3));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
check(r.ok && s.cards["T-1"].claim.attempt === 2 && s.cards["T-1"].expired.every((e) => e.cleared), "claiming again gives a new attempt and lifts the fence", s.cards["T-1"].expired);

s = createBoard({ boardId: "c5", title: "C5" });
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "two", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-2", hours: 1 }], A("agent-b"));
const at2 = Date.parse(s.cards["T-2"].claim.at);
s.cards["T-2"].claim.heartbeat = new Date(at2 + 1.4 * HOUR).toISOString();
expireClaims(s, at2 + 1.5 * HOUR);
check(s.cards["T-2"].expired?.[0]?.cause === "deadline" && /within the 1 h it declared/.test(s.cards["T-2"].expired[0].reason), "a claim past its declared time ends even with recent writes", s.cards["T-2"].expired);

applyOps(s, [{ op: "pick", id: "T-2" }], riya);
applyOps(s, [{ op: "claim", id: "T-2" }], A("agent-b"));
expireClaims(s, Date.now() + 6 * HOUR);
applyOps(s, [{ op: "claim", id: "T-2" }], A("agent-b"));
expireClaims(s, Date.now() + 12 * HOUR);
check(s.cards["T-2"].expired.length === 3 && !s.cards["T-2"].held && !s.cards["T-2"].flag && s.cards["T-2"].waiting?.to === "agent-b", "after three run-outs the ticket is not held or flagged, and still waits for its agent", { held: s.cards["T-2"].held, flag: s.cards["T-2"].flag, w: s.cards["T-2"].waiting });
check(!applyOps(s, [{ op: "claim", id: "T-2" }], A("agent-d")).ok, "another agent cannot take it on a timer");
applyOps(s, [{ op: "upsert", card: { id: "T-2", owner: "agent-d" } }], riya);
check(applyOps(s, [{ op: "claim", id: "T-2" }], A("agent-d")).ok, "once a person gives it to agent-d, agent-d can");

s = createBoard({ boardId: "c7", title: "C7" });
applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "three", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "T-4", title: "four", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-3" }, { op: "upsert", card: { id: "T-3", notes: "useful notes" } }], A("agent-d"));
r = applyOps(s, [{ op: "release", id: "T-3", note: "out of scope for me" }], A("agent-d"));
check(r.ok && s.cards["T-3"].column === "todo" && !s.cards["T-3"].owner && s.cards["T-3"].notes === "useful notes" && !s.cards["T-3"].claim, "release puts it back, unowned, with the edits kept", s.cards["T-3"]);
check(applyOps(s, [{ op: "claim", id: "T-3" }], A("agent-e")).ok, "another agent can take it at once");
applyOps(s, [{ op: "claim", id: "T-4" }], A("agent-f"));
r = applyOps(s, [{ op: "move", id: "T-4", column: "todo" }], A("agent-f"));
check(r.ok && !s.cards["T-4"].owner && /NEXT UP[^\n]*T-4/.test(summarizeBoard(s, undefined, true, "agent-g")), "moving your own ticket back to To Do frees it for NEXT UP", s.cards["T-4"].owner);

applyOps(s, [{ op: "upsert", card: { id: "T-3", notes: "agent-e rewrote the notes" } }], A("agent-e"));
r = applyOps(s, [{ op: "release", id: "T-3", rollback: true, note: "wrong direction" }], riya);
check(r.ok && s.cards["T-3"].notes === "useful notes" && s.activity.some((a) => a.op === "rollback" && a.actor === "riya"), "a human's rollback restores the ticket as the claim found it", s.cards["T-3"].notes);
check(!applyOps(s, [{ op: "upsert", card: { id: "T-3", notes: "x" } }], A("agent-e")).ok, "and the agent must read it again before writing");
r = applyOps(s, [{ op: "release", id: "T-3" }], A("agent-x"));
check(!r.ok, "an agent cannot release a claim that is not there or not its own", r.message);

applyOps(s, [{ op: "claim", id: "T-4", hours: 1 }], A("agent-g"));
r = applyOps(s, [{ op: "extend", id: "T-4", hours: 3 }], A("agent-g"));
check(!r.ok && /needs a note/.test(r.message), "extend needs a note", r.message);
r = applyOps(s, [{ op: "extend", id: "T-4", hours: 3, note: "tests are slow" }], A("agent-g"));
check(r.ok && Date.parse(s.cards["T-4"].claim.deadline) > Date.now() + 2.9 * HOUR, "extend moves the deadline", s.cards["T-4"].claim.deadline);
s.cards["T-4"].claim.at = new Date(Date.now() - 22 * HOUR).toISOString();
r = applyOps(s, [{ op: "extend", id: "T-4", hours: 3, note: "still slow" }], A("agent-g"));
check(!r.ok && /at most 24 h/.test(r.message), "but not past 24 h from the claim", r.message);

s = createBoard({ boardId: "c10", title: "C10" });
applyOps(s, [{ op: "upsert", card: { id: "T-5", title: "five", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "T-6", title: "six", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-5" }, { op: "recap", id: "T-5", ...PLAIN }, { op: "move", id: "T-5", column: "done" }], A("agent-h"));
check(s.cards["T-5"].column === "review" && !s.cards["T-5"].claim && expireClaims(s, Date.now() + 30 * HOUR).length === 0, "a hand-in ends the claim; nothing is rolled back later");
applyOps(s, [{ op: "claim", id: "T-6" }], A("agent-h"));
applyOps(s, [{ op: "upsert", card: { id: "T-6", owner: "riya", workers: ["riya"] } }], riya);
check(!s.cards["T-6"].claim, "a human reassigning the ticket ends the agent's claim", s.cards["T-6"].claim);

s = createBoard({ boardId: "c11", title: "C11" });
applyOps(s, [{ op: "upsert", card: { id: "T-7", title: "seven", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "T-8", title: "eight", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "comment", id: "T-7", text: "hi" }], A("agent-j"));
applyOps(s, [{ op: "claim", id: "T-7" }, { op: "handoff", id: "T-7", to: "agent-j", note: "yours" }], A("agent-i"));
check(s.cards["T-7"].claim?.by === "agent-j" && s.cards["T-7"].claim.attempt === 1, "handing over to another agent passes the claim", s.cards["T-7"].claim);
applyOps(s, [{ op: "claim", id: "T-8" }, { op: "handoff", id: "T-8", to: "riya", note: "please finish" }], A("agent-i"));
check(!s.cards["T-8"].claim, "handing over to a person ends the claim");

s = createBoard({ boardId: "c12", title: "C12" });
applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "nine", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "T-10", title: "ten", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-9" }, { op: "upsert", card: { id: "T-9", notes: "n" } }], A("agent-k"));
applyOps(s, [{ op: "claim", id: "T-10", hours: 1 }], A("agent-l"));
const copy = structuredClone(s), when = Date.now() + 7 * HOUR;
expireClaims(s, when);
await new Promise((res) => setTimeout(res, 25));   // a later reader: nothing may depend on the wall clock
expireClaims(copy, when);
const strip = (b) => JSON.stringify({ ...b, updatedAt: "" });
check(strip(s) === strip(copy), "two readers expiring the same board at the same moment get identical boards");
check(expireClaims(s, when + HOUR).length === 0, "and expiring again changes nothing");

check(!applyOps(s, [{ op: "comment", id: "T-9", text: "x" }], A("board")).ok, "nobody can act under the name board");

s = createBoard({ boardId: "c14", title: "C14" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", priority: "low", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "upsert", card: { id: "T-1", flag: "agent flag" } }], A("agent-a"));
applyOps(s, [{ op: "upsert", card: { id: "T-1", priority: "urgent", labels: ["ops"], flag: "riya's flag" } }], riya);
applyOps(s, [{ op: "upsert", card: { id: "T-1", flag: "agent flag again" } }], A("agent-a"));
for (let i = 0; i < 61; i++) applyOps(s, [{ op: "section", id: "T-1", key: "solution", text: `agent draft ${i}` }], A("agent-a"));
check((s.cards["T-1"].changes ?? []).length === 60 && !s.cards["T-1"].changes.some((c) => c.by === "riya"), "riya's changes have left the 60-entry history");
applyOps(s, [{ op: "release", id: "T-1", rollback: true, note: "start over" }], riya);
const c14 = s.cards["T-1"];
check(c14.priority === "urgent" && c14.labels?.includes("ops"), "her priority and label stay after the rollback", { prio: c14.priority, labels: c14.labels });
check(c14.flag === "riya's flag", "a field she set that the holder then overwrote goes back to her value, not the claim's", c14.flag);
check(c14.sections.solution.text === "s", "the holder's own edits go back to the claim's snapshot", c14.sections.solution.text);

const roundTrip = async (b, name) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "c-")), `${name}.json`); await saveBoard(f, b); return loadBoard(f); };
const heldBefore = (b) => {
  const at = new Date(Date.now() - HOUR).toISOString();
  b.cards["T-2"].expired = [{ by: "agent-a", attempt: 1, at, reason: "no write from agent-a for 5 h", cause: "silence" }, { by: "agent-b", attempt: 2, at, reason: "no write from agent-b for 5 h", cause: "silence" }];
  b.cards["T-2"].attempts = 2;
  b.cards["T-2"].held = { at, reason: "2 agent claims ran out on it (agent-a, agent-b)" };
  b.cards["T-2"].flag = "2 agent claims ran out (agent-a, agent-b); a human should look before an agent takes it again";
};
s = createBoard({ boardId: "c15", title: "C15" });
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "two", sections: sec(), checks: PROVEN } }], riya);
heldBefore(s);
s = await roundTrip(s, "c15");
const t15 = s.cards["T-2"];
check(!t15.held && !t15.flag && t15.resume?.from === "agent-b", "an old board's held ticket loads free, without its automatic flag, continuing the last holder's work", { held: t15.held, flag: t15.flag, resume: t15.resume });
check(!/HELD FOR A HUMAN/.test(summarizeBoard(s, undefined, true, "agent-c")) && /NEXT UP[^\n]*T-2[^\n]*continues agent-b's work/.test(summarizeBoard(s, undefined, true, "agent-c")), "no agent is told it waits for a human; NEXT UP offers it as agent-b's work to continue", summarizeBoard(s, undefined, true, "agent-c"));
r = applyOps(s, [{ op: "claim", id: "T-2" }], A("agent-c"));
check(r.ok && (r.notes ?? []).some((n) => /continue agent-b's work/.test(n)), "another agent can take it, and is told whose work it continues", r);

s = createBoard({ boardId: "c16", title: "C16" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec(), checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
expireClaims(s, Date.now() + 6 * HOUR);
r = applyOps(s, [{ op: "upsert", card: { title: "late subtask", parent: "T-1", sections: sec(), checks: PROVEN } }], A("agent-a"));
check(!r.ok && /Your claim on T-1/.test(r.message) && !Object.values(s.cards).some((c) => c.parent === "T-1"), "a subtask filed under it by the fenced holder is refused", r.message);
check(applyOps(s, [{ op: "upsert", card: { title: "sub by another agent", parent: "T-1", sections: sec(), checks: PROVEN } }], A("agent-b")).ok, "another agent can still file one");

s = createBoard({ boardId: "c17", title: "C17" });
applyOps(s, [{ op: "upsert_story", story: { id: "STORY-9", title: "story" } }, { op: "upsert", card: { id: "P-1", title: "parent", sections: sec(), checks: PROVEN } }, { op: "upsert", card: { id: "X-1", title: "blocker", sections: sec(), checks: PROVEN } },
  { op: "upsert", card: { id: "T-1", title: "child", parent: "P-1", blockedBy: ["X-1"], story: "STORY-9", sections: sec(), checks: PROVEN } }, { op: "move", id: "X-1", column: "done" }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "upsert", card: { id: "T-1", notes: "agent notes" } }], A("agent-a"));
applyOps(s, [{ op: "remove", id: "P-1" }, { op: "remove", id: "X-1" }, { op: "remove_story", id: "STORY-9" }], riya);
applyOps(s, [{ op: "release", id: "T-1", rollback: true }], riya);
const t17 = s.cards["T-1"];
check(!t17.parent && !(t17.blockedBy ?? []).length && !t17.story && !t17.notes, "the rollback does not restore links to deleted tickets or stories", { parent: t17.parent, blockedBy: t17.blockedBy, story: t17.story });
check(!/rolled back[^;.]*(parent|story|blockedBy)/i.test(t17.comments.at(-1).text), "and its comment does not claim to have rolled them back", t17.comments.at(-1).text);

s = createBoard({ boardId: "c18", title: "C18" });
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "two", sections: sec(), checks: PROVEN } }], riya);
heldBefore(s);
s.cards["T-2"].flag = "waiting for the vendor";
s = await roundTrip(s, "c18");
check(!s.cards["T-2"].held && s.cards["T-2"].flag === "waiting for the vendor", "a person's own flag survives the load", s.cards["T-2"]);
s = createBoard({ boardId: "c18b", title: "C18b" });
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "two", sections: sec(), checks: PROVEN } }], riya);
heldBefore(s);
delete s.cards["T-2"].held;
s = await roundTrip(s, "c18b");
check(!s.cards["T-2"].flag && s.cards["T-2"].resume?.from === "agent-b" && /NEXT UP[^\n]*T-2/.test(summarizeBoard(s, undefined, true, "agent-c")), "an automatic flag left without its hold goes too, and the ticket is offered again", s.cards["T-2"]);

const evBoard = () => {
  const b = createBoard({ boardId: "c19", title: "C19" });
  applyOps(b, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec(), checks: ["the export opens", "the totals match"] } }], riya);
  applyOps(b, [{ op: "claim", id: "T-1" }, { op: "evidence", id: "T-1", check: "K1", text: "agent: export.test pass" }], A("agent-a"));
  applyOps(b, [{ op: "evidence", id: "T-1", check: "K2", text: "riya checked the totals by hand" }], riya);
  return b;
};
s = evBoard();
expireClaims(s, Date.now() + 6 * HOUR);
let ch19 = s.cards["T-1"].checks;
check(ch19[0].evidence?.text === "agent: export.test pass" && ch19[1].evidence?.text === "riya checked the totals by hand", "a run-out keeps the agent's evidence and riya's", ch19);
s = evBoard();
applyOps(s, [{ op: "release", id: "T-1", rollback: true }], riya);
ch19 = s.cards["T-1"].checks;
check(!ch19[0].evidence && ch19[1].evidence?.text === "riya checked the totals by hand" && ch19.map((k) => k.id).join() === "K1,K2", "the rollback removes the agent's evidence and keeps riya's", ch19);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
