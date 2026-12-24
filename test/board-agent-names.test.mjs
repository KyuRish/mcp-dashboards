// Agent names: people see AI-<id>; the id itself never changes, and a typed AI-<id> reaches that agent.
import { applyOps, createBoard, summarizeBoard } from "../dist/board/board-store.js";
import { actorNamed, aiName } from "../dist/board/board-model.js";

let fails = 0;
const check = (cond, m, extra) => { if (cond) console.log("ok  ", m); else { fails++; console.error("FAIL", m, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""); } };
const A = (actor) => ({ actor, actorKind: "ai", session: `s-${actor}` });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const sections = { problem: "p", solution: "s", alternatives: "a", value: "v" };

check(aiName("Echo") === "AI-Echo", "an agent's name gets the prefix");
check(["AI-Echo", "ai-echo", "AI", "ai_reviewer"].every((n) => aiName(n) === n), "a name that already says AI is left alone");
check(aiName("aiden") === "AI-aiden", "a name that only starts with the letters ai gets the prefix");
check(aiName("board") === "board", "the board's own entries keep their name");

const actors = { Echo: { kind: "ai" }, Riya: { kind: "human" }, "AI-Kite": { kind: "ai" }, Kite: { kind: "ai" } };
check(actorNamed(actors, "AI-Echo") === "Echo" && actorNamed(actors, "ai-Echo") === "Echo", "the shown name stands for the agent's id");
check(actorNamed(actors, "AI-Kite") === "AI-Kite", "an agent whose id has the prefix wins over the shown name");
check(actorNamed(actors, "AI-Riya") === "AI-Riya" && actorNamed(actors, "AI-New") === "AI-New", "a person or an unknown name is not rewritten");

const s = createBoard({ boardId: "names", title: "Names" });
applyOps(s, [{ op: "join" }], riya);
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "First", sections } }, { op: "upsert", card: { id: "T-2", title: "Second", sections } }], A("Kite"));
applyOps(s, [{ op: "comment", id: "T-2", text: "Here." }], A("Echo"));
applyOps(s, [{ op: "comment", id: "T-1", text: "@AI-Echo please look at the horn." }], riya);
check(/T-1 @you by riya/.test(summarizeBoard(s, undefined, true, "Echo")), "a mention of the shown name reaches the agent", summarizeBoard(s, undefined, true, "Echo"));
let r = applyOps(s, [{ op: "claim", id: "T-1" }], A("Kite"));
check(r.ok, "Kite starts T-1", r.message);
r = applyOps(s, [{ op: "handoff", id: "T-1", to: "AI-Echo", note: "Yours now." }], A("Kite"));
check(r.ok && s.cards["T-1"].owner === "Echo" && !s.actors["AI-Echo"], "a handoff to the shown name goes to the agent's id", { message: r.message, owner: s.cards["T-1"].owner });

process.exit(fails ? 1 : 0);
