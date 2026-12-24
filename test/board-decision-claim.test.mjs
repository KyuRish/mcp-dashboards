// A decision set on a ticket an agent holds ends the claim at once and keeps the work.
import { applyOps, createBoard, summarizeBoard } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const digest = (s, actor) => summarizeBoard(s, undefined, true, actor);
const ASK = "Which price should value the gold: the buy price or the sell price?";

let s = createBoard({ boardId: "dc1", title: "DC1", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Value the gold", sections: sec, checks: PROVEN } }], riya);
const startCol = s.cards["T-1"].column;
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "section", id: "T-1", key: "solution", text: "Value it at the sell price, from the dealer feed." }, { op: "progress", id: "T-1", note: "wired the dealer feed" }], A("pm"));
check(!!s.cards["T-1"].claim && s.cards["T-1"].column !== startCol, "pm holds T-1 and works on it", s.cards["T-1"].column);
let r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: ASK } }], A("pm"));
let t = s.cards["T-1"];
check(r.ok && !t.claim && t.column === startCol, "setting the decision ends the claim and puts the ticket back where it was", { ok: r.ok, claim: t.claim, column: t.column });
check(t.sections.solution.text === "Value it at the sell price, from the dealer feed." && t.decision?.ask === ASK, "the work and the question both stay on the ticket", t.sections.solution);
check(t.expired?.at(-1)?.cause === "decision" && t.expired.at(-1).kept && t.expired.at(-1).cleared, "it is recorded as ended for a decision, work kept, and the holder already told", t.expired);
check(t.resume?.from === "pm" && t.resume.note === "wired the dealer feed", "the ticket says whose work continues, with its last note", t.resume);
check((r.notes ?? []).some((n) => /T-1: your claim ended because it now waits for a person's decision; your work stays on it\. Take other work: the answer reaches you as a comment, then claim T-1 again/.test(n)), "the reply tells the holder its claim ended and what comes next", r.notes);
check(/waits for a person's decision \("Which price/.test(t.comments.at(-1).text) && /nothing was rolled back/.test(t.comments.at(-1).text), "the ticket says why the claim ended", t.comments.at(-1).text);
check(s.activity.some((a) => a.op === "claim_expired" && a.id === "T-1" && /work kept/.test(a.detail)), "the activity log has it", s.activity.slice(-3));
check(!/YOUR CLAIM ENDED/.test(digest(s, "pm")), "the holder, told in its reply, is not told again in its digest", digest(s, "pm"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("pm"));
check(!r.ok && /waits for a person's decision/.test(r.message), "nobody claims it while the question is open", r.message);
r = applyOps(s, [{ op: "comment", id: "T-1", text: "@pm Use the sell price." }, { op: "upsert", card: { id: "T-1", decision: null } }], riya);
check(r.ok && !s.cards["T-1"].decision, "a person answers and clears it", r.message);
check(/NEW COMMENTS[\s\S]*T-1 @you by riya \(human\)[^\n]*sell price/.test(digest(s, "pm")), "the answer reaches the old holder as a comment", digest(s, "pm"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("pm"));
check(r.ok && s.cards["T-1"].claim?.by === "pm" && !s.cards["T-1"].resume, "the holder claims it again and carries on", r);

s = createBoard({ boardId: "dc2", title: "DC2", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Export the report", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "halfway" }], A("worker"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "CSV or PDF?" } }], riya);
t = s.cards["T-1"];
check(r.ok && !t.claim && t.expired?.at(-1)?.cause === "decision" && !t.expired.at(-1).cleared, "a person's question ends the agent's claim", t.expired);
check((r.notes ?? []).some((n) => /T-1: worker's claim ended because it now waits for a person's decision; its work stays on it, and the answer reaches worker as a comment/.test(n)), "the person is told the claim ended", r.notes);
const dg = digest(s, "worker");
check(/YOUR CLAIM ENDED[\s\S]*T-1 "Export the report"[^\n]*waits for a person's decision \("CSV or PDF\?"\); your work is still on it: the answer reaches you as a comment, then claim it again/.test(dg), "the agent's digest says why and what to do", dg);
r = applyOps(s, [{ op: "progress", id: "T-1", note: "still going" }], A("worker"));
check(!r.ok && /Your claim on T-1/.test(r.message), "the agent writes nothing on it until it claims again", r.message);
check((t.contributors ?? []).includes("worker"), "the agent stays on the ticket's people, so the answer reaches it", t.contributors);

s = createBoard({ boardId: "dc3", title: "DC3" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Riya's ticket", owner: "riya", sections: sec, checks: PROVEN } }, { op: "pick", id: "T-1" }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
check(s.cards["T-1"].claim?.by === "helper" && s.cards["T-1"].owner === "riya", "helper works on riya's queued ticket", s.cards["T-1"]);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "May I delete the old export?" } }], A("helper"));
t = s.cards["T-1"];
check(r.ok && !t.claim && t.owner === "riya" && !t.workers.includes("helper") && !!t.queued, "riya stays the owner and it is back on the AI queue", { owner: t.owner, workers: t.workers, queued: t.queued });

s = createBoard({ boardId: "dc4", title: "DC4", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "One", sections: sec, checks: PROVEN } }], riya);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "Go ahead?" } }], A("pm"));
check(r.ok && !(s.cards["T-1"].expired ?? []).length && !(r.notes ?? []).some((n) => /claim ended/.test(n)), "a question on a free ticket ends no claim", r.notes);
applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: null } }], A("pm"));
applyOps(s, [{ op: "claim", id: "T-1" }], A("pm"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", notes: "Started on it." } }], A("pm"));
check(r.ok && s.cards["T-1"].claim?.by === "pm", "an ordinary edit leaves the claim alone", r);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
