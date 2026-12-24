// Board store identity: kinds, personal and shared boards, columns, requests and hidden tickets.
import { applyOps, createBoard, summarizeBoard, boardHealth, updateBoardMeta, viewFor, boardDelta } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const H = (actor, browser = "main") => ({ actor, actorKind: "human", deviceKey: `browser-${browser}-of-${actor}-0123456789` });

let s = createBoard({ boardId: "k", title: "K" });
applyOps(s, [{ op: "join" }], H("riya"));
let r = applyOps(s, [{ op: "upsert", card: { id: "K-1", title: "x", sections: sec, checks: PROVEN } }], { actor: "riya" });
check(!r.ok && /is a (human|person) on this board/.test(r.message), "an AI cannot write under a human's name", r);
applyOps(s, [{ op: "upsert", card: { id: "K-2", title: "y", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
r = applyOps(s, [{ op: "join" }], H("agent-a"));
check(!r.ok && /is an AI on this board/.test(r.message), "a human cannot take an AI's name", r);
check(s.actors["agent-a"].kind === "ai" && s.actors.riya.kind === "human", "kinds unchanged");

r = applyOps(s, [{ op: "join" }], H("sam"));
check(!r.ok && /personal board belongs to riya/.test(r.message), "a second human is refused on a personal board", r);
r = applyOps(s, [{ op: "join" }], H("riya", "laptop"));
check(!r.ok && /already used on this board from another browser/.test(r.message), "the owner's name from a new browser is refused", r);
r = applyOps(s, [{ op: "pair_start" }], H("riya"));
const code = r.notes?.find((n) => n.startsWith("pairing code "))?.slice(13, 22);
check(r.ok && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code ?? ""), "pair_start in the first browser gives a code", r.notes);
r = applyOps(s, [{ op: "pair_finish", code: "AAAA-AAAA" }, { op: "join" }], H("riya", "laptop"));
check(!r.ok && /wrong or has expired/.test(r.message), "a wrong code is refused", r);
r = applyOps(s, [{ op: "pair_finish", code: code.toLowerCase() }, { op: "join" }], H("riya", "laptop"));
check(r.ok && s.people.riya.keys.length === 2, "the right code pairs the second browser", r);
r = applyOps(s, [{ op: "upsert", card: { id: "K-3", title: "from laptop" } }], H("riya", "laptop"));
check(r.ok, "the paired browser can write", r);
r = applyOps(s, [{ op: "pair_finish", code }, { op: "join" }], H("riya", "phone"));
check(!r.ok, "a pairing code works only once", r);

r = updateBoardMeta(s, { boardId: "k", title: "K", columns: [{ id: "todo", label: "To Do" }, { id: "done", label: "Done", kind: "done" }] }, "agent-a");
check(r.ignored.some((x) => /columns/.test(x)) && s.columns.length === 4, "dropping columns that hold tickets is ignored", r);
r = updateBoardMeta(s, { boardId: "k", title: "K", columns: s.columns.map((c) => (c.id === "review" ? { ...c, kind: "done", review: undefined } : c)) }, "agent-a");
check(r.ignored.some((x) => /columns/.test(x)) && s.columns.find((c) => c.id === "review").review === "human", "re-kinding Review as done is ignored", r);
r = updateBoardMeta(s, { boardId: "k", title: "K", columns: [...s.columns.slice(0, 3), { id: "wontdo", label: "Won't do", kind: "canceled" }, s.columns[3]] }, "agent-a");
check(!r.ignored.length && s.columns.some((c) => c.id === "wontdo"), "adding a column is fine", r);

r = applyOps(s, [{ op: "move", id: "K-2", column: "wontdo" }], { actor: "agent-a" });
check(!r.ok && /Only a person drops a ticket; ask them with op drop/.test(r.message), "an AI cannot cancel a ticket", r);
applyOps(s, [{ op: "upsert", card: { id: "K-4", title: "empty" } }], H("riya"));
r = applyOps(s, [{ op: "move", id: "K-4", column: "done" }], { actor: "agent-a" });
check(!r.ok && /Fill the description of K-4 before starting or handing it in/.test(r.message), "an AI cannot hand in a ticket with empty sections", r);

let sh = createBoard({ boardId: "sh", title: "S", mode: "shared" });
r = applyOps(sh, [{ op: "upsert", card: { id: "N-1", title: "straight in", column: "in_progress", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
check(!r.ok && /not approved for AI work/.test(r.message), "an AI cannot create a ticket straight into In Progress on a shared board", r);
applyOps(sh, [{ op: "claim_admin" }], H("dana"));
applyOps(sh, [{ op: "join" }], H("eli"));
applyOps(sh, [{ op: "role", actor: "eli", role: "editor" }], H("dana"));
applyOps(sh, [{ op: "upsert", card: { id: "N-2", title: "t" } }], H("dana"));
r = applyOps(sh, [{ op: "hide_from_ai", id: "N-2", hidden: true }], H("eli"));
check(!r.ok && /admin rights/.test(r.message), "an editor cannot decide what the AI sees", r);
r = applyOps(sh, [{ op: "role", actor: "eli", role: "admin" }], H("dana"));
check(r.ok && sh.admin === "eli" && sh.roles.dana === "editor", "admin hands the board to eli and stays as editor", { admin: sh.admin, roles: sh.roles });
r = applyOps(sh, [{ op: "role", actor: "agent-a", role: "admin" }], H("eli"));
check(!r.ok, "an AI cannot be made admin", r);

s = createBoard({ boardId: "d", title: "D" });
applyOps(s, [{ op: "upsert", card: { id: "L-1", title: "late one", due: "2020-01-01" } }, { op: "move", id: "L-1", column: "done" }], H("owner"));
applyOps(s, [{ op: "upsert", card: { id: "P-1", title: "parent" } }, { op: "move", id: "P-1", column: "done" }, { op: "upsert", card: { id: "BUG-1", title: "regression", kind: "bug", parent: "P-1" } }], H("owner"));
let h = boardHealth(s);
check(h.finishedLate.includes("L-1") && h.doneWithOpenBugs.includes("P-1"), "health: finished late and done-with-open-bug", h);
let d = summarizeBoard(s, undefined, true, "agent-a");
check(/Finished after the due date[^\n]*L-1/.test(d) && /DONE BUT A BUG UNDER IT IS STILL OPEN[^\n]*P-1/.test(d), "digest names both", d);

applyOps(s, [{ op: "upsert", card: { id: "R-1", title: "r", sections: sec, checks: PROVEN } }], { actor: "agent-a" });
applyOps(s, [{ op: "upsert", card: { id: "R-1", priority: "high", due: "2031-01-02" } }], H("owner"));
const last = s.activity.at(-1);
check(last.op === "update" && /priority none → high/.test(last.detail) && /due none → 2031-01-02/.test(last.detail), "update history records old and new values", last);

for (let i = 0; i < 120; i++) applyOps(s, [{ op: "request", text: `q${i}` }, { op: "resolve_request", id: `R${i + 1}`, note: "done" }], H("owner"));
check(Object.keys(s.requests).length === 100, "only the last 100 resolved requests are kept", Object.keys(s.requests).length);

{
  const hx = createBoard({ boardId: "hx", title: "HX", mode: "shared" });
  applyOps(hx, [{ op: "claim_admin" }], { actor: "dana", actorKind: "human", deviceKey: "k-dana-0123456789abcdef" });
  applyOps(hx, [{ op: "upsert", card: { id: "C-5", title: "Secret pricing experiment" } }, { op: "hide_from_ai", id: "C-5", hidden: true }], { actor: "dana", actorKind: "human", deviceKey: "k-dana-0123456789abcdef" });
  applyOps(hx, [{ op: "request", text: "SECRET-ALPHA budget", card: "C-5" }, { op: "remove", id: "C-5" }], { actor: "dana", actorKind: "human", deviceKey: "k-dana-0123456789abcdef" });
  const seen = summarizeBoard(hx, 0, true, "ai-x") + JSON.stringify(viewFor(hx, true)) + JSON.stringify(boardDelta(hx, 0, true));
  check(!/SECRET|Secret pricing|C-5/.test(seen), "a deleted hidden ticket leaves no id, title or request for the AI", seen.match(/.{40}(SECRET|Secret|C-5).{40}/)?.[0]);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
