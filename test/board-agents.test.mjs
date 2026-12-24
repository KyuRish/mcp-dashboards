// Board store: agent claims, id collisions, hidden tickets, requests and shared boards.
import { applyOps, createBoard, summarizeBoard, boardDelta, viewFor, updateBoardMeta } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const H = (actor, key = "k-" + actor + "-0123456789abcdef") => ({ actor, actorKind: "human", deviceKey: key });

let s = createBoard({ boardId: "o", title: "O" });
applyOps(s, Array.from({ length: 20 }, (_, i) => ({ op: "upsert", card: { id: `A-${i + 1}`, title: `t${i}`, priority: i % 2 ? "high" : "medium", sections: sec, checks: PROVEN } })), { actor: "planner" });
const v0 = s.version;
applyOps(s, [{ op: "upsert", card: { id: "A-99", title: "new high", priority: "high", sections: sec, checks: PROVEN } }], { actor: "planner" });
const d = boardDelta(s, v0);
check(d.cards.length === 1 && d.cards[0].id === "A-99", "a new ticket's delta holds only that ticket", d.cards.map((c) => c.id));
const order = Object.values(s.cards).filter((c) => c.column === "todo").sort((a, b) => a.ordinal - b.ordinal).map((c) => c.priority);
check(order.lastIndexOf("high") < order.indexOf("medium"), "priority bands still ordered high before medium", order);

s = createBoard({ boardId: "p", title: "P" });
applyOps(s, [{ op: "upsert", card: { id: "T-4", title: "t4", column: "todo" } }, { op: "upsert", card: { id: "B-1", title: "b1", priority: "high" } }, { op: "upsert", card: { id: "B-2", title: "b2", priority: "medium" } }], H("riya"));
applyOps(s, [{ op: "move", id: "T-4", column: "todo", ordinal: -5 }], H("riya"));
applyOps(s, [{ op: "upsert", card: { id: "T-4", priority: "low" } }], H("riya"));
const top = Object.values(s.cards).sort((a, b) => a.ordinal - b.ordinal)[0].id;
check(top === "T-4", "a card raised from none to low stays at the top", Object.values(s.cards).sort((a, b) => a.ordinal - b.ordinal).map((c) => c.id));

s = createBoard({ boardId: "m", title: "M" });
applyOps(s, [{ op: "upsert", card: { id: "W-1", title: "work", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "W-2", title: "owned", owner: "agent-a", sections: sec, checks: PROVEN } }], { actor: "planner" });
applyOps(s, [{ op: "claim", id: "W-1" }], { actor: "agent-a" });
let r = applyOps(s, [{ op: "move", id: "W-1", column: "todo" }], { actor: "agent-b" });
check(!r.ok && /being worked on by agent-a/.test(r.message), "agent-b cannot move agent-a's started ticket", r);
r = applyOps(s, [{ op: "upsert", card: { id: "W-1", owner: "agent-b" } }], { actor: "agent-b" });
check(!r.ok && /being worked on by agent-a/.test(r.message), "agent-b cannot take over the owner field", r);
r = applyOps(s, [{ op: "move", id: "W-2", column: "in_progress" }], { actor: "agent-b" });
check(!r.ok && /owned by agent-a/.test(r.message), "agent-b cannot start a ticket owned by agent-a", r);
r = applyOps(s, [{ op: "move", id: "W-1", column: "todo" }], H("sam"));
check(r.ok, "a human can still move anything");
applyOps(s, [{ op: "claim", id: "W-1" }], { actor: "agent-a" });
r = applyOps(s, [{ op: "handoff", id: "W-1", to: "agent-b", note: "tests left" }], { actor: "agent-a" });
check(r.ok && s.cards["W-1"].owner === "agent-b" && s.cards["W-1"].workers.join() === "agent-b" && /Handed over to @agent-b/.test(s.cards["W-1"].comments.at(-1).text), "handoff moves owner and leaves a comment", s.cards["W-1"]);

applyOps(s, [{ op: "upsert", card: { id: "H-1", title: "human made this" } }], H("sam"));
r = applyOps(s, [{ op: "upsert", card: { id: "H-1", title: "agent thinks this is new", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
check(!r.ok && /already exists/.test(r.message) && s.cards["H-1"].title === "human made this", "an agent reusing a human's id is refused", r);
r = applyOps(s, [{ op: "upsert", card: { id: "H-1", priority: "high" } }], { actor: "agent-a" });
check(r.ok, "editing that ticket without a title still works");

applyOps(s, [{ op: "upsert", card: { id: "SECRET-1", title: "salary review" } }, { op: "request", text: "about the salary", card: "SECRET-1" }, { op: "hide_from_ai", id: "SECRET-1", hidden: true }, { op: "lock", id: "SECRET-1" }], H("sam"));
applyOps(s, [{ op: "upsert", card: { id: "W-9", title: "depends", blockedBy: ["SECRET-1"] } }], H("sam"));
const ai = viewFor(s, true);
const leak = JSON.stringify({ c: ai.cards, r: ai.requests, l: ai.locks, a: ai.activity });
check(!leak.includes("SECRET-1") && !leak.includes("salary"), "AI view has no card, request, lock, history or reference of a hidden ticket", leak.match(/.{40}SECRET-1.{20}|.{30}salary.{20}/)?.[0]);
check(!summarizeBoard(s, 0, true, "agent-a").includes("salary"), "digest since v0 does not leak it either");

applyOps(s, [{ op: "upsert", card: { id: "Q-1", title: "queued" } }, { op: "pick", id: "Q-1" }], H("sam"));
r = applyOps(s, [{ op: "hide_from_ai", id: "Q-1", hidden: true }], H("sam"));
check(r.ok && !s.cards["Q-1"].queued, "hiding takes a ticket off the AI queue", s.cards["Q-1"]);
r = applyOps(s, [{ op: "pick", id: "Q-1" }], H("sam"));
check(!r.ok && /hidden from the AI/.test(r.message), "a hidden ticket cannot be queued", r);

check(applyOps(s, [{ op: "release", id: "W-1" }], { actor: "agent-b" }).ok, "the recipient releases its handoff before taking more work");

applyOps(s, [{ op: "upsert", card: { id: "S-1", title: "sec", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
r = applyOps(s, [{ op: "section", id: "S-1", key: "value", text: "" }], { actor: "agent-a" });
check(!r.ok && /cannot empty/.test(r.message), "AI cannot empty a section", r);
applyOps(s, [{ op: "upsert", card: { id: "S-2", title: "two", sections: { problem: "p", solution: "s", value: "v" }, checks: PROVEN } }], H("sam"));
r = applyOps(s, [{ op: "claim", id: "S-2" }], { actor: "agent-b" });
check(!r.ok && /Missing: Alternatives not used/.test(r.message), "an empty section blocks the AI from starting (a person writes n/a instead of dropping it)", r.message);
applyOps(s, [{ op: "section", id: "S-2", key: "alternatives", text: "n/a" }], H("sam"));
r = applyOps(s, [{ op: "claim", id: "S-2" }], { actor: "agent-b" });
check(r.ok, "once written, the AI can start it", r);

r = applyOps(s, [{ op: "evidence", id: "S-2", check: "K1", text: "Manual check: the result matches the completed ticket description." }, { op: "recap", id: "S-2", ...PLAIN }, { op: "move", id: "S-2", column: "done" }], { actor: "agent-b" });
check(r.ok && s.cards["S-2"].workers.length === 0 && s.cards["S-2"].contributors.includes("agent-b"), "hand-in clears workers, keeps contributors", s.cards["S-2"]);
r = applyOps(s, [{ op: "review", id: "S-2", verdict: "pass", summary: "A plain summary for the person." }], { actor: "agent-b" });
check(!r.ok && /different AI/.test(r.message), "contributor still cannot review its own work", r);

const v1 = s.version;
applyOps(s, [{ op: "request", text: "Which colour palette?" }], { actor: "agent-b" });
applyOps(s, [{ op: "request", text: "Please also do the icons" }], H("sam"));
applyOps(s, [{ op: "comment", id: "W-1", text: "@agent-b the palette is in figma https://example.com/f" }], H("sam"));
let dg = summarizeBoard(s, v1, true, "agent-b");
check(/OPEN REQUESTS FOR YOU[\s\S]*icons/.test(dg) && !/OPEN REQUESTS FOR YOU[^\n]*\n[^\n]*palette\?/.test(dg), "digest: the human's request is for the AI, the AI's question is not", dg);
check(/Waiting on a human to answer: R\d\b/.test(dg), "digest: the AI's own question waits on a human", dg);
let rq9 = applyOps(s, [{ op: "request", text: "Which font?", card: "W-1" }], { actor: "agent-b" });
check(!rq9.ok && /goes on the ticket: upsert \{card: \{id: "W-1", decision:/.test(rq9.message), "an AI's question about one ticket is pointed to its decision", rq9.message);
rq9 = applyOps(s, [{ op: "request", text: "Which  colour PALETTE?" }], { actor: "agent-b" });
check(!rq9.ok && /R\d+ already asks this and is still open/.test(rq9.message), "the same open question twice is refused", rq9.message);
check(applyOps(s, [{ op: "request", text: "Which colour palette?" }], { actor: "agent-c" }).ok && applyOps(s, [{ op: "request", text: "Also the logo, please", card: "W-1" }], H("sam")).ok, "another agent may ask the same, and a person still asks about a ticket");
check(/NEW COMMENTS for you[\s\S]*W-1 @you by sam/.test(dg), "digest: a comment mentioning the agent is listed", dg);

const res = updateBoardMeta(s, { boardId: "m", title: "M2", mode: "shared", policy: { aiCanComplete: true, aiCanDelete: true } }, "agent-a");
check(res.ignored.includes("policy") && res.ignored.includes("boardMode") && res.ignored.includes("title") && !s.policy.aiCanComplete && s.mode === "personal" && s.title === "M", "re-render ignores mode, policy and the board's name", res);

let sh = createBoard({ boardId: "sh", title: "Shared", mode: "shared" });
applyOps(sh, [{ op: "upsert", card: { id: "X-1", title: "x", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
r = applyOps(sh, [{ op: "upsert", card: { id: "X-2", title: "y" } }], H("dana"));
check(!r.ok && /no admin yet/.test(r.message) && !sh.admin, "writing does not silently make you admin", r);
r = applyOps(sh, [{ op: "claim_admin" }], H("dana"));
check(r.ok && sh.admin === "dana", "dana claims admin explicitly", r);
r = applyOps(sh, [{ op: "join" }], H("dana", "another-browser-key-0000"));
check(!r.ok && /already used on this board from another browser/.test(r.message), "someone else typing 'dana' is refused", r);
r = applyOps(sh, [{ op: "comment", id: "X-1", text: "looks good" }], H("eli"));
check(r.ok, "a viewer can comment", r);
r = applyOps(sh, [{ op: "upsert", card: { id: "X-1", priority: "high" } }], H("eli"));
check(!r.ok && /Viewers can look, ask and comment/.test(r.message), "a viewer cannot edit", r);
r = applyOps(sh, [{ op: "release_name", actor: "eli" }], H("dana"));
check(r.ok && !sh.people.eli, "admin releases eli's name", r);
r = applyOps(sh, [{ op: "join" }], { actor: "dana", actorKind: "human" });
check(!r.ok && /out of date/.test(r.message), "a page without a browser key is refused on shared boards", r);
check(!JSON.stringify(boardDelta(sh, 0)).includes("keyHash"), "deltas never carry key hashes");

r = applyOps(sh, [{ op: "guide", text: "Run the tests before handing in." }], H("dana"));
dg = summarizeBoard(sh, undefined, true, "agent-a");
check(r.ok && /BOARD GUIDE from dana, follow it:[\s\S]*Run the tests/.test(dg), "guide is at the top of the digest, credited to the human who wrote it", dg.slice(0, 300));
check(!/BOARD GUIDE/.test(summarizeBoard(sh, sh.version, true, "agent-a")), "an unchanged guide is not repeated in a sinceVersion read");
applyOps(sh, [{ op: "approve_ai", id: "X-1" }], H("dana"));
r = applyOps(sh, [{ op: "upsert", card: { title: "X", sections: sec, checks: PROVEN } }], { actor: "agent-b" });
check(r.ok && r.notes.some((n) => /looks like X-1/.test(n)), "a same-title ticket is flagged as a likely duplicate", r.notes);

{
  const rq = createBoard({ boardId: "rq", title: "RQ" });
  applyOps(rq, [{ op: "request", text: "first" }], H("riya"));
  const first = Object.keys(rq.requests)[0];
  delete rq.requests[first];
  applyOps(rq, [{ op: "request", text: "second" }], H("riya"));
  check(!rq.requests[first] && Object.keys(rq.requests)[0] !== first, "a pruned request's id is not issued again", Object.keys(rq.requests));
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
