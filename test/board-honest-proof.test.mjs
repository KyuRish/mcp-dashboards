// Honest proof: unproven checks with a reason, refused stock-phrase and copied proof, no glance for unproven work.
import { applyOps, createBoard, autoCompleteBlocker } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const CHECKS = ["The export opens in Excel", "The totals match the column sums", { text: "The answer plate says it in plain words", picture: true }];
const fresh = (id, policy = {}) => {
  const s = createBoard({ boardId: id, title: id, policy: { aiAutoPick: true, ...policy } });
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Export", sections: sec, checks: CHECKS } }], riya);
  applyOps(s, [{ op: "claim", id: "T-1" }], A("impl"));
  return s;
};
const ev = (check, text) => ({ op: "evidence", id: "T-1", check, text });

let s = fresh("hp1");
for (const filler of ["Works as expected.", "verified", "Tested manually", "Looks good!", "done"]) {
  const r = applyOps(s, [ev("K1", filler)], A("impl"));
  check(!r.ok && /shows nothing anyone can re-check/.test(r.message) && /unproven: "why"/.test(r.message), `"${filler}" is refused as proof`, r.message);
}
let r = applyOps(s, [ev("K1", "export_test.py::test_opens_in_excel passed (openpyxl reads the file)")], A("impl"));
check(r.ok && s.cards["T-1"].checks[0].evidence, "a proof someone can re-check is taken", r.message);
r = applyOps(s, [ev("K2", "checked it by hand")], riya);
check(r.ok, "a person's own words are never judged", r.message);

s = fresh("hp2");
applyOps(s, [ev("K1", "npm test: 20 of 20 pass")], A("impl"));
r = applyOps(s, [ev("K2", "NPM test:  20 of 20 pass.")], A("impl"));
check(!r.ok && /K1 already has this exact proof\. Each check needs its own/.test(r.message), "the same proof on a second check is refused", r.message);
r = applyOps(s, [ev("K2", "npm test: totals.test.mjs 'sums match the columns' passes (20 of 20)")], A("impl"));
check(r.ok, "naming what in the run shows the second check is taken", r.message);
s = createBoard({ boardId: "hp2b", title: "hp2b", policy: { aiAutoPick: true } });
r = applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Agent's own", sections: sec, checks: [{ text: "a", evidence: "run 7: green" }, { text: "b", evidence: "Run 7: green" }] } }], A("impl"));
check(!r.ok && /already has this exact proof/.test(r.message), "inline proof in upsert checks is held to the same rule", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Agent's own", sections: sec, checks: [{ text: "a", evidence: "Works fine" }] } }], A("impl"));
check(!r.ok && /shows nothing/.test(r.message), "and a stock phrase inline too", r.message);

s = fresh("hp3");
applyOps(s, [ev("K1", "export_test.py::test_opens_in_excel passed"), ev("K2", "totals_test.py: 12 sums match")], A("impl"));
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K3", unproven: "No screenshot tool in this session; I changed the label but did not see it rendered" }], A("impl"));
let k3 = s.cards["T-1"].checks[2];
check(r.ok && k3.unproven?.by === "impl" && /did not see it rendered/.test(k3.unproven.reason) && !k3.evidence, "the check is marked not proven, with why", k3);
check(s.activity.at(-1).op === "unproven" && s.activity.at(-1).to === "K3", "the activity log says it could not be proven", s.activity.at(-1));
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K3", text: "x", unproven: "y" }], A("impl"));
check(!r.ok && /not both/.test(r.message), "proof and unproven together are refused", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K3", unproven: "  " }], A("impl"));
check(!r.ok && !!s.cards["T-1"].checks[2].unproven, "an empty reason is refused", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1" }], A("impl"));
check(!r.ok && /text: null to clear/.test(r.message) && !!s.cards["T-1"].checks[0].evidence, "a call with neither never clears a proof by accident", r.message);

r = applyOps(s, [{ op: "recap", id: "T-1", result: "solved", lookedFor: "An export people can open.", found: "It opens and the totals match.", next: "Nothing." }, { op: "move", id: "T-1", column: "review" }], A("impl"));
check(!r.ok && /K3 could not be proven, so its result cannot be solved/.test(r.message) && s.cards["T-1"].column !== "review", "solved with a check not proven is refused", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", result: "partial", lookedFor: "An export people can open.", found: "It opens and the totals match.", next: "Someone has to look at the new label on screen." }, { op: "move", id: "T-1", column: "review" }], A("impl"));
check(r.ok && s.cards["T-1"].column === "review" && (r.notes ?? []).some((n) => /handed in with K3 not proven; the person sees why and decides/.test(n)), "partial goes in, and the reply says what is not proven", r.notes);

r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", summary: "The export works; the label was not seen.", note: "re-ran export_test.py" }], A("rev"));
check(!r.ok && /A person has to read T-1: nothing shows K3/.test(r.message), "a glance is refused while a check is not proven", r.message);
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", summary: "The export works; the label was not seen.", note: "re-ran export_test.py; K3 only read" }], A("rev"));
check(r.ok && s.cards["T-1"].aiReview?.effort === "read", "a high-confidence pass without effort becomes read, not glance", s.cards["T-1"].aiReview);
s.policy.autoComplete = true; s.policy.trustedReviewers = ["rev"];
check(!!autoCompleteBlocker(s, s.cards["T-1"]), "the board never completes it without a person", autoCompleteBlocker(s, s.cards["T-1"]));

s = fresh("hp6");
applyOps(s, [ev("K1", "export_test.py::test_opens_in_excel passed"), ev("K2", "totals_test.py: 12 sums match")], A("impl"));
r = applyOps(s, [ev("K3", "The plate now reads 'Answer: yes' (label.tsx line 12)")], A("impl"));
check(r.ok && (r.notes ?? []).some((n) => /If you did not see it \(on screen, or in a test that reads the page\), mark it unproven instead/.test(n)), "a screen check proven without a picture is told the honest way out", r.notes);
applyOps(s, [{ op: "recap", id: "T-1", result: "solved", lookedFor: "An export people can open.", found: "It opens and the totals match.", next: "Nothing." }, { op: "move", id: "T-1", column: "review" }], A("impl"));
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", summary: "It works.", note: "read the proofs" }], A("rev"));
check(!r.ok && /without a picture/.test(r.message), "and its reviewer cannot pass it at a glance", r.message);
s = fresh("hp6b");
applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", unproven: "Excel is not installed here" }], A("impl"));
r = applyOps(s, [ev("K1", "opened it in Excel 365 on my laptop: 3 sheets, no warnings")], riya);
check(r.ok && s.cards["T-1"].checks[0].evidence?.by === "riya" && !s.cards["T-1"].checks[0].unproven, "a person proving it clears the not proven mark", s.cards["T-1"].checks[0]);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K2", unproven: "no totals sheet yet" }, ev("K2", null)], A("impl"));
check(r.ok && !s.cards["T-1"].checks[1].unproven && !s.cards["T-1"].checks[1].evidence, "text: null clears a not proven mark as well", s.cards["T-1"].checks[1]);

s = createBoard({ boardId: "hp7", title: "hp7", policy: { aiAutoPick: true } });
applyOps(s, [1, 2, 3].map((n) => ({ op: "upsert", card: { id: `S-${n}`, title: `Step ${n}`, sections: sec } })), riya);
const same = { result: "solved", lookedFor: "Run the sweep step.", found: "The sweep step ran as planned.", next: "The person reviews and decides." };
r = applyOps(s, [{ op: "recap", id: "S-1", ...same }, { op: "recap", id: "S-2", ...same }, { op: "recap", id: "S-3", ...same }], A("impl"));
check(!r.ok && /S-1's recap already says exactly this/.test(r.message) && !s.cards["S-1"].recap, "the same found on three steps in one batch is refused, and nothing is written", r.message);
r = applyOps(s, [1, 2, 3].map((n) => ({ op: "recap", id: `S-${n}`, ...same, found: `Step ${n} moved ${n * 4} files and kept their dates.` })), A("impl"));
check(r.ok && s.cards["S-3"].recap?.next === same.next, "each step saying what it came to is taken, with the same next", r.message);
r = applyOps(s, [{ op: "recap", id: "S-2", ...same, found: "Step 1 moved 4 files and kept their dates." }], riya);
check(r.ok, "a person's own recap is never judged", r.message);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
