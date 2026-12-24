// Rooms: agents with distinct roles debate one question in capped rounds; the chair closes with a synthesis.
import { applyOps, createBoard, summarizeBoard, viewFor, roomText, roomPhase, roomWaitingOn, closeIdleRooms, unseenFor } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const A = (actor, session = `s-${actor}`) => ({ actor, actorKind: "ai", session });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const PEOPLE = [{ actor: "sys", role: "systems thinker", model: "claude-opus" }, { actor: "prag", role: "pragmatist", model: "gpt-5" }, { actor: "contra", role: "contrarian", model: "gemini-3" }];
const post = (s, who, room, text, extra = {}) => applyOps(s, [{ op: "room_post", room, text, ...extra }], typeof who === "string" ? A(who) : who);

const s = createBoard({ boardId: "rooms", title: "Rooms" });
applyOps(s, [{ op: "join" }], riya);
check(!applyOps(s, [{ op: "room_open", question: "Q", participants: PEOPLE }], A("lead")).ok, "new boards start with discussion rooms off");
check(applyOps(s, [{ op: "set_policy", policy: { roomsEnabled: true } }], riya).ok, "a person enables discussion rooms");
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Pick a queue", sections: sec } }], riya);

let r = applyOps(s, [{ op: "room_open", question: "Q", participants: [PEOPLE[0]] }], A("lead"));
check(!r.ok && /2 to 5 participants/.test(r.message), "a room needs at least two agents", r.message);
r = applyOps(s, [{ op: "room_open", question: "Q", participants: [PEOPLE[0], { actor: "x", role: "Systems Thinker" }] }], A("lead"));
check(!r.ok && /different role/.test(r.message), "each participant has a different role", r.message);
r = applyOps(s, [{ op: "room_open", question: "Q", participants: [PEOPLE[0], { actor: "riya", role: "user advocate" }] }], A("lead"));
check(!r.ok && /is a person/.test(r.message), "a person is never listed as a participant", r.message);
r = applyOps(s, [{ op: "room_open", question: "Which queue should the board use: SQS or a database table?", card: "T-1", participants: PEOPLE, limits: { words: 40 } }], A("lead"));
const room = () => s.rooms["RM-1"];
check(r.ok && room().chair === "lead" && room().limits.rounds === 3 && room().limits.words === 50 && room().limits.turns === 15 && room().round === 1, "an agent opens RM-1 with the default limits (words floored to 50)", room()?.limits);

check(post(s, "sys", "RM-1", "A table: one fewer moving part, transactions for free.").ok, "sys answers in round 1");
check(!post(s, "prag", "RM-1", "I agree", { re: 1, stance: "agree" }).ok, "round 1 answers nobody: it is blind");
const forPrag = roomText(s, ["RM-1"], "prag");
check(/#1 round 1 sys \(systems thinker\): \(sealed until round 1 ends\)/.test(forPrag) && !forPrag.includes("fewer moving part"), "prag cannot read sys's first answer", forPrag);
check(roomText(s, ["RM-1"], "sys").includes("fewer moving part") && viewFor(s, true).rooms["RM-1"].turns[0].sealed === true && viewFor(s, false).rooms["RM-1"].turns[0].text.includes("fewer"), "sys reads its own answer; the agent view seals it; the page sees it");
check(/YOUR TURN in RM-1/.test(summarizeBoard(s, undefined, true, "prag")) && !/YOUR TURN in RM-1/.test(summarizeBoard(s, undefined, true, "sys")), "prag's digest says YOUR TURN, sys's does not");
check(unseenFor(s, "prag").includes("room:RM-1:r1"), "the wake-up sees prag's turn as unseen");
check(!post(s, "sys", "RM-1", "one more thing").ok, "one turn per agent per round");
check(!post(s, "stranger", "RM-1", "hello").ok, "an agent that is not a participant cannot speak");
check(!post(s, "prag", "RM-1", "word ".repeat(60)).ok, "the word limit holds");
post(s, "prag", "RM-1", "A table until volume says otherwise.");
post(s, "contra", "RM-1", "SQS: the table becomes a queue you maintain forever.");
check(room().round === 2 && roomWaitingOn(room()).length === 3 && roomText(s, ["RM-1"], "prag").includes("fewer moving part"), "round 1 ends when all three spoke; its answers are open now");

check(!post(s, "contra", "RM-1", "no", { stance: "disagree" }).ok, "a stance names the turn it answers");
check(post(s, "contra", "RM-1", "Transactions do not remove retries.", { re: 1, stance: "disagree" }).ok && room().turns.at(-1).re === 1 && room().turns.at(-1).stance === "disagree", "contra disagrees with #1");
check(post(s, riya, "RM-1", "Assume 200 jobs a day; cost matters.").ok && room().turns.at(-1).kind === "human" && roomWaitingOn(room()).length === 2, "a person steers without taking a turn");
check(!applyOps(s, [{ op: "room_advance", room: "RM-1" }], A("sys")).ok, "only the chair or a person ends a round early");
check(applyOps(s, [{ op: "room_advance", room: "RM-1" }], A("lead")).ok && room().round === 3, "the chair ends round 2 without the two who did not speak");

post(s, A("sys", "one-session"), "RM-1", "Round 3: table, with a retry column.");
post(s, A("prag", "one-session"), "RM-1", "Round 3: agree with the table.", { re: 5, stance: "agree" });
check(/sys, prag spoke from one session/.test(roomText(s, ["RM-1"], "lead")), "two roles from one session are flagged", roomText(s, ["RM-1"], "lead"));
post(s, "contra", "RM-1", "Round 3: fine, if the retry column has a dead letter state.", { re: 5, stance: "builds" });
check(roomPhase(room()) === "synthesis" && /RM-1 WAITS FOR YOUR SYNTHESIS/.test(summarizeBoard(s, undefined, true, "lead")) && unseenFor(s, "lead").includes("room:RM-1:synthesis"), "after its rounds the room waits for the chair's synthesis");
check(!post(s, "sys", "RM-1", "late thought").ok, "no agent turns after the last round");

const col = s.cards["T-1"].column;
check(!applyOps(s, [{ op: "room_close", room: "RM-1", synthesis: { agree: ["x"], cites: [1] } }], A("sys")).ok, "only the chair or a person closes");
check(!applyOps(s, [{ op: "room_close", room: "RM-1" }], A("lead")).ok, "the chair closes with a synthesis");
check(!applyOps(s, [{ op: "room_close", room: "RM-1", synthesis: { agree: ["a table"] } }], A("lead")).ok, "the synthesis cites the turns it rests on");
r = applyOps(s, [{ op: "room_close", room: "RM-1", synthesis: { agree: ["a database table with a retry column"], disagree: ["whether SQS pays off above 10k jobs a day"], outliers: ["a dead letter state"], cites: [1, 4, 8, 99] } }], A("lead"));
const syn = room().synthesis;
check(r.ok && room().status === "closed" && room().closeReason === "synthesis" && syn.cites.join() === "1,4,8" && syn.outliers.length === 1, "the chair closes RM-1 with its synthesis (unknown turn numbers dropped)", syn);
check(s.cards["T-1"].column === col && /Room RM-1 concluded/.test(s.cards["T-1"].comments.at(-1).text), "the linked ticket gets a comment and stays where it was");
check(!s.activity.some((a) => a.op === "room_post" && /fewer moving part|SQS:/.test(`${a.title} ${a.detail ?? ""}`)), "the history never carries a turn's words (round 1 cannot leak through it)");

const t = room().turns.find((x) => x.stance === "disagree");
check(["n", "round", "actor", "kind", "role", "model", "sessionTag", "text", "at", "re", "stance"].every((k) => k in t) && room().participants.every((p) => p.actor && p.role && p.model), "each turn and participant carries the documented fields", t);

applyOps(s, [{ op: "room_open", question: "Name the release?", participants: PEOPLE.slice(0, 2) }], A("lead"));
const opened = Date.parse(s.rooms["RM-2"].openedAt);
check(closeIdleRooms(s, opened + HOUR).length === 0 && closeIdleRooms(s, opened + 3 * HOUR).join() === "RM-2" && s.rooms["RM-2"].closeReason === "idle" && s.rooms["RM-2"].closedAt === new Date(opened + 2 * HOUR).toISOString(), "an idle room closes itself 2 h after its last turn");

applyOps(s, [{ op: "room_open", question: "Tabs or spaces?", participants: [{ actor: "a1", role: "one", model: "m" }, { actor: "a2", role: "two", model: "m" }], limits: { turns: 3, rounds: 9 } }], A("lead"));
check(s.rooms["RM-3"].limits.rounds === 5, "limits are capped (9 rounds asked, 5 given)", s.rooms["RM-3"].limits);
post(s, "a1", "RM-3", "tabs"); post(s, "a2", "RM-3", "spaces"); post(s, "a1", "RM-3", "tabs, still");
check(roomPhase(s.rooms["RM-3"]) === "synthesis" && !post(s, "a2", "RM-3", "spaces, still").ok, "the turn cap stops the agents");
check(/every participant reports the same model/.test(roomText(s, ["RM-3"], "lead")), "one model everywhere is noted");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
