import { promises as fs } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";

export class BoardFileBusyError extends Error {
  constructor(message: string) { super(message); this.name = "BoardFileBusyError"; }
}

export class BoardFileRecoveryError extends Error {
  constructor(message: string) { super(message); this.name = "BoardFileRecoveryError"; }
}

type Kind = "board" | "corrupt" | "foreign";

export function recoveryBoardFile(file: string): string { return `${file}.bak`; }

function classify(raw: string): Kind {
  let v: any;
  try { v = JSON.parse(raw.replace(/^﻿/, "")); } catch { return "corrupt"; }
  if (!v || typeof v !== "object" || Array.isArray(v) || v.mcpDashboardsBoard === undefined) return "foreign";
  const obj = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
  const sound = v.mcpDashboardsBoard === 1
    && (typeof v.boardId === "string" || Array.isArray(v.columns) || obj(v.cards))
    && (v.boardId === undefined || typeof v.boardId === "string")
    && (v.columns === undefined || Array.isArray(v.columns))
    && (v.cards === undefined || obj(v.cards));
  return sound ? "board" : "corrupt";
}

async function readBytes(file: string): Promise<Buffer | null> {
  try { return await fs.readFile(file); } catch (err: any) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  let delay = 5;
  for (let attempt = 0; ; attempt++) {
    try { return await fs.rename(from, to); } catch (err: any) {
      const transient = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES";
      if (!transient) throw err;
      if (attempt >= 12) throw new BoardFileBusyError(`${to} is busy (another process holds it). Nothing was changed; retry in a moment.`);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 100);
    }
  }
}

// Writes bytes to a unique temp file, flushes them to disk, then renames over target.
async function replaceFile(target: string, data: Buffer | string): Promise<void> {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    const fh = await fs.open(tmp, "w");
    try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
    await renameWithRetry(tmp, target);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

function refuse(file: string, kind: Kind): never {
  if (kind === "foreign") throw new BoardFileRecoveryError(`${file} exists but is not an mcp-dashboards board file; refusing to touch it.`);
  throw new BoardFileRecoveryError(`${file} is damaged. Nothing was written. If a recovery copy exists at ${recoveryBoardFile(file)}, restore it explicitly with board-recover --restore-backup --state <file> (restoreBoardFile).`);
}

/** The board file's text, or null when it does not exist. Throws when the file is not a sound board. */
export async function readBoardFile(file: string): Promise<string | null> {
  const buf = await readBytes(file);
  if (!buf) return null;
  const text = buf.toString("utf-8");
  const kind = classify(text);
  if (kind !== "board") refuse(file, kind);
  return text;
}

/** Replaces the board file with serializedValidBoard, keeping the previous valid bytes in the recovery copy. */
export async function writeBoardFile(file: string, serializedValidBoard: string): Promise<void> {
  if (classify(serializedValidBoard) !== "board") throw new BoardFileRecoveryError(`Refusing to write ${file}: the new content is not a sound board.`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const old = await readBytes(file);
  if (old) {
    const kind = classify(old.toString("utf-8"));
    if (kind !== "board") refuse(file, kind);
    await replaceFile(recoveryBoardFile(file), old);
  }
  await replaceFile(file, serializedValidBoard);
}

// The recovery copy without any Project Manager appointment or request: a person appoints again after a restore.
function withoutProjectManager(bytes: Buffer): { data: Buffer | string; cleared: boolean } {
  const v = JSON.parse(bytes.toString("utf-8").replace(/^﻿/, ""));
  if (!v.projectManager && !v.pmOffer && !v.pmBinding) return { data: bytes, cleared: false };
  v.projectManager = null;
  v.pmOffer = null;
  delete v.pmBinding;
  return { data: JSON.stringify(v, null, 2), cleared: true };
}

/** Puts the recovery copy back as the board file without a Project Manager appointment; keeps any current file as a .damaged copy. Returns whether an appointment or request was cleared. */
export async function restoreBoardFile(file: string): Promise<boolean> {
  const bak = recoveryBoardFile(file);
  const good = await readBytes(bak);
  if (!good) throw new BoardFileRecoveryError(`No recovery copy at ${bak}; nothing to restore.`);
  if (classify(good.toString("utf-8")) !== "board") throw new BoardFileRecoveryError(`Recovery copy ${bak} is not a sound board; ${file} was left unchanged.`);
  const restored = withoutProjectManager(good);
  const cur = await readBytes(file);
  if (!cur) { await replaceFile(file, restored.data); return restored.cleared; }
  const kind = classify(cur.toString("utf-8"));
  if (kind === "foreign") refuse(file, kind);
  const damaged = `${file.replace(/\.json$/i, "")}.damaged-${new Date().toISOString().replace(/[-:.TZ]/g, "")}-${crypto.randomBytes(3).toString("hex")}.json`;
  const fh = await fs.open(damaged, "wx");
  try { await fh.writeFile(cur); await fh.sync(); } finally { await fh.close(); }
  await replaceFile(file, restored.data);
  return restored.cleared;
}
