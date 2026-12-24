import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import type { BoardOp, BoardState } from "./board-store.js";
import { basisOf } from "./board-basis.js";

const normalize = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
const hash = (code: string) => crypto.createHash("sha256").update(normalize(code)).digest();
const needsSetup = (state: BoardState) => !Object.keys(state.people ?? {}).length;

export function issueOwnerSetup(state: BoardState): string {
  if (!needsSetup(state)) throw new Error("This board already has a person. Use name recovery instead.");
  const code = crypto.randomBytes(12).toString("hex").toUpperCase();
  state.ownerSetup = { codeHash: hash(code).toString("hex"), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
  return code;
}

export function firstOwnerGate(state: BoardState, ops: BoardOp[]): { error: string; message: string } | null {
  if (!ops.length || !needsSetup(state)) return null;
  const join = ops.length === 1 && ops[0]?.op === "join" ? ops[0] : undefined;
  const code = typeof join?.setupCode === "string" ? join.setupCode : "";
  if (!code) return { error: "setup_required", message: "Start this board with the setup code from a terminal on this computer." };
  const setup = state.ownerSetup;
  const expected = setup && /^[a-f0-9]{64}$/.test(setup.codeHash) ? Buffer.from(setup.codeHash, "hex") : undefined;
  if (code.length > 200 || !expected || Date.parse(setup!.expiresAt) <= Date.now() || !Number.isFinite(Date.parse(setup!.expiresAt)) || !crypto.timingSafeEqual(hash(code), expected)) {
    return { error: "setup_invalid", message: "That setup code is wrong or has expired. Get a new code from the terminal and try again." };
  }
  return null;
}

export function finishOwnerSetup(state: BoardState): void {
  if (!needsSetup(state)) delete state.ownerSetup;
}

export function browserSetup(state: BoardState, file: string): { setupRequired: boolean; setupCommand: string; setupShell: string } {
  const literal = (value: string) => "'" + value.replaceAll("\\", "/").replaceAll("'", process.platform === "win32" ? "''" : "'\"'\"'") + "'";
  return {
    setupRequired: needsSetup(state),
    setupShell: process.platform === "win32" ? "PowerShell" : "terminal",
    setupCommand: needsSetup(state) ? `node ${literal(fileURLToPath(new URL("../index.js", import.meta.url)))} board-recover --setup --state ${literal(file)}` : "",
  };
}

export function browserState(state: BoardState, file: string) {
  const { people, blockedKeys: _blocked, ownerSetup: _setup, pmBinding: _pmBinding, pmDropUndo: _pmDropUndo, ...publicState } = state;
  return {
    ...publicState,
    bases: Object.values(state.cards).map(basisOf),
    boundNames: Object.keys(people ?? {}),
    passkeyNames: Object.keys(people ?? {}).filter((name) => !!people![name].passkeys?.length),
    ...browserSetup(state, file),
  };
}
