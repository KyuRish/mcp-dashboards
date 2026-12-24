// Acceptance-check identities and revisions: edits, proof per revision, rollback, old files and picture retention.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../dist/board/board-store.js";
import { restoreBoardFile } from "../dist/board/board-file.js";

const { applyOps, createBoard, saveBoard, loadBoard, basisOf, alignmentOf, pruneProofImages, mediaDir, checkHistory, retiredChecks } = store;
if (typeof checkHistory !== "function" || typeof retiredChecks !== "function") throw new Error("board-store must export checkHistory and retiredChecks");

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 700) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
let recapNo = 0;
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const impl = A("impl", "chat-impl"), rev = A("rev", "chat-rev"), planner = A("planner", "chat-plan");
const withBasis = (who, ...tokens) => ({ ...who, basis: tokens });
const cur = (s, who = impl, id = "T-1") => withBasis(who, basisOf(s.cards[id]));
const PASS = { op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "checked the evidence" };
let proofNo = 0;
const prove = (id, k, extra = {}) => ({ op: "evidence", id, check: k, text: `test case_${k.toLowerCase()}_${++proofNo}: pass`, ...extra });
const K = (s, k, id = "T-1") => s.cards[id].checks?.find((c) => c.id === k);
const ids = (s, id = "T-1") => (s.cards[id].checks ?? []).map((c) => c.id).join();

function setup(policy = {}) {
  const s = createBoard({ boardId: "revs", title: "Revisions", policy });
  applyOps(s, [
    { op: "upsert", card: { id: "T-1", title: "Show the total", sections: sec, checks: ["the page shows the total", "the total matches the ledger"] } },
    { op: "upsert", card: { id: "T-2", title: "Export the total", sections: sec, checks: ["the export has the total"] } },
  ], riya);
  applyOps(s, [{ op: "claim", id: "T-1" }, prove("T-1", "K1"), prove("T-1", "K2")], impl);
  return s;
}

let s, r, k2, hist, a, file, tmp;
async function part(name, fn) {
  try { await fn(); } catch (err) { fail(`section ${name} stopped: ${err?.stack?.split("\n").slice(0, 2).join(" ")}`); }
}

await part("1", async () => {
s = setup();
check(K(s, "K1").revision === 1 && K(s, "K1").evidence?.revision === 1, "a new check and its proof are revision 1", K(s, "K1"));
const k2Proof = K(s, "K2").evidence.text;
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }, { id: "K2", text: "the total matches the posted ledger" }] } }], riya);
k2 = K(s, "K2");
check(r.ok && ids(s) === "K1,K2" && k2.text === "the total matches the posted ledger" && k2.revision === 2, "an edit by id keeps K2 and makes it revision 2", r.message ?? s.cards["T-1"].checks);
check(!k2.evidence && !k2.unproven && !k2.look && !k2.rejected && !k2.before, "the new revision starts without proof", k2);
check(K(s, "K1").revision === 1 && !!K(s, "K1").evidence, "the unchanged check keeps its revision and proof", K(s, "K1"));
hist = checkHistory(s.cards["T-1"], "K2");
check(hist.length === 1 && hist[0].revision === 1 && hist[0].text === "the total matches the ledger" && hist[0].evidence?.text === k2Proof && hist[0].ended?.why === "revised" && hist[0].ended?.by === "riya",
  "the earlier revision keeps its full text and proof", hist);
check(s.cards["T-1"].checkSeq === 2, "the counter holds the highest number given", s.cards["T-1"].checkSeq);

});

await part("2", async () => {
s = setup();
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: ["the page shows the total", "the total matches the posted ledger"] } }], riya);
check(r.ok && ids(s) === "K1,K3" && K(s, "K1").evidence && K(s, "K1").revision === 1 && K(s, "K3").revision === 1, "unchanged text keeps K1 and its proof; changed text without an id is K3", s.cards["T-1"].checks);
check(retiredChecks(s.cards["T-1"]).map((c) => c.id).join() === "K2" && retiredChecks(s.cards["T-1"])[0].ended.why === "retired" && !!retiredChecks(s.cards["T-1"])[0].evidence, "K2 is retired with its proof kept", retiredChecks(s.cards["T-1"]));
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }] } }], riya);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }, "the total has two decimals"] } }], riya);
check(r.ok && ids(s) === "K1,K4", "a check added after retiring K2 and K3 gets K4, not a reused number", s.cards["T-1"].checks);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }, { id: "K9", text: "an unknown check" }] } }], riya);
check(!r.ok && /K9/.test(r.message ?? ""), "an id the ticket never had is refused", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "one" }, { id: "K1", text: "two" }] } }], riya);
check(!r.ok && /K1/.test(r.message ?? ""), "the same id twice is refused", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }, { id: "K4", text: "the total has two decimals" }, { id: "K2", text: "the total matches the ledger again" }] } }], riya);
k2 = K(s, "K2");
check(r.ok && k2?.revision === 2 && !k2.evidence && checkHistory(s.cards["T-1"], "K2").length === 1, "naming a retired check brings it back as a new revision without its old proof", s.cards["T-1"].checks);

});

await part("3", async () => {
s = setup();
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total", picture: true }, { id: "K2", text: "the total matches the ledger" }] } }], riya);
check(r.ok && K(s, "K1").revision === 2 && K(s, "K1").picture === true && !K(s, "K1").evidence && checkHistory(s.cards["T-1"], "K1")[0]?.picture === undefined, "asking for a picture makes K1 revision 2 without proof", s.cards["T-1"].checks);
check(K(s, "K2").revision === 1 && !!K(s, "K2").evidence, "the other check is untouched", K(s, "K2"));

});

await part("4", async () => {
s = setup();
const readBefore = cur(s);
applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total in tenths" }, { id: "K2", text: "the total matches the ledger" }] } }], riya);
r = applyOps(s, [prove("T-1", "K1", { revision: 2 })], impl);
check(!r.ok && /basis/.test(r.message ?? "") && !K(s, "K1").evidence, "proof of a revised check needs the read basis", r.message);
r = applyOps(s, [prove("T-1", "K1", { revision: 2 })], readBefore);
check(!r.ok && !K(s, "K1").evidence, "a basis read before the revision is refused", r.message);
r = applyOps(s, [prove("T-1", "K1")], cur(s));
check(!r.ok && r.error === "stale_version" && /revision 2/.test(r.message ?? ""), "proof of a revised check without its revision is refused as stale", r.message);
r = applyOps(s, [prove("T-1", "K1", { revision: 1 })], cur(s));
check(!r.ok && r.error === "stale_version", "proof naming the earlier revision is refused as stale", r.message);
r = applyOps(s, [prove("T-1", "K1", { revision: 2 })], cur(s));
check(r.ok && K(s, "K1").evidence?.revision === 2, "proof of the current revision is kept as that revision's", r.message ?? K(s, "K1"));
r = applyOps(s, [prove("T-1", "K2", { revision: 2 })], cur(s));
check(!r.ok && r.error === "stale_version", "a revision 1 check refuses proof naming a revision it never had", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", unproven: "the tenths screen is not deployed" }], cur(s));
check(!r.ok && r.error === "stale_version", "unproven needs the revision too", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", unproven: "the tenths screen is not deployed", revision: 2 }], cur(s));
check(r.ok && K(s, "K1").unproven?.revision === 2, "unproven of the current revision names it", r.message ?? K(s, "K1"));
s = setup();
r = applyOps(s, [prove("T-1", "K2")], impl);
check(r.ok && K(s, "K2").evidence?.revision === 1, "an original check takes proof without a revision", r.message);

});

await part("5", async () => {
s = setup();
const same = K(s, "K1").evidence;
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: same.text }], impl);
check(r.ok && K(s, "K1").evidence.order === same.order, "the same proof sent again without revalidation changes nothing", K(s, "K1").evidence);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: same.text, revision: 1 }], impl);
check(r.ok && K(s, "K1").evidence.order === same.order, "a revision without a read basis is not a revalidation", K(s, "K1").evidence);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: same.text, revision: 1 }], cur(s));
check(r.ok && K(s, "K1").evidence.order > same.order && K(s, "K1").evidence.text === same.text, "the same output after an explicit revalidation renews the proof", K(s, "K1").evidence);
s = setup();
const oldK1 = K(s, "K1").evidence.text;
applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total in tenths" }, { id: "K2", text: "the total matches the ledger" }] } }], riya);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: oldK1, revision: 2 }], cur(s));
check(r.ok && K(s, "K1").evidence?.text === oldK1 && K(s, "K1").evidence.revision === 2, "a rerun whose output matches the earlier revision's proof is accepted for the new revision", r.message ?? K(s, "K1"));

});

await part("6", async () => {
s = createBoard({ boardId: "inline", title: "Inline" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Agent plan", sections: sec, column: "in_progress", checks: [{ text: "the parser reads dates", evidence: "test parse_dates: pass" }] } }], planner);
check(K(s, "K1")?.evidence?.revision === 1, "inline proof on a new check is revision 1", s.cards["T-1"].checks);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the parser reads dates and times", evidence: "test parse_dates: pass" }] } }], cur(s, planner));
check(!r.ok && /op evidence/.test(r.message ?? "") && K(s, "K1").revision === 1, "inline proof on the same upsert that revises the check is refused", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the parser reads dates and times" }] } }], cur(s, planner));
check(r.ok && K(s, "K1").revision === 2, "an agent revises its own check", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the parser reads dates and times", evidence: "test parse_dates: pass" }] } }], cur(s, planner));
check(!r.ok && /revision 2/.test(r.message ?? "") && !K(s, "K1").evidence, "inline proof on a revised check is refused, even with the old output", r.message);
applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "test parse_datetimes: pass", revision: 2 }], cur(s, planner));
const inl = K(s, "K1").evidence;
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the parser reads dates and times", evidence: inl.text }] } }], cur(s, planner));
check(r.ok && K(s, "K1").evidence.order === inl.order, "inline proof equal to the current proof does not refresh it", K(s, "K1").evidence);

});

await part("7", async () => {
s = setup();
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows something" }, { id: "K2", text: "the total matches the ledger" }] } }], impl);
check(!r.ok && r.error === "forbidden" && K(s, "K1").text === "the page shows the total", "an agent cannot reword a person's check", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total", picture: true }, { id: "K2", text: "the total matches the ledger" }] } }], impl);
check(!r.ok && r.error === "forbidden" && K(s, "K1").revision === 1, "an agent cannot change a person's picture requirement", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total" }] } }], impl);
check(!r.ok && r.error === "forbidden", "an agent cannot retire a person's check", r.message);

});

await part("8", async () => {
const trusted = { autoComplete: true, trustedReviewers: ["rev"], autoCompleteSampleEvery: 0, autoCompleteAfterHours: 1 };
s = setup();
r = applyOps(s, [{ op: "set_policy", policy: trusted }, { op: "upsert", card: { id: "T-1", kind: "task", estimate: 1 } }], riya);
if (!r.ok) fail(`policy fixture: ${r.message}`);
applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], impl);
r = applyOps(s, [{ ...PASS, effort: "glance" }], rev);
check(r.ok && !!s.cards["T-1"].autoAt && !(s.cards["T-1"].decisions ?? []).length, "fixture: passed pre-approved work with no decisions", r.message ?? s.cards["T-1"]);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total in bold" }, { id: "K2", text: "the total matches the ledger" }] } }], riya);
a = alignmentOf(s, s.cards["T-1"]);
check(r.ok && a.staleRecap && a.staleReview && a.staleChecks.includes("K1") && !a.staleChecks.includes("K2"), "the revision stales the recap, the pass and the revised check only", a);
check(!s.cards["T-1"].autoAt && store.autoCompleteDue(s, Date.now() + 48 * HOUR).length === 0 && s.cards["T-1"].column === "review", "automatic completion stops", s.cards["T-1"].autoAt);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
check(!r.ok && /basis/.test(r.message ?? ""), "a revised ticket needs the read basis like a decided one", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done", overrideReason: "I read it myself." }], cur(s, riya));
check(!r.ok && s.cards["T-1"].column === "review", "an approval of the old proof is refused", r.message);
const before = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "comment", id: "T-1", text: "Looking at it now." }], riya);
check(r.ok && basisOf(s.cards["T-1"]) === before, "an unrelated comment leaves the read basis alone", [before, basisOf(s.cards["T-1"])]);

});

await part("9", async () => {
s = createBoard({ boardId: "roll", title: "Roll" });
applyOps(s, [{ op: "upsert", card: { id: "T-5", title: "Agent plan", sections: sec, checks: ["the parser reads dates", "the parser rejects bad input"] } }], planner);
applyOps(s, [prove("T-5", "K1")], planner);
const p0 = K(s, "K1", "T-5").evidence.text;
r = applyOps(s, [{ op: "claim", id: "T-5" }], impl);
r = applyOps(s, [{ op: "upsert", card: { id: "T-5", checks: [{ id: "K1", text: "the parser reads dates" }, { id: "K2", text: "the parser rejects bad input with a message" }, "the parser reads times"] } }, prove("T-5", "K1")], impl);
check(r.ok && ids(s, "T-5") === "K1,K2,K3" && K(s, "K2", "T-5").revision === 2, "fixture: the holder revises K2, adds K3 and replaces K1's proof", r.message ?? s.cards["T-5"].checks);
r = applyOps(s, [{ op: "decide", id: "T-5", text: "Bad input gets a message.", scope: ["T-5:K2"] }], cur(s, impl, "T-5"));
check(r.ok && s.decisions?.D1, "fixture: a decision is recorded during the claim", r.message);
const p1 = K(s, "K1", "T-5").evidence.text;
r = applyOps(s, [{ op: "release", id: "T-5", rollback: true }], cur(s, riya, "T-5"));
const c5 = s.cards["T-5"];
check(r.ok && ids(s, "T-5") === "K1,K2", "the rollback restores the checks the claim began with", r.message ?? c5.checks);
check(K(s, "K1", "T-5").revision === 1 && !K(s, "K1", "T-5").evidence, "the holder's proof is gone and the proof from before the claim is not brought back", K(s, "K1", "T-5"));
check(checkHistory(c5, "K1").some((h) => h.evidence?.text === p1 && h.ended.why === "rollback") && !checkHistory(c5, "K1").some((h) => h.evidence?.text === p0 && h.ended.why === "revised"), "the holder's proof is kept in history", checkHistory(c5, "K1"));
check(K(s, "K2", "T-5").text === "the parser rejects bad input" && K(s, "K2", "T-5").revision === 3 && !K(s, "K2", "T-5").evidence, "the requirement put back is revision 3, not the old revision 1", K(s, "K2", "T-5"));
check(checkHistory(c5, "K2").map((h) => `${h.revision}:${h.ended.why}`).join() === "1:revised,2:rollback", "K2 keeps both earlier revisions", checkHistory(c5, "K2"));
check(retiredChecks(c5).map((h) => `${h.id}:${h.ended.why}`).join() === "K3:rollback" && c5.checkSeq === 3, "the check added under the claim is retired, and the counter stays", [retiredChecks(c5), c5.checkSeq]);
check(!!s.decisions?.D1 && (c5.decisions ?? []).includes("D1"), "the decision recorded during the claim survives the rollback", c5.decisions);
r = applyOps(s, [{ op: "upsert", card: { id: "T-5", checks: [{ id: "K1", text: "the parser reads dates" }, { id: "K2", text: "the parser rejects bad input" }, "the parser reads time zones"] } }], cur(s, planner, "T-5"));
check(r.ok && ids(s, "T-5") === "K1,K2,K4", "the next new check after the rollback is K4", r.message ?? c5.checks);

});

await part("10", async () => {
tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-revs-test-"));
s = setup();
const legacy = structuredClone(s);
for (const c of Object.values(legacy.cards)) {
  delete c.checkSeq; delete c.checkArchive;
  for (const k of c.checks ?? []) { delete k.revision; if (k.evidence) delete k.evidence.revision; }
}
legacy.cards["T-1"].claim.snap.checks.push({ id: "K5", text: "an older check", by: "riya" });
legacy.cards["T-1"].changes.push({ at: new Date().toISOString(), by: "riya", field: "checks:K7", from: "K7 evidence: none", to: "K7 evidence: x" });
file = path.join(tmp, "legacy.json");
fs.writeFileSync(file, JSON.stringify(legacy));
s = await loadBoard(file);
check(K(s, "K1").revision === 1 && K(s, "K1").evidence?.revision === 1 && s.cards["T-2"].checks[0].revision === 1, "legacy checks and their proof load as revision 1", s.cards["T-1"].checks);
check(s.cards["T-1"].checkSeq === 7 && s.cards["T-2"].checkSeq === 1, "the counter starts from the live checks, the claim snapshot and the change history", [s.cards["T-1"].checkSeq, s.cards["T-2"].checkSeq]);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: ["the page shows the total", "the total matches the ledger", "a new check"] } }], riya);
check(r.ok && K(s, "K8"), "a check added after loading is K8", s.cards["T-1"].checks);

});

await part("11", async () => {
file = path.join(tmp, "whole.json");
s = setup();
await saveBoard(file, s);
applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total in tenths" }, { id: "K2", text: "the total matches the ledger" }, "a third check"] } }], riya);
await saveBoard(file, s);
await restoreBoardFile(file);
const back = await loadBoard(file);
const damaged = fs.readdirSync(tmp).filter((n) => n.startsWith("whole.damaged-"));
check(back.cards["T-1"].checkSeq === 2 && K(back, "K1").revision === 1 && !back.cards["T-1"].checkArchive, "the restored file has the earlier checks and counter", back.cards["T-1"]);
const newer = damaged.length ? JSON.parse(fs.readFileSync(path.join(tmp, damaged[0]), "utf-8")) : null;
check(newer?.cards?.["T-1"]?.checkSeq === 3 && newer.cards["T-1"].checks.find((c) => c.id === "K1")?.revision === 2, "the newer file with its revisions is kept for explicit recovery", damaged);

});

await part("12", async () => {
file = path.join(tmp, "media.json");
fs.mkdirSync(mediaDir(file), { recursive: true });
const pic = (n) => {
  const name = `${String(n).padStart(24, "a")}.png`;
  fs.writeFileSync(path.join(mediaDir(file), name), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]));
  const old = new Date(Date.now() - 48 * HOUR);
  fs.utimesSync(path.join(mediaDir(file), name), old, old);
  return { file: name, type: "png", bytes: 9 };
};
const exists = (img) => fs.existsSync(path.join(mediaDir(file), img.file));
const [i1, i2] = [1, 2].map(pic);
s = setup();
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "screenshot of the total", images: [i1] }], impl);
applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: [{ id: "K1", text: "the page shows the total in tenths", picture: true }, { id: "K2", text: "the total matches the ledger" }] } }], riya);
r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals show tenths, as in the mockup.", images: [i2] }], cur(s));
check(r.ok && s.decisions?.D1?.images?.[0]?.file === i2.file && checkHistory(s.cards["T-1"], "K1")[0]?.evidence?.images?.[0]?.file === i1.file, "fixture: an archived proof picture and a decision picture", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-2", check: "K1", text: "the export screen", images: [i1] }], impl);
check(!r.ok && /already on/.test(r.message ?? ""), "a picture in another ticket's history is not new proof", r.message);
r = applyOps(s, [{ op: "evidence", id: "T-2", check: "K1", text: "the export screen", images: [i2] }], impl);
check(!r.ok && /already on/.test(r.message ?? ""), "a decision's picture is not proof", r.message);
await pruneProofImages(s, file, Date.now() + 2 * HOUR);
check(exists(i1) && exists(i2) && !checkHistory(s.cards["T-1"], "K1")[0].evidence.images[0].removed && !s.decisions.D1.images[0].removed, "the sweep keeps archived and decision pictures of active work", fs.readdirSync(mediaDir(file)));
const i3 = pic(3);
applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "Shared shot", sections: sec, checks: ["the shot matches"] } }], riya);
applyOps(s, [{ op: "evidence", id: "T-3", check: "K1", text: "a person attached the same shot", images: [i3] }, { op: "evidence", id: "T-2", check: "K1", text: "a person checked the export", images: [i3] }], riya);
s.cards["T-1"].column = "done"; s.cards["T-1"].movedAt = new Date(Date.now() - 80 * HOUR).toISOString();
s.cards["T-3"].column = "done"; s.cards["T-3"].movedAt = new Date(Date.now() - 80 * HOUR).toISOString();
await pruneProofImages(s, file, Date.now());
check(!!checkHistory(s.cards["T-1"], "K1")[0].evidence.images[0].removed && !exists(i1), "finished work past retention: the archived picture is flagged removed and its file goes", [checkHistory(s.cards["T-1"], "K1")[0], exists(i1)]);
check(!!s.decisions.D1.images[0].removed && !exists(i2), "a decision whose tickets are all finished past retention loses its picture, flagged removed", [s.decisions.D1.images, exists(i2)]);
check(!!K(s, "K1", "T-3").evidence.images[0].removed && !K(s, "K1", "T-2").evidence.images[0].removed && exists(i3), "a shared picture stays for the active ticket that uses it", [K(s, "K1", "T-3").evidence, K(s, "K1", "T-2").evidence]);
s = setup();
applyOps(s, [{ op: "upsert", card: { id: "T-9", title: "Gone soon", sections: sec, checks: ["it goes"] } }], riya);
const i4 = pic(4);
r = applyOps(s, [{ op: "decide", id: "T-9", text: "Both tickets follow the mockup.", scope: ["T-9", "T-2"], images: [i4] }], impl);
applyOps(s, [{ op: "remove", id: "T-9" }], riya);
await pruneProofImages(s, file, Date.now());
check(r.ok && !s.decisions.D1.images[0].removed && exists(i4), "a decision picture stays while one of its tickets is active, even when another was deleted", [r.message, s.decisions?.D1?.images]);
applyOps(s, [{ op: "remove", id: "T-2" }], riya);
await pruneProofImages(s, file, Date.now());
check(!!s.decisions.D1.images[0].removed && !exists(i4), "once every ticket it covers is deleted, the decision picture is flagged removed", s.decisions.D1.images);
fs.rmSync(tmp, { recursive: true, force: true });

});
console.log(fails ? `\n${fails} FAILED` : "\nall check revision checks passed");
process.exitCode = fails ? 1 : 0;
