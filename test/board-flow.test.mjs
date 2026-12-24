// Board store flow: columns, ids, claims, peer review, labels, re-render and cross-process writes.
import { applyOps, createBoard, fillOnlyInput, summarizeBoard, boardHealth, nextCardId, withBoardFile, loadBoard, saveBoard, updateBoardMeta } from "../dist/board/board-store.js";
import { fork } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

const HERE = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra ? JSON.stringify(extra).slice(0, 400) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];

if (process.argv[2] === "child") {
  // Cross-process writer: N increments through the real lock path.
  const [file, who, n] = process.argv.slice(3);
  for (let i = 0; i < Number(n); i++) {
    await withBoardFile(file, async () => {
      const s = await loadBoard(file);
      const r = applyOps(s, [{ op: "upsert", card: { id: `${who}-${i}`, title: `${who} ${i}`, sections: sec, checks: PROVEN } }], { actor: who });
      if (!r.ok) throw new Error(r.message);
      await saveBoard(file, s);
    });
  }
  process.exit(0);
}

let s = createBoard({ boardId: "t", title: "T" });
check(s.columns.map((c) => `${c.id}:${c.label}`).join() === "todo:To Do,in_progress:In Progress,review:Review,done:Done", "default columns: To Do, In Progress, Review, Done", s.columns);
check(s.policy.aiPeerReview && s.policy.aiAutoPick && s.estimateUnit === "points", "defaults: aiPeerReview, aiAutoPick, estimateUnit points");

let r = applyOps(s, [{ op: "upsert", card: { id: "MD-7", title: "seed", sections: sec, checks: PROVEN } }, { op: "upsert", card: { title: "no id 1", sections: sec, checks: PROVEN } }, { op: "upsert", card: { title: "no id 2", sections: sec, checks: PROVEN } }], { actor: "planner" });
check(r.ok && s.cards["MD-8"] && s.cards["MD-9"] && r.notes?.includes("created MD-8"), "upsert without id allocates MD-8, MD-9 in one batch", r);
r = applyOps(s, [{ op: "remove", id: "MD-9" }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(nextCardId(s) === "MD-10", "a deleted id is never handed out again", nextCardId(s));

r = applyOps(s, [{ op: "claim", id: "MD-7" }], { actor: "agent-a" });
check(r.ok && s.cards["MD-7"].column === "in_progress" && s.cards["MD-7"].owner === "agent-a" && s.cards["MD-7"].workers.includes("agent-a"), "claim: agent-a owns and starts MD-7", r);
r = applyOps(s, [{ op: "claim", id: "MD-7" }], { actor: "agent-b" });
check(!r.ok && r.error === "forbidden" && /being worked on by agent-a/.test(r.message), "claim: agent-b refused on agent-a's ticket, naming who works on it", r);
applyOps(s, [{ op: "upsert", card: { id: "MD-20", title: "blocked one", blockedBy: ["MD-8"], sections: sec, checks: PROVEN } }], { actor: "planner" });
r = applyOps(s, [{ op: "claim", id: "MD-20" }], { actor: "agent-b" });
check(!r.ok && /blocked by MD-8/.test(r.message), "claim: refused while blocked", r);
r = applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
r = applyOps(s, [{ op: "claim", id: "MD-8" }], { actor: "agent-b" });
check(!r.ok && /only lets the AI start tickets a human queued/.test(r.message), "claim: aiAutoPick off refuses an unqueued ticket", r);
applyOps(s, [{ op: "pick", id: "MD-8", now: true }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(s.cards["MD-8"].queued?.now === true, "pick now: marked do-now");
r = applyOps(s, [{ op: "claim", id: "MD-8" }], { actor: "agent-b" });
check(r.ok && !s.cards["MD-8"].queued && s.cards["MD-8"].owner === "agent-b", "claim: queued ticket taken, off the queue", r);
applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: true } }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });

r = applyOps(s, [{ op: "recap", id: "MD-7", ...PLAIN }, { op: "move", id: "MD-7", column: "done" }], { actor: "agent-a" });
check(r.ok && s.cards["MD-7"].column === "review" && s.cards["MD-7"].aiReview?.status === "pending", "AI done -> Review, AI review pending", { r, col: s.cards["MD-7"].column });
r = applyOps(s, [{ op: "review", id: "MD-7", verdict: "pass", summary: "A plain summary for the person." }], { actor: "agent-a" });
check(!r.ok && /a different AI has to review it/.test(r.message), "self-review refused", r);
r = applyOps(s, [{ op: "move", id: "MD-7", column: "done" }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(!r.ok && /needs an AI peer review/.test(r.message), "human cannot approve before the AI peer review", r);
r = applyOps(s, [{ op: "review", id: "MD-7", verdict: "changes", summary: "A plain summary for the person." }], { actor: "agent-b" });
check(!r.ok && r.error === "invalid", "changes without a note refused", r);
r = applyOps(s, [{ op: "review", id: "MD-7", verdict: "changes", summary: "A plain summary for the person.", note: "tests missing" }], { actor: "agent-b" });
check(r.ok && s.cards["MD-7"].column === "in_progress" && s.cards["MD-7"].aiReview?.status === "changes", "changes: back to In Progress with the note", s.cards["MD-7"]);
let d = summarizeBoard(s, undefined, true, "agent-a");
check(/WAITING FOR YOUR PICKUP[\s\S]*MD-7[^\n]*agent-b sent it back[^\n]*tests missing/.test(d), "digest tells agent-a it was sent back and waits for pickup", d);
r = applyOps(s, [{ op: "claim", id: "MD-7" }, { op: "recap", id: "MD-7", ...PLAIN }, { op: "move", id: "MD-7", column: "review" }], { actor: "agent-a" });
check(r.ok && s.cards["MD-7"].column === "review" && s.cards["MD-7"].aiReview?.status === "pending", "AI moving it to Review waits for an AI review there", { r, c: s.cards["MD-7"].column });
d = summarizeBoard(s, undefined, true, "agent-b");
check(/AI PEER REVIEW NEEDED/.test(d) && /MD-7/.test(d.split("AI PEER REVIEW NEEDED")[1] ?? ""), "digest asks agent-b to review MD-7", d);
d = summarizeBoard(s, undefined, true, "agent-a");
check(!/AI PEER REVIEW NEEDED/.test(d) && /Your work waiting for another AI's review: MD-7/.test(d), "digest does not ask agent-a to review its own work", d);
r = applyOps(s, [{ op: "review", id: "MD-7", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", note: "looks right" }], { actor: "agent-b" });
check(r.ok && s.cards["MD-7"].column === "review" && s.cards["MD-7"].aiReview?.status === "passed", "pass: stays in Review for the human", s.cards["MD-7"]);
check(boardHealth(s).inReview.includes("MD-7"), "health: awaiting human review");
r = applyOps(s, [{ op: "move", id: "MD-7", column: "done" }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(r.ok && s.cards["MD-7"].column === "done" && s.cards["MD-7"].reviews.map((x) => x.verdict).join() === "changes,pass,approve", "human approves into Done; review history kept", s.cards["MD-7"].reviews);

applyOps(s, [{ op: "recap", id: "MD-8", ...PLAIN }, { op: "move", id: "MD-8", column: "done" }], { actor: "agent-b" });
check(applyOps(s, [{ op: "review", id: "MD-8", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", note: "small change" }], { actor: "agent-a" }).ok, "agent-a passes MD-8");
r = applyOps(s, [{ op: "review", id: "MD-8", verdict: "changes", summary: "A plain summary for the person.", note: "wrong colour" }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(r.ok && s.cards["MD-8"].column === "in_progress" && !s.cards["MD-8"].aiReview, "human send-back: back to work, AI pass cleared", s.cards["MD-8"]);

const H1 = { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" };
const g = createBoard({ boardId: "g", title: "G" });
applyOps(g, [{ op: "upsert", card: { id: "G-1", title: "one", sections: sec, checks: PROVEN } }], H1);
applyOps(g, [{ op: "claim", id: "G-1" }, { op: "recap", id: "G-1", ...PLAIN }, { op: "move", id: "G-1", column: "done" }], { actor: "agent-a" });
check(g.cards["G-1"].column === "review" && g.cards["G-1"].aiReview?.status === "pending", "an AI hand-in lands in Review, waiting for an AI review", g.cards["G-1"]);
r = applyOps(g, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", note: "all four sections met" }], { actor: "agent-b" });
check(!r.ok && /confidence/.test(r.message), "a pass without a confidence level is refused", r.message);
r = applyOps(g, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", note: "one-line fix with a test" }], { actor: "agent-b" });
check(r.ok && g.cards["G-1"].column === "review" && g.cards["G-1"].aiReview?.confidence === "high" && g.cards["G-1"].aiReview?.effort === "glance", "a pass stays in Review with its grade; high confidence reads at a glance", g.cards["G-1"].aiReview);
check(/Awaiting human review: G-1 \(AI: high confidence, glance\)/.test(summarizeBoard(g, undefined, true, "agent-c")), "the digest shows the grade");
r = applyOps(g, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "sure", note: "x" }], { actor: "agent-c" });
check(!r.ok && /confidence must be/.test(r.message), "an unknown confidence level is refused", r.message);
applyOps(g, [{ op: "upsert", card: { id: "G-2", title: "a human's task", sections: sec, checks: PROVEN, column: "in_progress" } }, { op: "move", id: "G-2", column: "review" }], H1);
check(g.cards["G-2"].aiReview?.status === "pending", "a person's own work entering Review is queued for an AI review too", g.cards["G-2"].aiReview);
r = applyOps(g, [{ op: "review", id: "G-2", verdict: "changes", summary: "A plain summary for the person.", note: "the Value is not met" }], { actor: "agent-b" });
check(r.ok && g.cards["G-2"].column === "review" && g.cards["G-2"].aiReview?.status === "changes", "an AI finding problems in a person's work leaves it in Review for them", g.cards["G-2"].column);
check(applyOps(g, [{ op: "move", id: "G-2", column: "done" }], H1).ok, "and the person can still approve their own work");
const cols = createBoard({ boardId: "g2", title: "G2", columns: [{ id: "todo", label: "To Do" }, { id: "doing", label: "Doing" }, { id: "ai", label: "AI Review", review: "ai" }, { id: "rev", label: "Review", review: "human" }, { id: "done", label: "Done" }] }).columns;
check(cols.map((c) => c.id).join() === "todo,doing,rev,done", "an AI review column passed in folds into Review", cols);
const oldPlan = [{ id: "todo", label: "To Do", kind: "unstarted" }, { id: "in_progress", label: "In Progress", kind: "started" }, { id: "ai_review", label: "AI Review", kind: "started", review: "ai" }, { id: "review", label: "Human Review", kind: "started", review: "human" }, { id: "done", label: "Done", kind: "done" }];
const um = updateBoardMeta(g, { columns: oldPlan }, "agent-a");
check(!um.changed && g.columns.find((c) => c.id === "review")?.label === "Review", "re-rendering an old plan with AI Review and Human Review changes nothing", { um, cols: g.columns });
const oldFile = path.join(os.tmpdir(), `board-old-${process.pid}.json`);
const old = createBoard({ boardId: "old", title: "Old" });
old.columns = [{ id: "todo", label: "To Do", kind: "unstarted" }, { id: "in_progress", label: "In Progress", kind: "started" }, { id: "ai_review", label: "AI Review", kind: "started", review: "ai" }, { id: "review", label: "Human Review", kind: "started", review: "human" }, { id: "done", label: "Done", kind: "done" }];
applyOps(old, [{ op: "upsert", card: { id: "O-1", title: "waits for AI review", sections: sec, checks: PROVEN, column: "ai_review" } }], H1);
fs.writeFileSync(oldFile, JSON.stringify(old));
const loaded = await loadBoard(oldFile);
fs.rmSync(oldFile, { force: true });
check(loaded.columns.map((c) => `${c.id}:${c.label}`).join() === "todo:To Do,in_progress:In Progress,review:Review,done:Done" && loaded.cards["O-1"].column === "review" && loaded.cards["O-1"].aiReview?.status === "pending", "an old board loads with one Review column, its AI Review tickets in it", { cols: loaded.columns.map((c) => c.id), card: loaded.cards["O-1"] });

r = applyOps(s, [{ op: "progress", id: "MD-8", note: "fixing the colour" }], { actor: "agent-b" });
check(r.ok && s.cards["MD-8"].claim?.by === "agent-b" && s.cards["MD-8"].progress?.note === "fixing the colour", "a progress note takes back a sent-back ticket", r);
r = applyOps(s, [{ op: "claim", id: "MD-8" }, { op: "progress", id: "MD-8", note: "fixing the colour" }], { actor: "agent-b" });
check(r.ok && s.cards["MD-8"].progress?.note === "fixing the colour" && s.cards["MD-8"].claim?.by === "agent-b", "progress note stored once the sent-back ticket is claimed", r);
r = applyOps(s, [{ op: "upsert", card: { id: "MD-50", title: "human task", column: "in_progress" } }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
s.cards["MD-50"].updatedAt = s.cards["MD-50"].movedAt = new Date(Date.now() - 3 * 86400000).toISOString();
check(r.ok && boardHealth(s).idle.includes("MD-50") && !boardHealth(s).idle.includes("MD-8"), "health: a human's ticket is idle after a day; an agent's claimed ticket is not", boardHealth(s).idle);
d = summarizeBoard(s, undefined, true, "agent-b");
check(/IDLE[^\n]*MD-50/.test(d), "digest marks the idle ticket", d);

r = applyOps(s, [{ op: "settings", estimateUnit: "hours" }], { actor: "agent-a" });
check(!r.ok && r.error === "forbidden", "AI cannot change settings", r);
r = applyOps(s, [{ op: "settings", estimateUnit: "hours" }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
check(r.ok && s.estimateUnit === "hours", "human sets estimates in hours", r);

const v0 = s.version;
r = applyOps(s, [{ op: "label_add", name: "ui" }], { actor: "planner" });
const v1 = s.version;
r = applyOps(s, [{ op: "label_add", name: "ui" }], { actor: "planner" });
check(s.version === v1 && v1 === v0 + 1, "label_add of an existing label does not bump the version", { v0, v1, v2: s.version });

applyOps(s, [{ op: "upsert", card: { id: "P-1", title: "plan item", priority: "low", sections: { problem: "p", solution: "", alternatives: "a", value: "v" } } }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
applyOps(s, [{ op: "move", id: "P-1", column: "in_progress" }, { op: "upsert", card: { id: "P-1", priority: "urgent" } }], { actor: "human-a", actorKind: "human", deviceKey: "browser-of-human-a-0123456789" });
const f = fillOnlyInput(s.cards["P-1"], { id: "P-1", title: "plan item v2", column: "todo", priority: "low", due: "2030-01-01", sections: { solution: "filled", problem: "different" } });
check(f.skipped && f.input && !("column" in f.input) && !("priority" in f.input) && !("title" in f.input) && f.input.due === "2030-01-01" && f.input.sections?.solution === "filled" && !f.input.sections?.problem, "fill-only: fills due + empty section, keeps column / priority / title / written section", f);

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "board-xproc-")), "board-state.json");
const base = createBoard({ boardId: "x", title: "X" });
await saveBoard(file, base);
const N = 4, K = 25;
const t0 = Date.now();
await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res, rej) => {
  const c = fork(fileURLToPath(import.meta.url), ["child", file, `w${i}`, String(K)], { stdio: "inherit" });
  c.on("exit", (code) => (code === 0 ? res() : rej(new Error(`child ${i} exit ${code}`))));
})));
const final = JSON.parse(fs.readFileSync(file, "utf-8"));
const leftovers = fs.readdirSync(path.dirname(file)).filter((n) => n !== "board-state.json" && n !== "board-state.json.bak");
check(JSON.parse(fs.readFileSync(`${file}.bak`, "utf-8")).version === final.version - 1, "the recovery copy holds the preceding concurrent write");
check(Object.keys(final.cards).length === N * K && final.version === N * K, `cross-process: ${N}x${K} writes all kept, version ${final.version} (${Date.now() - t0} ms)`, { cards: Object.keys(final.cards).length, v: final.version });
check(leftovers.length === 0, "no lock or tmp files left behind", leftovers);
fs.rmSync(path.dirname(file), { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
