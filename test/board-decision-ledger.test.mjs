// Decision ledger: records, replacements, provenance, scope inheritance, the Answer action and hidden scope.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../dist/board/board-store.js";

const { applyOps, createBoard, saveBoard, loadBoard } = store;
// Missing from an older build: its checks fail one by one instead of the whole file.
const cardDecisions = store.cardDecisions ?? (() => ({ current: [], earlier: [] }));
const decisionLinks = store.decisionLinks ?? (() => null);
const basisOf = store.basisOf ?? (() => "");

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const impl = A("impl", "chat-impl"), other = A("other", "chat-other");
// An absent record reads as empty, so a missing feature fails its checks instead of stopping the file.
const D = (s, id) => s.decisions?.[id] ?? { missing: true, log: [], scope: [] };

function setup(policy = {}) {
  const s = createBoard({ boardId: "ledger", title: "Ledger", policy });
  applyOps(s, [
    { op: "upsert", card: { id: "T-1", title: "Show the total", sections: sec, checks: ["the page shows the total", "the total matches the ledger"] } },
    { op: "upsert", card: { id: "T-2", title: "Export the total", sections: sec, checks: ["the export has the total"] } },
    { op: "upsert", card: { id: "T-3", title: "Name the total", sections: sec, checks: ["the label reads Total"] } },
  ], riya);
  applyOps(s, [{ op: "claim", id: "T-1" }, { op: "evidence", id: "T-1", check: "K1", text: "test total_shown: pass" }], impl);
  return s;
}

let s = setup();
const solution = s.cards["T-1"].sections.solution.text;
let r = applyOps(s, [{ op: "decide", id: "T-1", text: "Round the total to whole units." }], impl);
check(r.ok && D(s, "D1")?.status === "governing" && D(s, "D1").source === "ai" && D(s, "D1").by === "impl" && D(s, "D1").kind === "ai", "the holder's own choice governs without a person confirming it", r.message ?? D(s, "D1"));
check(JSON.stringify(D(s, "D1")?.scope) === '["T-1"]' && s.decisionSeq === 1 && (s.cards["T-1"].decisions ?? []).includes("D1"), "scope defaults to the current ticket and the id is monotonic", D(s, "D1"));
check((s.cards["T-1"].align ?? []).some((i) => i.d === "D1" && i.part === "*" && !i.done), "its scope needs alignment", s.cards["T-1"].align);

const before = JSON.stringify({ sections: s.cards["T-1"].sections, checks: s.cards["T-1"].checks, claim: s.cards["T-1"].claim });
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Show the total in red." }], other);
check(r.ok && D(s, "D2")?.status === "pending" && D(s, "D2").source === "ai", "a non-holder's own choice cannot govern by being recorded", r.message ?? D(s, "D2"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "The person said: show a currency sign.", maker: "riya" }], other);
check(r.ok && D(s, "D3")?.status === "pending" && D(s, "D3").source === "reported" && D(s, "D3").maker === "riya", "a non-holder may report a person's choice without the claim; it stays pending", r.message ?? D(s, "D3"));
check(JSON.stringify({ sections: s.cards["T-1"].sections, checks: s.cards["T-1"].checks, claim: s.cards["T-1"].claim }) === before && s.cards["T-1"].sections.solution.text === solution, "reporting edits none of the holder's work", s.cards["T-1"]);
check(!(s.cards["T-1"].align ?? []).some((i) => i.d === "D2" || i.d === "D3"), "a pending record asks no alignment of its own");
r = applyOps(s, [{ op: "decide", id: "T-1", act: "confirm", decision: "D3" }], other);
check(!r.ok && r.error === "forbidden", "an agent cannot confirm a person's choice", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", act: "withdraw", decision: "D3" }], impl);
check(!r.ok && D(s, "D3").status === "pending", "an agent cannot withdraw another's report", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", act: "withdraw", decision: "D3", why: "I misread the chat." }], other);
check(r.ok && D(s, "D3").status === "withdrawn" && D(s, "D3").log.some((e) => e.to === "withdrawn" && e.by === "other" && /misread/.test(e.why ?? "")), "the reporter withdraws its own report, with history", r.message ?? D(s, "D3"));
r = applyOps(s, [{ op: "decide", id: "T-1", act: "reject", decision: "D2", why: "Keep the current colour." }], riya);
check(r.ok && D(s, "D2").status === "rejected" && D(s, "D2").text === "Show the total in red.", "a person rejects a pending choice; its text stays in the ledger", r.message ?? D(s, "D2"));

const alignBefore = JSON.stringify(s.cards["T-1"].align), basisBefore = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "decide", id: "T-1", act: "confirm", decision: "D1" }], riya);
check(r.ok && D(s, "D1").source === "human" && D(s, "D1").status === "governing" && D(s, "D1").log.some((e) => e.to === "confirmed" && e.by === "riya"), "a person confirms an agent's governing choice", r.message ?? D(s, "D1"));
check(JSON.stringify(s.cards["T-1"].align) === alignBefore && basisOf(s.cards["T-1"]) === basisBefore && basisBefore !== "", "confirming identical content leaves alignment and the read basis alone", { alignBefore, after: s.cards["T-1"].align, basisBefore });

r = applyOps(s, [{ op: "decide", id: "T-1", text: "Round the total to tenths.", replaces: ["D1"] }], impl);
check(r.ok && D(s, "D4")?.status === "pending" && D(s, "D1").status === "governing", "an agent's replacement of a person's choice stays pending", r.message ?? [D(s, "D1"), D(s, "D4")]);
r = applyOps(s, [{ op: "decide", id: "T-1", act: "reject", decision: "D4", why: "Whole units stay." }], riya);
check(r.ok && D(s, "D4").status === "rejected" && D(s, "D1").status === "governing" && !D(s, "D1").replacedBy, "Keep current choice: rejected, and the old choice still governs", [D(s, "D1"), D(s, "D4")]);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Round the total to tenths.", replaces: ["D1"] }], impl);
r = applyOps(s, [{ op: "decide", id: "T-1", act: "confirm", decision: "D5" }], riya);
check(r.ok && D(s, "D5").status === "governing" && D(s, "D5").source === "human" && D(s, "D1").status === "superseded" && D(s, "D1").replacedBy === "D5", "Accept change: the replacement governs and the old one is superseded", r.message ?? [D(s, "D1"), D(s, "D5")]);
check(D(s, "D1").text === "Round the total to whole units." && JSON.stringify(D(s, "D5").scope) === '["T-1"]', "the old record's text is unchanged and the replacement inherits its scope", [D(s, "D1"), D(s, "D5")]);
check(JSON.stringify(decisionLinks(s, "D5")) === '{"previous":["D1"]}' && decisionLinks(s, "D1")?.next === "D5", "history links run both ways", [decisionLinks(s, "D5"), decisionLinks(s, "D1")]);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Another change.", replaces: ["D1"] }], riya);
check(!r.ok && /D1/.test(r.message ?? ""), "only the current record can be replaced", r.message);

s = setup();
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals use whole units everywhere.", scope: ["T-1", "T-2:solution"] }], impl);
check(r.ok && D(s, "D1")?.status === "governing" && (s.cards["T-2"].align ?? []).some((i) => i.d === "D1" && i.part === "solution"), "an authorized agent's choice covers an unclaimed ticket it may work on", r.message ?? s.cards["T-2"]);
check(r.changed.includes("T-1") && r.changed.includes("T-2") && (s.cards["T-2"].decisions ?? []).includes("D1"), "every ticket in scope changes", r.changed);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals use tenths.", replaces: ["D1"], scope: ["T-1"] }], impl);
check(!r.ok && /T-2:solution/.test(r.message ?? ""), "a replacement cannot silently drop part of the old scope", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals use tenths.", replaces: ["D1"], scope: ["T-1"], drop: [{ part: "T-2:solution", why: "The export keeps whole units." }] }], impl);
check(r.ok && D(s, "D2")?.status === "governing" && D(s, "D2").dropped?.[0]?.part === "T-2:solution" && D(s, "D1").status === "superseded", "a removed part needs an explicit disposition, kept on the record", r.message ?? D(s, "D2"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals use hundredths.", replaces: ["D2"] }], impl);
check(r.ok && JSON.stringify(D(s, "D3")?.scope) === '["T-1"]', "omitted scope inherits the replaced record's scope", D(s, "D3"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Covers a part that is not there.", scope: ["T-1:K9"] }], impl);
check(!r.ok, "a scope part must exist on the ticket", r.message);
r = applyOps(s, [{ op: "comment", id: "T-1", text: "We decided to use whole units." }], impl);
check(Object.keys(s.decisions ?? {}).length === 3, "a comment never becomes a decision", Object.keys(s.decisions ?? {}));

s = setup();
applyOps(s, [{ op: "upsert", card: { id: "T-3", decision: "Which label should the total use?" } }], A("pm"));
r = applyOps(s, [{ op: "decide", id: "T-3", act: "answer", text: "Use the word Total.", info: true }], riya);
const ans = D(s, "D1");
check(r.ok && ans?.status === "governing" && ans.source === "human" && ans.info === true && ans.answers?.card === "T-3" && ans.answers.by === "pm", "Answer records a governing human choice", r.message ?? ans);
check(!s.cards["T-3"].decision && (s.cards["T-3"].comments ?? []).some((c) => c.by === "riya" && /^@pm Use the word Total\./.test(c.text)), "and clears the question and tells the asker, in one action", s.cards["T-3"]);
check(!(s.cards["T-3"].align ?? []).length, "an informational answer needs no alignment", s.cards["T-3"].align);
r = applyOps(s, [{ op: "decide", id: "T-3", act: "answer", text: "Again." }], riya);
check(!r.ok, "there is nothing to answer without a question", r.message);
applyOps(s, [{ op: "upsert", card: { id: "T-2", decision: "Which export format?" } }], A("pm"));
r = applyOps(s, [{ op: "decide", id: "T-2", act: "answer", text: "Use a spreadsheet." }], A("pm"));
check(!r.ok && r.error === "forbidden" && !!s.cards["T-2"].decision, "only a person answers", r.message);
r = applyOps(s, [{ op: "decide", id: "T-2", act: "answer", text: "Use a spreadsheet." }], riya);
check(r.ok && (s.cards["T-2"].align ?? []).some((i) => i.d === "D2" && !i.done), "a choice answer asks for alignment", s.cards["T-2"].align);

s = setup();
applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Private pricing", sections: sec, hiddenFromAi: true } }], riya);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Use the private rate.", scope: ["T-1", "T-9"] }], riya);
check(r.ok && D(s, "D1")?.status === "governing", "a person records a choice that also covers a hidden ticket", r.message);
const seen = cardDecisions(s, s.cards["T-1"], true).current[0];
check(seen?.id === "D1" && seen.hidden === true && !("text" in seen) && !JSON.stringify(seen).includes("T-9"), "an agent sees no text or hidden ticket of a mixed-scope record", seen);
check(cardDecisions(s, s.cards["T-1"], false).current[0]?.text === "Use the private rate.", "a person reads it whole");
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "Already right." }] }], { ...impl, basis: [basisOf(s.cards["T-1"])] });
check(!r.ok && r.error === "forbidden" && /cannot see/.test(r.message ?? "") && !/T-9|private/.test(r.message ?? ""), "an agent cannot reconcile a record covering hidden work, and is not told what it covers", r.message);
check(!JSON.stringify(s.activity.filter((x) => !x.hidden)).includes("private rate") && s.activity.some((x) => x.op === "decide" && x.to === "D1" && x.hidden), "the record's activity carries no decision text and is hidden from agents", s.activity.filter((x) => x.op === "decide"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Covers hidden work.", scope: ["T-1", "T-9"] }], impl);
check(!r.ok && !/Private pricing/.test(r.message ?? ""), "an agent cannot name a hidden ticket in scope", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Replace it.", replaces: ["D1"] }], impl);
check(!r.ok && !/T-9|private/.test(r.message ?? ""), "nor replace a record covering hidden work", r.message);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Choice 1." }], impl);
for (let i = 2; i <= 40; i++) applyOps(s, [{ op: "decide", id: "T-1", text: `Choice ${i}.`, replaces: [`D${i - 1}`] }], impl);
check(Object.keys(s.decisions ?? {}).length === 40 && D(s, "D1")?.text === "Choice 1." && D(s, "D40")?.status === "governing", "no record is pruned", Object.keys(s.decisions ?? {}).length);
const hist = cardDecisions(s, s.cards["T-1"], false);
check(hist.current.length === 1 && hist.current[0].id === "D40" && hist.earlier.length === 39 && hist.earlier[0] === "D39", "the ticket lists its current choice first, then earlier ids", hist);
applyOps(s, [{ op: "decide", id: "T-2", text: "Export choice.", scope: ["T-2"] }], riya);
applyOps(s, [{ op: "remove", id: "T-2" }], riya);
check(D(s, "D41")?.scope?.[0] === "T-2" && !s.cards["T-2"], "a deleted ticket's decision stays as history, without the ticket", D(s, "D41"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-ledger-test-"));
const file = path.join(tmp, "ledger.json");
await saveBoard(file, s);
const back = await loadBoard(file);
check(back?.decisionSeq === 41 && back.decisions?.D40?.status === "governing" && back.decisions.D1.replacedBy === "D2", "the ledger survives a restart", back?.decisionSeq);
r = applyOps(back, [{ op: "decide", id: "T-1", text: "After restart.", replaces: ["D40"] }], impl);
check(r.ok && back.decisions?.D42?.status === "governing", "ids continue after a restart", r.message);
fs.rmSync(tmp, { recursive: true, force: true });

s = setup();
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Use the layout in the picture.", images: [{ file: "0123456789abcdef01234567.png", type: "png", bytes: 10 }] }], riya);
check(r.ok && D(s, "D1")?.images?.[0]?.file === "0123456789abcdef01234567.png", "a decision keeps its pictures", r.message ?? D(s, "D1"));

s = setup();
s.decisions = { D1: { id: "D1", text: "Kept from before.", scope: ["T-1"], source: "human", by: "riya", kind: "human", at: "2026-01-01T00:00:00.000Z", v: 1, status: "governing", log: [] } };
s.cards["T-1"].decisions = ["D1"];
s.decisionSeq = 0; // fixture: a ledger whose counter fell behind
r = applyOps(s, [{ op: "decide", id: "T-1", text: "A new choice." }], riya);
check(r.ok && D(s, "D1").text === "Kept from before." && D(s, "D2")?.text === "A new choice." && s.decisionSeq === 2, "a new id never reuses one the ledger holds", [r.message, Object.keys(s.decisions ?? {})]);
const act = s.activity.find((x) => x.op === "decide" && x.to === "D2");
check(!!act && act.id === "T-1" && act.detail === "governing" && !JSON.stringify(act).includes("A new choice"), "decision activity names the ticket, the record and its state, never its text", act);

s = setup();
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Whole ticket.", scope: [" T-1 ", "T-1"] }], riya);
check(r.ok && JSON.stringify(D(s, "D1").scope) === '["T-1"]', "the same scope entry written twice is one entry", D(s, "D1"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Only the solution.", replaces: ["D1"], scope: ["T-1:solution"] }], riya);
check(!r.ok && /T-1/.test(r.message ?? ""), "narrowing a whole-ticket choice to one part needs a disposition for the rest", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Only the solution.", replaces: ["D1"], scope: ["T-1:solution"], drop: [{ part: "T-1", why: "Only the solution follows it now." }] }], riya);
check(r.ok && D(s, "D2").dropped?.[0]?.part === "T-1", "with one the narrower choice replaces it", r.message ?? D(s, "D2"));
r = applyOps(s, [{ op: "decide", id: "T-1", text: "The whole ticket again.", replaces: ["D2"], scope: ["T-1"] }], riya);
check(r.ok && JSON.stringify(D(s, "D3").scope) === '["T-1"]', "widening a part to the whole ticket covers it without a disposition", r.message ?? D(s, "D3"));
const hist3 = cardDecisions(s, s.cards["T-1"], false);
check(hist3.current[0]?.id === "D3" && hist3.earlier.join() === "D2,D1" && JSON.stringify(decisionLinks(s, "D2")) === '{"previous":["D1"],"next":"D3"}', "whole-ticket and part records share one history", [hist3, decisionLinks(s, "D2")]);

s = setup();
applyOps(s, [{ op: "upsert", card: { id: "A:B", title: "A ticket with a colon", sections: sec, checks: ["it works"] } }], riya);
r = applyOps(s, [{ op: "decide", id: "A:B", text: "Colon ids stay whole.", scope: ["A:B", "A:B:solution", "A:B:K1"] }], riya);
check(r.ok && (s.cards["A:B"].align ?? []).map((i) => i.part).join() === "*,solution,K1", "a ticket id with a colon resolves to the ticket and its parts", r.message ?? s.cards["A:B"].align);
r = applyOps(s, [{ op: "decide", id: "A:B", text: "No such part.", scope: ["A:B:K7"] }], riya);
check(!r.ok && /A:B has no check K7/.test(r.message ?? ""), "a missing part of such a ticket is named exactly", r.message);

s = setup();
applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Private pricing", sections: sec, hiddenFromAi: true } }], riya);
applyOps(s, [{ op: "decide", id: "T-1", text: "Use the private rate.", scope: ["T-1", "T-9"] }], riya);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Public wording.", replaces: ["D1"], scope: ["T-1"], drop: [{ part: "T-9", why: "The private sheet goes its own way." }] }], riya);
check(r.ok && JSON.stringify(D(s, "D2").scope) === '["T-1"]', "a person replaces it with a public-scope record that drops the hidden ticket", r.message);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Public wording, again.", replaces: ["D2"] }], riya);
const aiView = cardDecisions(s, s.cards["T-1"], true);
check(r.ok && aiView.current[0]?.id === "D3" && aiView.current[0].hidden === true && !JSON.stringify(aiView).includes("T-9") && !JSON.stringify(aiView).includes("private"), "an agent sees neither the dropped hidden ticket nor anything down the replacement chain", aiView);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Try to replace it.", replaces: ["D3"] }], impl);
check(!r.ok && !/T-9|private|Public wording/.test(r.message ?? ""), "nor act on it", r.message);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Both tickets.", scope: ["T-1", "T-2"] }], riya);
applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Private pricing", sections: sec, hiddenFromAi: true } }], riya);
applyOps(s, [{ op: "decide", id: "T-1", text: "With the hidden one.", scope: ["T-1", "T-9"] }], riya);
applyOps(s, [{ op: "remove", id: "T-2" }, { op: "remove", id: "T-9" }], riya);
const afterRemove = cardDecisions(s, s.cards["T-1"], true).current;
check(afterRemove.find((d) => d.id === "D1")?.text === "Both tickets." && afterRemove.find((d) => d.id === "D2")?.hidden === true, "a ticket deleted while visible stays readable history; one deleted while hidden stays hidden", afterRemove);

s = setup();
applyOps(s, [{ op: "upsert", card: { id: "T-3", decision: "Which label should the total use?" } }], A("pm"));
s.cards["T-3"].comments = Array.from({ length: 1000 }, (_, i) => ({ id: `C${i + 1}`, by: "riya", kind: "human", text: `note ${i}`, at: "2026-01-01T00:00:00.000Z", v: 1 }));
r = applyOps(s, [{ op: "decide", id: "T-3", act: "answer", text: "Use the word Total.", info: true }], riya);
check(r.ok && !s.cards["T-3"].decision && D(s, "D1").answers?.by === "pm" && (r.notes ?? []).some((n) => /D1/.test(n)), "a full comment list does not stop the answer; it reaches the asker through the record", r.message ?? r.notes);

if (fails) { console.error(`\n${fails} check(s) failed`); process.exitCode = 1; } else console.log("\nall decision ledger checks passed");
