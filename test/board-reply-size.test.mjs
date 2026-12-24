// What a reply leaves out once the agent was told it: ended claims, standing lists, tickets for busy reviewers.
import { applyOps, createBoard, summarizeBoard, recordSeen } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const A = (actor) => ({ actor, actorKind: "ai" });

const s = createBoard({ boardId: "rs", title: "RS", policy: { aiAutoPick: true } });
applyOps(s, [1, 2, 3, 4].map((n) => ({ op: "upsert", card: { id: `T-${n}`, title: `ticket ${n}`, sections: sec, checks: PROVEN } })), riya);
applyOps(s, [{ op: "label_add", name: "ui" }], riya);

s.cards["T-1"].expired = [{ by: "a1", attempt: 1, at: new Date().toISOString(), reason: "no write from a1 for 5 h", kept: true }];
const shown = [];
let d = summarizeBoard(s, undefined, true, "a1", { shown });
check(/YOUR CLAIM ENDED[\s\S]*T-1 "ticket 1"[^\n]*no write from a1 for 5 h/.test(d), "the first read tells the ended claim with its reason", d);
recordSeen(s, "a1", shown);
d = summarizeBoard(s, undefined, true, "a1", {});
check(!/YOUR CLAIM ENDED/.test(d) && /Your claims that ended earlier \(you were told why; read and claim again to continue\): T-1\./.test(d), "a later read names it by id only", d);

const v = s.version;
d = summarizeBoard(s, v, true, "a1", {});
check(/No changes since v\d+\./.test(d) && !/NEXT UP|Labels in use/.test(d) && d.split("\n").length <= 3, "nothing changed: a header and one line", d);
applyOps(s, [{ op: "comment", id: "T-2", text: "a person's note" }], riya);
d = summarizeBoard(s, v, true, "a1", {});
check(/Changes since v\d+/.test(d) && /NEXT UP/.test(d) && !/Labels in use/.test(d), "after a change: the digest and the changes, without the label list", d);
check(/Labels in use: ui/.test(summarizeBoard(s, undefined, true, "a1", {})), "a full read still names the labels");

applyOps(s, [{ op: "set_policy", policy: { aiReviewers: ["rev"] } }], riya);
check(/NEXT UP/.test(summarizeBoard(s, undefined, true, "rev", {})), "a reviewer agent with nothing to review is offered tickets");
const r = applyOps(s, [{ op: "claim", id: "T-3" }, { op: "recap", id: "T-3", result: "solved", lookedFor: "What the ticket asked for.", found: "It does what was asked.", next: "Nothing." }, { op: "move", id: "T-3", column: "review" }], A("a1"));
check(r.ok, "a1 hands T-3 in", r.message);
d = summarizeBoard(s, undefined, true, "rev", {});
check(/REVIEWS FOR YOU[\s\S]*T-3/.test(d) && !/NEXT UP/.test(d), "with a review waiting, it gets the review and no new tickets", d);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
