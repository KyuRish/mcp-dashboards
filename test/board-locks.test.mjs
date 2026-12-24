// Concurrency rules: locks, stale expectedVersion, no-op re-render and relation cleanup.
import { applyOps, createBoard, boardDelta, boardHealth, summarizeBoard } from "../dist/board/board-store.js";

const fail = (m) => { console.error("FAIL", m); process.exitCode = 1; };
const ok = (m) => console.log("ok  ", m);
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];

const s = createBoard({ boardId: "t", title: "T" });
let r = applyOps(s, [
  { op: "upsert", card: { id: "A1", title: "one", due: "2020-01-01", sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "A2", title: "two", parent: "A1", blockedBy: ["A1"], sections: sec, checks: PROVEN } },
  { op: "upsert_story", story: { id: "S1", title: "story" } },
], { actor: "agent" });
r.ok && s.version === 1 ? ok(`seeded v${s.version}`) : fail(`seed ${JSON.stringify(r)}`);

r = applyOps(s, [{ op: "lock", id: "A1" }], { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789", token: "page:abc" });
r.ok && s.locks.A1?.actor === "riya" ? ok("human lock held") : fail(`lock ${JSON.stringify(r)}`);

r = applyOps(s, [{ op: "move", id: "A2", column: "done" }, { op: "move", id: "A1", column: "in_progress" }], { actor: "agent" });
!r.ok && r.error === "locked" && r.lockedIds.join() === "A1" && s.cards.A2.column === "todo"
  ? ok(`agent move refused while locked, batch untouched: ${r.message}`) : fail(`locked ${JSON.stringify(r)} A2=${s.cards.A2.column}`);

r = applyOps(s, [{ op: "move", id: "A1", column: "in_progress" }], { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789", token: "page:abc" });
r.ok && s.cards.A1.column === "in_progress" && !s.locks.A1 && s.cards.A1.startedAt && s.cards.A1.movedBy === "riya"
  ? ok(`holder moved A1 (v${s.version}, startedAt set, lock released)`) : fail(`holder move ${JSON.stringify(r)} ${JSON.stringify(s.locks)}`);

r = applyOps(s, [{ op: "move", id: "A2", column: "done" }], { actor: "agent", expectedVersion: 1 });
!r.ok && r.error === "stale_version" ? ok(`stale version refused: ${r.message}`) : fail(`stale ${JSON.stringify(r)}`);

const v = s.version;
r = applyOps(s, [{ op: "upsert", card: { id: "A1", title: "one", due: "2020-01-01" } }, { op: "upsert_story", story: { id: "S1", title: "story" } }], { actor: "agent" });
s.cards.A1.v === v ? ok("unchanged card kept its version") : fail(`card bumped ${s.cards.A1.v} vs ${v}`);

const h = boardHealth(s);
h.late.includes("A1") && h.blocked.includes("A2") ? ok(`health late=${h.late} blocked=${h.blocked}`) : fail(`health ${JSON.stringify(h)}`);

const d = boardDelta(s, 1);
d.cards.some((c) => c.id === "A1") && d.activity.some((a) => a.op === "move" && a.actor === "riya") ? ok(`delta since v1: ${d.cards.length} cards, ${d.activity.length} activity`) : fail(`delta ${JSON.stringify(d)}`);

r = applyOps(s, [{ op: "remove", id: "A1" }], { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789" });
r.ok && !s.cards.A2.parent && s.cards.A2.blockedBy.length === 0 ? ok("remove cleaned parent + blockedBy on child") : fail(`remove ${JSON.stringify(s.cards.A2)}`);

s.locks.A2 = { actor: "ghost", token: "page:x", expiresAt: new Date(Date.now() - 1000).toISOString() };
r = applyOps(s, [{ op: "move", id: "A2", column: "done" }], { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789" });
r.ok && s.cards.A2.completedAt ? ok("expired lock swept, move applied, completedAt set") : fail(`sweep ${JSON.stringify(r)}`);

console.log("\n" + summarizeBoard(s, 1));
