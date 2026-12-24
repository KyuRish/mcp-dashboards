// Plain-words recap required for a hand-in, rewritten after a send-back; AI reviews start with one plain sentence.
import { applyOps, createBoard, technicalIn } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "the export opens in a spreadsheet", evidence: "test export.spec.ts: pass" }];
const A = (actor, session = `s-${actor}`) => ({ actor, actorKind: "ai", session });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const RECAP = { result: "solved", lookedFor: "Why the monthly export would not open.", found: "The file was saved in a format spreadsheets do not read; it now opens.", next: "Nothing is left; it is ready for you to try." };
const recap = (id, parts = RECAP) => ({ op: "recap", id, ...parts });

const s = createBoard({ boardId: "recap", title: "Recap" });
applyOps(s, [{ op: "join" }], riya);
applyOps(s, ["T-1", "T-2", "T-3", "T-4"].map((id) => ({ op: "upsert", card: { id, title: id, estimate: 1, sections: sec, checks: PROVEN } })), riya);

let r = applyOps(s, [{ op: "claim", id: "T-1" }, { op: "move", id: "T-1", column: "review" }], A("ai-impl"));
check(!r.ok && /op recap/.test(r.message) && /plain/.test(r.message) && s.cards["T-1"].column !== "review", "an agent cannot hand work in without a recap", r.message);

const hard = [
  ["Fixed the parser in board-store.ts.", "board-store.ts"],
  ["Looked in src/charts/board for the cause.", "src/charts/board"],
  ["The bug sat at server.ts:2191.", "server.ts:2191"],
  ["Wrapped it in `try`.", "`"],
  ["See https://example.com/x for the log.", "https://example.com/x"],
  ["Edited export.ts.", "export.ts"],
  ["Edited the Export_Helper.js file.", "Export_Helper.js"],
];
for (const [text, frag] of hard) {
  const t = technicalIn(text);
  check(!!t.hard && t.hard.includes(frag), `hard: "${text}"`, t);
}
const soft = [
  ["Same problem as LT-1.", "LT-1"],
  ["Called get_board_state twice.", "get_board_state"],
  ["Rewrote handleBoardRequest so it waits.", "handleBoardRequest"],
  ["It used 12k tokens.", "12k tokens"],
  ["Reverted 4510b75 first.", "4510b75"],
  ["It now runs on Node.js.", "Node.js"],
];
for (const [text, frag] of soft) {
  const t = technicalIn(text);
  check(!t.hard && t.soft.some((x) => x.includes(frag)), `soft: "${text}"`, t);
}
const plain = [
  "The page now works on macOS and on an iPhone.",
  "It was fixed at 10:30 and checked again on 10/01/2026.",
  "The board stays up 24/7 and the export opens in Excel.",
  "Agents and people can now share one board; nothing else changed.",
];
for (const text of plain) { const t = technicalIn(text); check(!t.hard && !t.soft.length, `plain: "${text}"`, t); }
r = applyOps(s, [recap("T-1", { ...RECAP, found: "The fix is in export.ts and it works now." })], A("ai-impl"));
check(!r.ok && /for a person, not an engineer/.test(r.message) && /export\.ts/.test(r.message) && /what you found/.test(r.message), "an agent's technical recap is refused, naming the words and the part", r.message);
r = applyOps(s, [recap("T-1", { ...RECAP, next: "" })], A("ai-impl"));
check(!r.ok && /three parts/.test(r.message), "every part is needed", r.message);
r = applyOps(s, [recap("T-1", { ...RECAP, found: "word ".repeat(70) })], A("ai-impl"));
check(!r.ok && /at most 60 words/.test(r.message), "each part stays short", r.message);

r = applyOps(s, [recap("T-4", { ...RECAP, found: "Same cause as LT-1; it used 12k tokens and now works.", result: "solved" })], A("ai-impl"));
check(r.ok && /saved, but your recap has technical words/.test((r.notes ?? []).join(" ")) && /LT-1/.test((r.notes ?? []).join(" ")), "a soft word is saved with a note to the agent", { ok: r.ok, notes: r.notes, m: r.message });
check(s.cards["T-4"].recap?.found.includes("LT-1") && s.cards["T-4"].recap.marks?.length === 2 && s.cards["T-4"].recap.marks.some((m) => m.includes("12k tokens")), "the marks are stored on the recap", s.cards["T-4"].recap);
r = applyOps(s, [recap("T-3", { ...RECAP, found: "The export now works for everyone who asked." })], riya);
check(r.ok && !s.cards["T-3"].recap.marks, "a plain recap carries no marks");
r = applyOps(s, [recap("T-3", { ...RECAP, found: "Fixed export.ts and https://x.io/a.", result: "solved" })], A("ai-impl"));
check(!r.ok && /web address|file name/.test(r.message), "a hard word still refuses even beside soft ones", r.message);

r = applyOps(s, [recap("T-1"), { op: "move", id: "T-1", column: "review" }], A("ai-impl"));
const c1 = () => s.cards["T-1"];
check(r.ok && c1().column === "review" && c1().recap?.found === RECAP.found && c1().recap.by === "ai-impl", "the recap and the hand-in go together", r.message);
check(s.activity.some((a) => a.op === "recap" && a.id === "T-1" && a.title === RECAP.found), "the history shows what it found, in plain words");

r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", note: "export.spec.ts passes; checked the header row" }], A("rev-1"));
check(!r.ok && /summary/.test(r.message), "a review without a plain summary is refused", r.message);
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", summary: "Checked in export.spec.ts.", note: "x" }], A("rev-1"));
check(!r.ok && /for a person/.test(r.message), "a technical summary is refused", r.message);
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "glance", summary: "The export opens and the numbers match; nothing to worry about.", note: "export.spec.ts passes; checked the header row" }], A("rev-1"));
check(r.ok && c1().aiReview?.summary?.startsWith("The export opens") && c1().aiReview.note?.includes("export.spec.ts") && c1().reviews.at(-1).summary === c1().aiReview.summary, "the plain summary leads, the note keeps the detail", c1().aiReview);
check(s.activity.at(-1).title === c1().aiReview.summary, "the history shows the plain summary");

const r5 = applyOps(s, [{ op: "move", id: "T-4", column: "review" }], A("ai-impl"));
if (r5.ok) {
  const rv = applyOps(s, [{ op: "review", id: "T-4", verdict: "pass", confidence: "high", effort: "glance", summary: "Matches LT-1 and the export opens.", note: "checked" }], A("rev-2"));
  check(rv.ok && s.cards["T-4"].aiReview.marks?.some((m) => m.includes("LT-1")) && s.cards["T-4"].reviews.at(-1).marks?.length === 1 && /review summary/.test((rv.notes ?? []).join(" ")), "a soft word in a review summary is saved, marked and reported", { m: rv.message, notes: rv.notes });
}

applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", note: "The totals row is missing" }], riya);
r = applyOps(s, [{ op: "claim", id: "T-1" }, { op: "move", id: "T-1", column: "review" }], A("ai-impl"));
check(!r.ok && /from before it was sent back/.test(r.message), "a recap from before a send-back does not hand the work in again", r.message);
r = applyOps(s, [{ op: "claim", id: "T-1" }, recap("T-1", { ...RECAP, found: "The totals row was missing; it is there now." }), { op: "move", id: "T-1", column: "review" }], A("ai-impl"));
check(r.ok && s.cards["T-1"].column === "review" && /totals row/.test(s.cards["T-1"].recap.found), "a new recap does", r.message);

r = applyOps(s, [{ op: "move", id: "T-2", column: "review" }], riya);
check(r.ok && s.cards["T-2"].column === "review", "a person moves work to Review without a recap", r.message);
r = applyOps(s, [recap("T-3", { ...RECAP, found: "Fixed in export.ts." })], riya);
check(r.ok && s.cards["T-3"].recap.found === "Fixed in export.ts.", "a person's recap is taken as written", r.message);

const loose = createBoard({ boardId: "loose", title: "Loose" });
applyOps(loose, [{ op: "join" }], riya);
applyOps(loose, [{ op: "set_policy", policy: { requireDescription: false } }, { op: "upsert", card: { id: "L-1", title: "L-1" } }], riya);
r = applyOps(loose, [{ op: "claim", id: "L-1" }, { op: "move", id: "L-1", column: "review" }], A("ai-impl"));
check(r.ok && loose.cards["L-1"].column === "review", "without required descriptions a hand-in needs no recap", r.message);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
