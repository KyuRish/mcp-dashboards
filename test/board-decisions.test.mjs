// Person-only decisions, fresh-context reviews, long AI reviews, run-out claim hand-over and claim hints.
import * as store from "../dist/board/board-store.js";

const { applyOps, createBoard, summarizeBoard, expireClaims, autoCompleteBlocker } = store;
// Missing from an older build: its checks fail one by one instead of the whole file.
const aiReviewOverdue = store.aiReviewOverdue ?? (() => undefined);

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
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const digest = (s, actor) => summarizeBoard(s, undefined, true, actor);
const lineOf = (text, head) => text.split("\n").find((l) => l.startsWith(head)) ?? "";

let s = createBoard({ boardId: "d1", title: "D1" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Value the gold", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-2", title: "Other work", sections: sec, checks: PROVEN } }], riya);
let r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "Which price should value the gold: the buy price or the sell price?" } }], A("pm"));
check(r.ok && s.cards["T-1"].decision?.by === "pm" && /buy price/.test(s.cards["T-1"].decision.ask) && s.activity.at(-1).op === "decision", "an agent asks a person to decide on a ticket", s.cards["T-1"].decision);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("worker"));
check(!r.ok && /waits for a person's decision/.test(r.message), "no agent can claim it", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], A("worker"));
check(!r.ok && /waits for a person's decision/.test(r.message), "nor start it by moving it", r.message);
let dg = digest(s, "worker");
check(!/NEXT UP[^\n]*T-1/.test(dg) && /NEXT UP[^\n]*T-2/.test(dg), "NEXT UP never offers it, and still offers other work", dg);
check(/WAITING FOR A PERSON'S DECISION[^\n]*T-1 \("Which price/.test(dg), "the digest says it waits for a person, with the question", lineOf(dg, "WAITING"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: null } }], A("worker"));
check(!r.ok && /only a person or the agent who asked can change or clear it/.test(r.message) && !!s.cards["T-1"].decision, "another agent cannot clear it", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "x".repeat(301) } }], A("pm"));
check(!r.ok && /300/.test(r.message), "a question over the limit is refused, never cut", r.message);
r = applyOps(s, [{ op: "comment", id: "T-1", text: "@pm Use the sell price." }, { op: "upsert", card: { id: "T-1", decision: null } }], riya);
check(r.ok && !s.cards["T-1"].decision && s.activity.some((a) => a.op === "decided" && a.id === "T-1"), "the person answers and the decision clears", r.message);
dg = digest(s, "pm");
check(/NEW COMMENTS[\s\S]*T-1 @you by riya \(human\)[^\n]*sell price/.test(dg), "the agent that asked gets the answer as a comment", dg);
check(/NEXT UP[^\n]*T-1/.test(digest(s, "worker")), "and the ticket is work an agent may take again");
applyOps(s, [{ op: "upsert", card: { id: "T-2", decision: "Approve the new layout?" } }], A("pm"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-2", decision: null } }], A("pm"));
check(r.ok && !s.cards["T-2"].decision, "the agent that asked may withdraw its own question", r.message);
applyOps(s, [{ op: "upsert", card: { id: "T-2", decision: "Approve the new layout?" } }], A("pm"));
applyOps(s, [{ op: "pick", id: "T-2" }], riya);
check(!s.cards["T-2"].decision && s.cards["T-2"].queued, "a person giving the ticket to the AI has made the call", s.cards["T-2"]);
applyOps(s, [{ op: "upsert", card: { id: "T-2", decision: "One more question" } }], A("pm"));
r = applyOps(s, [{ op: "move", id: "T-2", column: "done" }], riya);
check(!r.ok && /unanswered question/.test(r.message) && s.cards["T-2"].decision?.ask === "One more question" && s.cards["T-2"].column !== "done", "completion refuses and preserves an unanswered question", r.message);
r = applyOps(s, [{ op: "decide", id: "T-2", act: "answer", text: "The result is ready as written.", info: true }, { op: "move", id: "T-2", column: "done" }], riya);
check(r.ok && !s.cards["T-2"].decision && s.cards["T-2"].column === "done", "the person can answer before completing", r.message);

s = createBoard({ boardId: "d2", title: "D2", policy: { aiAutoPick: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Small chore", kind: "chore", estimate: 1, sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("impl", "chat-1"));
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", summary: "It does what the ticket asks.", note: "checked the evidence" }], A("helper", "chat-1"));
check(r.ok && s.cards["T-1"].aiReview?.status === "passed" && s.cards["T-1"].aiReview.session === "same", "a subagent of the same chat may review work it did not do", s.cards["T-1"].aiReview);
check((s.activity.at(-1).detail ?? "").endsWith(", same chat"), "review activity records chat provenance without grading context freshness", s.activity.at(-1));
dg = digest(s, "impl");
check(/Awaiting human review[^\n]*T-1 \(AI: high confidence, glance, same chat\)/.test(dg) && !/session that did the work/.test(dg), "the digest calls it a same-chat review, not a disqualified one", lineOf(dg, "Awaiting"));
s.policy.autoComplete = true; s.policy.trustedReviewers = ["helper"];
check(/separate chat/.test(autoCompleteBlocker(s, s.cards["T-1"]) ?? ""), "completing without a person still needs a review from a separate chat", autoCompleteBlocker(s, s.cards["T-1"]));

s = createBoard({ boardId: "d3", title: "D3" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Work", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("impl"));
check(s.cards["T-1"].aiReview?.status === "pending" && !aiReviewOverdue(s, s.cards["T-1"]), "fresh hand-in: waiting for an AI review, not overdue");
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
check(!r.ok && /Approve without AI review.*reason/.test(r.message), "before the wait a person can choose a reasoned approval override", r.message);
check(!/Awaiting human review/.test(digest(s, "x")), "it is not awaiting a person yet");
s.cards["T-1"].handedIn.at = new Date(Date.now() - 25 * HOUR).toISOString();
check(aiReviewOverdue(s, s.cards["T-1"]), "after 24 h it is overdue");
check(/Awaiting human review[^\n]*T-1 \(no AI review after 24 h; a person may approve it without one\)/.test(digest(s, "x")), "the digest puts it in front of a person", lineOf(digest(s, "x"), "Awaiting"));
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
check(r.ok && s.cards["T-1"].column === "done" && (r.notes ?? []).some((n) => /without an AI review/.test(n)) && /without an AI review/.test(s.cards["T-1"].reviews.at(-1).note ?? ""), "after the wait a person approves it, and the board says how", r);
s = createBoard({ boardId: "d3b", title: "D3b", policy: { aiCanComplete: true } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Work", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("impl"));
s.cards["T-1"].handedIn.at = new Date(Date.now() - 25 * HOUR).toISOString();
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], A("impl"));
check(!(r.ok && s.cards["T-1"].column === "done"), "the wait never lets an agent skip the review", { ok: r.ok, column: s.cards["T-1"].column, message: r.message });
r = applyOps(s, [{ op: "set_policy", policy: { aiReviewWaitHours: 6 } }], riya);
const viaOp = r.ok ? s.policy.aiReviewWaitHours : undefined;
check(createBoard({ boardId: "d3c", title: "D3c", policy: { aiReviewWaitHours: 6 } }).policy.aiReviewWaitHours === 6 && createBoard({ boardId: "d3d", title: "D3d", policy: { aiReviewWaitHours: 500 } }).policy.aiReviewWaitHours === 24, "the wait is a board setting (0 to 168 h, default 24)", viaOp);

s = createBoard({ boardId: "d4", title: "D4" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Work", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "halfway through the export" }], A("first"));
expireClaims(s, Date.now() + 6 * HOUR);
const t4 = s.cards["T-1"];
check(t4.waiting?.from === "first" && t4.waiting.note === "halfway through the export" && t4.owner === "first", "the ticket keeps its holder and its last note", t4.waiting);
check(!/NEXT UP[^\n]*T-1/.test(digest(s, "second")) && /WAITING FOR PICKUP[^\n]*T-1 \(first\)/.test(digest(s, "second")), "another agent is not offered it; it sees it waits for first", lineOf(digest(s, "second"), "WAITING"));
applyOps(s, [{ op: "handoff", id: "T-1", to: "second" }], A("first"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("second"));
check(r.ok && (r.notes ?? []).some((n) => /continue first's work[\s\S]*keep its approach[\s\S]*halfway through the export/.test(n)), "the agent it is handed to is told to keep the approach, with the last note", r.notes);
applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("second"));
check(!s.cards["T-1"].waiting, "the wait marker is gone once the work is handed in");
s = createBoard({ boardId: "d4b", title: "D4b" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Work", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("first"));
expireClaims(s, Date.now() + 6 * HOUR);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("first"));
check(r.ok && !s.cards["T-1"].waiting && !(r.notes ?? []).some((n) => /continue/.test(n)), "the same agent taking it back just carries on", r.notes);

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
let listed = 0, refusedListed = 0, mismatches = [];
for (let b = 0; b < 60; b++) {
  const st = createBoard({ boardId: `p${b}`, title: `P${b}`, policy: { aiAutoPick: rand() < 0.7, aiNeedsApproval: rand() < 0.3 } });
  const ids = Array.from({ length: 10 }, (_, i) => `T-${i + 1}`);
  applyOps(st, ids.map((id) => ({ op: "upsert", card: { id, title: `Ticket ${id}`, priority: pick(["none", "low", "high", "urgent"]), checks: PROVEN, ...(rand() < 0.85 ? { sections: sec } : {}) } })), riya);
  for (const id of ids) {
    const roll = rand();
    if (roll < 0.15) applyOps(st, [{ op: "upsert", card: { id, decision: "Pick one of the two options" } }], pick([A("a2"), riya]));
    else if (roll < 0.3) applyOps(st, [{ op: "pick", id, ...(rand() < 0.5 ? { for: pick(["a1", "a2"]) } : {}) }], riya);
    else if (roll < 0.4) applyOps(st, [{ op: "upsert", card: { id, owner: "riya" } }], riya);
    else if (roll < 0.5) applyOps(st, [{ op: "upsert", card: { id, blockedBy: [pick(ids.filter((x) => x !== id))] } }], riya);
    else if (roll < 0.6) applyOps(st, [{ op: "approve_ai", id }, { op: "claim", id }], A("a2"));
    else if (roll < 0.65) applyOps(st, [{ op: "move", id, column: pick(["review", "done", "in_progress"]) }], riya);
    if (rand() < 0.3) applyOps(st, [{ op: "approve_ai", id }], riya);
    if (rand() < 0.1) { applyOps(st, [{ op: "approve_ai", id }, { op: "claim", id }], A("a1")); expireClaims(st, Date.now() + 6 * HOUR); }
  }
  for (const actor of ["a1", "a2"]) {
    const text = summarizeBoard(st, undefined, true, actor).split("\n");
    const entries = [];
    const split = (line) => line.split(/(?=(?:, |; )T-\d+ \[)/).map((e) => e.replace(/^(?:, |; )/, ""));
    for (const [i, line] of text.entries()) {
      if (/^(NEXT UP|ASSIGNED TO YOU)/.test(line)) for (const e of split(line.replace(/^[^:]*: /, ""))) entries.push(e);
      if (/^AI QUEUE/.test(line)) for (let j = i + 1; j < text.length && text[j].startsWith("  "); j++) if (!/^  and \d+ more/.test(text[j])) entries.push(text[j].trim());
    }
    for (const e of entries) {
      const id = (e.match(/^(T-\d+) \[/) ?? [])[1];
      if (!id) continue;
      listed++;
      const said = /\(not yet: /.test(e);
      if (said) refusedListed++;
      const copy = structuredClone(st);
      const res = applyOps(copy, [{ op: "claim", id }], A(actor));
      if (res.ok === said) mismatches.push({ board: b, actor, entry: e.slice(0, 160), claim: res.ok ? "ok" : res.message });
    }
  }
}
check(listed > 150 && refusedListed > 10, `the generated boards exercise the claim lists (${listed} entries, ${refusedListed} marked "not yet")`);
check(!mismatches.length, "every ticket a digest tells an agent to claim can be claimed, and every one it marks 'not yet' is refused", mismatches.slice(0, 4));

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
