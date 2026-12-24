// Dropping a ticket: an agent asks, a person drops or keeps it, a dropped ticket can come back.
import { applyOps, createBoard, summarizeBoard, updateBoardMeta, describeActivity } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const H = (actor) => ({ actor, actorKind: "human", deviceKey: `browser-main-of-${actor}-0123456789` });
const AI = (actor) => ({ actor });
const last = (s) => s.activity[s.activity.length - 1];

const s = createBoard({ boardId: "d", title: "D" });
applyOps(s, [{ op: "join" }], H("riya"));
for (const [id, extra] of [["D-1", {}], ["D-2", {}], ["D-3", { blockedBy: ["D-1"] }], ["D-4", {}], ["D-5", {}]]) {
  applyOps(s, [{ op: "upsert", card: { id, title: `ticket ${id}`, sections: sec, ...extra } }], H("riya"));
}

let r = applyOps(s, [{ op: "drop", id: "D-1" }], AI("agent-a"));
check(!r.ok && /Say why D-1 goes/.test(r.message), "a drop with no reason and no replacement is refused", r);
r = applyOps(s, [{ op: "claim", id: "D-1" }], AI("agent-a"));
check(r.ok && s.cards["D-1"].claim?.by === "agent-a", "agent-a claims D-1", r);
r = applyOps(s, [{ op: "drop", id: "D-1", reason: "not needed" }], AI("agent-b"));
check(!r.ok && /being worked on by agent-a/.test(r.message), "another agent cannot ask to drop a ticket someone works on", r);
r = applyOps(s, [{ op: "drop", id: "D-1", supersededBy: "D-2", reason: "same work" }], AI("agent-a"));
const d1 = s.cards["D-1"];
check(r.ok && d1.decision?.ask === "Drop this ticket? D-2 replaces it. Why: same work" && d1.dropAsk?.supersededBy === "D-2", "an agent's drop becomes a question for a person", { r, d: d1.decision, a: d1.dropAsk });
check(d1.column === "todo" && !d1.claim && d1.expired?.at(-1)?.cause === "decision", "the asking agent's claim ends and the ticket stays where it was", { col: d1.column, claim: d1.claim, exp: d1.expired });
check(r.notes?.some((n) => /a person decides whether to drop it; nobody starts it meanwhile/.test(n)), "the agent is told a person decides", r.notes);
const asked = s.activity.findLast((a) => a.op === "drop_ask");
check(asked && describeActivity(asked) === "asked a person to drop D-1 (superseded by D-2: same work)", "the activity reads as a question", asked);
r = applyOps(s, [{ op: "claim", id: "D-1" }], AI("agent-b"));
check(!r.ok && /waits for a person's decision/.test(r.message), "nobody claims a ticket waiting on a drop question", r);
const v = s.version;
r = applyOps(s, [{ op: "drop", id: "D-1", supersededBy: "D-2", reason: "same work" }], AI("agent-a"));
check(r.ok && s.version === v, "asking the same drop again changes nothing", { r, v, now: s.version });

r = applyOps(s, [{ op: "restore", id: "D-1" }], H("riya"));
check(r.ok && !s.cards["D-1"].dropAsk && !s.cards["D-1"].decision && last(s).op === "drop_kept", "a person can keep a ticket an agent asked to drop", { r, c: s.cards["D-1"] });
r = applyOps(s, [{ op: "restore", id: "D-4" }], H("riya"));
check(!r.ok && /D-4 is not dropped/.test(r.message), "restore on a live ticket nobody asked about is refused", r);
r = applyOps(s, [{ op: "restore", id: "D-1" }], AI("agent-a"));
check(!r.ok && /rights/.test(r.message), "an agent cannot bring a ticket back", r);

check(!s.columns.some((c) => c.kind === "canceled"), "the default board has no canceled column");
r = applyOps(s, [{ op: "drop", id: "D-1", supersededBy: "D-1" }], H("riya"));
check(!r.ok && /cannot replace itself/.test(r.message), "a ticket cannot replace itself", r);
r = applyOps(s, [{ op: "drop", id: "D-1", supersededBy: "D-9" }], H("riya"));
check(!r.ok && /No card "D-9"/.test(r.message), "the replacement must exist", r);
r = applyOps(s, [{ op: "drop", id: "D-1", supersededBy: "D-2", reason: "same work" }], H("riya"));
const col = s.columns.find((c) => c.kind === "canceled");
check(r.ok && col?.id === "dropped" && col.label === "Dropped" && s.cards["D-1"].column === "dropped", "a person's drop moves it to a Dropped column the board adds", { r, cols: s.columns });
check(JSON.stringify(s.cards["D-1"].dropped && { ...s.cards["D-1"].dropped, at: 0 }) === JSON.stringify({ by: "riya", at: 0, from: "todo", reason: "same work", supersededBy: "D-2" }), "the ticket remembers who, where from, why and what replaces it", s.cards["D-1"].dropped);
check(JSON.stringify(s.cards["D-3"].blockedBy) === JSON.stringify(["D-2"]) && r.notes?.some((n) => n === "D-3 now waits for D-2 instead of D-1"), "a ticket blocked by the dropped one now waits for its replacement", { b: s.cards["D-3"].blockedBy, n: r.notes });
check(last(s).op === "drop" && describeActivity(last(s)) === "dropped D-1 (superseded by D-2: same work)", "the activity names the replacement", last(s));
r = applyOps(s, [{ op: "drop", id: "D-1", reason: "again" }], H("riya"));
check(!r.ok && /already dropped; a person brings it back with op restore/.test(r.message), "a dropped ticket cannot be dropped again", r);
r = applyOps(s, [{ op: "drop", id: "D-4", supersededBy: "D-1" }], H("riya"));
check(!r.ok && /D-1 is dropped too/.test(r.message), "a dropped ticket cannot be the replacement", r);
r = applyOps(s, [{ op: "claim", id: "D-1" }], AI("agent-b"));
check(!r.ok && /D-1 is already dropped/.test(r.message), "an agent cannot claim a dropped ticket", r);
r = applyOps(s, [{ op: "move", id: "D-4", column: "dropped" }], AI("agent-b"));
check(!r.ok && /Only a person drops a ticket; ask them with op drop \{id: "D-4", reason\}/.test(r.message), "an agent moving a ticket into Dropped is told to ask", r);
r = applyOps(s, [{ op: "pick", id: "D-1" }], H("riya"));
check(!r.ok && /D-1 was dropped; bring it back first/.test(r.message), "a dropped ticket cannot be queued for the AI", r);

r = applyOps(s, [{ op: "claim", id: "D-5" }], AI("agent-b"));
check(r.ok, "agent-b claims D-5", r);
r = applyOps(s, [{ op: "drop", id: "D-5", reason: "the customer withdrew it" }], H("riya"));
const d5 = s.cards["D-5"];
check(r.ok && !d5.claim && d5.dropped?.from === "in_progress" && d5.expired?.at(-1)?.cause === "dropped" && d5.workers.length === 0, "a person's drop ends the agent's claim", { r, d5 });
const digest = summarizeBoard(s, undefined, true, "agent-b");
check(/D-5 "ticket D-5" at .*riya dropped it; it was dropped, leave it\./.test(digest), "the agent's digest says the ticket was dropped, not to claim it again", digest.split("\n").filter((l) => /D-5/.test(l)));
r = applyOps(s, [{ op: "progress", id: "D-5", note: "still going" }], AI("agent-b"));
check(!r.ok, "the agent cannot write on it after the drop", r);

r = applyOps(s, [{ op: "move", id: "D-4", column: "dropped" }], H("riya"));
check(r.ok && s.cards["D-4"].dropped?.from === "todo" && s.cards["D-4"].dropped?.by === "riya", "dragging into Dropped records the drop", s.cards["D-4"].dropped);

r = applyOps(s, [{ op: "restore", id: "D-1" }], H("riya"));
check(r.ok && s.cards["D-1"].column === "todo" && !s.cards["D-1"].dropped && describeActivity(last(s)) === "brought D-1 back to todo", "restore puts it back where it was dropped from", { r, c: s.cards["D-1"].column, a: last(s) });
r = applyOps(s, [{ op: "restore", id: "D-5" }], H("riya"));
check(r.ok && s.cards["D-5"].column === "todo", "a ticket dropped from work comes back to To Do, not to work nobody is doing", s.cards["D-5"].column);

r = updateBoardMeta(s, { boardId: "d", title: "D", columns: [{ id: "todo", label: "To Do" }, { id: "in_progress", label: "Doing", kind: "started" }, { id: "review", label: "Review", kind: "started", review: "human" }, { id: "done", label: "Done", kind: "done" }] }, "agent-a");
check(!r.ignored.length && s.columns.some((c) => c.id === "dropped") && s.columns.find((c) => c.id === "in_progress").label === "Doing", "a re-render without the Dropped column keeps it and applies the rest", { r, cols: s.columns.map((c) => c.id) });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
