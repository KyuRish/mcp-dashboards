// A board with two done columns (Approved, Live): only a person's approval puts a ticket into done.
import { applyOps, createBoard } from "../dist/board/board-store.js";
import { boardHelp } from "../dist/board/board-help.js";

let recapNo = 0;
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const H = (actor) => ({ actor, actorKind: "human", deviceKey: `k-${actor}-0123456789abcdef` });
const A = (actor) => ({ actor, actorKind: "ai" });

const s = createBoard({
  boardId: "live", title: "Live",
  columns: [
    { id: "todo", label: "To Do", kind: "unstarted" },
    { id: "building", label: "Building", kind: "started" },
    { id: "checking", label: "Checking, then your OK", kind: "started", review: "human" },
    { id: "approved", label: "Approved", kind: "done" },
    { id: "live", label: "Live", kind: "done" },
    { id: "dropped", label: "Dropped", kind: "canceled" },
  ],
});
applyOps(s, [{ op: "set_policy", policy: { aiPeerReview: false } }], H("owner"));
applyOps(s, [{ op: "upsert", card: { id: "L-1", title: "the feature", sections: sec, checks: PROVEN } }], A("builder"));
applyOps(s, [{ op: "claim", id: "L-1" }, { op: "recap", id: "L-1", ...PLAIN }, { op: "move", id: "L-1", column: "approved" }], A("builder"));
check(s.cards["L-1"].column === "checking", "an agent's hand-in into Approved goes to the check column", s.cards["L-1"].column);

let r = applyOps(s, [{ op: "move", id: "L-1", column: "live" }], A("pm"));
check(!r.ok && /for a person's approval/.test(r.message) && s.cards["L-1"].column === "checking" && !s.cards["L-1"].completedAt, "an agent cannot put unapproved work live", { column: s.cards["L-1"].column, message: r.message });
check(s.cards["L-1"].handedIn?.by === "builder" && !(s.cards["L-1"].contributors ?? []).includes("pm"), "trying it does not make that agent the author of the hand-in", { handedIn: s.cards["L-1"].handedIn, contributors: s.cards["L-1"].contributors });

r = applyOps(s, [{ op: "move", id: "L-1", column: "approved" }], H("owner"));
const approvedAt = s.cards["L-1"].completedAt;
const reviews = (s.cards["L-1"].reviews ?? []).length;
check(r.ok && s.cards["L-1"].column === "approved" && approvedAt, "the person approves it into Approved", r);

r = applyOps(s, [{ op: "move", id: "L-1", column: "live" }, { op: "comment", id: "L-1", text: "Went live: the new reply is on for everyone." }], A("pm"));
const live = s.cards["L-1"];
check(r.ok && live.column === "live" && live.movedBy === "pm", "an agent that did not build it moves the approved ticket to Live", r);
check(live.completedAt === approvedAt, "the approval time stays when it goes live", { approvedAt, completedAt: live.completedAt });
check((live.reviews ?? []).length === reviews && !live.handedIn && !(live.contributors ?? []).includes("pm"), "going live adds no approval, no hand-in and no contributor", { reviews: live.reviews, contributors: live.contributors });
check((live.changes ?? []).some((c) => c.field === "column" && c.from === "Approved" && c.to === "Live" && c.by === "pm"), "the ticket's history says who put it live", live.changes?.slice(-3));
check(s.activity.some((a) => a.op === "move" && a.id === "L-1" && a.from === "approved" && a.to === "live" && a.actor === "pm"), "the activity log has the move to Live");

r = applyOps(s, [{ op: "move", id: "L-1", column: "approved" }], H("owner"));
check(r.ok && s.cards["L-1"].column === "approved" && s.cards["L-1"].completedAt === approvedAt && (s.cards["L-1"].reviews ?? []).length === reviews, "a person moves it back to Approved without a second approval", s.cards["L-1"].reviews);
r = applyOps(s, [{ op: "move", id: "L-1", column: "live" }], H("owner"));
check(r.ok && s.cards["L-1"].column === "live", "a person can put it live too", r);

r = applyOps(s, [{ op: "move", id: "L-1", column: "dropped" }], A("pm"));
check(!r.ok && /Only a person drops/.test(r.message), "an agent still cannot drop a live ticket", r.message);
r = applyOps(s, [{ op: "move", id: "L-1", column: "building" }], A("pm"));
check(r.ok ? s.cards["L-1"].completedAt === undefined : s.cards["L-1"].column === "live", "moving out of done still reopens it, or is refused", { ok: r.ok, message: r.message, column: s.cards["L-1"].column });

applyOps(s, [{ op: "upsert", card: { id: "L-2", title: "private", sections: sec, checks: PROVEN, column: "approved" } }, { op: "hide_from_ai", id: "L-2", hidden: true }], H("owner"));
r = applyOps(s, [{ op: "move", id: "L-2", column: "live" }], A("pm"));
check(!r.ok && s.cards["L-2"].column === "approved", "a hidden ticket cannot be put live by an agent", r.message);

const g = createBoard({ boardId: "gated", title: "Gated", columns: [
  { id: "todo", label: "To Do", kind: "unstarted" }, { id: "doing", label: "Doing", kind: "started" },
  { id: "approved", label: "Approved", kind: "done" }, { id: "live", label: "Live", kind: "done" },
] });
applyOps(g, [{ op: "set_policy", policy: { aiNeedsApproval: true } }, { op: "upsert", card: { id: "G-1", title: "gated", sections: sec, checks: PROVEN, column: "approved" } }], H("owner"));
r = applyOps(g, [{ op: "move", id: "G-1", column: "live" }], A("pm"));
check(!r.ok && /not approved for AI work/.test(r.message), "on a board that gates AI work, the gate still applies", r.message);

const help = boardHelp("rules");
check(/Approved, then Live/.test(help) && /stays completed/.test(help), "the rules tell agents about later done columns");
check(/view=readonly/.test(boardHelp("reads")) && /filter=you/.test(boardHelp("reads")), "the reads help gives the filtered and read-only link");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
