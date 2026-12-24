// Reclaiming a name in a new browser: by a verified passkey, or by a pairing code from a real terminal.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyOps, createBoard, addPasskey, bindWithPasskey, browserHoldsName, passkeyNames, boardDelta, viewFor, startPairing, saveBoard } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""}`));
const throws = (fn) => { try { fn(); return false; } catch { return true; } };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const browser = (k) => ({ actor: "riya", actorKind: "human", deviceKey: k });

const s = createBoard({ boardId: "p", title: "P" });
check(applyOps(s, [{ op: "join" }], riya).ok && browserHoldsName(s, "riya", riya.deviceKey) && !browserHoldsName(s, "riya", "k-other-0123456789abcdef"), "riya's first browser holds the name");

check(throws(() => addPasskey(s, "riya", "k-other-0123456789abcdef", { id: "cred1", publicKey: "PUBLIC", counter: 0 })), "another browser cannot add a passkey for riya");
const v0 = s.version;
addPasskey(s, "riya", riya.deviceKey, { id: "cred1", publicKey: "PUBLIC", counter: 0 });
check(s.people.riya.passkeys.length === 1 && s.version === v0 + 1 && passkeyNames(s).join() === "riya" && s.activity.at(-1).op === "passkey_added", "riya's own browser adds one, and the board records it");
const delta = boardDelta(s, v0);
check(delta.passkeyNames.join() === "riya" && !JSON.stringify(delta).includes("PUBLIC") && !viewFor(s, true).people && boardDelta(s, v0, true).passkeyNames.length === 0, "the page learns which names have a passkey, never the key; the AI sees neither");

const fresh = browser("k-new-browser-0123456789");
let r = applyOps(s, [{ op: "join" }], fresh);
check(!r.ok && /already used on this board from another browser/.test(r.message), "a new browser cannot act as riya", r.message);
check(throws(() => bindWithPasskey(s, "riya", fresh.deviceKey, "not-hers", 1)), "a passkey that is not riya's binds nothing");
bindWithPasskey(s, "riya", fresh.deviceKey, "cred1", 5);
r = applyOps(s, [{ op: "join" }], fresh);
check(r.ok && s.people.riya.passkeys[0].counter === 5 && s.activity.some((a) => a.op === "passkey_signin"), "after the passkey the new browser is riya", r.message);
check(applyOps(s, [{ op: "join" }], riya).ok, "and the first browser still is too");
const blocked = "k-blocked-0123456789abcd";
s.blockedKeys = [crypto.createHash("sha256").update(blocked).digest("hex").slice(0, 32)];
check(throws(() => bindWithPasskey(s, "riya", blocked, "cred1", 6)), "a browser the admin blocked cannot use a passkey to get back in");

const code = startPairing(s.people.riya, "riya");
r = applyOps(s, [{ op: "pair_finish", code }, { op: "join" }], browser("k-third-0123456789abcd"));
check(r.ok, "a pairing code binds a browser once", r.message);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-passkey-test-"));
const file = path.join(tmp, "board-state.json");
await saveBoard(file, s);
const cli = spawnSync(process.execPath, [path.join(root, "dist", "index.js"), "board-recover", "--state", file, "--name", "riya"], { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] });
check(cli.status === 1 && /Run this in your own terminal/.test(cli.stderr) && !/Pairing code/.test(cli.stdout), "board-recover refuses to run without a terminal (an agent's shell)", [cli.status, cli.stderr]);
fs.rmSync(tmp, { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
