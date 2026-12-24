import { BOARD_ACTOR, COLUMN_KINDS, actorNamed, HOUR_MS, MAX_ACTIVITY, PRIORITY_RANK, SECTION_KEYS, SECTION_LABELS, aiOwnedText, aiReviewOverdue, actsFor, aiStartRefusal, autoCompleteBlocker, blockerText, claimEndsAt, claimRefusal, columnKind, chatPartOf, columnLabel, implementers, isAiActor, isPersonName, kindOfColumn, mentionsIn, missingSections, now, ownerFor, prioritySetByPerson, reviewColumn, reviewStageOf, roomForReader, roomPhase, roomWaitingOn, stageOfColumn, sharesChatWith, sweepLocks, unseenChecks, utcTime, waitRight, waitsFor, waitTarget } from "./board-model.js";
import type {
  AskExplainer, AskReplacement, AskInput, AskOption, AskedDecision, ExplainerChart, ExplainerFlow, AcceptanceCheck, ActorKind, ApplyOptions, ApplyResult, BoardActivity, BoardCard,
  BoardColumn, BoardInit, BoardMode, BoardOp, BoardPasskey, BoardPolicy,
  BoardRegistration, BoardRenderMeta, BoardRoom, BoardState, BoardStory, BoundName,
  CardClaim, CardInput, CardKind, CheckInput, CheckRevision, ClaimSnapshot, ColumnKind,
  EstimateUnit, ExpiredClaim, ImageType, LookResult, ProofImage, RecapResult,
  ReviewConfidence, ReviewEffort, ReviewEntry, ReviewSession, Role, RoomLimits,
  RoomParticipant, RoomSynthesis, RoomTurn, Section, SectionInput, SectionKey, WaitingMark, Who,
} from "./board-model.js";
import { clip } from "./board-model.js";
import type { AlignItem, DecisionEvent, DecisionRecord, DecisionSource, DecisionStatus } from "./board-model.js";
import { WHOLE, alignmentOf, basisOf, basisParts, checkRequirement, decisionSensitive, hiddenScope, isPartName, parseBasis, proofOrder, revisionOf, settleBlocker, splitScope } from "./board-basis.js";
import type { SettleRoute } from "./board-basis.js";
import { activityForAi } from "./board-reader.js";
import { noteVideoLink } from "./board-note-media.js";
export { WHOLE, CONTENT_PARTS, isPartName, splitScope, requirementOrder, checkRequirement, latestRequirement, proofOrder, alignmentOf, settleBlocker, basisParts, basisOf, parseBasis, hiddenScope, decisionView, cardDecisions, decisionLinks, decisionSensitive, revisionOf, revisionOrder, checkHistory, retiredChecks } from "./board-basis.js";
export type { SettleRoute, Alignment, DecisionView } from "./board-basis.js";
export type { DecisionStatus, DecisionSource, DecisionEvent, DecisionRecord, AlignItem, AskInput, AskOption, AskedDecision } from "./board-model.js";
export { SECTION_KEYS, SECTION_LABELS, IDLE_AFTER_MS, passkeyNames, roomPhase, roomWaitingOn, roomForReader, localYmd, missingSections, columnKind, reviewStageOf, reviewColumn, mentionsIn, BOARD_ACTOR, aiReviewOverdue, claimEndsAt, autoCompleteBlocker, unseenChecks } from "./board-model.js";
export type { ColumnKind, Priority, CardKind, ActorKind, Role, BoardMode, SectionKey, LifecycleStatus, ReviewStage, EstimateUnit, BoardColumn, ReviewConfidence, ReviewEffort, ReviewSession, ReviewEntry, AiReviewState, RecapResult, CardRecap, CardProp, Section, SectionInput, AcceptanceCheck, CheckRevision, LookResult, CheckLook, CheckInput, ImageType, ProofImage, CardInput, BoardCard, StoryInput, BoardStory, CardChange, BoardComment, ClaimSnapshot, CardClaim, ExpiredClaim, BoardActor, BoardRequest, BoardLock, BoardActivity, BoardGuide, BoardPasskey, BoundName, Tombstone, BoardLabel, BoardLifecycle, BoardPolicy, BoardState, BoardOp, ApplyResult, BoardRenderMeta, RoomStance, RoomParticipant, RoomTurn, RoomSynthesis, RoomLimits, BoardRoom, Who, BoardInit } from "./board-model.js";
export { viewFor, viewCheck, versionCheck, hiddenSince, boardDelta, lastTouched, boardHealth, describeActivity, seenKey, recordSeen, unseenFor, waitingFor, nextClaimEnd, statusOf, statusEnvOf, summarizeBoard, needsYou, peekBoard } from "./board-reader.js";
export type { BoardDelta, BoardHealth } from "./board-reader.js";

import crypto from "node:crypto";
import { boardRoots, servable } from "./board-links.js";

import fs from "node:fs/promises";

import path from "node:path";

import { readBoardFile, writeBoardFile, BoardFileBusyError, BoardFileRecoveryError } from "./board-file.js";

export const ESTIMATE_UNITS: EstimateUnit[] = ["points", "hours", "days"];

export const REVIEW_CONFIDENCE: ReviewConfidence[] = ["high", "medium", "low"];

export const REVIEW_EFFORT: ReviewEffort[] = ["glance", "read"];

export const RECAP_RESULTS: RecapResult[] = ["solved", "recommends", "answer", "partial", "unsolved"];

export const LOOK_RESULTS: LookResult[] = ["matches", "differs", "could_not"];

const LOOK_TEXT: Record<LookResult, string> = { matches: "the screen matches", differs: "the screen does not match", could_not: "could not look" };

export const DEFAULT_COLUMNS: BoardColumn[] = [
  { id: "todo", label: "To Do", kind: "unstarted" },
  { id: "in_progress", label: "In Progress", kind: "started" },
  { id: "review", label: "Review", kind: "started", review: "human" },
  { id: "done", label: "Done", kind: "done" },
];

export const DEFAULT_POLICY: BoardPolicy = {
  aiNeedsApproval: false,
  aiCanComplete: false,
  aiCanDelete: false,
  requireDescription: true,
  maxDescriptionWords: 500,
  humanReviewForBugs: true,
  aiPeerReview: true,
  aiAutoPick: true,
  claimSilenceHours: 5,
  claimMaxHours: 24,
  autoComplete: false,
  roomsEnabled: false,
  autoCompleteKinds: ["task", "chore"],
  autoCompleteMaxEstimate: 2,
  autoCompleteAfterHours: 12,
  autoCompleteSampleEvery: 5,
  trustedReviewers: [],
  aiReviewWaitHours: 24,
  aiReviewers: [],
  screenCheckers: [],
};

const POLICY_FLAGS = ["aiNeedsApproval", "aiCanComplete", "aiCanDelete", "requireDescription", "humanReviewForBugs", "aiPeerReview", "aiAutoPick", "autoComplete", "roomsEnabled"] as const;

export const BOARD_ID_RE = /^[A-Za-z0-9_.:@+-]{1,64}$/;

const OPS = new Set([
  "move", "upsert", "remove", "drop", "restore", "upsert_story", "remove_story", "request", "resolve_request", "section", "pick", "unpick", "claim", "progress",
  "approve_ai", "revoke_ai", "hide_from_ai", "review", "settings", "label_add", "label_remove", "role", "set_mode", "set_policy", "lifecycle", "lock", "unlock",
  "comment", "handoff", "guide", "join", "claim_admin", "release_name", "pair_start", "pair_finish", "release", "extend", "heartbeat", "hold", "evidence", "recap",
  "room_open", "room_post", "room_advance", "room_close", "decide", "reconcile",
  "pm_offer", "pm_appoint", "pm_revoke", "pm_dismiss", "pm_drop", "pm_triage", "pm_review", "pm_protect", "pm_reorder",
]);

/** What a viewer (or anyone on a board they cannot edit) may still do: look, ask, comment, say hello. */
const VIEWER_OPS = new Set(["request", "comment", "lock", "unlock", "join", "pair_start", "pair_finish", "room_post"]);

/** Ops on a ticket's work, proof or stage, checked against the caller's read basis. */
const BASIS_OPS = new Set(["upsert", "section", "evidence", "recap", "reconcile", "move", "review", "restore"]);
type SettlementChecks = Array<{ id: string; route: SettleRoute; basis: ReturnType<typeof basisParts> }>;

const MAX_COMMENTS = 1000;

const PRIORITIES = new Set<string>(["none", "low", "medium", "high", "urgent"]);

const CARD_KINDS = new Set<string>(["task", "bug", "feature", "chore"]);

const ROLES = new Set<string>(["admin", "editor", "viewer", "blocked"]);

const LOCK_TTL_MS = 20_000;

const MAX_REVIEWS = 20;

const MAX_CHANGES = 60;

const MAX_TOMBSTONES = 500;

const MAX_CARDS = 2000;

// Every limit refuses longer text with its number (cleanText), nothing is cut; progress is one card-face line, a check one observable statement, evidence the proof (test and result, file:line).
const LIMITS = { id: 64, title: 300, text: 20_000, section: 6_000, labels: 20, props: 10, blockedBy: 50, people: 50, checks: 8, check: 300, evidence: 1_000, progress: 200 };

export class BoardError extends Error {
  constructor(message: string) { super(message); this.name = "BoardError"; }
}

// A rule of the board refused the op (role, approval, gate). Not a malformed request.
export class BoardForbidden extends BoardError {
  constructor(message: string) { super(message); this.name = "BoardForbidden"; }
}

// The write is based on something that changed since the caller read it.
export class BoardStale extends BoardError {
  constructor(message: string) { super(message); this.name = "BoardStale"; }
}

// The file could not be replaced because another process held it open; the write was not applied, retry.
export class BoardBusyError extends BoardError {
  constructor(message: string) { super(message); this.name = "BoardBusyError"; }
}

// -- File IO ------------------------------------------------------------------

const _queues = new Map<string, Promise<unknown>>();

const LOCKFILE_STALE_MS = 10_000;

const LOCKFILE_WAIT_MS = 6_000;

// A lock file (exclusive create) makes each read-modify-write atomic across processes; a crashed holder's lock goes stale after 10 s.
async function acquireFileLock(file: string): Promise<() => Promise<void>> {
  const lockPath = `${file}.lock`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const started = Date.now();
  let delay = 3;
  for (;;) {
    try {
      const h = await fs.open(lockPath, "wx");
      await h.writeFile(`${process.pid} ${new Date().toISOString()}`).finally(() => h.close());
      return () => fs.unlink(lockPath).catch(() => undefined);
    } catch (err: any) {
      if (!["EEXIST", "EPERM", "EBUSY", "EACCES"].includes(err?.code)) throw err;
      const st = await fs.stat(lockPath).catch(() => null);
      if (st && Date.now() - st.mtimeMs > LOCKFILE_STALE_MS) { await fs.unlink(lockPath).catch(() => undefined); continue; }
      if (Date.now() - started > LOCKFILE_WAIT_MS) throw new BoardBusyError("Board file is busy (another process is writing it). The change was not saved; retry in a moment.");
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 40);
    }
  }
}

// Serializes every read-modify-write on one file, within this process (queue) and across processes (lock file).
export function withBoardFile<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(file);
  const prev = _queues.get(key) ?? Promise.resolve();
  const locked = async () => {
    const release = await acquireFileLock(key);
    try { return await fn(); } finally { await release(); }
  };
  const next = prev.catch(() => undefined).then(locked);
  _queues.set(key, next);
  next.finally(() => { if (_queues.get(key) === next) _queues.delete(key); }).catch(() => undefined);
  return next;
}

export function validateStateFilePath(file: string): string {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw new BoardError("stateFile must be an absolute path");
  if (path.extname(file).toLowerCase() !== ".json") throw new BoardError("stateFile must end in .json");
  return path.resolve(file);
}

// One spelling per file: realpath on the directory collapses short names, drive letter case and symlinks.
export async function canonicalStateFile(file: string, createDirectory = true): Promise<string> {
  const resolved = validateStateFilePath(file);
  const dir = path.dirname(resolved);
  if (createDirectory) await fs.mkdir(dir, { recursive: true });
  const realDir = await fs.realpath(dir);
  return path.join(realDir, path.basename(resolved));
}

export function cleanBoardId(id: unknown): string {
  const s = typeof id === "string" ? id.trim() : "";
  if (!BOARD_ID_RE.test(s)) throw new BoardError(`boardId "${String(id).slice(0, 40)}" must match ${BOARD_ID_RE} (letters, digits, _ . : @ + -, max 64)`);
  return s;
}

function emptySections(): Record<SectionKey, Section> {
  return { problem: { text: "" }, solution: { text: "" }, alternatives: { text: "" }, value: { text: "" } };
}

// Older and hand-written files are upgraded in memory; the next write persists them.
function normalizeLoaded(state: any, file: string): BoardState {
  if (typeof state.boardId !== "string" || !state.boardId) state.boardId = path.basename(file, ".json");
  if (typeof state.title !== "string" || !state.title) state.title = state.boardId;
  if (typeof state.version !== "number" || !Number.isFinite(state.version)) state.version = 0;
  if (state.mode !== "shared") state.mode = "personal";
  if (!state.roles || typeof state.roles !== "object") state.roles = {};
  state.policy = { ...DEFAULT_POLICY, ...(state.policy && typeof state.policy === "object" ? state.policy : {}) };
  if (!Array.isArray(state.columns) || !state.columns.length) state.columns = normalizeColumns(undefined);
  if (!state.cards || typeof state.cards !== "object") state.cards = {};
  // Boards from before the single Review column: the AI Review column folds into Review.
  const aiCols = state.columns.filter((c: BoardColumn) => reviewStageOf(c) === "ai").map((c: BoardColumn) => c.id);
  if (aiCols.length) {
    state.columns = normalizeColumns(state.columns);
    const target = state.columns.find((c: BoardColumn) => reviewStageOf(c) === "human");
    for (const c of Object.values(state.cards) as any[]) if (target && !state.columns.some((x: BoardColumn) => x.id === c.column)) c.column = target.id;
  }
  if (typeof state.staleAfterDays !== "number" || !(state.staleAfterDays > 0)) state.staleAfterDays = 3;
  if (!ESTIMATE_UNITS.includes(state.estimateUnit)) state.estimateUnit = "points";
  if (!state.labels || typeof state.labels !== "object") state.labels = {};
  if (!state.stories || typeof state.stories !== "object") state.stories = {};
  if (!state.locks || typeof state.locks !== "object") state.locks = {};
  if (!Array.isArray(state.activity)) state.activity = [];
  if (!Array.isArray(state.tombstones)) state.tombstones = [];
  if (!state.actors || typeof state.actors !== "object") state.actors = {};
  if (!state.requests || typeof state.requests !== "object") state.requests = {};
  if (!state.lifecycle || typeof state.lifecycle !== "object") state.lifecycle = { status: "hot", openedAt: state.updatedAt ?? now() };
  for (const b of Object.values(state.people ?? {}) as any[]) if (!Array.isArray(b.keys)) b.keys = b.keyHash ? [b.keyHash] : [];
  for (const c of Object.values(state.cards) as any[]) {
    if (c.assignee && !c.owner) c.owner = c.assignee;
    delete c.assignee;
    if (!Array.isArray(c.workers)) c.workers = [];
    if (!Array.isArray(c.viewers)) c.viewers = [];
    if (!c.sections || typeof c.sections !== "object") c.sections = emptySections();
    for (const k of SECTION_KEYS) {
      const s = c.sections[k];
      c.sections[k] = { text: typeof s === "string" ? s : s && typeof s.text === "string" ? s.text : "" };
    }
    if (c.description && !c.notes) c.notes = c.description;
    delete c.description;
    for (const l of c.labels ?? []) if (l && !state.labels[l]) state.labels[l] = { name: l, createdBy: c.createdBy ?? "unknown" };
  }
  for (const c of Object.values(state.cards) as any[]) {
    if (c.priority !== undefined && !PRIORITIES.has(c.priority)) delete c.priority;
    if (c.kind !== undefined && !CARD_KINDS.has(c.kind)) delete c.kind;
    const col = state.columns.find((x: BoardColumn) => x.id === c.column);
    const working = col && columnKind(col) === "started" && !reviewStageOf(col);
    if (!working && Array.isArray(c.workers) && c.workers.length) {
      c.contributors = [...new Set([...(c.contributors ?? []), ...c.workers])];
      c.workers = [];
    }
  }
  // A ticket an earlier build held for a human after claims ran out is free again.
  for (const c of Object.values(state.cards) as any[]) {
    const autoFlag = typeof c.flag === "string" && /agent claims ran out .*a human should look before an agent takes it again$/.test(c.flag);
    if (!c.held && !autoFlag) continue;
    delete c.held;
    if (autoFlag) delete c.flag;
    const last = Array.isArray(c.expired) ? c.expired[c.expired.length - 1] : undefined;
    if (last && !c.claim && !c.resume) c.resume = { from: last.by, at: last.at };
  }
  // Claim-free returns wait for pickup. Legacy claims without recorded origin are preserved.
  for (const c of Object.values(state.cards) as BoardCard[]) {
    const last = c.reviews?.[c.reviews.length - 1];
    const col = state.columns.find((x: BoardColumn) => x.id === c.column);
    const working = !!col && columnKind(col) === "started" && !reviewStageOf(col);
    if (c.waiting || c.handedIn || !working || last?.verdict !== "changes") continue;
    const cl = c.claim;
    if (cl) {
      if (cl.order === undefined && cl.by === c.owner && cl.from.owner === undefined && cl.at >= last.at) cl.origin = "unrecorded";
      continue;
    }
    const to = c.delegation?.to ?? (c.owner && state.actors?.[c.owner]?.kind === "ai" ? c.owner : undefined);
    if (!to) continue;
    c.waiting = { kind: "returned", by: last.by, at: last.at, reason: clip(last.summary ?? last.note ?? "", 300), via: last.kind === "human" ? "human_review" : "ai_review", to, attempt: c.attempts ?? 0, v: state.version };
  }
  for (const c of Object.values(state.cards) as BoardCard[]) {
    for (const k of [...(c.checks ?? []), ...(c.claim?.snap?.checks ?? [])]) {
      if (!Number.isSafeInteger(k.revision) || k.revision! < 1) k.revision = 1;
      if (k.evidence && k.evidence.revision === undefined) k.evidence.revision = 1;
      if (k.unproven && k.unproven.revision === undefined) k.unproven.revision = 1;
    }
    if (!Array.isArray(c.checkArchive)) delete c.checkArchive;
    const scoped = Object.values((state.decisions ?? {}) as Record<string, DecisionRecord>).flatMap((d) => Array.isArray(d.scope) ? d.scope : [])
      .filter((e) => typeof e === "string" && e.startsWith(`${c.id}:`)).map((e) => e.slice(c.id.length + 1));
    c.checkSeq = checkSeqOf(c, scoped);
  }
  if (state.decisions && typeof state.decisions === "object" && !Array.isArray(state.decisions)) {
    const top = Object.keys(state.decisions).reduce((m, d) => Math.max(m, Number(/^D(\d+)$/.exec(d)?.[1] ?? 0)), 0);
    state.decisionSeq = Math.max(Number.isFinite(state.decisionSeq) ? state.decisionSeq : 0, top);
  } else { delete state.decisions; delete state.decisionSeq; }
  // Work handed in before AI peer review existed waits for an AI review.
  if (state.policy.aiPeerReview) {
    for (const c of Object.values(state.cards) as BoardCard[]) {
      const col = state.columns.find((x: BoardColumn) => x.id === c.column);
      if (!c.aiReview && col && reviewStageOf(col) && hasAiWork(state as BoardState, c)) c.aiReview = { status: "pending" };
    }
  }
  return protectBoardMaps(state as BoardState);
}

async function readBoardSnapshot(file: string): Promise<BoardState | null> {
  let raw: string | null;
  try { raw = await readBoardFile(file); }
  catch (err) {
    if (err instanceof BoardFileRecoveryError) throw new BoardError(err.message);
    throw err;
  }
  if (raw === null) return null;
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

export async function loadBoard(file: string): Promise<BoardState | null> {
  const snapshot = await readBoardSnapshot(file);
  if (!snapshot) return null;
  const state = normalizeLoaded(snapshot, file);
  sweepLocks(state);
  return state;
}

export async function loadBoardForReorder(file: string) {
  const snapshot = await readBoardSnapshot(file);
  if (!snapshot) return null;
  const state = normalizeLoaded(structuredClone(snapshot), file);
  return { state, save: async (changed: string[]) => {
    if (!changed.length) return;
    for (const id of changed) {
      const card = snapshot.cards[id];
      card.ordinal = state.cards[id].ordinal;
      card.v = state.cards[id].v;
    }
    snapshot.version = state.version;
    snapshot.updatedAt = state.updatedAt;
    snapshot.activity = [...(Array.isArray(snapshot.activity) ? snapshot.activity : []), state.activity[state.activity.length - 1]];
    await saveBoard(file, snapshot);
  } };
}

// A writer killed between write and rename leaves its .tmp behind; clear old ones.
async function sweepTmp(file: string): Promise<void> {
  const dir = path.dirname(file), base = path.basename(file);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  for (const n of names) {
    if (!n.startsWith(`${base}.`) || !n.endsWith(".tmp")) continue;
    const st = await fs.stat(path.join(dir, n)).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 10 * 60_000) await fs.unlink(path.join(dir, n)).catch(() => undefined);
  }
}

/** The board's activity older than its newest MAX_ACTIVITY entries: one JSON line each, oldest first. */
export function historyFile(file: string): string { return `${file.replace(/\.json$/i, "")}.history.jsonl`; }

// Activity past the cap moves to the history file before the board is written; readHistory skips repeated entries.
async function archiveActivity(file: string, state: BoardState): Promise<void> {
  const over = state.activity.length - MAX_ACTIVITY;
  if (over <= 0) return;
  const hist = historyFile(file);
  let lead = "";
  const fh = await fs.open(hist, "a+");
  try {
    const { size } = await fh.stat();
    if (size > 0) {
      const last = Buffer.alloc(1);
      await fh.read(last, 0, 1, size - 1);
      if (last[0] !== 0x0a) lead = "\n";
    }
    await fh.appendFile(lead + state.activity.slice(0, over).map((a) => JSON.stringify(a)).join("\n") + "\n", "utf-8");
  } finally {
    await fh.close();
  }
  state.activity.splice(0, over);
}

const activityKey = (a: BoardActivity) => `${a.v}|${a.ts}|${a.actor}|${a.op}|${a.id}`;

async function readHistoryRows(file: string): Promise<{ rows: BoardActivity[]; unreadable: number }> {
  let raw = "";
  try {
    raw = await fs.readFile(historyFile(file), "utf-8");
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw err;
  }
  const rows: BoardActivity[] = [];
  let unreadable = 0;
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let a: any;
    try { a = JSON.parse(line); } catch { unreadable++; continue; }
    if (!a || typeof a !== "object" || typeof a.v !== "number" || typeof a.op !== "string" || typeof a.ts !== "string") { unreadable++; continue; }
    rows.push(a);
  }
  return { rows, unreadable };
}

/** Archived entries [start, end), oldest first, with a separate unreadable-line count. */
export async function readHistory(file: string, end?: number, limit = 200): Promise<{ entries: BoardActivity[]; start: number; total: number; unreadable: number }> {
  const { rows, unreadable } = await readHistoryRows(file);
  const seen = new Set<string>();
  const all = rows.filter((a) => {
    const key = activityKey(a);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const stop = Math.min(all.length, Math.max(0, Math.floor(end ?? all.length)));
  const take = Math.max(1, Math.min(1000, Math.floor(limit)));
  const start = Math.max(0, stop - take);
  return { entries: all.slice(start, stop), start, total: all.length, unreadable };
}

const activityCursorKey = crypto.randomBytes(32);
const activityPageBytes = 24 * 1024;

function retainedActivityKey(a: BoardActivity): string {
  return JSON.stringify([a.v, a.ts, a.actor, a.op, a.id, a.from, a.to, a.title, a.detail]);
}

function activityAnchor(key: string): string {
  return crypto.createHmac("sha256", activityCursorKey).update(`event:${key}`).digest("hex").slice(0, 32);
}

function activityCursor(file: string, boardId: string, head: string, before: string): string {
  const mac = crypto.createHmac("sha256", activityCursorKey).update(JSON.stringify([file, boardId, head, before])).digest("hex").slice(0, 32);
  return `${head}.${before}.${mac}`;
}

export async function readBoardActivity(file: string, limit: number, cursor?: string): Promise<{ entries: BoardActivity[]; nextCursor: string | null; warning?: string }> {
  const state = await loadBoard(file);
  if (!state) throw new BoardError("Board state not found. Check the board reference.");
  const invalidCursor = () => new BoardError("Activity cursor is invalid or no longer matches this board. Start again without cursor.");
  let head: string | undefined, before: string | undefined;
  if (cursor !== undefined) {
    if (!/^[a-f0-9]{32}(\.[a-f0-9]{32}){2}$/.test(cursor)) throw invalidCursor();
    [head, before] = cursor.split(".");
    const signed = activityCursor(file, state.boardId, head, before);
    if (!crypto.timingSafeEqual(Buffer.from(cursor), Buffer.from(signed))) throw invalidCursor();
  }
  let history: Awaited<ReturnType<typeof readHistoryRows>>;
  try { history = await readHistoryRows(file); }
  catch { throw new BoardError("The board's activity archive could not be read. Check access to the history file and retry."); }

  let unreadable = history.unreadable;
  const rows = new Map<string, BoardActivity>();
  let archiveVersion = -1;
  const add = (a: BoardActivity, archived = false) => {
    if (!a || !Number.isSafeInteger(a.v) || typeof a.ts !== "string" || !Number.isFinite(Date.parse(a.ts))
      || typeof a.actor !== "string" || typeof a.op !== "string" || typeof a.id !== "string"
      || [a.from, a.to, a.title, a.detail].some((field) => field !== undefined && typeof field !== "string")
      || (a.hidden !== undefined && typeof a.hidden !== "boolean")) { unreadable++; return; }
    const key = retainedActivityKey(a);
    if (rows.has(key)) {
      if (a.hidden) rows.set(key, a);
      return;
    }
    if (archived) {
      // An unseen entry at a lower version starts a replacement history branch.
      if (a.v < archiveVersion) for (const [k, prior] of rows) if (prior.v >= a.v) rows.delete(k);
      archiveVersion = a.v;
    }
    rows.set(key, a);
  };
  for (const a of history.rows) add(a, true);
  const edge = Math.min(state.activity[0]?.v ?? state.version, state.version);
  for (const [key, a] of rows) if (a.v > edge) rows.delete(key);
  for (const a of state.activity) add(a);
  const ordered = [...rows];
  const visible = activityForAi(state, true);
  let start = ordered.length - 1;
  if (head && before) {
    const checkpoint = ordered.findIndex(([key]) => activityAnchor(key) === head);
    const anchor = ordered.findIndex(([key]) => activityAnchor(key) === before);
    if (anchor < 0 || checkpoint < anchor) throw invalidCursor();
    start = anchor - 1;
  }
  const warning = unreadable ? "Some saved activity entries could not be read. This history is incomplete." : undefined;
  const entries: BoardActivity[] = [];
  let bytes = 512, last: string | undefined;
  let older = false;
  for (let i = start; i >= 0; i--) {
    const [key, row] = ordered[i];
    const entry = visible(row);
    if (!entry) continue;
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (entries.length >= limit || bytes + size > activityPageBytes) {
      if (!entries.length) throw new BoardError("An activity entry is too large for this tool. Read the activity on the board page instead.");
      older = true;
      break;
    }
    entries.push(entry);
    head ??= activityAnchor(key);
    last = activityAnchor(key);
    bytes += size;
  }
  return { entries, nextCursor: older && head && last ? activityCursor(file, state.boardId, head, last) : null, ...(warning ? { warning } : {}) };
}

export async function saveBoard(file: string, state: BoardState): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await readBoardFile(file);
    await archiveActivity(file, state);
    await writeBoardFile(file, JSON.stringify(state, null, 2));
    await sweepTmp(file);
  } catch (err) {
    if (err instanceof BoardFileBusyError) throw new BoardBusyError(err.message);
    if (err instanceof BoardFileRecoveryError) throw new BoardError(err.message);
    throw err;
  }
}

const _registry = new Map<string, BoardRegistration>();

// The token belongs to the boardId for the life of this process, so a re-render does not invalidate an open page.
export function registerBoard(boardId: string, file: string, meta?: BoardRenderMeta, token?: string): BoardRegistration {
  const existing = _registry.get(boardId);
  if (existing) {
    existing.file = file;
    if (meta) existing.meta = meta;
    return existing;
  }
  const reg = { file, token: token ?? crypto.randomBytes(16).toString("hex"), meta: meta ?? {} };
  _registry.set(boardId, reg);
  return reg;
}

export function getRegisteredBoard(boardId: string): BoardRegistration | undefined {
  return _registry.get(boardId);
}

export function listRegisteredBoards(): Array<{ boardId: string; file: string }> {
  return [..._registry.entries()].map(([boardId, r]) => ({ boardId, file: r.file }));
}

export async function resolveBoardFile(args: { boardId?: string; stateFile?: string }, createDirectory = true): Promise<string> {
  if (args.stateFile) return canonicalStateFile(args.stateFile, createDirectory);
  if (args.boardId) {
    const reg = _registry.get(args.boardId);
    if (reg) return reg.file;
    throw new BoardError(`Board "${args.boardId}" is not registered in this server process; pass stateFile instead`);
  }
  throw new BoardError("Pass boardId or stateFile");
}

// -- Passkeys: a person gets their name back in a new browser --------------------
// The page's per-browser key ties a name to a browser; a verified passkey lets the same person bind a new browser.

const MAX_PASSKEYS = 10;

/** Whether this browser's key holds the name. */
export function browserHoldsName(state: BoardState, actor: string, deviceKey: string): boolean {
  return !!state.people?.[actor]?.keys.includes(hashSecret(deviceKey));
}

export function passkeysOf(state: BoardState, actor: string): BoardPasskey[] {
  return state.people?.[actor]?.passkeys ?? [];
}

/** Adds a verified passkey to a name this browser holds. */
export function addPasskey(state: BoardState, actor: string, deviceKey: string, pk: Omit<BoardPasskey, "at">): void {
  const bound = state.people?.[actor];
  if (!bound || !bound.keys.includes(hashSecret(deviceKey))) throw new BoardForbidden(`Only a browser that is ${actor} on this board can add a passkey for that name`);
  bound.passkeys = [...(bound.passkeys ?? []).filter((p) => p.id !== pk.id), { ...pk, at: now() }].slice(-MAX_PASSKEYS);
  state.version += 1;
  pushActivity(state, { actor, op: "passkey_added", id: actor, title: actor });
  state.updatedAt = now();
}

/** After a verified passkey sign-in: this browser holds the name from now on. */
export function bindWithPasskey(state: BoardState, actor: string, deviceKey: string, credentialId: string, counter: number): void {
  const bound = state.people?.[actor];
  const pk = bound?.passkeys?.find((p) => p.id === credentialId);
  if (!bound || !pk) throw new BoardForbidden(`That passkey is not one of ${actor}'s on this board`);
  const keyHash = hashSecret(deviceKey);
  if ((state.blockedKeys ?? []).includes(keyHash)) throw new BoardForbidden("This browser is blocked on this board by the admin");
  if (state.roles[actor] === "blocked") throw new BoardForbidden(`${actor} is blocked on this board by the admin`);
  pk.counter = counter;
  if (!bound.keys.includes(keyHash)) bound.keys = [...bound.keys, keyHash].slice(-10);
  delete bound.pairing;
  state.version += 1;
  pushActivity(state, { actor, op: "passkey_signin", id: actor, title: actor });
  state.updatedAt = now();
}

/** A one-time code (10 minutes) that lets another browser take this name. */
export function startPairing(bound: BoundName, actor: string): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(crypto.randomBytes(8), (b) => alphabet[b % 32]).join("");
  bound.pairing = { codeHash: hashSecret(`${actor}:${code}`), expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
  return code;
}

/** A passkey step's challenge, kept with the name so whichever session serves the answer can check it (5 minutes, once). */
export function putPasskeyChallenge(state: BoardState, actor: string, kind: "add" | "use", challenge: string): void {
  const bound = state.people?.[actor];
  if (bound) bound.challenges = { ...bound.challenges, [kind]: { challenge, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() } };
}

export function takePasskeyChallenge(state: BoardState, actor: string, kind: "add" | "use"): string | undefined {
  const bound = state.people?.[actor];
  const c = bound?.challenges?.[kind];
  if (!bound?.challenges || !c) return undefined;
  delete bound.challenges[kind];
  if (!Object.keys(bound.challenges).length) delete bound.challenges;
  return Date.parse(c.expiresAt) > Date.now() ? c.challenge : undefined;
}

export const ROOM_DEFAULTS: RoomLimits = { rounds: 3, turns: 15, words: 300, idleHours: 2 };

const ROOM_MAX: RoomLimits = { rounds: 5, turns: 30, words: 600, idleHours: 48 };

const ROOM_MAX_PARTICIPANTS = 5;

const STANCES = new Set<string>(["agree", "disagree", "builds"]);

export const sessionTagOf = (session: string) => crypto.createHash("sha256").update(session).digest("hex").slice(0, 8);

/** Participants who spoke from one session (one agent playing several roles), as "a, b" groups. */
export function roomSharedSessions(room: BoardRoom): string[] {
  const byTag = new Map<string, Set<string>>();
  for (const t of room.turns) if (t.sessionTag && t.kind === "ai") byTag.set(t.sessionTag, (byTag.get(t.sessionTag) ?? new Set()).add(t.actor));
  return [...byTag.values()].filter((s) => s.size > 1).map((s) => [...s].join(", "));
}

function nextRoomId(state: BoardState): string {
  let n = state.roomSeq ?? 1;
  while (state.rooms?.[`RM-${n}`]) n++;
  state.roomSeq = n + 1;
  return `RM-${n}`;
}

const lastRoomAt = (r: BoardRoom) => Math.max(Date.parse(r.openedAt), ...r.turns.map((t) => Date.parse(t.at)));

/** Closes rooms nobody wrote in for their idle limit, stamped at that moment, so every reader agrees. */
export function closeIdleRooms(state: BoardState, nowMs = Date.now()): string[] {
  const idle = Object.values(state.rooms ?? {}).filter((r) => r.status === "open" && lastRoomAt(r) + r.limits.idleHours * HOUR_MS <= nowMs);
  if (!idle.length) return [];
  state.version += 1;
  for (const r of idle) {
    const at = new Date(lastRoomAt(r) + r.limits.idleHours * HOUR_MS).toISOString();
    r.status = "closed"; r.closeReason = "idle"; r.closedAt = at; r.closedBy = BOARD_ACTOR; r.v = state.version;
    state.activity.push({ v: state.version, ts: at, actor: BOARD_ACTOR, op: "room_close", id: r.id, title: r.title, detail: `after ${r.limits.idleHours} h without a turn` });
  }
  state.updatedAt = now();
  return idle.map((r) => r.id);
}

/** Rooms as text for an agent: the transcript, with round 1 still blind for it until the round ends. */
export function roomText(state: BoardState, ids: string[], actor?: string): string {
  const out: string[] = [];
  for (const id of ids) {
    const raw = state.rooms?.[id];
    if (!raw) { out.push(`${id}: no such room`); continue; }
    const r = roomForReader(raw, true, actor);
    const phase = roomPhase(r);
    const aiTurns = r.turns.filter((t) => t.kind === "ai").length;
    out.push(`${r.id} "${r.title}" (${phase === "closed" ? `closed${r.closeReason ? `, ${r.closeReason}` : ""}` : phase === "round" ? `round ${r.round} of ${r.limits.rounds}${r.round === 1 ? ", blind" : ""}` : "waiting for the chair's synthesis"}; chair ${r.chair}; ${aiTurns} of ${r.limits.turns} agent turns used; at most ${r.limits.words} words a turn)`);
    out.push(`  Question: ${r.question}`);
    if (r.card && state.cards[r.card] && !state.cards[r.card].hiddenFromAi) out.push(`  Ticket: ${r.card} "${state.cards[r.card].title.slice(0, 80)}"`);
    out.push(`  Participants: ${r.participants.map((p) => `${p.actor} as ${p.role}${p.model ? ` (${p.model}, self-reported)` : ""}`).join("; ")}`);
    const models = r.participants.map((p) => p.model).filter(Boolean);
    if (models.length === r.participants.length && new Set(models).size === 1) out.push(`  Note: every participant reports the same model (${models[0]}); agreement proves less`);
    for (const g of roomSharedSessions(raw)) out.push(`  Note: ${g} spoke from one session (one agent playing several roles)`);
    if (phase === "round") out.push(`  Waiting for: ${roomWaitingOn(r).join(", ")}`);
    for (const t of r.turns) out.push(`  #${t.n} round ${t.round} ${t.actor}${t.role ? ` (${t.role})` : t.kind === "human" ? " (person)" : ""}${t.re ? ` ${t.stance ?? "answering"} #${t.re}` : ""}: ${t.sealed ? "(sealed until round 1 ends)" : t.text}`);
    if (r.synthesis) {
      const s = r.synthesis;
      out.push(`  Synthesis by ${s.by}: agree: ${s.agree.join("; ") || "none"} | disagree: ${s.disagree.join("; ") || "none"} | outliers: ${s.outliers.join("; ") || "none"}${s.text ? ` | ${s.text}` : ""}${s.cites.length ? ` | cites #${s.cites.join(", #")}` : ""}`);
    }
  }
  return out.join("\n");
}

function hashSecret(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex").slice(0, 32);
}

const reservedKey = (key: string) => key === "prototype" || Object.hasOwn(Object.prototype, key);

const ownValue = <T>(map: Record<string, T> | undefined, key: string): T | undefined => map && Object.hasOwn(map, key) ? map[key] : undefined;

function protectBoardMaps(state: BoardState): BoardState {
  for (const key of ["cards", "stories", "locks", "actors", "people", "roles", "labels", "labelsRemoved", "requests", "rooms", "seen", "decisions"] as const) {
    const value = state[key];
    if (value && typeof value === "object" && !Array.isArray(value)) Object.setPrototypeOf(value, null);
  }
  return state;
}

function cleanActor(value: unknown): string {
  const actor = cleanText(value, 80, "Your actor id")?.trim();
  if (!actor || reservedKey(actor)) throw new BoardError("Your actor id must be a non-empty name, not a reserved object name");
  return actor;
}

function cleanId(id: unknown, what: string): string {
  if (typeof id !== "string" || !id.trim()) throw new BoardError(`${what} id must be a non-empty string`);
  const s = id.trim();
  if (reservedKey(s)) throw new BoardError(`${what} id "${s}" is reserved; choose another id`);
  if (s.length > LIMITS.id) throw new BoardError(`${what} id "${s.slice(0, 20)}..." exceeds ${LIMITS.id} chars`);
  return s;
}

// Text over a limit is refused, never cut: the writer learns the limit and keeps every word.
function cleanText(v: unknown, max: number, what = "A text"): string | undefined {
  if (v === null || v === undefined) return undefined;
  const s = String(v);
  if (s.length > max) throw new BoardError(`${what} is ${s.length} characters; the limit is ${max}. Nothing was saved: shorten it and send it again`);
  return s;
}

function cleanList<T>(v: T[], max: number, what: string): T[] {
  if (v.length > max) throw new BoardError(`${what} has ${v.length} entries; the limit is ${max}. Nothing was saved`);
  return v;
}

function cleanPeople(v: unknown, what: string): string[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw new BoardError(`${what} must be an array of actor ids`);
  return cleanList([...new Set(v.map((x) => cleanText(x, 80, `An actor id in ${what}`)?.trim()).filter((x): x is string => !!x))], LIMITS.people, what);
}

function cleanDate(v: unknown, what: string): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const s = String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return s;
  }
  throw new BoardError(`${what} must be a real date in YYYY-MM-DD form, got "${s.slice(0, 20)}"`);
}

export function wordCount(s: string | undefined): number {
  return s ? s.trim().split(/\s+/).filter(Boolean).length : 0;
}

export function sectionWords(sections: Record<SectionKey, Section>): number {
  return SECTION_KEYS.reduce((n, k) => n + wordCount(sections[k]?.text), 0);
}

function normalizeColumns(input: BoardColumn[] | undefined): BoardColumn[] {
  const cols = (input && input.length ? input : DEFAULT_COLUMNS).map((c) => {
    const id = cleanId(c.id, "column");
    const out: BoardColumn = { id, label: cleanText(c.label, 60, `The label of column ${id}`) || id };
    if (c.kind && COLUMN_KINDS.has(c.kind)) out.kind = c.kind;
    if (c.color) out.color = cleanText(c.color, 32, `The color of column ${id}`);
    if (typeof c.wip === "number" && c.wip > 0) out.wip = Math.floor(c.wip);
    if (c.review === "ai" || c.review === "human") out.review = c.review;
    return out;
  });
  const seen = new Set<string>();
  const unique = cols.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  // One review stage: the AI reviews inside Review, so an AI review column folds into it.
  const hasHuman = unique.some((c) => reviewStageOf(c) === "human");
  const folded = unique.some((c) => reviewStageOf(c) === "ai");
  return unique.filter((c) => !(hasHuman && reviewStageOf(c) === "ai")).map((c) => (reviewStageOf(c) === "ai" ? { ...c, review: "human" as const }
    : folded && reviewStageOf(c) === "human" && c.label === "Human Review" ? { ...c, label: "Review" } : c));
}

function defaultColumn(state: BoardState): string {
  const first = state.columns.find((c) => columnKind(c) === "unstarted") ?? state.columns[0];
  return first.id;
}

/** The column where work happens: the first started column that is not a review stage. */
export function workColumn(state: BoardState): string | undefined {
  return (state.columns.find((c) => columnKind(c) === "started" && !reviewStageOf(c)) ?? state.columns.find((c) => columnKind(c) === "started"))?.id;
}

/** The AI peer review column, when the board has one. */
export function aiReviewColumn(state: BoardState): string | undefined {
  return state.columns.find((c) => reviewStageOf(c) === "ai")?.id;
}

/** The card carries AI work when its owner, a worker or a past contributor is an AI, or an AI handed it in. */
export function hasAiWork(state: BoardState, card: BoardCard): boolean {
  return isAiActor(state, card.owner) || card.workers.some((w) => isAiActor(state, w))
    || (card.contributors ?? []).some((w) => isAiActor(state, w)) || (!!card.handedIn && isAiActor(state, card.handedIn.by));
}

function addContributor(card: BoardCard, actor: string): void {
  if (!(card.contributors ?? []).includes(actor)) card.contributors = [...(card.contributors ?? []), actor];
}

// An agent's claim is its lock: nobody else's AI moves or edits the ticket meanwhile (humans can override).
function aiRespectsOwner(state: BoardState, who: Who, card: BoardCard, verb: string): void {
  if (who.role !== "ai") return;
  const working = kindOfColumn(state, card.column) === "started" && !stageOfColumn(state, card.column);
  if (working && card.waiting && card.claim?.by !== who.actor) throw new BoardForbidden(`${card.id} is waiting for pickup; claim it (op claim) before you ${verb} it`);
  if (working && card.owner !== who.actor && card.collaborators?.includes(who.actor) && card.claim?.by !== who.actor && verb !== "post progress on") throw new BoardForbidden(`${card.id}: claim it (op claim) before you ${verb} its implementation`);
  const assignedOther = !actsFor(state, who.actor, card.owner) && !card.collaborators?.includes(who.actor) ? card.owner : undefined;
  const others = [card.claim?.by, ...card.workers, assignedOther].filter((x): x is string => !!x && x !== who.actor);
  if (working && ((card.claim && card.claim.by !== who.actor) || (others.length && !card.workers.includes(who.actor)))) {
    throw new BoardForbidden(`${card.id} is being worked on by ${others[0]}; you cannot ${verb} it. Leave a comment, or ask a human to hand it over`);
  }
}

// Finished work is the people's: an agent comments on it, or moves it between done columns.
function aiLeavesFinished(state: BoardState, who: Who, card: BoardCard): void {
  if (who.role !== "ai") return;
  const k = kindOfColumn(state, card.column);
  if (k === "done" || k === "canceled") throw new BoardForbidden(`${card.id} is ${k === "done" ? "completed; only a person reopens it" : "dropped; only a person brings it back"}. Leave a comment, or file a new ticket for new work`);
}

// Work in Review stays as it was handed in, so the reviewer and the person read what was done.
function aiLeavesHandedIn(state: BoardState, who: Who, card: BoardCard): void {
  if (who.role !== "ai" || !stageOfColumn(state, card.column)) return;
  const back = workColumn(state);
  throw new BoardForbidden(`${card.id} waits in ${columnLabel(state, card.column)}, where no agent edits it. If you did the work: move it back${back ? ` to ${columnLabel(state, back)}` : ""}, change it and hand it in again, all in one call. If you did not: send it back with op review, verdict "changes", a summary and a note. Comments stay open`);
}

function aiLeavesSettled(state: BoardState, who: Who, card: BoardCard): void {
  aiLeavesFinished(state, who, card);
  aiLeavesHandedIn(state, who, card);
}

// What an agent may still raise on a ticket waiting in Review: none of it is the work itself.
const OPEN_IN_REVIEW = new Set(["flag", "decision", "blockedBy"]);

function flagSetBy(card: BoardCard): string {
  return card.lastBy?.flag?.by ?? card.createdBy;
}

// The blockers a person set. A card with no record of it: all of them, when a person last set the list.
function personBlockersOf(state: BoardState, card: BoardCard): string[] {
  if (card.personBlockers) return card.personBlockers;
  return isAiActor(state, card.lastBy?.blockedBy?.by ?? card.createdBy) ? [] : card.blockedBy ?? [];
}

function pmProtectedBlocker(state: BoardState, card: BoardCard, blocker: string): boolean {
  return personBlockersOf(state, card).includes(blocker) && !card.pmDelegatedBlockers?.includes(blocker);
}

function prunePmDelegation(card: BoardCard): void {
  if (card.pmDelegatedBlockers) card.pmDelegatedBlockers = card.pmDelegatedBlockers.filter((id) => card.blockedBy?.includes(id));
}

function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

// An open ticket with the same title, compared only with tickets that existed before this write; titles differing by a number or id are different work.
function likelyDuplicate(state: BoardState, card: BoardCard, before: Set<string>): BoardCard | undefined {
  const a = normTitle(card.title);
  if (!a) return undefined;
  const wa = new Set(a.split(" "));
  for (const other of Object.values(state.cards)) {
    if (other.id === card.id || !before.has(other.id) || kindOfColumn(state, other.column) === "done" || kindOfColumn(state, other.column) === "canceled") continue;
    const b = normTitle(other.title);
    if (a === b) return other;
    const wb = new Set(b.split(" "));
    if (wa.size >= 4 && wb.size >= 4) {
      const diff = [...wa].filter((w) => !wb.has(w)).concat([...wb].filter((w) => !wa.has(w)));
      if (diff.some((w) => /\d/.test(w))) continue;
      const inter = wa.size - [...wa].filter((w) => !wb.has(w)).length;
      if (inter / (wa.size + wb.size - inter) >= 0.8) return other;
    }
  }
  return undefined;
}

// Next id in the board's dominant sequence (MD-7 -> MD-8), so two writers never pick the same id.
export function nextCardId(state: BoardState): string {
  const counts = new Map<string, { n: number; max: number }>();
  const ids = [...Object.keys(state.cards), ...state.tombstones.filter((t) => t.kind === "card").map((t) => t.id)];
  for (const id of ids) {
    const m = /^(.*?)(\d+)$/.exec(id);
    if (!m || !m[1] || /\d$/.test(m[1])) continue;
    const e = counts.get(m[1]) ?? { n: 0, max: 0 };
    e.n++; e.max = Math.max(e.max, Number(m[2]));
    counts.set(m[1], e);
  }
  let prefix = "T-", max = 0, best = -1;
  for (const [p, e] of counts) if (e.n > best) { prefix = p; max = e.max; best = e.n; }
  let n = max + 1;
  while (state.cards[`${prefix}${n}`]) n++;
  return `${prefix}${n}`;
}

function requireColumn(state: BoardState, column: unknown): string {
  const id = typeof column === "string" ? column : "";
  if (!state.columns.some((c) => c.id === id)) {
    throw new BoardError(`No column "${id}" on this board. Columns: ${state.columns.map((c) => c.id).join(", ")}`);
  }
  return id;
}

function nextOrdinal(state: BoardState, column: string): number {
  let max = -1;
  for (const c of Object.values(state.cards)) if (c.column === column && c.ordinal > max) max = c.ordinal;
  return max + 1;
}

function renumberColumn(state: BoardState, column: string): void {
  const cards = Object.values(state.cards).filter((c) => c.column === column).sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id));
  cards.forEach((c, i) => {
    if (c.ordinal !== i) { c.ordinal = i; c.v = state.version; }
  });
}

function siblingsOf(state: BoardState, column: string, exceptId?: string): BoardCard[] {
  return Object.values(state.cards).filter((c) => c.column === column && c.id !== exceptId).sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id));
}

// Just above `target`: halfway to the card before it, or one above the top.
function ordinalBefore(state: BoardState, column: string, target: BoardCard, exceptId: string): number {
  const sibs = siblingsOf(state, column, exceptId);
  const i = sibs.findIndex((c) => c.id === target.id);
  const prev = i > 0 ? sibs[i - 1] : undefined;
  return prev ? (prev.ordinal + target.ordinal) / 2 : target.ordinal - 1;
}

// Ordinals are fractional so placing a card never rewrites its siblings; a clash slides in just above the other card, and the column is renumbered only when gaps get too small.
function settleOrdinal(state: BoardState, card: BoardCard): void {
  const sibs = siblingsOf(state, card.column, card.id);
  const clash = sibs.find((c) => c.ordinal === card.ordinal);
  if (clash) card.ordinal = ordinalBefore(state, card.column, clash, card.id);
  const all = [...sibs, card].sort((a, b) => a.ordinal - b.ordinal);
  for (let i = 1; i < all.length; i++) {
    if (all[i].ordinal - all[i - 1].ordinal < 1e-6) { renumberColumn(state, card.column); return; }
  }
}

function sameOrder(state: BoardState, card: BoardCard, ordinal: number): boolean {
  const siblings = Object.values(state.cards).filter((c) => c.column === card.column);
  const before = [...siblings].sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id)).map((c) => c.id);
  const after = [...siblings]
    .map((c) => ({ id: c.id, ordinal: c.id === card.id ? ordinal : c.ordinal }))
    .sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id)).map((c) => c.id);
  return before.join("\u0000") === after.join("\u0000");
}

// Top of its priority band: right before the first sibling with a lower priority; a raised card never moves down.
function bandOrdinal(state: BoardState, card: BoardCard): number {
  const rank = PRIORITY_RANK[card.priority ?? "none"] ?? 0;
  const lower = siblingsOf(state, card.column, card.id).find((c) => (PRIORITY_RANK[c.priority ?? "none"] ?? 0) < rank);
  if (!lower) return card.ordinal;
  return Math.min(ordinalBefore(state, card.column, lower, card.id), card.ordinal);
}

function cardFields(c: BoardCard): Record<string, unknown> {
  const { createdAt, createdBy, updatedAt, updatedBy, movedAt, movedBy, startedAt, completedAt, v, column, ordinal, queued, aiApproved, reviewedBy, reviewedAt, aiReview, reviews, progress, contributors, comments, changes, handedIn, claim, attempts, expired, resume, lastBy, personBlockers, shownV, hiddenV, hiddenSpans, autoCompleted, holdForHuman, autoAt, dropped, dropAsk, waiting, delegation, eventSeq, movedOrder, lastReturn, decisions, align, partOrder, proofMark, checkSeq, checkArchive, ...rest } = c;
  return rest;
}

function storyFields(s: BoardStory): Record<string, unknown> {
  const { createdAt, createdBy, updatedAt, updatedBy, v, ...rest } = s;
  return rest;
}

function pushActivity(state: BoardState, entry: Omit<BoardActivity, "v" | "ts">): void {
  state.activity.push({ v: state.version, ts: now(), ...entry });
}

const SNAP_FIELDS = ["title", "kind", "priority", "labels", "due", "estimate", "blockedBy", "props", "flag", "notes", "story", "parent", "checks"] as const;

function hoursText(ms: number): string { const h = ms / HOUR_MS; return h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} h`; }

function nextCommentId(card: BoardCard): string {
  return `C${(card.comments?.length ? Number(card.comments[card.comments.length - 1].id.slice(1)) : 0) + 1}`;
}

function isWorkColumn(state: BoardState, col: string): boolean {
  return kindOfColumn(state, col) === "started" && !stageOfColumn(state, col);
}

function checkHours(state: BoardState, hours: unknown): number | undefined {
  if (hours === undefined || hours === null) return undefined;
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours <= 0 || hours > state.policy.claimMaxHours) {
    throw new BoardError(`hours must be a number above 0 and at most ${state.policy.claimMaxHours} (this board's longest claim)`);
  }
  return hours;
}

function snapOf(card: BoardCard): ClaimSnapshot {
  const { title, kind, priority, labels, due, estimate, blockedBy, props, flag, notes, story, parent, sections, checks } = card;
  return JSON.parse(JSON.stringify({ title, kind, priority, labels, due, estimate, blockedBy, props, flag, notes, story, parent, sections, checks }));
}

// Someone else changed a field under a claim: its restore point becomes their value.
function rebaseClaim(card: BoardCard, cl: CardClaim, field: string): void {
  const snap = cl.snap as unknown as Record<string, unknown>;
  const c = card as unknown as Record<string, unknown>;
  if ((SNAP_FIELDS as readonly string[]).includes(field)) { if (c[field] === undefined) delete snap[field]; else snap[field] = structuredClone(c[field]); }
  else if (field.startsWith("section:") && SECTION_KEYS.includes(field.slice(8) as SectionKey)) cl.snap.sections[field.slice(8) as SectionKey].text = card.sections[field.slice(8) as SectionKey].text;
  else if (field.startsWith("checks:")) {
    // Evidence on one check: only that check's restore point moves.
    const cur = card.checks?.find((k) => k.id === field.slice(7));
    const rest = (cl.snap.checks ?? []).filter((k) => k.id !== field.slice(7));
    const next = cur ? [...rest, structuredClone(cur)].sort((a, b) => (card.checks ?? []).findIndex((k) => k.id === a.id) - (card.checks ?? []).findIndex((k) => k.id === b.id)) : rest;
    if (next.length) cl.snap.checks = next; else delete cl.snap.checks;
    field = "checks";
  } else return;
  if (!(cl.others ?? []).includes(field)) cl.others = [...(cl.others ?? []), field];
}

// Called before the start changes owner, queue or column, so `from` and the snapshot hold the ticket as it was.
function nextEvent(card: BoardCard): number { return card.eventSeq = (card.eventSeq ?? 0) + 1; }

// Each part change advances the read basis; an edit reopens a kept part, a rollback every disposition on the parts it restored.
function markParts(card: BoardCard, parts: string[], reopenAll = false): void {
  if (!parts.length) return;
  const at = nextEvent(card);
  card.partOrder = { ...(card.partOrder ?? {}) };
  for (const p of parts) card.partOrder[p] = at;
  for (const i of card.align ?? []) if (i.done && (reopenAll || i.done.unchanged !== undefined) && (i.part === WHOLE || parts.includes(i.part))) delete i.done;
}

// The ticket parts a recorded field change touches.
function partsOfField(field: string, from: unknown, to: unknown): string[] {
  if (field === "title") return ["title"];
  if (field.startsWith("section:")) return [field.slice(8)];
  if (field === "checks") {
    const req = (x: unknown) => new Map(((x as AcceptanceCheck[] | undefined) ?? []).map((k) => [k.id, `${revisionOf(k)}|${!!k.picture}|${k.text}`]));
    const a = req(from), b = req(to);
    return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  }
  return [];
}

function startClaim(state: BoardState, card: BoardCard, actor: string, hours: number | undefined, ts: string): void {
  const h = hours ?? state.policy.claimMaxHours;
  card.attempts = (card.attempts ?? 0) + 1;
  card.claim = {
    by: actor, attempt: card.attempts, at: ts, v: -1, order: nextEvent(card),
    deadline: new Date(Date.parse(ts) + h * HOUR_MS).toISOString(), heartbeat: ts, ...(hours !== undefined ? { declared: true } : {}),
    from: { column: card.column, ...(card.owner ? { owner: card.owner } : {}), ...(card.queued ? { queued: structuredClone(card.queued) } : {}) },
    snap: snapOf(card),
  };
  if (card.expired?.some((e) => e.by === actor && !e.cleared)) card.expired = card.expired.map((e) => (e.by === actor ? { ...e, cleared: true } : e));
  const queued = card.queued ?? card.waiting?.queued ?? (card.delegation?.to === actor ? card.delegation.queued : undefined);
  const collaborator = card.owner !== actor && card.collaborators?.includes(actor) && !card.queued
    && !(card.waiting?.to === actor && !card.delegation?.collaborator);
  card.delegation = { to: actor, at: ts, ...(queued ? { queued: structuredClone(queued) } : {}), ...(collaborator ? { collaborator: true } : {}) };
  delete card.waiting;
}

// Work that goes back to its column without a claim waits for the agent that did it (or a person); that agent may claim it again.
function repairRecipient(state: BoardState, card: BoardCard): string | undefined {
  const aiContributors = (card.contributors ?? []).filter((w) => isAiActor(state, w));
  return [card.handedIn?.by, card.delegation?.to, card.owner, aiContributors[aiContributors.length - 1]].find((w) => !!w && isAiActor(state, w));
}

function returnForPickup(state: BoardState, card: BoardCard, recipient: string | undefined, by: string, via: NonNullable<WaitingMark["via"]>, reason: string, v: number, ts: string): void {
  if (!isWorkColumn(state, card.column)) return;
  const queued = card.delegation?.queued;
  const to = recipient ? waitTarget(state, recipient) : undefined;
  card.waiting = {
    kind: "returned", by, at: ts, reason: clip(reason, 300), via, attempt: card.attempts ?? 0, v,
    ...(to ? { to } : {}), ...(queued && to ? { queued: structuredClone(queued) } : {}),
  };
  card.workers = card.workers.filter((w) => w !== recipient && w !== to);
}

// Where a ticket goes when a claim ends without a hand-in: where it was, or To Do if that was a work column.
function claimReturnColumn(state: BoardState, cl: CardClaim): string {
  if (state.columns.some((c) => c.id === cl.from.column) && !isWorkColumn(state, cl.from.column)) return cl.from.column;
  return state.columns.find((c) => columnKind(c) === "unstarted")?.id ?? state.columns[0].id;
}

// The holder gives the ticket back (or a human takes it back): its edits stay.
function releaseClaim(state: BoardState, card: BoardCard, actor: string, ts: string, move: boolean): void {
  const cl = card.claim!;
  if (actsFor(state, cl.by, card.owner)) { if (cl.from.owner) card.owner = cl.from.owner; else delete card.owner; }
  card.workers = card.workers.filter((w) => w !== cl.by);
  if (cl.from.queued && !card.queued) card.queued = structuredClone(cl.from.queued);
  if (card.progress?.by === cl.by) delete card.progress;
  delete card.claim;
  if (move && isWorkColumn(state, card.column)) {
    const target = claimReturnColumn(state, cl);
    if (target !== card.column) placeCard(state, card, target, undefined, actor, ts, false);
  }
}

// Deterministic rollback: fields the holder changed go back to their value at the claim (or to what someone else set meanwhile); subtasks the holder created are removed unless touched. Returns a one-line summary.
function rollbackClaim(state: BoardState, card: BoardCard, v: number, at: string, reason: string, cause: ExpiredClaim["cause"], actor = BOARD_ACTOR, commentKind: ActorKind | "board" = "board"): string {
  const cl = card.claim!;
  const others = new Set(cl.others ?? []);
  const restored: string[] = [], kept: string[] = [], removed: string[] = [];
  const norm = (x: unknown) => (Array.isArray(x) && !x.length ? null : x ?? null);
  const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
  const label = (f: string) => f.replace(/^section:/, "").replace(/^status:(.*)$/, "$1 status");
  // The snapshot already holds what others set during the claim, so restoring it undoes only the holder's writes.
  const put = (field: string, cur: unknown, old: unknown, apply: () => void) => {
    if (same(cur, old)) { if (others.has(field)) kept.push(label(field)); return; }
    const curVal = structuredClone(cur);
    apply();
    recordChange(card, actor, field, cur, old, v, at);
    markParts(card, partsOfField(field, curVal, old), true);
    restored.push(label(field));
  };
  const c = card as unknown as Record<string, unknown>;
  const snap = cl.snap as unknown as Record<string, unknown>;
  // Links to a ticket or story deleted meanwhile are not brought back.
  const restoreOf = (k: string): unknown => {
    const val = snap[k];
    if (k === "parent") return typeof val === "string" && state.cards[val] ? val : undefined;
    if (k === "story") return typeof val === "string" && state.stories[val] ? val : undefined;
    if (k === "blockedBy") { const kept = ((val as string[] | undefined) ?? []).filter((b) => state.cards[b]); return kept.length ? kept : undefined; }
    return val;
  };
  for (const k of SNAP_FIELDS) {
    if (k === "checks") continue;
    const old = restoreOf(k);
    put(k, c[k], old, () => { if (old === undefined) delete c[k]; else c[k] = structuredClone(old); });
  }
  prunePmDelegation(card);
  {
    const was = structuredClone(card.checks);
    const next = restoreChecks(card, cl.snap.checks, actor, at);
    if (JSON.stringify(next ?? null) === JSON.stringify(was ?? null)) { if (others.has("checks")) kept.push("checks"); }
    else {
      if (next) card.checks = next; else delete card.checks;
      recordChange(card, actor, "checks", was, next, v, at);
      markParts(card, partsOfField("checks", was, next), true);
      restored.push("checks");
    }
  }
  for (const k of SECTION_KEYS) {
    const old = cl.snap.sections[k];
    put(`section:${k}`, card.sections[k].text, old.text, () => { card.sections[k].text = old.text; });
  }
  const children = Object.values(state.cards).filter((k) => k.parent === card.id && k.createdBy === cl.by
    && (k.lastBy?.created?.v ?? k.changes?.find((ch) => ch.field === "created")?.v ?? -1) >= cl.v);
  for (const k of children) {
    const touched = (k.changes ?? []).some((ch) => ch.by !== cl.by) || Object.values(k.lastBy ?? {}).some((x) => x.by !== cl.by && x.by !== BOARD_ACTOR)
      || (k.comments ?? []).some((m) => m.by !== cl.by) || (!!k.claim && k.claim.by !== cl.by);
    if (touched) { kept.push(`${k.id} (someone else worked on it)`); continue; }
    delete state.cards[k.id];
    delete state.locks[k.id];
    for (const o of Object.values(state.cards)) {
      if (o.parent === k.id) { delete o.parent; recordChange(o, actor, "parent", k.id, undefined, v, at); o.v = v; }
      if (o.blockedBy?.includes(k.id)) { const was = o.blockedBy; o.blockedBy = o.blockedBy.filter((b) => b !== k.id); prunePmDelegation(o); recordChange(o, actor, "blockedBy", was, o.blockedBy, v, at); o.v = v; }
    }
    state.activity.push({ v, ts: at, actor, op: "remove", id: k.id, from: k.column, title: k.title, detail: "created under a claim that was rolled back", ...(k.hiddenFromAi ? { hidden: true } : {}) });
    pushTombstone(state, k.id, "card", k);
    removed.push(k.id);
  }
  if (actsFor(state, cl.by, card.owner)) {
    if (cl.from.owner) card.owner = cl.from.owner; else delete card.owner;
    recordChange(card, actor, "owner", cl.by, cl.from.owner, v, at);
  }
  card.workers = card.workers.filter((w) => w !== cl.by);
  if (card.progress?.by === cl.by) delete card.progress;
  const target = claimReturnColumn(state, cl);
  if (isWorkColumn(state, card.column) && target !== card.column) placeCard(state, card, target, undefined, actor, at, false);
  card.expired = [...(card.expired ?? []), { by: cl.by, attempt: cl.attempt, at, reason, cause, ...(actor === cl.by ? { cleared: true } : {}) }].slice(-5);
  delete card.claim;
  if (cl.from.queued && !card.queued) card.queued = structuredClone(cl.from.queued);
  const summary = [
    restored.length ? `rolled back ${restored.join(", ")}` : "nothing on the ticket to roll back",
    removed.length ? `removed ${removed.join(", ")} (created under this claim)` : "",
    kept.length ? `kept ${kept.join(", ")} (changed by someone else since)` : "",
  ].filter(Boolean).join("; ");
  const text = `Claim by ${cl.by} (attempt ${cl.attempt}) ended at ${utcTime(at)}: ${reason}. ${summary.charAt(0).toUpperCase()}${summary.slice(1)}. Back in ${columnLabel(state, card.column)}${card.queued ? " and on the AI queue" : ""}. Work done outside the board (branches, pull requests, files) is not undone: check ${cl.by}'s comments and props on this ticket.`;
  card.comments = [...(card.comments ?? []), { id: nextCommentId(card), by: actor, kind: commentKind, text, at, v }];
  state.activity.push({ v, ts: at, actor, op: "rollback", id: card.id, from: cl.by, title: card.title, detail: summary, ...(card.hiddenFromAi ? { hidden: true } : {}) });
  card.v = v; card.updatedAt = at; card.updatedBy = actor;
  return summary;
}

// A claim ended because the ticket waits for a person's answer: the work stays, the ticket returns where it came from (never to a human's hold), the old holder is fenced until it claims again.
// A claim that ran out by deadline or silence ends the claim, not the work: column, owner, proof, recap and progress stay, and the ticket waits to be claimed.
function endClaimKeepingWork(state: BoardState, card: BoardCard, v: number, at: string, reason: string, cause: ExpiredClaim["cause"]): void {
  const cl = card.claim!;
  const lastNote = card.progress?.by === cl.by ? card.progress.note : undefined;
  const queued = cl.from.queued ?? card.delegation?.queued;
  card.workers = card.workers.filter((w) => w !== cl.by);
  card.expired = [...(card.expired ?? []), { by: cl.by, attempt: cl.attempt, at, reason, cause, kept: true }].slice(-5);
  delete card.claim;
  card.waiting = { kind: "ended", by: BOARD_ACTOR, at, reason, cause, to: waitTarget(state, cl.by), from: cl.by, attempt: cl.attempt, v, ...(queued ? { queued: structuredClone(queued) } : {}), ...(lastNote ? { note: lastNote } : {}) };
  const text = `Claim by ${cl.by} (attempt ${cl.attempt}) ended at ${utcTime(at)}: ${reason}. Its work stays on the ticket in ${columnLabel(state, card.column)}; nothing was rolled back and nobody else was given it. ${card.waiting.to} can claim it again to continue it, or a person can hand it to someone else.`;
  card.comments = [...(card.comments ?? []), { id: nextCommentId(card), by: BOARD_ACTOR, kind: "board" as const, text, at, v }];
  state.activity.push({ v, ts: at, actor: BOARD_ACTOR, op: "claim_expired", id: card.id, from: cl.by, title: card.title, detail: `${reason}; work kept`, ...(card.hiddenFromAi ? { hidden: true } : {}) });
  card.v = v; card.updatedAt = at; card.updatedBy = BOARD_ACTOR;
}

function lapseClaim(state: BoardState, card: BoardCard, v: number, at: string, reason: string, cause: ExpiredClaim["cause"], told = false): void {
  if (cause === "deadline" || cause === "silence") return endClaimKeepingWork(state, card, v, at, reason, cause);
  const cl = card.claim!;
  const lastNote = card.progress?.by === cl.by ? card.progress.note : undefined;
  if (actsFor(state, cl.by, card.owner)) {
    if (cl.from.owner) card.owner = cl.from.owner; else delete card.owner;
    recordChange(card, BOARD_ACTOR, "owner", cl.by, cl.from.owner, v, at);
  }
  card.workers = card.workers.filter((w) => w !== cl.by);
  if (card.progress?.by === cl.by) delete card.progress;
  const target = claimReturnColumn(state, cl);
  if (isWorkColumn(state, card.column) && target !== card.column) placeCard(state, card, target, undefined, BOARD_ACTOR, at, false);
  card.expired = [...(card.expired ?? []), { by: cl.by, attempt: cl.attempt, at, reason, cause, kept: true, ...(told ? { cleared: true } : {}) }].slice(-5);
  delete card.claim;
  if (cl.from.queued && !card.queued) card.queued = structuredClone(cl.from.queued);
  card.resume = { from: cl.by, at, ...(lastNote ? { note: lastNote } : {}) };
  const text = `Claim by ${cl.by} (attempt ${cl.attempt}) ended at ${utcTime(at)}: ${reason}. Its work stays on the ticket; nothing was rolled back. Back in ${columnLabel(state, card.column)}${card.queued ? " and on the AI queue" : ""}. Whoever takes it next continues ${cl.by}'s work and keeps its approach; ${cl.by} claims it again before writing on it.`;
  card.comments = [...(card.comments ?? []), { id: nextCommentId(card), by: BOARD_ACTOR, kind: "board" as const, text, at, v }];
  state.activity.push({ v, ts: at, actor: BOARD_ACTOR, op: "claim_expired", id: card.id, from: cl.by, title: card.title, detail: `${reason}; work kept`, ...(card.hiddenFromAi ? { hidden: true } : {}) });
  card.v = v; card.updatedAt = at; card.updatedBy = BOARD_ACTOR;
}

/** Ends every claim that ran out (earliest first), keeping its work; returns the tickets. */
export function expireClaims(state: BoardState, nowMs = Date.now()): string[] {
  const due = Object.values(state.cards).filter((c) => c.claim && claimEndsAt(state, c.claim) <= nowMs)
    .sort((a, b) => claimEndsAt(state, a.claim!) - claimEndsAt(state, b.claim!) || a.id.localeCompare(b.id));
  if (!due.length) return [];
  state.version += 1;
  const v = state.version, ids: string[] = [];
  for (const card of due) {
    if (!state.cards[card.id] || !card.claim) continue;
    const cl = card.claim;
    const bySilence = !cl.declared && Date.parse(cl.heartbeat) + state.policy.claimSilenceHours * HOUR_MS < Date.parse(cl.deadline);
    const reason = bySilence ? `no write from ${cl.by} for ${state.policy.claimSilenceHours} h`
      : `not handed in within the ${hoursText(Date.parse(cl.deadline) - Date.parse(cl.at))} ${cl.declared ? "it declared" : "a claim may last"}`;
    lapseClaim(state, card, v, new Date(claimEndsAt(state, cl)).toISOString(), reason, bySilence ? "silence" : "deadline");
    ids.push(card.id);
  }
  state.updatedAt = now();
  return ids;
}

// Keeps autoAt (when the board completes a ticket on its own) true for every ticket.
function syncAutoAt(state: BoardState): void {
  for (const c of Object.values(state.cards)) {
    const at = c.aiReview?.at && !autoCompleteBlocker(state, c) ? new Date(Date.parse(c.aiReview.at) + state.policy.autoCompleteAfterHours * HOUR_MS).toISOString() : undefined;
    if (c.autoAt === at) continue;
    if (at) c.autoAt = at; else delete c.autoAt;
    c.v = state.version;
  }
}

/** Completes pre-approved work its owner did not complete within the board's wait after the review (earliest first). */
export function autoCompleteDue(state: BoardState, nowMs = Date.now()): string[] {
  if (!state.policy.autoComplete) return [];
  const done = state.columns.find((c) => columnKind(c) === "done")?.id;
  const waitMs = state.policy.autoCompleteAfterHours * HOUR_MS;
  const due = done ? Object.values(state.cards).filter((c) => c.aiReview?.at && Date.parse(c.aiReview.at) + waitMs <= nowMs && !autoCompleteBlocker(state, c))
    .sort((a, b) => Date.parse(a.aiReview!.at!) - Date.parse(b.aiReview!.at!) || a.id.localeCompare(b.id)) : [];
  if (!due.length) return [];
  state.version += 1;
  for (const card of due) {
    const r = card.aiReview!;
    const at = new Date(Date.parse(r.at!) + waitMs).toISOString();
    card.autoCompleted = { via: "board", by: BOARD_ACTOR, reviewer: r.by!, at };
    addReview(card, { by: BOARD_ACTOR, kind: "ai", verdict: "approve", note: `completed by the board ${state.policy.autoCompleteAfterHours} h after ${r.by}'s review (high confidence, quick look advised)`, at });
    placeCard(state, card, done!, undefined, BOARD_ACTOR, at, false);
    state.activity.push({ v: state.version, ts: at, actor: BOARD_ACTOR, op: "auto_complete", id: card.id, title: card.title, detail: `reviewed by ${r.by}` });
    card.updatedAt = at; card.updatedBy = BOARD_ACTOR; card.v = state.version;
  }
  syncAutoAt(state);
  state.updatedAt = now();
  return due.map((c) => c.id);
}

// -- Pictures in proofs: copied beside the state file, served to the page, removed after the work is done --
export const MEDIA_FILE_RE = /^[a-f0-9]{24}\.(png|jpg|webp|gif)$/;

export const PROOF_IMAGES_MAX = 2;

const MEDIA_MAX_BYTES = 4 * 1024 * 1024;

const PICTURE_KEEP_MS = 72 * HOUR_MS;

/** Where a board keeps the pictures of its proofs: a media folder beside its state file. */
export function mediaDir(file: string): string { return path.join(path.dirname(file), "media"); }

function imageType(buf: Buffer): ImageType | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString("ascii", 0, 6))) return "gif";
  return null;
}

/** Copies the pictures an agent names in evidence ops (paths on this computer) into the board's media folder. */
export async function ingestProofImages(file: string, ops: unknown): Promise<unknown> {
  if (!Array.isArray(ops)) return ops;
  const out: unknown[] = [];
  for (const op of ops) {
    const name = op && typeof op === "object" ? (op as { op?: unknown }).op : undefined;
    if (name === "decide") {
      const list = (op as { images?: unknown }).images;
      out.push(Array.isArray(list) && list.length && list.every((p) => typeof p === "string") ? { ...(op as object), images: await copyPictures(file, list, "the decision", "images") } : op);
      continue;
    }
    if (name === "upsert") {
      const card = (op as { card?: { id?: unknown; decision?: unknown } }).card;
      out.push(card && card.decision && typeof card.decision === "object"
        ? { ...(op as object), card: { ...card, decision: await ingestAsk(file, card.decision, typeof card.id === "string" ? card.id : "the ticket") } }
        : op);
      continue;
    }
    if (name !== "evidence") { out.push(op); continue; }
    const next: Record<string, unknown> = { ...(op as object) };
    for (const key of ["images", "before"] as const) {
      const list = next[key];
      if (list === undefined || list === null) continue;
      next[key] = await copyPictures(file, list, `${key === "before" ? "the before picture" : "the proof"} of ${String(next.check ?? "a check")}`, key);
    }
    out.push(next);
  }
  return out;
}

async function copyPictures(file: string, list: unknown, what: string, key: string): Promise<ProofImage[]> {
    if (!Array.isArray(list)) throw new BoardError(`${key} on ${what} is a list of picture paths`);
    if (list.length > PROOF_IMAGES_MAX) throw new BoardError(`A proof carries at most ${PROOF_IMAGES_MAX} pictures (one is best); ${list.length} were given for ${what}`);
    const refs: ProofImage[] = [];
    for (const p of list) {
      if (typeof p !== "string" || !path.isAbsolute(p)) throw new BoardError(`Each picture is the full path of an image file on this computer; got ${JSON.stringify(p)?.slice(0, 80)} for ${what}`);
      const st = await fs.stat(p).catch(() => null);
      if (!st?.isFile()) throw new BoardError(`No picture at ${p}: save the screenshot first, then attach it`);
      if (st.size > MEDIA_MAX_BYTES) throw new BoardError(`The picture ${path.basename(p)} is ${(st.size / 1_048_576).toFixed(1)} MB; the limit is 4 MB (crop it, or save it as jpg)`);
      const buf = await fs.readFile(p);
      const image = describePicture(buf, path.basename(p));
      await savePictureBytes(file, buf, image);
      refs.push({ ...image, taken: new Date(st.mtimeMs).toISOString() });
    }
    return refs;
}

export function describePicture(buf: Buffer, label = "The attachment"): ProofImage {
  const type = imageType(buf);
  if (!type) throw new BoardError(`${label} is not a png, jpg, webp or gif picture`);
  return { file: `${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24)}.${type}`, type, bytes: buf.length };
}

export async function savePictureBytes(file: string, buf: Buffer, image: ProofImage): Promise<void> {
  const dir = mediaDir(file);
  const dest = path.join(dir, image.file);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(dest, buf, { flag: "wx" }).catch(async (err) => { if (err?.code !== "EEXIST") throw err; const t = new Date(); await fs.utimes(dest, t, t); });
}

/** Pictures named in an op, as stored on the board (an agent's paths were copied in by ingestProofImages). */
function storedImages(list: unknown, what: string): ProofImage[] {
  if (!Array.isArray(list) || list.length > PROOF_IMAGES_MAX) throw new BoardError(`${what} carries at most ${PROOF_IMAGES_MAX} pictures (one is best)`);
  return list.map((i) => {
    if (!i || typeof i !== "object" || typeof i.file !== "string" || !MEDIA_FILE_RE.test(i.file)) throw new BoardError("images are picture files on this computer: an agent attaches them with update_board, which copies them to the board");
    return { file: i.file, type: i.file.split(".").pop() as ImageType, bytes: Math.max(0, Number(i.bytes) || 0), ...(typeof i.taken === "string" ? { taken: i.taken } : {}) };
  });
}

const keptImage = ({ file, type, bytes }: ProofImage): ProofImage => ({ file, type, bytes });

// -- Structured questions: context, two to four choices, a recommendation, a picture or clip per choice --
const ASK_KEYS = new Set(["ask", "context", "options", "recommended", "recommendationReason", "image", "video", "explainer", "showStatusPath", "replacement"]);
const ASK_OPTION_KEYS = new Set(["id", "label", "detail", "image", "video"]);
const ASK_OPTION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const CLIP_RE = /\.(mp4|webm)$/i;

type AskContent = Omit<AskedDecision, "by" | "at" | "ref">;

/** The words of a question without who asked or when: two questions with the same content are the same question. */
const askContent = (d: AskedDecision | undefined): string | undefined => {
  if (!d) return undefined;
  const { by, at, ref, ...content } = d;
  return JSON.stringify(content);
};

/** A clip the board may show: a project-relative path to an mp4 or webm, never a link or an absolute path. */
function askClip(v: unknown, what: string): string {
  const s = typeof v === "string" ? v.trim().replace(/\\/g, "/") : "";
  const parts = s.split("/");
  if (!s || s.length > 300 || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(s) || s.startsWith("/") || parts.some((p) => p === "" || p === "." || p === "..") || /[\u0000-\u001f]/.test(s) || !CLIP_RE.test(s)) {
    throw new BoardError(`${what} is an mp4 or webm file inside the project, written as a path (links and paths outside the project are not accepted)`);
  }
  return s;
}

function askPicture(v: unknown, what: string): ProofImage {
  if (typeof v === "string") throw new BoardError(`${what} is a picture an agent attaches with update_board (it is copied to the board); a path that was not copied in cannot be stored`);
  return keptImage(storedImages([v], what)[0]);
}

// -- Explainer: bounded, data-only help shown above a person's answer (a flow or a bar, line or pie chart) --
const EXPLAINER_FLOW_KEYS = new Set(["kind", "title", "caption", "nodes", "edges", "decisionPoint"]);
const EXPLAINER_CHART_KEYS = new Set(["kind", "title", "caption", "labels", "series"]);
const EXPLAINER_MAX_STEPS = 12, EXPLAINER_MAX_EDGES = 24, EXPLAINER_MAX_CATEGORIES = 12, EXPLAINER_MAX_SERIES = 3, EXPLAINER_MAX_VALUE = 1e12;

/** One line of plain text for an explainer: bounded, no control characters, never empty when required. */
function explainerText(v: unknown, max: number, what: string, required: boolean): string | undefined {
  if (v === undefined || v === null) {
    if (required) throw new BoardError(`${what} needs a label: a few words`);
    return undefined;
  }
  if (typeof v !== "string") throw new BoardError(`${what} is text`);
  const s = cleanText(v, max, what)!.trim();
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new BoardError(`${what} is one line of plain text`);
  if (!s && required) throw new BoardError(`${what} needs a label: a few words`);
  return s || undefined;
}

function parseExplainer(raw: unknown, id: string): AskExplainer | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new BoardError(`The explainer on ${id} is an object {kind, title, caption, ...} (flow, bar, line or pie data)`);
  const o = raw as Record<string, unknown>;
  const kind = o.kind;
  if (kind !== "flow" && kind !== "bar" && kind !== "line" && kind !== "pie") throw new BoardError(`The explainer kind is flow, bar, line or pie; not ${clip(String(kind), 30)}`);
  const allowed = kind === "flow" ? EXPLAINER_FLOW_KEYS : EXPLAINER_CHART_KEYS;
  const extra = Object.keys(o).filter((k) => !allowed.has(k));
  if (extra.length) throw new BoardError(`A ${kind} explainer takes ${[...allowed].join(", ")}; not ${extra.map((k) => clip(k, 30)).join(", ")}. The board supplies every display option`);
  const title = explainerText(o.title, 80, `The title of the explainer on ${id}`, false);
  const caption = explainerText(o.caption, 300, `The caption of the explainer on ${id}`, false);
  const head = { kind, ...(title ? { title } : {}), ...(caption ? { caption } : {}) };
  if (kind === "flow") {
    if (!Array.isArray(o.nodes) || o.nodes.length < 2 || o.nodes.length > EXPLAINER_MAX_STEPS) throw new BoardError(`The flow explainer on ${id} has 2 to ${EXPLAINER_MAX_STEPS} steps`);
    const seen = new Set<string>();
    const nodes = o.nodes.map((x: unknown, i: number) => {
      const w = `Step ${i + 1} of the explainer on ${id}`;
      if (!x || typeof x !== "object" || Array.isArray(x)) throw new BoardError(`${w} is an object {id, label}`);
      const q = x as Record<string, unknown>;
      const bad = Object.keys(q).filter((k) => k !== "id" && k !== "label");
      if (bad.length) throw new BoardError(`explainer step ${i + 1} takes id and label; not ${bad.map((k) => clip(k, 30)).join(", ")}`);
      if (typeof q.id !== "string" || !ASK_OPTION_ID_RE.test(q.id)) throw new BoardError(`${w} needs an id of letters, digits, - or _ (up to 32 characters)`);
      if (seen.has(q.id)) throw new BoardError(`${w} repeats the id "${q.id}": each step has its own`);
      seen.add(q.id);
      return { id: q.id, label: explainerText(q.label, 60, `The label of ${w}`, true)! };
    });
    const rawEdges = o.edges === undefined || o.edges === null ? [] : o.edges;
    if (!Array.isArray(rawEdges) || rawEdges.length > EXPLAINER_MAX_EDGES) throw new BoardError(`The flow explainer on ${id} has up to ${EXPLAINER_MAX_EDGES} edges`);
    const edges = rawEdges.map((x: unknown, i: number) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) throw new BoardError(`explainer edge ${i + 1} on ${id} is an object {from, to, label}`);
      const q = x as Record<string, unknown>;
      const bad = Object.keys(q).filter((k) => k !== "from" && k !== "to" && k !== "label");
      if (bad.length) throw new BoardError(`explainer edge ${i + 1} on ${id} takes from, to and label; not ${bad.map((k) => clip(k, 30)).join(", ")}`);
      for (const end of ["from", "to"] as const) {
        if (typeof q[end] !== "string" || !seen.has(q[end] as string)) throw new BoardError(`explainer edge ${i + 1} on ${id} names no step "${clip(String(q[end]), 32)}"`);
      }
      const label = explainerText(q.label, 40, `The label of explainer edge ${i + 1} on ${id}`, false);
      return { from: q.from as string, to: q.to as string, ...(label ? { label } : {}) };
    });
    let decisionPoint: string | undefined;
    if (o.decisionPoint !== undefined && o.decisionPoint !== null) {
      if (typeof o.decisionPoint !== "string" || !seen.has(o.decisionPoint)) throw new BoardError(`decisionPoint of the explainer on ${id} is no step "${clip(String(o.decisionPoint), 32)}": name one of its step ids`);
      decisionPoint = o.decisionPoint;
    }
    return { ...head, kind: "flow", nodes, edges, ...(decisionPoint ? { decisionPoint } : {}) } as ExplainerFlow;
  }
  if (!Array.isArray(o.labels) || o.labels.length < 2 || o.labels.length > EXPLAINER_MAX_CATEGORIES) throw new BoardError(`The labels of the ${kind} explainer on ${id} are 2 to ${EXPLAINER_MAX_CATEGORIES} categories`);
  const labels = o.labels.map((l: unknown, i: number) => explainerText(l, 40, `Category ${i + 1} of the explainer on ${id}`, true)!);
  if (!Array.isArray(o.series) || o.series.length < 1 || o.series.length > EXPLAINER_MAX_SERIES) throw new BoardError(`The ${kind} explainer on ${id} has 1 to ${EXPLAINER_MAX_SERIES} series`);
  if (kind === "pie" && o.series.length !== 1) throw new BoardError(`A pie explainer on ${id} takes exactly one series`);
  const series = o.series.map((x: unknown, i: number) => {
    const w = `Series ${i + 1} of the explainer on ${id}`;
    if (!x || typeof x !== "object" || Array.isArray(x)) throw new BoardError(`${w} is an object {label, values}`);
    const q = x as Record<string, unknown>;
    const bad = Object.keys(q).filter((k) => k !== "label" && k !== "values");
    if (bad.length) throw new BoardError(`explainer series ${i + 1} takes label and values; not ${bad.map((k) => clip(k, 30)).join(", ")}`);
    const label = explainerText(q.label, 40, `The label of ${w}`, true)!;
    if (!Array.isArray(q.values) || q.values.length !== labels.length) throw new BoardError(`${w} needs one value for each of the ${labels.length} categories`);
    const values = q.values.map((n: unknown) => {
      if (typeof n !== "number" || !Number.isFinite(n) || Math.abs(n) > EXPLAINER_MAX_VALUE) throw new BoardError(`${w} holds a value that is not a finite number within +-${EXPLAINER_MAX_VALUE}`);
      if (kind === "pie" && n < 0) throw new BoardError(`A pie explainer values must not be negative`);
      return n;
    });
    return { label, values };
  });
  return { ...head, kind, labels, series } as ExplainerChart;
}

/** A proposed replacement: exact governing records that cover this ticket, what changes, and the choice it belongs to. */
function parseReplacement(raw: unknown, id: string, options: AskOption[] | undefined, ctx: { state: BoardState; ai: boolean } | undefined): AskReplacement | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!ctx) throw new BoardError(`A replacement proposal on ${id} is checked against the board: send it through update_board`);
  if (typeof raw !== "object" || Array.isArray(raw)) throw new BoardError(`The replacement on ${id} is an object {replaces: [decision ids], choice, detail}`);
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => k !== "replaces" && k !== "choice" && k !== "detail");
  if (extra.length) throw new BoardError(`A replacement takes replaces, choice and detail; not ${extra.map((k) => clip(k, 30)).join(", ")}`);
  if (!Array.isArray(o.replaces) || o.replaces.length < 1 || o.replaces.length > 5) throw new BoardError(`The replacement on ${id} names 1 to 5 governing decisions in replaces`);
  const ids = [...new Set(o.replaces.map((x: unknown) => typeof x === "string" ? x.trim() : ""))];
  for (const d of ids) {
    const rec = /^D\d{1,9}$/.test(d) ? ownValue(ctx.state.decisions, d) : undefined;
    if (!rec || (ctx.ai && hiddenScope(ctx.state, rec))) throw new BoardError(`The replacement on ${id} names "${clip(d, 20)}", which is not a decision you can see`);
    if (rec.status !== "governing") throw new BoardError(`${rec.id} is ${rec.status}${rec.replacedBy ? ` (replaced by ${rec.replacedBy})` : ""}: only a governing decision can be proposed for replacement`);
    if (!rec.scope.some((s) => splitScope(ctx.state, s).card === id)) throw new BoardError(`${rec.id} does not cover ${id}: a question proposes to replace only decisions that govern its own ticket`);
  }
  const detail = explainerText(o.detail, 300, `The detail of the replacement on ${id}`, true)!;
  let choice: string | undefined;
  if (options) {
    if (typeof o.choice !== "string" || !options.some((x) => x.id === o.choice)) throw new BoardError(`The replacement on ${id} belongs to one choice: set choice to one of ${options.map((x) => x.id).join(", ")}`);
    choice = o.choice;
  } else if (o.choice !== undefined && o.choice !== null) throw new BoardError(`The replacement on ${id} applies to the written answer: this question has no choices, so leave choice out`);
  return { replaces: ids, ...(choice ? { choice } : {}), detail };
}

/** A question as stored, or undefined when it is cleared; structured says whether it was sent as an object. */
function parseAsk(raw: unknown, id: string, ctx?: { state: BoardState; ai: boolean }): { content: AskContent; structured: boolean } | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (Array.isArray(raw)) throw new BoardError(`The decision asked on ${id} is a question (text) or an object {ask, context, options}`);
  if (typeof raw !== "object") {
    const ask = cleanText(raw, 300, `The decision asked on ${id}`)?.trim();
    return ask ? { content: { ask }, structured: false } : undefined;
  }
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !ASK_KEYS.has(k));
  if (extra.length) throw new BoardError(`A structured decision takes ask, context, options, recommended, recommendationReason, image, video, explainer, showStatusPath and replacement; not ${extra.map((k) => clip(k, 30)).join(", ")}`);
  const ask = cleanText(o.ask, 300, `The decision asked on ${id}`)?.trim();
  if (!ask) throw new BoardError(`A structured decision on ${id} needs ask: the question itself`);
  const context = cleanText(o.context, 600, `The context of the decision on ${id}`)?.trim() || undefined;
  let options: AskOption[] | undefined;
  if (o.options !== undefined && o.options !== null) {
    if (!Array.isArray(o.options) || o.options.length < 2 || o.options.length > 4) throw new BoardError(`The choices of the decision on ${id} are 2 to 4 options; for a free-text answer, leave options out`);
    const seen = new Set<string>();
    options = o.options.map((x: unknown, i: number) => {
      const w = `Choice ${i + 1} of the decision on ${id}`;
      if (!x || typeof x !== "object" || Array.isArray(x)) throw new BoardError(`${w} is an object {id, label, detail}`);
      const q = x as Record<string, unknown>;
      const bad = Object.keys(q).filter((k) => !ASK_OPTION_KEYS.has(k));
      if (bad.length) throw new BoardError(`${w} takes id, label, detail, image and video; not ${bad.map((k) => clip(k, 30)).join(", ")}`);
      if (typeof q.id !== "string" || !ASK_OPTION_ID_RE.test(q.id)) throw new BoardError(`${w} needs an id of letters, digits, - or _ (up to 32 characters)`);
      if (seen.has(q.id)) throw new BoardError(`${w} repeats the id "${q.id}": each choice has its own`);
      seen.add(q.id);
      const label = cleanText(q.label, 80, `The label of ${w}`)?.trim();
      if (!label) throw new BoardError(`${w} needs a label: a few words a person can pick`);
      const detail = cleanText(q.detail, 300, `The detail of ${w}`)?.trim() || undefined;
      return {
        id: q.id, label, ...(detail ? { detail } : {}),
        ...(q.image !== undefined && q.image !== null ? { image: askPicture(q.image, `The picture of ${w}`) } : {}),
        ...(q.video !== undefined && q.video !== null ? { video: askClip(q.video, `The video of ${w}`) } : {}),
      };
    });
  }
  let recommended: string | undefined, recommendationReason: string | undefined;
  if (o.recommended !== undefined && o.recommended !== null) {
    if (!options) throw new BoardError(`recommended on ${id} points at one of the options; this question has none`);
    if (typeof o.recommended !== "string" || !options.some((x) => x.id === o.recommended)) throw new BoardError(`recommended on ${id} is the id of one of its options (${options.map((x) => x.id).join(", ")})`);
    recommended = o.recommended;
  }
  if (o.recommendationReason !== undefined && o.recommendationReason !== null) {
    if (!recommended) throw new BoardError(`recommendationReason on ${id} explains a recommended option: name it in recommended`);
    recommendationReason = cleanText(o.recommendationReason, 300, `The recommendation reason on ${id}`)?.trim() || undefined;
  }
  const explainer = parseExplainer(o.explainer, id);
  const replacement = parseReplacement(o.replacement, id, options, ctx);
  if (o.showStatusPath !== undefined && o.showStatusPath !== null && typeof o.showStatusPath !== "boolean") throw new BoardError(`showStatusPath on ${id} is true or false`);
  return {
    structured: true,
    content: {
      ask, ...(context ? { context } : {}), ...(options ? { options } : {}),
      ...(recommended ? { recommended } : {}), ...(recommendationReason ? { recommendationReason } : {}),
      ...(o.image !== undefined && o.image !== null ? { image: askPicture(o.image, `The picture of the decision on ${id}`) } : {}),
      ...(o.video !== undefined && o.video !== null ? { video: askClip(o.video, `The video of the decision on ${id}`) } : {}),
      ...(explainer ? { explainer } : {}),
      ...(replacement ? { replacement } : {}),
      ...(o.showStatusPath === false ? { showStatusPath: false as const } : {}),
    },
  };
}

/** Every picture a question holds, for the sweep that removes pictures nothing uses. */
const askImages = (d: AskedDecision | undefined): ProofImage[] => d ? [...(d.image ? [d.image] : []), ...(d.options ?? []).flatMap((o) => o.image ? [o.image] : [])] : [];

/** Turns the picture paths and clip paths an agent wrote in a structured question into stored pictures and project-relative clip paths. */
async function ingestAsk(file: string, raw: unknown, id: string): Promise<unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const o = { ...(raw as Record<string, unknown>) };
  if (o.options !== undefined && o.options !== null && (!Array.isArray(o.options) || o.options.length < 2 || o.options.length > 4)) {
    throw new BoardError(`The choices of the decision on ${id} are 2 to 4 options; for a free-text answer, leave options out`);
  }
  const picture = async (v: unknown, what: string) => typeof v === "string" ? (await copyPictures(file, [v], what, "image"))[0] : v;
  const clipOf = async (v: unknown, what: string): Promise<unknown> => {
    if (typeof v !== "string") return v;
    const roots = boardRoots(file);
    const s = v.trim();
    if (!s || !CLIP_RE.test(s)) throw new BoardError(`${what} is an mp4 or webm file inside the project`);
    const candidates = path.isAbsolute(s) ? [path.resolve(s)] : roots.map((r) => path.resolve(r, s));
    for (const abs of candidates) {
      const st = await fs.stat(abs).catch(() => null);
      if (!st?.isFile()) continue;
      if (!(await servable(abs, roots))) throw new BoardError(`${what}: ${path.basename(abs)} is outside the project or not a file the board may show`);
      const rel = path.relative(roots[1], abs).replace(/\\/g, "/");
      if (rel.startsWith("..") || path.isAbsolute(rel)) throw new BoardError(`${what}: ${path.basename(abs)} is outside the project`);
      return rel;
    }
    throw new BoardError(`${what}: no video file found at ${clip(s, 80)}; save it inside the project first`);
  };
  if (o.image !== undefined && o.image !== null) o.image = await picture(o.image, "the picture of the decision");
  if (o.video !== undefined && o.video !== null) o.video = await clipOf(o.video, "The video of the decision");
  if (Array.isArray(o.options)) {
    o.options = await Promise.all(o.options.map(async (x: unknown, i: number) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return x;
      const q = { ...(x as Record<string, unknown>) };
      if (q.image !== undefined && q.image !== null) q.image = await picture(q.image, `the picture of choice ${i + 1}`);
      if (q.video !== undefined && q.video !== null) q.video = await clipOf(q.video, `The video of choice ${i + 1}`);
      return q;
    }));
  }
  return o;
}

const checkImages = (k: AcceptanceCheck | CheckRevision): ProofImage[] => [...(k.evidence?.images ?? []), ...(k.before ?? []), ...(k.look?.images ?? [])];

/** Every picture a ticket holds: its current checks and their archived revisions. */
const cardImages = (c: BoardCard): ProofImage[] => [...(c.checks ?? []), ...(c.checkArchive ?? [])].flatMap(checkImages);

/** Where else on the board a picture is (a proof, a before picture or a look, current or archived, or a decision), skipping the places skip names. */
function pictureElsewhere(state: BoardState, file: string, skip: (c: BoardCard, k: AcceptanceCheck | CheckRevision) => boolean): string | undefined {
  for (const c of Object.values(state.cards)) {
    for (const k of [...(c.checks ?? []), ...(c.checkArchive ?? [])]) {
      if (!skip(c, k) && checkImages(k).some((i) => i.file === file)) return c.hiddenFromAi ? "another ticket" : `${c.id} ${k.id}${"ended" in k ? ` (revision ${k.revision})` : ""}`;
    }
  }
  for (const d of Object.values(state.decisions ?? {})) {
    if ((d.images ?? []).some((i) => i.file === file)) return hiddenScope(state, d) ? "a decision record" : `decision ${d.id}`;
  }
  return undefined;
}

function screenCheckerFor(state: BoardState, card: BoardCard): string {
  const did = implementers(card);
  return (state.policy.screenCheckers ?? []).filter((r) => !did.has(r)).join(" or ");
}

const sweptAt = new Map<string, number>();

/** Pictures of finished work go 3 days after it was done or canceled; files no ticket uses go after a day. */
export async function pruneProofImages(state: BoardState, file: string, nowMs = Date.now()): Promise<boolean> {
  const due: Array<{ card: BoardCard; img: ProofImage; at: string }> = [];
  for (const card of Object.values(state.cards)) {
    const k = kindOfColumn(state, card.column);
    if (k !== "done" && k !== "canceled") continue;
    const ends = Date.parse(card.movedAt) + PICTURE_KEEP_MS;
    if (!(ends <= nowMs)) continue;
    for (const img of cardImages(card)) if (!img.removed) due.push({ card, img, at: new Date(ends).toISOString() });
  }
  // A decision's pictures stay while any ticket it covers is active; deleted tickets no longer hold them.
  const decisionDue: Array<{ img: ProofImage; at: string }> = [];
  for (const rec of Object.values(state.decisions ?? {})) {
    const imgs = (rec.images ?? []).filter((i) => !i.removed);
    if (!imgs.length) continue;
    let end = 0, active = false;
    for (const id of new Set(rec.scope.map((e) => splitScope(state, e).card))) {
      const c = ownValue(state.cards, id);
      if (!c) continue;
      const k = kindOfColumn(state, c.column);
      const ends = Date.parse(c.movedAt) + PICTURE_KEEP_MS;
      if ((k !== "done" && k !== "canceled") || !(ends <= nowMs)) { active = true; break; }
      end = Math.max(end, ends);
    }
    if (!active) for (const img of imgs) decisionDue.push({ img, at: new Date(end || nowMs).toISOString() });
  }
  if (due.length || decisionDue.length) {
    state.version += 1;
    for (const d of due) { d.img.removed = d.at; d.card.v = state.version; }
    for (const d of decisionDue) d.img.removed = d.at;
    state.updatedAt = now();
  }
  const live = new Set([
    ...Object.values(state.cards).flatMap((c) => cardImages(c).filter((i) => !i.removed).map((i) => i.file)),
    ...Object.values(state.decisions ?? {}).flatMap((r) => (r.images ?? []).filter((i) => !i.removed).map((i) => i.file)),
    ...Object.values(state.cards).flatMap((c) => askImages(c.decision).map((i) => i.file)),
  ]);
  const dir = mediaDir(file);
  for (const d of [...due, ...decisionDue]) if (!live.has(d.img.file)) await fs.unlink(path.join(dir, d.img.file)).catch(() => undefined);
  // Files no ticket points at (a refused write, a replaced proof): once an hour, those older than a day.
  if ((sweptAt.get(file) ?? 0) + HOUR_MS <= nowMs) {
    sweptAt.set(file, nowMs);
    for (const n of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!MEDIA_FILE_RE.test(n) || live.has(n)) continue;
      const st = await fs.stat(path.join(dir, n)).catch(() => null);
      if (st && st.mtimeMs + 24 * HOUR_MS <= nowMs) await fs.unlink(path.join(dir, n)).catch(() => undefined);
    }
  }
  return due.length + decisionDue.length > 0;
}

/** Loads a board and ends any claim that ran out (saving the rollback), so every reader sees the same board. */
export async function loadBoardLive(file: string): Promise<BoardState | null> {
  const state = await loadBoard(file);
  if (!state) return state;
  const ended = expireClaims(state), completed = autoCompleteDue(state), idleRooms = closeIdleRooms(state);
  const pruned = await pruneProofImages(state, file);
  if (ended.length || completed.length || idleRooms.length || pruned) await saveBoard(file, state);
  return state;
}

function hideFromAi(card: BoardCard, v: number): void {
  if (!card.hiddenFromAi) card.hiddenV = v;
  card.hiddenFromAi = true;
  delete card.queued;
  if (card.claim) {
    card.workers = card.workers.filter((actor) => actor !== card.claim!.by);
    delete card.claim;
  }
}

function showAgain(card: BoardCard, v: number): void {
  if (card.hiddenV !== undefined) card.hiddenSpans = [...(card.hiddenSpans ?? []), [card.hiddenV, v] as [number, number]].slice(-20);
  delete card.hiddenV;
}

function pushTombstone(state: BoardState, id: string, kind: "card" | "story", card?: BoardCard): void {
  const seen = card ? { ...(card.hiddenFromAi ? { hidden: true } : {}), ...(card.shownV !== undefined ? { shownV: card.shownV } : {}), ...(card.hiddenV !== undefined ? { hiddenV: card.hiddenV } : {}), ...(card.hiddenSpans?.length ? { hiddenSpans: card.hiddenSpans } : {}) } : {};
  state.tombstones.push({ id, v: state.version, kind, ...seen });
  if (kind === "card" && state.pmDropUndo) delete state.pmDropUndo[id];
  if (state.tombstones.length > MAX_TOMBSTONES) state.tombstones.splice(0, state.tombstones.length - MAX_TOMBSTONES);
}

function touchActor(state: BoardState, id: string, kind: ActorKind, ts: string, session?: string): void {
  const a = state.actors[id] ?? (state.actors[id] = { id, kind, firstSeen: ts, lastSeen: ts });
  a.lastSeen = ts;
  if (kind === "ai" && a.kind === "ai") {
    // "chat/worker": its chat is an AI already known, or a new name that is not a person (registered as an AI).
    const chat = chatPartOf(id);
    if (chat && !isPersonName(state, chat) && (!state.actors[chat] || state.actors[chat].kind === "ai")) {
      state.actors[chat] ??= { id: chat, kind: "ai", firstSeen: ts, lastSeen: ts };
      a.chat = chat;
    } else delete a.chat;
  }
  if (kind === "ai" && session) {
    const chat = sessionTagOf(session);
    if (a.lastChat && a.lastChat !== chat) a.chatChanges = (a.chatChanges ?? 0) + 1;
    a.lastChat = chat;
  }
}

function labelRemovedBy(state: BoardState, name: string): string | undefined {
  const n = cleanText(name, 40, "A label name")?.trim();
  return n && !state.labels[n] ? state.labelsRemoved?.[n]?.by : undefined;
}

function ensureLabel(state: BoardState, name: string, by: string, color?: string): string | undefined {
  const n = cleanText(name, 40, "A label name")?.trim();
  if (!n) return undefined;
  if (reservedKey(n)) throw new BoardError(`Label "${n}" is reserved; choose another name`);
  const removed = state.labelsRemoved?.[n];
  if (removed && !state.labels[n]) {
    if (isAiActor(state, by)) throw new BoardForbidden(`${removed.by} removed the label "${n}" from this board; ask a human to add it back`);
    delete state.labelsRemoved![n];
  }
  if (!state.labels[n]) state.labels[n] = { name: n, createdBy: by, ...(color ? { color: cleanText(color, 32, "A label color") } : {}) };
  else if (color) state.labels[n].color = cleanText(color, 32, "A label color");
  return n;
}

// Request ids are never reused, even after pruning, so "R3 is answered" never points at another request.
function nextRequestId(state: BoardState): string {
  let n = state.requestSeq ?? 1;
  const bump = (id: string | undefined) => { const m = /^R(\d+)$/.exec(id ?? ""); if (m) n = Math.max(n, Number(m[1]) + 1); };
  for (const id of Object.keys(state.requests)) bump(id);
  for (const a of state.activity) if (a.op === "request" || a.op === "resolve_request") bump(a.id);
  state.requestSeq = n + 1;
  return `R${n}`;
}

/** How two actor names compare: the store's own cleaning, ignoring letter case and invisible characters. */
export function actorKey(name: string): string {
  return String(name ?? "").slice(0, 80).normalize("NFKC").replace(/\p{Cf}/gu, "").trim().toLowerCase();
}

// Personal mode: the only human is the admin. Shared mode: the admin sets roles, the first human to write on an adminless board becomes it, everyone else is a viewer until promoted.
// The AI has its own lane; the admin can block anyone.
/** The admin, as long as it is a person (an AI id named as admin counts as no admin). */
export function humanAdmin(state: BoardState): string | undefined {
  return state.admin && state.actors[state.admin]?.kind !== "ai" ? state.admin : undefined;
}

export function whoIs(state: BoardState, actor: string, kind: ActorKind): Who {
  if (state.roles[actor] === "blocked") return { actor, kind, role: "blocked" };
  if (kind === "ai") return { actor, kind, role: "ai" };
  if (state.mode === "personal") return { actor, kind, role: "admin" };
  const role = state.roles[actor] ?? (humanAdmin(state) === actor ? "admin" : undefined);
  return { actor, kind, role: role ?? "viewer" };
}

const RECLAIM_OPS = new Set(["upsert", "move", "progress", "recap", "evidence", "section", "extend", "heartbeat"]);

/** The agent had this ticket and lost the claim: it ended, or the work is waiting for it. */
function lostClaim(state: BoardState, card: BoardCard, actor: string): boolean {
  if (card.claim?.by === actor) return false;
  const ended = card.expired?.find((x) => x.by === actor && !x.cleared);
  if (ended && !ended.kept) return false;
  return actsFor(state, actor, card.waiting?.to) || !!ended;
}

// An agent whose claim ran out writes nothing on that ticket, or under it, until it claims again.
function aiFence(state: BoardState, card: BoardCard, who: Who, verb = ""): void {
  if (verb === "hand over" || verb === "manage collaborators") return;
  const w = card.waiting;
  if (waitsFor(state, card, who.actor) && card.claim?.by !== who.actor && w?.kind === "returned") {
    throw new BoardForbidden(`${card.id} was sent back by ${w.by} and waits for you to pick it up. Read ${card.id} again (get_board_state cards), then claim it (op claim) before writing on it`);
  }
  const e = card.expired?.find((x) => x.by === who.actor && !x.cleared);
  if (e && card.claim?.by !== who.actor) {
    throw new BoardForbidden(`Your claim on ${card.id} (attempt ${e.attempt}) ended at ${utcTime(e.at)} (${e.reason})${e.kept ? "; your work on it is still there" : " and what you changed under it was rolled back"}. Read ${card.id} again (get_board_state cards), then claim it again if you still want it`);
  }
}

function aiCanTouch(state: BoardState, who: Who, card: BoardCard, verb: string): void {
  if (who.role !== "ai") return;
  if (card.hiddenFromAi) throw new BoardError(`No card "${card.id}" to ${verb}`);
  if (verb !== "claim") aiFence(state, card, who, verb);
  if (state.policy.aiNeedsApproval && !card.aiApproved) throw new BoardForbidden(`${card.id} is not approved for AI work yet; a human has to mark it "AI may work on this" before you ${verb} it`);
}

// Places a card in a column at an ordinal (append when omitted) and maintains the lifecycle timestamps; state.version must already carry this change's version.
function placeCard(state: BoardState, card: BoardCard, column: string, ordinal: number | undefined, actor: string, ts: string, log: boolean): void {
  const from = card.column;
  const fromKind = kindOfColumn(state, from);
  const toKind = kindOfColumn(state, column);
  card.column = column;
  card.ordinal = ordinal ?? (from === column ? card.ordinal : nextOrdinal(state, column));
  card.movedAt = ts;
  if (from !== column) card.movedOrder = nextEvent(card);
  card.movedBy = actor;
  if (toKind === "started" && !card.startedAt) card.startedAt = ts;
  if (toKind === "done") card.completedAt = fromKind === "done" ? (card.completedAt ?? ts) : ts;
  else if (fromKind === "done") delete card.completedAt;
  // Approved or canceled before an AI reviewed it: no review waits on it any more.
  if ((toKind === "done" || toKind === "canceled") && card.aiReview?.status === "pending") delete card.aiReview;
  if (toKind === "done" || toKind === "canceled") { delete card.resume; delete card.decision; delete card.dropAsk; }
  if (toKind === "done") { delete card.holdForHuman; delete card.autoAt; }
  if (toKind === "canceled" && fromKind !== "canceled" && !card.dropped) card.dropped = { by: actor, at: ts, from };
  else if (toKind !== "canceled") delete card.dropped;
  // A person reopening work that completed without them takes its reviewer off the trusted list.
  if (fromKind === "done" && toKind !== "done" && card.autoCompleted && !card.autoCompleted.reversed && actor !== BOARD_ACTOR && !isAiActor(state, actor)) {
    const r = card.autoCompleted.reviewer;
    state.policy.trustedReviewers = state.policy.trustedReviewers.filter((x) => x !== r);
    card.autoCompleted = { ...card.autoCompleted, reversed: true };
    pushActivity(state, { actor, op: "untrust", id: card.id, from: r, title: card.title });
  }
  // Handed in: nobody is working on it; contributors keeps who did the work, so they cannot review it.
  const isWork = (k: ColumnKind, col: string) => k === "started" && !stageOfColumn(state, col);
  if (from !== column && !isWork(toKind, column) && card.workers.length) {
    card.contributors = [...new Set([...(card.contributors ?? []), ...card.workers])];
    card.workers = [];
  }
  if (from !== column && !isWork(toKind, column)) delete card.waiting;
  if (from !== column && (toKind === "done" || toKind === "canceled" || toKind === "unstarted" || toKind === "backlog")) delete card.delegation;
  if (from !== column && (toKind === "unstarted" || toKind === "backlog")) { delete card.startedAt; delete card.handedIn; }
  if (from !== column && (isWork(toKind, column) || toKind === "done")) delete card.handedIn;
  if (from !== column && card.queued && (stageOfColumn(state, column) || toKind === "done" || toKind === "canceled")) delete card.queued;
  settleOrdinal(state, card);
  if (from !== column) recordChange(card, actor, "column", columnLabel(state, from), columnLabel(state, column), state.version, ts);
  if (log) pushActivity(state, { actor, op: "move", id: card.id, from, to: column, title: card.title });
}

function show(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  // A list shows its items (a check as its id and text), never "[object Object]".
  const item = (x: unknown): string => typeof x === "string" ? x : x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string"
    ? [(x as { id?: string }).id, `"${(x as { text: string }).text}"`].filter(Boolean).join(" ") : JSON.stringify(x);
  const s = typeof v === "string" ? v : Array.isArray(v) ? v.map(item).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

function personPriority(id: string, prior: string): string {
  return `${id}'s priority (${prior}) was set by a person; an AI can raise it but only a person lowers it`;
}

// Kept on the ticket itself, so a busy board never pushes it out of the log; section texts and notes are kept whole.
function recordChange(card: BoardCard, by: string, field: string, from: unknown, to: unknown, v?: number, at?: string): void {
  markParts(card, partsOfField(field, from, to));
  if (field === "checks" || field.startsWith("checks:")) card.proofMark = nextEvent(card);
  const max =field.startsWith("section:") || field === "notes" ? 100_000 : 200;
  card.changes = [...(card.changes ?? []), { at: at ?? now(), by, field, from: show(from, max), to: show(to, max), ...(v !== undefined ? { v } : {}) }].slice(-MAX_CHANGES);
  card.lastBy = { ...(card.lastBy ?? {}), [field]: { by, v: v ?? 0 } };
  if (card.claim && by !== card.claim.by && by !== BOARD_ACTOR) rebaseClaim(card, card.claim, field);
}

// Who else changed a field after a reader's version: the change list plus the last writer (the list keeps 60 changes).
function changedSince(card: BoardCard, field: string, since: number, actor: string): string[] {
  const by = (card.changes ?? []).filter((ch) => ch.field === field && (ch.v ?? 0) > since && ch.by !== actor).map((ch) => ch.by);
  const last = card.lastBy?.[field];
  if (last && last.v > since && last.by !== actor) by.push(last.by);
  return [...new Set(by)];
}

function addReview(card: BoardCard, entry: ReviewEntry): number {
  const recorded = { ...entry, order: nextEvent(card) };
  card.reviews = [...(card.reviews ?? []), recorded].slice(-MAX_REVIEWS);
  if (entry.verdict === "changes") card.lastReturn = { at: entry.at, order: recorded.order };
  return recorded.order;
}

// Text a person reads first stays plain. Hard refusal: a web address, file and line, path, file name or code.
// Soft: an id, code word, token count or hash is saved, the writer is told, and the page marks it.
const FILE_EXT = "ts|tsx|js|mjs|cjs|jsx|py|json|md|css|scss|html|ya?ml|toml|sh|ps1|go|rs|java|rb|php|sql|lock|cfg|ini|env|log|txt|csv";
const TECHNICAL: Array<{ re: RegExp; what: string; hard: boolean | ((m: string) => boolean) }> = [
  { re: /\bhttps?:\/\/\S+/i, what: "a web address", hard: true },
  { re: /\b[\w-]*[A-Za-z][\w-]*\.\w{1,5}:\d+/, what: "a file and line", hard: true },
  { re: /(?<![\w./\\-])(?![\d/\\]+(?![\w.-]))[\w.~-]+[\\/][\w.-]+[\\/][\w.\\/-]*/, what: "a path", hard: true },
  { re: /\b[\w-]+[\\/][\w-]+\.\w{1,5}\b/, what: "a path", hard: true },
  { re: new RegExp(`\\b[\\w-]+\\.(?:${FILE_EXT})\\b`, "i"), what: "a file name", hard: (m) => /^[a-z]/.test(m) || /[-_]/.test(m) },
  { re: /\b[A-Z][A-Z0-9]{0,9}-\d+\b/, what: "an id", hard: false },
  { re: /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/, what: "a tool or code name", hard: false },
  { re: /\b[a-z]+(?:[A-Z][a-z0-9]+){2,}\b/, what: "a code name", hard: false },
  { re: /\b(?:[A-Z][a-z0-9]+){3,}\b/, what: "a code name", hard: false },
  { re: /[`{}]|\b\w+\(\)/, what: "code", hard: true },
  { re: /\b\d[\d,.]*\s*k?\s*tokens?\b/i, what: "a token count", hard: false },
  { re: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/, what: "a commit or hash", hard: false },
];

/** Technical fragments in a text meant for a person: the first one to refuse (hard) and the ones to save with a mark (soft), each described for the writer. */
export function technicalIn(text: string): { hard?: string; soft: string[] } {
  const soft: string[] = [];
  for (const { re, what, hard } of TECHNICAL) {
    const m = text.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`));
    for (const frag of m ?? []) {
      const desc = `"${frag}" is ${what}`;
      if (typeof hard === "function" ? hard(frag) : hard) return { hard: desc, soft };
      if (!soft.includes(desc)) soft.push(desc);
    }
  }
  return { soft };
}

/** Refuses a long text or a hard technical fragment; returns the soft ones for the caller to store and report. */
function plainWords(text: string, label: string, maxWords: number): string[] {
  const n = wordCount(text);
  if (n > maxWords) throw new BoardError(`Keep ${label} short: at most ${maxWords} words (it has ${n})`);
  const t = technicalIn(text);
  if (t.hard) throw new BoardError(`Write ${label} for a person, not an engineer: ${t.hard}. Say what it means in plain words; the technical detail belongs in the evidence and notes`);
  return t.soft;
}

const MAX_MARKS = 5;
const markList = (all: string[]): string[] => [...new Set(all)].slice(0, MAX_MARKS).map((m) => clip(m, 80));
const markNote = (id: string, what: string, marks: string[]): string => `${id}: saved, but ${what} has technical words (${marks.join("; ")}). The page marks them for the person; plain words are better next time`;

const RECAP_PARTS = { lookedFor: "what you looked for", found: "what you found", next: "what is next" } as const;

const RESULT_HELP = 'Say what the work came to in result: "solved" (it works as the ticket asks), "recommends" (research that ends in a recommendation for a person to decide; found says what and why), "answer" (research that answers the question), "partial" (part of it works; next says what is left) or "unsolved" (no solution found; found says why)';

/** When the recap was written for an earlier hand-in: the ticket was sent back after it. */
export function recapIsOld(card: BoardCard): boolean {
  if (!card.recap) return true;
  const returned = card.lastReturn ?? [...(card.reviews ?? [])].reverse().find((r) => r.verdict === "changes");
  if (!returned) return false;
  if (returned.order !== undefined && card.recap.order !== undefined) return returned.order >= card.recap.order;
  return returned.at >= card.recap.at;
}

// `creating`: the card is being filed now; a plan may place tickets in any column with any owner.
function gateMove(state: BoardState, who: Who, card: BoardCard, column: string, notes: string[], creating = false, overrideReason?: string, settled?: SettlementChecks): string {
  const toKind = kindOfColumn(state, column);
  // Every hand-in and completion waits until the ticket is aligned with its decisions and its proof is newer than them.
  if (!creating || card.decision) {
    const fromDone = kindOfColumn(state, card.column) === "done";
    const route: SettleRoute | undefined = toKind === "done"
      ? (who.kind === "human" || fromDone || state.policy.aiCanComplete ? "done" : "handin")
      : stageOfColumn(state, column) ? "handin" : undefined;
    if (route) {
      const why = settleBlocker(state, card, route);
      if (why) throw new BoardForbidden(why);
      settled?.push({ id: card.id, route, basis: basisParts(card) });
    }
  }
  // From one done column to another (Approved, then Live): the ticket stays completed, with the approval it has.
  if (toKind === "done" && !creating && kindOfColumn(state, card.column) === "done") return column;
  if (who.role === "ai") {
    if (toKind === "canceled") throw new BoardForbidden(`Only a person drops a ticket; ask them with op drop {id: "${card.id}", reason}`);
    if (!creating) aiLeavesFinished(state, who, card);
    if (state.policy.aiNeedsApproval && !card.aiApproved && (toKind === "started" || toKind === "done")) {
      throw new BoardForbidden(`${card.id} is not approved for AI work yet; a human has to mark it "AI may work on this" before you start it`);
    }
    if (state.policy.requireDescription && (toKind === "started" || toKind === "done")) {
      const missing = missingSections(card);
      if (missing.length) throw new BoardForbidden(`Fill the description of ${card.id} before starting or handing it in. Missing: ${missing.map((k) => SECTION_LABELS[k]).join(", ")} (all four sections, under ${state.policy.maxDescriptionWords} words in total)`);
    }
    // Done means proven: every acceptance check carries evidence before an agent hands the work in.
    if (state.policy.requireDescription && (toKind === "done" || stageOfColumn(state, column)) && !stageOfColumn(state, card.column)) {
      const checks = card.checks ?? [];
      const unproven = checks.filter((c) => !c.evidence && !c.unproven);
      const handsIn = toKind === "done" && !state.policy.aiCanComplete ? `An agent does not complete tickets on this board: ${creating ? "filing" : "moving"} ${card.id} in ${columnLabel(state, column)} hands it in for review. ` : "";
      const howToProve = "op evidence (a test name and its result, a command's output line, file:line, a screenshot path), or unproven: why, for one you could not check";
      if (!checks.length || unproven.length) {
        throw new BoardForbidden(`${handsIn}Prove ${card.id} before handing it in: ${checks.length
          ? `no evidence yet for ${unproven.map((c) => `${c.id} "${clip(c.text, 60)}"`).join(", ")}. Send ${howToProve}`
          : `it has no acceptance checks yet. Add checks with upsert checks (2 to 5 things anyone can observe when it works) and evidence for each with ${howToProve}${creating ? ". If the work is not done yet, file it without a column" : ""}`}`);
      }
      // The agent's plain recap, written after any send-back; a plan filing someone else's ticket into Review imports their work, not its own hand-in.
      if (recapIsOld(card) && !(creating && !!card.owner && card.owner !== who.actor)) {
        throw new BoardForbidden(`${handsIn}Tell the people what ${card.id} came to before handing it in, with op recap: lookedFor, found and next, one or two plain sentences each, for a person, not an engineer (no file names, paths, ids, tool or code names: those stay in the evidence)${card.recap ? `. Its recap is from before it was sent back; write a new one` : ""}`);
      }
      const unsure = checks.filter((c) => c.unproven && !c.evidence).map((c) => c.id);
      if (unsure.length && who.role === "ai") {
        if (card.recap?.result === "solved") throw new BoardForbidden(`${card.id}: ${unsure.join(", ")} could not be proven, so its result cannot be solved: write op recap again with result partial (next says what is left to prove) or unsolved`);
        notes.push(`${card.id}: handed in with ${unsure.join(", ")} not proven; the person sees why and decides`);
      }
      const toLook = unseenChecks(card).map((c) => c.id), checker = screenCheckerFor(state, card);
      if (toLook.length && checker && who.role === "ai") notes.push(`${card.id}: ${checker} (the board's screen checker) opens the screen for ${toLook.join(", ")} and takes its own picture`);
    }
  }
  const stage = stageOfColumn(state, column);
  const aiStage = aiReviewColumn(state);
  const humanStage = reviewColumn(state);
  // The AI's own hand-in counts as AI work even before it was listed as a worker.
  // A pass older than the work it covers does not count as one.
  const needsPeer = state.policy.aiPeerReview && (card.aiReview?.status !== "passed" || alignmentOf(state, card).staleReview) && (who.role === "ai" || hasAiWork(state, card));
  if (toKind === "done") {
    // Pre-approved work: its owner completes it once a trusted reviewer passed it (high confidence, quick look advised).
    if (who.role === "ai" && implementers(card).has(who.actor) && !autoCompleteBlocker(state, card)) {
      settled?.push({ id: card.id, route: "auto", basis: basisParts(card) });
      const r = card.aiReview!;
      card.autoCompleted = { via: "owner", by: who.actor, reviewer: r.by!, at: now() };
      addReview(card, { by: who.actor, kind: "ai", verdict: "approve", note: `completed under the pre-approved rule after ${r.by}'s review`, at: now() });
      notes.push(`${card.id}: completed under the board's pre-approved rule (reviewed by ${r.by}: high confidence, quick look advised)`);
      return column;
    }
    if (who.role === "ai" && state.policy.autoComplete && stageOfColumn(state, card.column)) {
      notes.push(`${card.id}: stays in Review for a human: ${autoCompleteBlocker(state, card)}`);
    }
    const openBugs = Object.values(state.cards).filter((c) => c.parent === card.id && c.kind === "bug" && kindOfColumn(state, c.column) !== "done");
    if (who.role === "ai" && !state.policy.aiCanComplete) {
      const target = needsPeer ? (aiStage ?? humanStage) : humanStage;
      if (!target) throw new BoardForbidden(`The AI cannot complete ${card.id}; a human approves it into ${columnLabel(state, column)}. This board has no review column to park it in`);
      // Someone else's hand-in waiting for approval: moving it does not make this agent its author.
      if (stageOfColumn(state, card.column) && !implementers(card).has(who.actor)) {
        throw new BoardForbidden(`${card.id} waits in ${columnLabel(state, card.column)} for a person's approval; only a person completes it. Once it is completed, you may move it to another done column`);
      }
      if (stageOfColumn(state, card.column) && (target === card.column || card.aiReview?.status === "pending")) {
        notes.push(`${card.id} already waits in ${columnLabel(state, card.column)} for ${card.aiReview?.status === "pending" ? "an AI review and then " : ""}a person's approval; nothing changed`);
        return card.column;
      }
      if (needsPeer) card.aiReview = { status: "pending" };
      addContributor(card, who.actor);
      card.handedIn = { by: who.actor, at: now(), order: nextEvent(card) };
      delete card.resume;
      if (target === card.column && card.workers.length) {
        card.contributors = [...new Set([...(card.contributors ?? []), ...card.workers])];
        card.workers = [];
      }
      notes.push(`${card.id}: sent to ${columnLabel(state, target)} instead of ${columnLabel(state, column)}; ${needsPeer ? "another AI reviews it first, then a human approves" : "a human approves completion"}${openBugs.length ? `. It cannot be completed until its open bugs are done: ${openBugs.map((b) => b.id).join(", ")}` : ""}`);
      if (needsPeer) notes.push(peerReviewHint(state, card));
      return target;
    }
    if (openBugs.length) throw new BoardForbidden(`${card.id} cannot be completed while it has open bugs: ${openBugs.map((b) => b.id).join(", ")}`);
    const asks = Object.values(state.requests).filter((r) => r.card === card.id && r.to === "human" && r.status === "open");
    if (asks.length) throw new BoardForbidden(`${card.id} has an open question from the AI (${asks.map((r) => r.id).join(", ")}); answer it before completing the ticket`);
    const overdue = needsPeer && who.kind === "human" && aiReviewOverdue(state, card);
    if (needsPeer && !overdue && !overrideReason) {
      throw new BoardForbidden(`${card.id} needs an AI peer review before it can be completed${who.kind === "human" ? ". You can review it yourself and choose Approve without AI review, giving a reason" : ": another agent reviews it first, then a person approves"}`);
    }
    if (overrideReason) notes.push(`${card.id}: ${needsPeer ? "approved without an AI review" : "approved"}: ${overrideReason}`);
    if (overdue) notes.push(`${card.id}: approved without an AI review (none came within ${state.policy.aiReviewWaitHours} h)`);
    if (card.kind === "bug" && state.policy.humanReviewForBugs) {
      if (who.kind === "human") { card.reviewedBy = who.actor; card.reviewedAt = now(); }
      else if (!card.reviewedBy) throw new BoardForbidden(`${card.id} is a bug and needs a human review before it can be completed`);
    }
    if (who.kind === "human") addReview(card, { by: who.actor, kind: "human", verdict: "approve", at: now(), ...(overrideReason ? { note: `${needsPeer ? "approved without an AI review" : "approved"}: ${overrideReason}` } : overdue ? { note: `approved without an AI review (none came within ${state.policy.aiReviewWaitHours} h)` } : {}) });
  }
  if (who.role === "ai") {
    const fromKind = kindOfColumn(state, card.column);
    const fromStage = stageOfColumn(state, card.column);
    const startsWork = toKind === "started" && !stage;
    if (startsWork && fromStage && !implementers(card).has(who.actor)) {
      throw new BoardForbidden(`${card.id} is in ${columnLabel(state, card.column)}; to send it back, review it with verdict "changes" and a note`);
    }
    const delegated = (!!card.queued && !!card.owner && !isAiActor(state, card.owner) && (!card.queued.for || card.queued.for === who.actor)) || waitRight(state, card, who.actor);
    if (!creating && card.owner && !actsFor(state, who.actor, card.owner) && !implementers(card).has(who.actor) && !delegated && !(startsWork && fromKind !== "started")) {
      throw new BoardForbidden(`${card.id} is owned by ${card.owner}; only they or a human move it. Leave a comment, or ask them for a handoff`);
    }
    if (startsWork && (creating || fromKind !== "started" || fromStage)) {
      const importedOwner = creating && !!card.owner && card.owner !== who.actor;
      const why = aiStartRefusal(state, card, importedOwner ? card.owner! : who.actor, importedOwner || (!!fromStage && implementers(card).has(who.actor)));
      if (why) throw new BoardForbidden(creating ? `${why}; file ${card.id} in To Do instead` : why);
      if ((!creating || !card.owner || card.owner === who.actor) && !card.workers.includes(who.actor)) {
        startClaim(state, card, who.actor, undefined, now());
        card.workers.push(who.actor);
      }
      if (!card.owner) card.owner = ownerFor(state, who.actor);
      if (card.queued) { delete card.queued; notes.push(`${card.id}: taken off the AI queue`); }
    }
    if ((toKind === "unstarted" || toKind === "backlog") && fromKind === "started" && !fromStage) {
      if (card.claim?.by === who.actor) {
        releaseClaim(state, card, who.actor, now(), false);
        notes.push(`${card.id}: your claim is released; the ticket is free for others${card.queued ? " and back on the AI queue" : ""}`);
      } else if (!card.claim && actsFor(state, who.actor, card.owner)) delete card.owner;
    }
    if (!(startsWork && fromStage)) addContributor(card, who.actor);
    if (stage) { card.handedIn = { by: who.actor, at: now(), order: nextEvent(card) }; delete card.resume; }
  }
  if (stage === "human" && who.role === "ai" && needsPeer) {
    card.aiReview = { status: "pending" };
    if (aiStage) {
      notes.push(`${card.id}: sent to ${columnLabel(state, aiStage)} first; another AI reviews it before a human does`);
      notes.push(peerReviewHint(state, card));
      return aiStage;
    }
  }
  // Every ticket entering Review is reviewed by an AI that did not do it, unless it already passed.
  if (stage && state.policy.aiPeerReview && card.aiReview?.status !== "pending" && card.aiReview?.status !== "passed") card.aiReview = { status: "pending" };
  if (stage && who.role === "ai" && !stageOfColumn(state, card.column) && card.aiReview?.status === "pending") notes.push(peerReviewHint(state, card));
  // Back to work: a pass no longer covers the changed work (a "changes" note stays visible).
  if (toKind === "started" && !stage && card.aiReview && card.aiReview.status !== "changes") delete card.aiReview;
  return column;
}

// Who reviews a hand-in: a reviewer agent a person named, unless it did the work; otherwise a fresh subagent of the agent handing in.
function peerReviewHint(state: BoardState, card: BoardCard): string {
  const did = implementers(card);
  const named = (state.policy.aiReviewers ?? []).filter((r) => !did.has(r));
  if (named.length) return `${card.id}: ${named.join(" or ")} (the board's reviewer agent) reviews it; do not start a reviewer of your own`;
  return `${card.id}: start its AI review now: a fresh subagent that did not do the work checks the evidence and passes it or sends it back. Another agent can review it too; after ${state.policy.aiReviewWaitHours} h a person approves without one. A person may also review it themselves and approve with a reason`;
}

function cleanPolicy(p: Partial<BoardPolicy> | undefined, base: BoardPolicy): BoardPolicy {
  const out = { ...base };
  if (!p) return out;
  for (const k of POLICY_FLAGS) {
    if (typeof p[k] === "boolean") out[k] = p[k] as boolean;
  }
  if (typeof p.maxDescriptionWords === "number" && p.maxDescriptionWords >= 50 && p.maxDescriptionWords <= 5000) out.maxDescriptionWords = Math.floor(p.maxDescriptionWords);
  if (typeof p.claimSilenceHours === "number" && p.claimSilenceHours >= 0.25 && p.claimSilenceHours <= 72) out.claimSilenceHours = Math.round(p.claimSilenceHours * 100) / 100;
  if (typeof p.claimMaxHours === "number" && p.claimMaxHours >= 1 && p.claimMaxHours <= 168) out.claimMaxHours = Math.round(p.claimMaxHours * 100) / 100;
  if (typeof p.autoCompleteMaxEstimate === "number" && p.autoCompleteMaxEstimate >= 0 && p.autoCompleteMaxEstimate <= 100) out.autoCompleteMaxEstimate = p.autoCompleteMaxEstimate;
  if (typeof p.autoCompleteAfterHours === "number" && p.autoCompleteAfterHours >= 1 && p.autoCompleteAfterHours <= 168) out.autoCompleteAfterHours = Math.round(p.autoCompleteAfterHours * 100) / 100;
  if (typeof p.autoCompleteSampleEvery === "number" && p.autoCompleteSampleEvery >= 0 && p.autoCompleteSampleEvery <= 100) out.autoCompleteSampleEvery = Math.floor(p.autoCompleteSampleEvery);
  if (typeof p.aiReviewWaitHours === "number" && p.aiReviewWaitHours >= 0 && p.aiReviewWaitHours <= 168) out.aiReviewWaitHours = Math.round(p.aiReviewWaitHours * 100) / 100;
  if (Array.isArray(p.autoCompleteKinds)) out.autoCompleteKinds = [...new Set(p.autoCompleteKinds.filter((k): k is CardKind => CARD_KINDS.has(k as string)))];
  if (Array.isArray(p.trustedReviewers)) out.trustedReviewers = cleanPeople(p.trustedReviewers, "trustedReviewers");
  if (Array.isArray(p.aiReviewers)) out.aiReviewers = cleanPeople(p.aiReviewers, "aiReviewers");
  if (Array.isArray(p.screenCheckers)) out.screenCheckers = cleanPeople(p.screenCheckers, "screenCheckers");
  return out;
}

export function createBoard(init: BoardInit): BoardState {
  const boardId = cleanBoardId(init.boardId);
  const mode: BoardMode = init.mode === "shared" ? "shared" : "personal";
  const ts = now();
  return protectBoardMaps({
    mcpDashboardsBoard: 1,
    boardId,
    title: cleanText(init.title, LIMITS.title, "The board title") || boardId,
    subtitle: cleanText(init.subtitle, LIMITS.title, "The board subtitle"),
    version: 0,
    mode,
    admin: cleanText(init.admin, 80, "The admin name")?.trim() || undefined,
    roles: {},
    policy: cleanPolicy(init.policy ? { ...init.policy, autoComplete: undefined, trustedReviewers: undefined, aiReviewers: undefined, screenCheckers: undefined } : undefined, { ...DEFAULT_POLICY, aiNeedsApproval: mode === "shared" }),
    columns: normalizeColumns(init.columns),
    staleAfterDays: init.staleAfterDays && init.staleAfterDays > 0 ? init.staleAfterDays : 3,
    estimateUnit: init.estimateUnit && ESTIMATE_UNITS.includes(init.estimateUnit) ? init.estimateUnit : "points",
    labels: {},
    cards: {},
    stories: {},
    locks: {},
    activity: [],
    tombstones: [],
    actors: {},
    requests: {},
    lifecycle: { status: "hot", openedAt: ts },
    ...(cleanText(init.guide, 2000, "The board guide")?.trim() ? { guide: { text: cleanText(init.guide, 2000, "The board guide")!.trim(), by: init.guideBy ?? "unknown", at: ts, v: 0, byKind: "ai" as ActorKind } } : {}),
    updatedAt: ts,
  });
}

// A re-render may add, rename and reorder columns and change the staleness window; name, mode, admin, policy and estimate unit are the humans' and ignored keys are reported back.
// Every column change is logged as its own activity row.
export function updateBoardMeta(state: BoardState, init: Partial<BoardInit>, actor: string): { changed: boolean; ignored: string[] } {
  const ignored: string[] = [];
  if (init.mode && init.mode !== state.mode) ignored.push("boardMode");
  if (init.admin !== undefined && (cleanText(init.admin, 80, "The admin name")?.trim() || undefined) !== state.admin) ignored.push("admin");
  if (init.policy && JSON.stringify(cleanPolicy(init.policy, state.policy)) !== JSON.stringify(state.policy)) ignored.push("policy");
  if (init.estimateUnit && init.estimateUnit !== state.estimateUnit) ignored.push("estimateUnit");
  if (init.guide !== undefined && (cleanText(init.guide, 2000, "The board guide")?.trim() ?? "") !== (state.guide?.text ?? "")) ignored.push("guide");
  if (init.title !== undefined && (cleanText(init.title, LIMITS.title, "The board title") || state.title) !== state.title) ignored.push("title");
  if (init.subtitle !== undefined && (cleanText(init.subtitle, LIMITS.title, "The board subtitle") ?? "") !== (state.subtitle ?? "")) ignored.push("subtitle");
  const changes: string[] = [];
  if (init.staleAfterDays && init.staleAfterDays > 0 && init.staleAfterDays !== state.staleAfterDays) {
    changes.push(`stale after ${state.staleAfterDays} → ${init.staleAfterDays} days`);
    state.staleAfterDays = init.staleAfterDays;
  }
  if (init.columns && init.columns.length) {
    const next = normalizeColumns(init.columns);
    // The column dropped tickets live in stays when a re-render leaves it out.
    for (const c of state.columns) if (columnKind(c) === "canceled" && !next.some((n) => n.id === c.id)) next.push(structuredClone(c));
    const byId = new Map(next.map((c) => [c.id, c]));
    const bad = state.columns.filter((c) => {
      const n = byId.get(c.id);
      return !n || columnKind(n) !== columnKind(c) || reviewStageOf(n) !== reviewStageOf(c);
    });
    if (bad.length) ignored.push(`columns (a re-render may add, rename and reorder columns, but removing one or changing what it means is the humans' call: ${bad.map((c) => c.id).join(", ")})`);
    else if (JSON.stringify(next) !== JSON.stringify(state.columns)) {
      const old = new Map(state.columns.map((c) => [c.id, c]));
      for (const c of next) {
        const o = old.get(c.id);
        if (!o) changes.push(`added column "${c.label}"`);
        else if (o.label !== c.label) changes.push(`renamed column "${o.label}" to "${c.label}"`);
        else if (JSON.stringify(o) !== JSON.stringify(c)) changes.push(`changed column "${c.label}" (colour or WIP limit)`);
      }
      const oldOrder = state.columns.map((c) => c.id).join(), newOrder = next.filter((c) => old.has(c.id)).map((c) => c.id).join();
      if (oldOrder !== newOrder && !changes.length) changes.push("reordered the columns");
      else if (oldOrder !== newOrder) changes.push("reordered the columns");
      state.columns = next;
    }
  }
  if (!changes.length) return { changed: false, ignored };
  const ts = now();
  state.version += 1;
  touchActor(state, actor, "ai", ts);
  for (const detail of changes) pushActivity(state, { actor, op: "meta", id: state.boardId, detail });
  state.updatedAt = ts;
  return { changed: true, ignored };
}

// render_board re-sends the whole plan: for an existing ticket it only fills empty fields, never moves it or overwrites a value someone set since.
export function fillOnlyInput(card: BoardCard, input: CardInput, isAi: (id: string) => boolean = () => true): { input: CardInput | null; skipped: boolean } {
  const out: CardInput = { id: card.id };
  let skipped = false;
  const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  // A field a person changed last (including clearing it) is theirs: a re-render leaves it.
  const humanTouched = (field: string) => { const by = card.lastBy?.[field]?.by ?? [...(card.changes ?? [])].reverse().find((ch) => ch.field === field)?.by; return !!by && !isAi(by); };
  const take = <K extends keyof CardInput>(k: K, empty: boolean, current: unknown) => {
    if (input[k] === undefined) return;
    if (empty && !humanTouched(k as string)) out[k] = input[k];
    else if (differs(input[k], current)) skipped = true;
  };
  take("title", false, card.title);
  if (input.column !== undefined && input.column !== card.column) skipped = true;
  take("parent", !card.parent, card.parent);
  take("story", !card.story, card.story);
  take("kind", !card.kind, card.kind);
  take("priority", !card.priority || card.priority === "none", card.priority);
  take("labels", !card.labels?.length, card.labels);
  take("viewers", !card.viewers.length, card.viewers);
  take("due", !card.due, card.due);
  take("estimate", card.estimate === undefined, card.estimate);
  take("blockedBy", !card.blockedBy?.length, card.blockedBy);
  take("props", !card.props?.length, card.props);
  take("flag", !card.flag, card.flag);
  take("notes", !card.notes, card.notes);
  if (input.sections) {
    const secs: Partial<Record<SectionKey, SectionInput>> = {};
    for (const k of SECTION_KEYS) {
      const s = input.sections[k];
      if (s === undefined) continue;
      const text = typeof s === "string" ? s : s && typeof s === "object" ? s.text : null;
      if (!card.sections[k].text.trim() && text && !humanTouched(`section:${k}`)) secs[k] = text;
      else if (text && text.trim() !== card.sections[k].text) skipped = true;
    }
    if (Object.keys(secs).length) out.sections = secs;
  }
  return { input: Object.keys(out).length > 1 ? out : null, skipped };
}

function validateOpShapes(ops: unknown): BoardOp[] {
  if (!Array.isArray(ops)) throw new BoardError("ops must be an array");
  for (const op of ops) {
    if (!op || typeof op !== "object" || !Object.hasOwn(op, "op") || typeof (op as any).op !== "string" || !OPS.has((op as any).op)) {
      throw new BoardError(`Unknown op ${JSON.stringify(op)?.slice(0, 60)}; expected one of ${[...OPS].join(", ")}`);
    }
  }
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== "object") return;
    if (depth > 12) throw new BoardError("The operation is nested too deeply");
    for (const key of Object.keys(value)) {
      if (reservedKey(key)) throw new BoardError(`The field "${key}" is reserved`);
      visit((value as Record<string, unknown>)[key], depth + 1);
    }
  };
  visit(ops, 0);
  return ops as BoardOp[];
}

// A stock phrase, or the same words as another check's proof, passes the hand-in without showing anything; use unproven instead.
const FILLER_PROOF = /^(it )?(works|worked|done|verified|tested|confirmed|checked|fixed|ok|okay|pass|passed|passes|yes|complete|completed|implemented|all good|as expected|looks (good|fine|right|correct)|works as (expected|intended)|(verified|tested|checked) (manually|locally|by hand)|confirmed (working|it works)|see (above|recap|comments|the ticket|the pr|the commit))( (as expected|fine|correctly|now))?$/;

const proofKey = (t: string) => t.toLowerCase().replace(/[\s.!,:;]+/g, " ").trim();

function proofRefusal(card: BoardCard, check: AcceptanceCheck, text: string, all: AcceptanceCheck[]): string | null {
  const key = proofKey(text);
  const honest = 'If you could not check it, say so: op evidence {id, check, unproven: "why"}';
  if (FILLER_PROOF.test(key)) return `"${text}" shows nothing anyone can re-check. Name what proves ${check.id} on ${card.id}: a test and its result, an output line, file:line, a screenshot. ${honest}`;
  const twin = all.find((k) => k.id !== check.id && k.evidence && proofKey(k.evidence.text) === key);
  if (twin) return `${card.id} ${twin.id} already has this exact proof. Each check needs its own: if one run proves both, name what in it shows ${check.id} (the test, the line, the value). ${honest}`;
  return null;
}

const checkNo = (id: unknown): number => { const m = typeof id === "string" ? /^K(\d{1,9})$/.exec(id) : null; return m ? Number(m[1]) : 0; };

/** The highest check number on record for the ticket: live, archived, in a claim snapshot, in its history or named by a decision. */
function checkSeqOf(card: BoardCard, named: string[] = []): number {
  const fields = [...(card.changes ?? []).map((ch) => ch.field), ...Object.keys(card.lastBy ?? {})].filter((f) => typeof f === "string" && f.startsWith("checks:")).map((f) => f.slice(7));
  const history = (card.changes ?? []).filter((ch) => ch.field === "checks").flatMap((ch) =>
    [ch.from, ch.to].flatMap((text) => typeof text === "string" ? Array.from(text.matchAll(/(?:^|, )(K\d{1,9})(?= ")/g), (m) => m[1]) : []));
  const ids = [
    ...(card.checks ?? []), ...(card.checkArchive ?? []), ...(card.claim?.snap?.checks ?? []),
  ].map((k) => k?.id).concat(fields, history, named, Object.keys(card.partOrder ?? {}), (card.align ?? []).map((i) => i.part));
  return ids.reduce((m, id) => Math.max(m, checkNo(id)), Number.isSafeInteger(card.checkSeq) ? card.checkSeq! : 0);
}

/** The highest revision a check id has had on the ticket. */
function topRevision(card: BoardCard, id: string, extra: Array<{ id: string; revision?: number }> = []): number {
  return [...(card.checks ?? []), ...(card.checkArchive ?? []), ...extra].filter((k) => k.id === id).reduce((m, k) => Math.max(m, revisionOf(k)), 0);
}

const hasProof = (k: AcceptanceCheck): boolean => !!(k.evidence || k.unproven || k.rejected || k.look || k.before);

function archived(k: AcceptanceCheck, why: CheckRevision["ended"]["why"], by: string, at: string, order: number): CheckRevision {
  const { id, text, picture, evidence, unproven, rejected, look, before } = structuredClone(k);
  return {
    id, revision: revisionOf(k), text, by: k.by, ...(picture ? { picture } : {}), ...(evidence ? { evidence } : {}), ...(unproven ? { unproven } : {}),
    ...(rejected ? { rejected } : {}), ...(look ? { look } : {}), ...(before ? { before } : {}), ended: { why, by, at, order },
  };
}

/** The same check at a new revision: the requirement given, no proof. */
function newRevision(card: BoardCard, id: string, text: string, by: string, picture: boolean | undefined, extra: CheckRevision[]): AcceptanceCheck {
  return { id, text, by, ...(picture ? { picture: true } : {}), revision: topRevision(card, id, extra) + 1, revisedOrder: nextEvent(card) };
}

// A check keeps its id: an input naming its id edits it, its exact current text is that check, other text is a new check. A changed text or picture requirement is a new revision without proof;
// earlier revisions and omitted checks stay archived; a person's check stays theirs.
function mergeChecks(state: BoardState, card: BoardCard, input: CheckInput[], who: Who, ts: string): AcceptanceCheck[] | undefined {
  const old = card.checks ?? [];
  let n = checkSeqOf(card);
  const items = cleanList(input, LIMITS.checks, `${card.id} checks`).map((item) => {
    const text = cleanText(typeof item === "string" ? item : item?.text, LIMITS.check, `A check on ${card.id}`)?.trim();
    const raw = item && typeof item === "object" ? item.id : undefined;
    if (raw !== undefined && (typeof raw !== "string" || !checkNo(raw))) throw new BoardError(`A check id on ${card.id} looks like K1; got ${JSON.stringify(raw)?.slice(0, 40)}`);
    return { item, text, id: raw as string | undefined };
  });
  const named = new Set<string>();
  for (const { id } of items) {
    if (!id) continue;
    if (named.has(id)) throw new BoardError(`${card.id} lists ${id} twice: one entry per check`);
    named.add(id);
  }
  const ended: CheckRevision[] = [];
  const out: AcceptanceCheck[] = [], provedNow: AcceptanceCheck[] = [];
  const mayChange = (prev: { by: string; text: string; id: string }) => {
    if (who.role === "ai" && !isAiActor(state, prev.by)) throw new BoardForbidden(`${card.id}: ${prev.by} wrote the check ${prev.id} "${clip(prev.text, 80)}"; only a person changes or removes it`);
  };
  for (const { item, text, id } of items) {
    if (!text) { if (id) throw new BoardError(`${card.id} ${id} needs its text: a check is removed by leaving it out`); continue; }
    if (!id && out.some((c) => c.text === text)) continue;
    const prev = id ? old.find((c) => c.id === id) : old.find((c) => c.text === text && !named.has(c.id) && !out.some((o) => o.id === c.id));
    const picture = item && typeof item === "object" && typeof item.picture === "boolean" ? item.picture : undefined;
    let check: AcceptanceCheck, revised = false;
    if (prev) {
      const wantPicture = picture ?? !!prev.picture;
      if (prev.text !== text || !!prev.picture !== wantPicture) {
        mayChange(prev);
        ended.push(archived(prev, "revised", who.actor, ts, nextEvent(card)));
        check = newRevision(card, prev.id, text, who.actor, wantPicture, ended);
        revised = true;
      } else check = structuredClone(prev);
    } else if (id) {
      if (!topRevision(card, id)) throw new BoardError(`${card.id} has no check ${id}; its checks are ${old.map((c) => c.id).join(", ") || "none yet"}. Leave id out to add a new check`);
      check = newRevision(card, id, text, who.actor, picture, ended);
      revised = true;
    } else check = { id: `K${++n}`, text, by: who.actor, revision: 1, ...(picture ? { picture: true } : {}) };
    if (item && typeof item === "object" && item.evidence !== undefined) {
      const ev = cleanText(item.evidence, LIMITS.evidence, `The evidence for "${text.slice(0, 40)}" on ${card.id}`)?.trim();
      if (ev && ev !== check.evidence?.text) {
        if (revised || revisionOf(check) > 1) throw new BoardError(`${card.id} ${check.id} is at revision ${revisionOf(check)}: prove it with op evidence {id: "${card.id}", check: "${check.id}", revision: ${revisionOf(check)}, text}, not inside the check list`);
        provedNow.push(check);
        check.evidence = { text: ev, by: who.actor, at: ts, order: nextEvent(card), revision: revisionOf(check) };
        delete check.unproven;
      } else if (!ev) delete check.evidence;
    }
    out.push(check);
  }
  for (const c of old) {
    if (out.some((o) => o.id === c.id)) continue;
    mayChange(c);
    ended.push(archived(c, "retired", who.actor, ts, nextEvent(card)));
  }
  if (who.role === "ai") for (const k of provedNow) { const why = proofRefusal(card, k, k.evidence!.text, out); if (why) throw new BoardError(why); }
  n = Math.max(n, ...out.map((k) => checkNo(k.id)));
  card.checkSeq = n;
  if (ended.length) card.checkArchive = [...(card.checkArchive ?? []), ...ended];
  return out.length ? out : undefined;
}

// A rollback restores the requirements the claim began with: an unchanged one keeps its proof unless the holder changed it (archived, cleared);
// a changed one is a new revision without proof, a check the holder added is retired.
function restoreChecks(card: BoardCard, snap: AcceptanceCheck[] | undefined, actor: string, at: string): AcceptanceCheck[] | undefined {
  const cur = card.checks ?? [];
  const ended: CheckRevision[] = [];
  const out: AcceptanceCheck[] = [];
  let order: number | undefined;
  const ev = () => (order ??= nextEvent(card));
  const proofOf = (k: AcceptanceCheck) => JSON.stringify([k.evidence, k.unproven, k.rejected, k.look, k.before]);
  for (const s of snap ?? []) {
    const c = cur.find((k) => k.id === s.id);
    if (c && c.text === s.text && !!c.picture === !!s.picture) {
      if (revisionOf(c) === revisionOf(s) && proofOf(c) === proofOf(s)) { out.push(c); continue; }
      if (hasProof(c)) ended.push(archived(c, "rollback", actor, at, ev()));
      const { evidence, unproven, rejected, look, before, ...bare } = c;
      out.push(bare);
      continue;
    }
    if (c) ended.push(archived(c, "rollback", actor, at, ev()));
    out.push({ id: s.id, text: s.text, by: s.by, ...(s.picture ? { picture: true } : {}), revision: Math.max(topRevision(card, s.id, ended), revisionOf(s)) + 1, revisedOrder: ev() });
  }
  for (const c of cur) if (!out.some((o) => o.id === c.id)) ended.push(archived(c, "rollback", actor, at, ev()));
  card.checkSeq = checkSeqOf(card);
  if (ended.length) card.checkArchive = [...(card.checkArchive ?? []), ...ended];
  return out.length ? out : undefined;
}

function applySectionInput(card: BoardCard, key: SectionKey, input: SectionInput, who: Who, ts: string, state: BoardState): boolean {
  const cur = card.sections[key];
  let text: string | undefined;
  if (input === null) text = "";
  else if (typeof input === "string") text = input;
  else if (input && typeof input === "object") { if (input.text !== undefined) text = input.text ?? ""; }
  else throw new BoardError(`section ${key} must be text`);
  if (text === undefined) return false;
  const t = (cleanText(text, LIMITS.section, `The ${key} section of ${card.id}`) ?? "").trim();
  if (who.role === "ai" && !t && cur.text && state.policy.requireDescription) {
    throw new BoardForbidden(`The AI cannot empty a description section (${card.id}.${key}); rewrite it instead`);
  }
  if (t === cur.text) return false;
  cur.text = t;
  return true;
}

export function applyOps(state: BoardState, rawOps: unknown, opts: ApplyOptions): ApplyResult {
  const existedBefore = new Set(Object.keys(state.cards));
  let actor: string;
  const kind: ActorKind = opts.actorKind ?? "ai";
  const refuse = (error: ApplyResult["error"], message: string, lockedIds?: string[]): ApplyResult =>
    ({ ok: false, version: state.version, error, message, lockedIds, changed: [] });

  let ops: BoardOp[];
  try { actor = cleanActor(opts.actor); ops = validateOpShapes(rawOps); } catch (err) {
    if (err instanceof BoardError) return refuse("invalid", err.message);
    throw err;
  }
  const holder = opts.token ?? `actor:${actor}`;
  if (actor.toLowerCase() === BOARD_ACTOR) return refuse("forbidden", `"${BOARD_ACTOR}" is the name the board uses for its own automatic changes; pick another name`);
  const reorder = ops.find((op) => op.op === "pm_reorder");
  if (reorder) {
    if (ops.length !== 1) return refuse("invalid", "Send pm_reorder by itself; one operation can reorder multiple tickets");
    if (!Number.isSafeInteger(opts.expectedVersion)) return refuse("invalid", "pm_reorder needs expectedVersion from your last board read");
  } else {
    sweepLocks(state);
    expireClaims(state);
    autoCompleteDue(state);
    closeIdleRooms(state);
  }

  if (opts.expectedVersion !== undefined && opts.expectedVersion !== state.version) {
    return refuse("stale_version", `Board is at version ${state.version}, you expected ${opts.expectedVersion}. Read the board again and re-apply.`);
  }
  if (state.lifecycle.status !== "hot" && !ops.every((o) => ["lifecycle", "lock", "unlock", "join", "pm_revoke", "pm_dismiss"].includes(o.op))) {
    return refuse("forbidden", `This board is ${state.lifecycle.status}${state.lifecycle.by ? ` (by ${state.lifecycle.by})` : ""}; reopen it before changing anything.`);
  }

  const lockedIds = new Set<string>();
  for (const op of ops) {
    if (!("id" in op) || ["unlock", "resolve_request", "approve_ai", "revoke_ai", "hide_from_ai", "pick", "unpick", "progress", "comment", "heartbeat"].includes(op.op)) {
      if (op.op !== "upsert") continue;
    }
    const id = op.op === "upsert" ? op.card?.id : (op as { id?: string }).id;
    if (typeof id !== "string") continue;
    if (kind === "ai" && ownValue(state.cards, id)?.hiddenFromAi) continue;
    const lock = ownValue(state.locks, id);
    if (lock && lock.token !== holder) lockedIds.add(id);
  }
  if (lockedIds.size) {
    const ids = [...lockedIds];
    const who = [...new Set(ids.map((id) => state.locks[id]?.actor))].join(", ");
    return refuse("locked", `Card(s) ${ids.join(", ")} are being moved by ${who}. Retry in a few seconds.`, ids);
  }

  // Work on a copy so a refused batch leaves the caller's state and digest as they were.
  const work = protectBoardMaps(structuredClone(state));
  const changed = new Set<string>();
  const settled: SettlementChecks = [];
  const notes: string[] = [];
  const ts = now();
  const nextVersion = work.version + 1;
  const knownKind = work.actors[actor]?.kind;
  if (!reorder) touchActor(work, actor, kind, ts, opts.session);
  // An admin named ahead (render_board) goes to the first person who joins under that name, ignoring letter case and invisible characters.
  if (kind === "human" && work.admin && work.admin !== actor && !work.people?.[work.admin] && work.actors[work.admin]?.kind !== "ai" && actorKey(work.admin) === actorKey(actor)) work.admin = actor;
  const who = whoIs(work, actor, kind);
  const bump = () => { work.version = nextVersion; };
  const requireRole = (allowed: Array<Role | "ai">, what: string) => {
    if (!allowed.includes(who.role)) throw new BoardForbidden(`${what} needs ${allowed.filter((r) => r !== "ai").join(" or ")} rights; you are ${who.role === "ai" ? "the AI" : `a ${who.role}`}`);
  };
  const getCard = (id: string, verb: string): BoardCard => {
    const card = ownValue(work.cards, id);
    if (!card || (kind === "ai" && card.hiddenFromAi)) throw new BoardError(`No card "${id}" to ${verb}`);
    return card;
  };
  const principal = kind === "ai" && /^[a-f0-9]{64}$/.test(opts.pmPrincipal ?? "")
    ? crypto.createHash("sha256").update(`pm-grant:${work.boardId}:${opts.pmPrincipal}`).digest("hex") : undefined;
  const matchesPm = (stored?: string) => !!principal && typeof stored === "string" && /^[a-f0-9]{64}$/.test(stored)
    && crypto.timingSafeEqual(Buffer.from(stored, "hex"), Buffer.from(principal, "hex"));
  const requirePm = () => {
    if (work.projectManager?.actor !== actor || !matchesPm(work.pmBinding?.grant)) throw new BoardForbidden("Only the Project Manager a person appointed from this chat can do this. If this chat is new or was reloaded, send pm_offer and ask a person to confirm the reference in People and settings");
  };
  const pmIdle = (card: BoardCard) => {
    if (!["backlog", "unstarted"].includes(kindOfColumn(work, card.column)) || card.claim || card.workers.length || card.waiting || card.queued || card.holdForHuman || card.decision || card.flag || card.startedAt)
      throw new BoardForbidden(`${card.id} is not available for routine Project Manager changes; ask a person to decide`);
  };
  const pmReason = (value: unknown) => {
    const reason = cleanText(value, 300, "The Project Manager reason")?.trim();
    if (!reason) throw new BoardError("Give a short reason for the Project Manager action");
    return reason;
  };
  const pmTouch = (card: BoardCard) => { card.v = nextVersion; card.updatedAt = ts; card.updatedBy = actor; changed.add(card.id); };
  const waitsOn = (from: string, target: string) => {
    const todo = [from], visited = new Set<string>();
    while (todo.length) {
      const at = todo.pop()!;
      if (at === target) return true;
      if (visited.has(at)) continue;
      visited.add(at);
      todo.push(...(ownValue(work.cards, at)?.blockedBy ?? []));
    }
    return false;
  };
  const replaceBlocker = (ids: string[], old: string, replacement?: string) => [...new Set(ids.flatMap((id) => id === old ? (replacement ? [replacement] : []) : [id]))];
  const checkPmLink = (card: BoardCard, blocker: string) => {
    const todo = [blocker], visited = new Set<string>();
    while (todo.length) {
      const id = todo.pop()!;
      if (id === card.id) throw new BoardForbidden("That dependency change would create a cycle");
      if (visited.has(id)) continue;
      visited.add(id);
      const other = ownValue(work.cards, id);
      if (!other || other.hiddenFromAi) throw new BoardForbidden("The replacement has work outside the Project Manager's visible scope");
      todo.push(...(other.blockedBy ?? []));
    }
  };
  const getDecision = (did: unknown): DecisionRecord => {
    const d = typeof did === "string" ? did.trim() : "";
    const rec = ownValue(work.decisions, d);
    if (!rec || (kind === "ai" && hiddenScope(work, rec))) throw new BoardError(`No decision "${clip(d || String(did ?? ""), 20)}" you can act on`);
    return rec;
  };
  const getRoom = (id: unknown): BoardRoom => {
    const rid = cleanId(id, "room");
    const room = ownValue(work.rooms, rid);
    if (!room) throw new BoardError(`No room "${rid}"`);
    return room;
  };

  try {
    if (who.role === "blocked") throw new BoardForbidden(`${actor} is blocked on this board by the admin${work.admin ? ` (${work.admin})` : ""}`);
    // One actor id is an AI or a human, never both: neither can write under the other's name through the tools.
    const humanName = work.admin === actor || !!work.people?.[actor] || (!!work.roles[actor] && work.roles[actor] !== "blocked");
    if (kind === "ai" && humanName && knownKind !== "ai") throw new BoardForbidden(`"${actor}" is a person on this board; use your own actor id`);
    if (knownKind && knownKind !== kind) {
      throw new BoardForbidden(kind === "ai"
        ? `"${actor}" is a human on this board; use your own actor id`
        : `"${actor}" is an AI on this board; pick your own name`);
    }
    // A human name belongs to the browser(s) that used it first (per-browser key), so a script or another person cannot act under it; another browser joins with a pairing code, the admin can release a name.
    if (kind === "human") {
      if (!opts.deviceKey) throw new BoardForbidden("This page is out of date; reload it to keep working on this board");
      const keyHash = hashSecret(opts.deviceKey);
      if ((work.blockedKeys ?? []).includes(keyHash)) throw new BoardForbidden("This browser is blocked on this board by the admin");
      const people = work.people ?? {};
      const bound = people[actor];
      if (bound && !bound.keys.includes(keyHash)) {
        const pair = ops.find((o): o is Extract<BoardOp, { op: "pair_finish" }> => o.op === "pair_finish");
        const fresh = !!bound.pairing && Date.parse(bound.pairing.expiresAt) > Date.now();
        const code = pair ? String(pair.code ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase() : "";
        if (pair && fresh && hashSecret(`${actor}:${code}`) === bound.pairing!.codeHash) {
          bound.keys = [...bound.keys, keyHash].slice(-10);
          delete bound.pairing;
          notes.push(`This browser can now act as ${actor}`);
        } else {
          throw new BoardForbidden(pair
            ? "That pairing code is wrong or has expired. Make a new one in the other browser (Access, Add another browser)"
            : `The name "${actor}" is already used on this board from another browser. To use it here too, open People and settings (the gear) in that browser and choose "Add another browser"${work.mode === "shared" ? ", or ask the admin to release the name" : ""}; or pick another name`);
        }
      }
      if (!bound) {
        const key = actorKey(actor);
        const twin = [...Object.keys(people), ...Object.keys(work.actors)].find((n) => n !== actor && actorKey(n) === key);
        if (twin) throw new BoardForbidden(`"${actor}" is already on this board as "${twin}". Type "${twin}" exactly (names are case-sensitive), or pick another name`);
        const owner = work.mode === "personal" ? (humanAdmin(work) ?? Object.keys(people)[0]) : undefined;
        if (owner && owner !== actor) throw new BoardForbidden(`This personal board belongs to ${owner}. To add people, ${owner} makes it shared under People and settings`);
        if (work.mode === "personal" && !humanAdmin(work)) work.admin = actor;
        work.people = { ...people, [actor]: { keys: [keyHash], boundAt: ts } };
      }
    }
    if (who.role === "viewer" && !ops.every((o) => VIEWER_OPS.has(o.op) || (o.op === "claim_admin" && !work.admin))) {
      throw new BoardForbidden(work.admin
        ? `Viewers can look, ask and comment, not change. Ask the board admin (${work.admin}) for editor rights`
        : "This shared board has no admin yet. Claim it first (the banner at the top of the board), then give others their rights");
    }
    if (reorder) {
      requirePm();
      if (!Array.isArray(reorder.ids) || reorder.ids.length < 2 || reorder.ids.length > 200) throw new BoardError("List 2 to 200 tickets in the desired display order");
      const ids = reorder.ids.map((id) => cleanId(id, "card"));
      if (new Set(ids).size !== ids.length) throw new BoardError("List each ticket only once");
      const cards = ids.map((id) => getCard(id, "reorder"));
      const column = cards[0].column;
      if (kindOfColumn(work, column) !== "unstarted" || cards.some((c) => c.column !== column)) throw new BoardError("All tickets must be in the same To Do column");
      const locked = ids.filter((id) => {
        const lock = ownValue(work.locks, id);
        return lock && lock.token !== holder && Date.parse(lock.expiresAt) > Date.now();
      });
      if (locked.length) return refuse("locked", `Card(s) ${locked.join(", ")} are being moved. Retry in a few seconds.`, locked);
      const siblings = siblingsOf(work, column);
      const selected = new Set(ids);
      const positions = siblings.filter((c) => selected.has(c.id));
      if (positions.every((c, i) => c.id === ids[i])) return { ok: true, version: state.version, changed: [] };
      const slots = positions.map((c) => c.ordinal);
      const counts = new Map<number, number>();
      for (const c of siblings) counts.set(c.ordinal, (counts.get(c.ordinal) ?? 0) + 1);
      if (slots.some((slot) => !Number.isFinite(slot) || counts.get(slot) !== 1)) throw new BoardError("The display positions overlap. Ask a person to adjust the column in the board UI before retrying");
      bump();
      for (const [i, c] of cards.entries()) {
        if (c.ordinal === slots[i]) continue;
        c.ordinal = slots[i];
        c.v = nextVersion;
        changed.add(c.id);
      }
      pushActivity(work, { actor, op: "pm_reorder", id: work.boardId, detail: `${changed.size} ${work.columns.find((c) => c.id === column)?.label ?? "To Do"} tickets` });
      work.updatedAt = ts;
      Object.assign(state, work);
      return { ok: true, version: state.version, changed: [...changed] };
    }
    // Read basis: a write on a ticket's work, proof or stage names what the caller read; a stale token is refused, and an agent on a decision-following ticket must send one.
    const tokens = new Map<string, NonNullable<ReturnType<typeof parseBasis>>>();
    if (opts.basis !== undefined) {
      if (!Array.isArray(opts.basis) || opts.basis.length > 200) throw new BoardError("basis is the list of read tokens a board read returned, one per ticket");
      for (const t of opts.basis) {
        const p = parseBasis(t);
        if (!p) throw new BoardError(`"${clip(String(t), 40)}" is not a read basis: send the tokens a board read returned`);
        const had = tokens.get(p.card);
        if (had && (had.r !== p.r || had.p !== p.p || had.h !== p.h)) throw new BoardError(`basis holds two different tokens for ${clip(p.card, 40)}: send the one from your last read of it`);
        tokens.set(p.card, p);
      }
    }
    const remembered = new Map<string, NonNullable<ReturnType<typeof parseBasis>>>();
    for (const t of Array.isArray(opts.lastReadBasis) ? opts.lastReadBasis.slice(0, 500) : []) {
      const p = parseBasis(t);
      if (p) remembered.set(p.card, p);
    }
    for (const op of ops) {
      if (!BASIS_OPS.has(op.op)) continue;
      if (op.op === "review" && op.verdict === "changes") continue;
      if (op.op === "upsert" && !["title", "sections", "checks", "column"].some((k) => Object.hasOwn(op.card, k))) continue;
      if (op.op === "section" && op.text === undefined) continue;
      const id = op.op === "upsert" ? op.card?.id : (op as { id?: unknown }).id;
      const card = typeof id === "string" ? ownValue(work.cards, id) : undefined;
      if (!card || (kind === "ai" && card.hiddenFromAi)) continue;
      const target = op.op === "move" ? op.column : op.op === "upsert" ? op.card.column : op.op === "restore" ? card.dropped?.from : undefined;
      const finishes = target !== undefined && kindOfColumn(work, target) === "done";
      if (op.op === "restore" && !finishes) continue;
      if (op.op === "move" && !finishes && !stageOfColumn(work, op.column)) continue;
      // A pass, an approval and an owner completing reviewed work all stand on the proof and hand-in that were read.
      const reviewed = op.op === "review" || (finishes && (kind === "human" || !!stageOfColumn(work, card.column)));
      const t = tokens.get(card.id) ?? (decisionSensitive(work, card) ? remembered.get(card.id) : undefined);
      if (t) {
        const cur = basisParts(card);
        if (t.r !== cur.r || (reviewed && (t.p !== cur.p || t.h !== cur.h))) return refuse("stale_version", `${card.id} changed since you read it (its read basis moved on). Read ${card.id} again (get_board_state cards), check its current requirements and proof, and send your change with the new basis`);
      } else if (decisionSensitive(work, card)) {
        throw new BoardForbidden(`${card.id} follows recorded decisions: send basis, the read token of ${card.id} from your last read of it (get_board_state cards), so the board knows what your change is based on`);
      }
    }
    // An agent writing on a ticket whose claim it lost claims it again first, under the rules of op "claim".
    const reclaims = new Set<BoardOp>();
    function* withReclaims(): Iterable<BoardOp> {
      for (const op of ops) {
        const id = who.role === "ai" && RECLAIM_OPS.has(op.op) ? (op.op === "upsert" ? op.card?.id : (op as { id?: unknown }).id) : undefined;
        const card = typeof id === "string" ? ownValue(work.cards, id) : undefined;
        const leaving = op.op === "move" && !["started", "done"].includes(kindOfColumn(work, op.column));
        if (card && !card.hiddenFromAi && !leaving && lostClaim(work, card, actor)) {
          const claim: BoardOp = { op: "claim", id: card.id };
          reclaims.add(claim);
          yield claim;
        }
        yield op;
      }
    }
    for (const op of withReclaims()) {
      switch (op.op) {
        case "pm_offer": {
          if (!principal) throw new BoardForbidden("Only a chat on the local stdio board connection can request the Project Manager role");
          if (work.projectManager && work.projectManager.actor !== actor) throw new BoardForbidden(`${work.projectManager.actor} is the Project Manager; a person must revoke that appointment before another agent asks`);
          if (work.projectManager && matchesPm(work.pmBinding?.grant)) {
            notes.push("You are already the Project Manager on this board.");
            break;
          }
          if (work.pmOffer && Date.parse(work.pmOffer.expiresAt) > Date.parse(ts)) {
            if (work.pmOffer.actor === actor && matchesPm(work.pmBinding?.offer)) {
              notes.push(`Appointment reference: ${work.pmOffer.id.slice(0, 8)}. Compare it in People and settings.`);
              break;
            }
            throw new BoardForbidden("A Project Manager request is already waiting for the board admin");
          }
          bump();
          work.pmOffer = { actor, id: crypto.randomUUID(), expiresAt: new Date(Date.parse(ts) + 15 * 60_000).toISOString() };
          work.pmBinding = { ...(work.pmBinding?.grant ? { grant: work.pmBinding.grant } : {}), offer: principal };
          pushActivity(work, { actor, op: "pm_offer", id: work.boardId });
          notes.push(`Appointment reference: ${work.pmOffer.id.slice(0, 8)}. Ask a person to compare it in People and settings and appoint you.`);
          break;
        }
        case "pm_appoint": {
          requireRole(["admin"], "Appointing a Project Manager");
          const offer = work.pmOffer, binding = work.pmBinding?.offer;
          if (!offer || op.offer !== offer.id || !(Date.parse(offer.expiresAt) > Date.parse(ts)) || !binding || whoIs(work, offer.actor, "ai").role !== "ai")
            throw new BoardForbidden("That appointment request has expired or is unavailable");
          bump();
          work.projectManager = { actor: offer.actor, by: actor, at: ts };
          work.pmOffer = null;
          work.pmBinding = { grant: binding };
          pushActivity(work, { actor, op: "pm_appoint", id: work.boardId, detail: offer.actor });
          break;
        }
        case "pm_revoke": {
          requireRole(["admin"], "Revoking a Project Manager");
          if (typeof op.actor !== "string" || !op.actor) throw new BoardError("Choose the Project Manager whose appointment you are revoking");
          if (work.projectManager?.actor !== op.actor) throw new BoardForbidden(`${op.actor} is not the Project Manager; reload the board to see the current appointment`);
          bump();
          work.projectManager = null;
          work.pmOffer = null;
          work.pmBinding = null;
          pushActivity(work, { actor, op: "pm_revoke", id: work.boardId, detail: op.actor });
          break;
        }
        case "pm_dismiss": {
          requireRole(["admin"], "Dismissing a Project Manager request");
          if (!work.pmOffer || op.offer !== work.pmOffer.id) throw new BoardForbidden("That Project Manager request is no longer waiting; reload the board to see the current one");
          bump();
          const requester = work.pmOffer.actor;
          work.pmOffer = null;
          work.pmBinding = work.pmBinding?.grant ? { grant: work.pmBinding.grant } : null;
          pushActivity(work, { actor, op: "pm_dismiss", id: work.boardId, detail: requester });
          break;
        }
        case "pm_protect": {
          requireRole(["admin"], "Choosing which dependencies the Project Manager can change");
          const card = getCard(cleanId(op.id, "card"), "protect"), blocker = cleanId(op.blocker, "blocker");
          if (typeof op.protect !== "boolean" || !card.blockedBy?.includes(blocker)) throw new BoardError("Choose an existing dependency and whether to protect it");
          const before = personBlockersOf(work, card);
          const delegated = card.pmDelegatedBlockers ?? [];
          if (pmProtectedBlocker(work, card, blocker) === op.protect) break;
          bump();
          if (op.protect && !before.includes(blocker)) {
            card.personBlockers = [...before, blocker];
            recordChange(card, actor, "personBlockers", before, card.personBlockers, nextVersion, ts);
          }
          card.pmDelegatedBlockers = op.protect ? delegated.filter((id) => id !== blocker) : [...delegated, blocker];
          recordChange(card, actor, "pmDelegatedBlockers", delegated, card.pmDelegatedBlockers, nextVersion, ts);
          pmTouch(card);
          pushActivity(work, { actor, op: "pm_protect", id: card.id, to: blocker, title: card.title, detail: op.protect ? "protected dependency" : "delegated dependency" });
          break;
        }
        case "pm_triage": {
          requirePm();
          const card = getCard(cleanId(op.id, "card"), "triage"), reason = pmReason(op.reason);
          pmIdle(card);
          const fields: string[] = [];
          if (op.priority !== undefined) {
            if (!PRIORITIES.has(op.priority)) throw new BoardError("Choose a valid priority");
            const prior = card.priority ?? "none";
            if (PRIORITY_RANK[op.priority] < PRIORITY_RANK[prior] && prioritySetByPerson(work, card)) throw new BoardForbidden(personPriority(card.id, prior));
            if (prior !== op.priority) {
              card.priority = op.priority;
              if (PRIORITY_RANK[op.priority] > PRIORITY_RANK[prior]) { card.ordinal = bandOrdinal(work, card); settleOrdinal(work, card); }
              recordChange(card, actor, "priority", prior, card.priority, nextVersion, ts);
              fields.push(`priority: ${prior} to ${card.priority}`);
            }
          }
          if (op.owner !== undefined) {
            const owner = cleanActor(op.owner);
            if (owner === actor || work.actors[owner]?.kind !== "ai" || whoIs(work, owner, "ai").role !== "ai") throw new BoardForbidden("Assign another active AI already known to this board");
            if (card.owner && !isAiActor(work, card.owner)) throw new BoardForbidden("A person owns this ticket; ask them before reassigning it");
            if (owner !== card.owner) {
              recordChange(card, actor, "owner", card.owner, owner, nextVersion, ts);
              card.owner = owner;
              card.queued = { by: actor, at: ts, for: owner };
              recordChange(card, actor, "queue", undefined, owner, nextVersion, ts);
              fields.push(`assigned to ${owner}`);
            }
          }
          if (op.replacement !== undefined && op.removeBlocker === undefined) throw new BoardError("Name the dependency being replaced");
          if (op.removeBlocker !== undefined) {
            const blocker = getCard(cleanId(op.removeBlocker, "blocker"), "correct a dependency"), prior = card.blockedBy ?? [];
            if (!prior.includes(blocker.id)) throw new BoardError("That ticket is not a dependency here");
            if (pmProtectedBlocker(work, card, blocker.id)) throw new BoardForbidden("A person protected this dependency; ask them before changing it");
            const replacement = op.replacement === undefined ? undefined : getCard(cleanId(op.replacement, "replacement"), "use as a replacement");
            if (replacement) {
              if (replacement.id === blocker.id || kindOfColumn(work, replacement.column) === "canceled") throw new BoardError("Choose a different replacement that has not been dropped");
              checkPmLink(card, replacement.id);
            }
            card.personBlockers = replaceBlocker(personBlockersOf(work, card), blocker.id, replacement?.id);
            card.blockedBy = replaceBlocker(prior, blocker.id, replacement?.id);
            prunePmDelegation(card);
            recordChange(card, actor, "blockedBy", prior, card.blockedBy, nextVersion, ts);
            fields.push(`dependency: ${blocker.id}${replacement ? ` to ${replacement.id}` : " removed"}`);
          }
          if (!fields.length) break;
          bump();
          pmTouch(card);
          pushActivity(work, { actor, op: "pm_triage", id: card.id, title: card.title, detail: `${fields.join("; ")}: ${reason}` });
          break;
        }
        case "pm_review": {
          requirePm();
          const card = getCard(cleanId(op.id, "card"), "route review"), reviewer = cleanActor(op.reviewer), reason = pmReason(op.reason);
          if (!stageOfColumn(work, card.column) || card.aiReview?.status !== "pending" || card.claim || card.holdForHuman || card.decision)
            throw new BoardForbidden("This ticket is not waiting for an AI review that the Project Manager can route");
          if (reviewer === actor || work.actors[reviewer]?.kind !== "ai" || whoIs(work, reviewer, "ai").role !== "ai" || implementers(card).has(reviewer)
            || (work.policy.aiReviewers.length && !work.policy.aiReviewers.includes(reviewer))) throw new BoardForbidden("Choose a different eligible AI that did not implement the ticket");
          const text = `@${reviewer} Please review this ticket. ${reason}`;
          if (card.comments?.at(-1)?.text === text && card.comments.at(-1)?.by === actor) break;
          if ((card.comments?.length ?? 0) >= MAX_COMMENTS) throw new BoardError("This ticket has no room for another comment");
          bump();
          const cid = `C${(card.comments?.length ? Number(card.comments.at(-1)!.id.slice(1)) : 0) + 1}`;
          card.comments = [...(card.comments ?? []), { id: cid, by: actor, kind, text, at: ts, v: nextVersion }];
          pmTouch(card);
          pushActivity(work, { actor, op: "pm_review", id: card.id, title: card.title, detail: `${reviewer}: ${reason}` });
          break;
        }
        case "lock": {
          const id = cleanId(op.id, "card");
          if (!work.cards[id]) throw new BoardError(`No card "${id}" to lock`);
          work.locks[id] = { actor, token: holder, expiresAt: new Date(Date.now() + LOCK_TTL_MS).toISOString() };
          break;
        }
        case "unlock": {
          const id = cleanId(op.id, "card");
          if (work.locks[id]?.token === holder) delete work.locks[id];
          break;
        }
        case "move": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "move");
          aiCanTouch(work, who, card, "move");
          aiRespectsOwner(work, who, card, "move");
          let column = requireColumn(work, op.column);
          if (op.ordinal !== undefined && (typeof op.ordinal !== "number" || !Number.isFinite(op.ordinal))) throw new BoardError("ordinal must be a number");
          const beforeGate = JSON.stringify(card);
          const overrideReason = op.overrideReason === undefined ? undefined : cleanText(op.overrideReason, 1000, "Your approval reason")?.trim();
          if (op.overrideReason !== undefined && (who.kind !== "human" || !overrideReason)) throw new BoardForbidden("Only a person may approve without an AI review, with a reason");
          if (overrideReason && kindOfColumn(work, column) !== "done") throw new BoardError("An approval reason is only used when completing a ticket");
          if (column !== card.column) column = gateMove(work, who, card, column, notes, false, overrideReason, settled);
          const sameSpot = card.column === column && (op.ordinal === undefined || op.ordinal === card.ordinal || sameOrder(work, card, op.ordinal));
          // A hand-in that stays in its column (a board without review columns) still changes the ticket.
          if (sameSpot && JSON.stringify(card) !== beforeGate) {
            bump();
            pushActivity(work, { actor, op: "handin", id, to: column, title: card.title });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          if (!sameSpot) {
            bump();
            const wasStarted = kindOfColumn(work, card.column) === "started";
            const wasWork = isWorkColumn(work, card.column);
            placeCard(work, card, column, column === card.column ? op.ordinal : (op.ordinal ?? undefined), actor, ts, true);
            const nowWorking = kindOfColumn(work, column) === "started" && !stageOfColumn(work, column);
            if (who.role === "ai" && nowWorking && !wasStarted && card.queued) { delete card.queued; notes.push(`${id}: taken off the AI queue`); }
            if (who.role === "ai" && nowWorking && !wasWork) {
              if (!card.workers.includes(actor)) {
                if (!card.claim) startClaim(work, card, actor, undefined, ts);
                card.workers.push(actor);
              }
              if (!card.owner) card.owner = ownerFor(work, actor);
              addContributor(card, actor);
            }
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          delete work.locks[id];
          break;
        }
        case "upsert": {
          const input = op.card;
          if (!input || typeof input !== "object") throw new BoardError("upsert needs a card object");
          const allocated = input.id === undefined || input.id === null || input.id === "";
          const id = allocated ? nextCardId(work) : cleanId(input.id, "card");
          if (allocated) notes.push(`created ${id}`);
          const existing = work.cards[id];
          if (existing) {
            const managesCollaborators = existing.owner === actor && input.collaborators !== undefined
              && Object.keys(input).every((key) => ["id", "baseV", "collaborators"].includes(key));
            aiCanTouch(work, who, existing, managesCollaborators ? "manage collaborators" : "edit");
            if (!managesCollaborators) aiRespectsOwner(work, who, existing, "edit");
            // An AI sending a different title for a ticket someone else created is almost always an id collision, not a rename.
            const newTitle = input.title !== undefined ? cleanText(input.title, LIMITS.title, `The title of ${id}`)?.trim() : undefined;
            if (who.role === "ai" && newTitle && newTitle !== existing.title && existing.createdBy !== actor && !input.rename) {
              throw new BoardForbidden(`${id} already exists ("${existing.title}", created by ${existing.createdBy}). To create a new ticket, omit id and the board assigns the next one; to rename ${id}, send rename: true with the new title`);
            }
            const newOwner = input.owner !== undefined ? (cleanText(input.owner, 80, `The owner of ${id}`)?.trim() || undefined) : existing.owner;
            if (who.role === "ai" && newOwner !== existing.owner && !(existing.owner === actor && newOwner === undefined)) {
              throw new BoardForbidden(existing.owner && existing.owner !== actor
                ? (isAiActor(work, existing.owner) ? aiOwnedText(work, id, existing.owner) : `${id} is owned by ${existing.owner}, a person; they or another person reassign it`)
                : `An agent does not assign tickets: take ${id} with op "claim" (it makes you the owner), or pass one you hold with op "handoff"`);
            }
            if (who.role === "ai" && input.workers !== undefined && JSON.stringify([...(input.workers ?? [])].sort()) !== JSON.stringify([...existing.workers].sort())) {
              notes.push(`${id}: workers left as they were; who works on a ticket follows claims (op "claim", op "release")`);
            }
            if (input.baseV !== undefined && typeof input.baseV === "number") {
              const fields = Object.keys(input).filter((k) => !["id", "baseV", "rename"].includes(k))
                .flatMap((k) => (k === "sections" ? Object.keys(input.sections ?? {}).map((sk) => `section:${sk}`) : [k]));
              const clash = fields.filter((f) => changedSince(existing, f, input.baseV!, actor).length);
              if (clash.length) {
                const by = [...new Set(clash.flatMap((f) => changedSince(existing, f, input.baseV!, actor)))].join(", ");
                throw new BoardForbidden(`Changed since you read it: ${clash.map((f) => f.replace("section:", "")).join(", ")} on ${id} (by ${by}). Read ${id} again (get_board_state cards) and send your change again`);
              }
            }
            if (who.role === "ai" && existing.createdBy !== actor && input.sections && Object.keys(input.sections).length >= 2) {
              notes.push(`${id} was created by ${existing.createdBy}; your fields were merged into it (to file a new ticket, omit id)`);
            }
          }
          if (!existing && Object.keys(work.cards).length >= MAX_CARDS) throw new BoardError(`Board is at the ${MAX_CARDS}-card cap`);
          const card: BoardCard = existing ?? {
            id, title: "", column: defaultColumn(work), ordinal: 0, workers: [], viewers: [], sections: emptySections(),
            createdAt: ts, createdBy: actor, updatedAt: ts, updatedBy: actor, movedAt: ts, movedBy: actor, v: nextVersion,
          };
          // The AI does not see a parent hidden from it: clearing it is a no-op, replacing it is refused.
          let parentIn = input.parent;
          if (existing?.parent && who.role === "ai" && work.cards[existing.parent]?.hiddenFromAi && parentIn !== undefined) {
            if (parentIn && parentIn !== existing.parent) throw new BoardForbidden(`${id} sits under a ticket hidden from you; only a human changes its parent`);
            parentIn = undefined;
          }
          if (existing && who.role === "ai" && existing.kind === "bug" && kindOfColumn(work, existing.column) !== "done") {
            if (input.kind !== undefined && input.kind !== "bug") throw new BoardForbidden(`${id} is an open bug; only a human changes that`);
            if (parentIn !== undefined && (parentIn || null) !== (existing.parent ?? null)) throw new BoardForbidden(`${id} is an open bug under ${existing.parent ?? "no parent"}; only a human moves it to another parent`);
          }
          // Deep copy: section objects are updated in place below.
          const beforeFields = existing ? structuredClone(cardFields(existing)) : null;
          const before = beforeFields ? JSON.stringify(beforeFields) : null;
          const prioBefore = card.priority ?? "none";
          const orderBefore = card.eventSeq ?? 0;

          if (input.title !== undefined) card.title = cleanText(input.title, LIMITS.title, `The title of ${id}`) || card.title;
          if (!card.title) card.title = id;
          if (parentIn !== undefined) {
            if (parentIn === null || parentIn === "") delete card.parent;
            else {
              const p = cleanId(parentIn, "parent");
              if (p === id) throw new BoardError(`Card "${id}" cannot be its own parent`);
              const parentCard = work.cards[p];
              if (!parentCard || (kind === "ai" && parentCard.hiddenFromAi)) throw new BoardError(`Parent "${p}" does not exist (create the parent first)`);
              if (who.role === "ai") aiFence(work, parentCard, who);
              if (parentCard.parent) throw new BoardError(`"${p}" is already a subtask; only two levels are supported`);
              if (Object.values(work.cards).some((c) => c.parent === id)) throw new BoardError(`"${id}" has subtasks of its own; only two levels are supported`);
              card.parent = p;
            }
          }
          if (input.story !== undefined) { const s = input.story ? cleanId(input.story, "story") : undefined; if (s) card.story = s; else delete card.story; }
          if (input.kind !== undefined) {
            if (input.kind === null) delete card.kind;
            else if (!CARD_KINDS.has(input.kind)) throw new BoardError(`kind must be one of ${[...CARD_KINDS].join(", ")}`);
            else card.kind = input.kind;
          }
          if (input.priority !== undefined) {
            const prior = existing?.priority ?? "none";
            if (kind === "ai" && existing && (PRIORITY_RANK[input.priority ?? "none"] ?? 0) < PRIORITY_RANK[prior] && prioritySetByPerson(work, existing)) throw new BoardForbidden(personPriority(id, prior));
            if (input.priority === null) delete card.priority;
            else if (!PRIORITIES.has(input.priority)) throw new BoardError(`priority must be one of ${[...PRIORITIES].join(", ")}`);
            else card.priority = input.priority;
          }
          if (input.labels !== undefined) {
            if (input.labels !== null && !Array.isArray(input.labels)) throw new BoardError("labels must be an array of strings");
            card.labels = cleanList(input.labels ?? [], LIMITS.labels, `The labels of ${id}`).map((l) => {
              const removed = who.role === "ai" ? labelRemovedBy(work, String(l)) : undefined;
              if (removed) { notes.push(`${id}: ${removed} removed the label "${String(l).trim()}" from this board, so the ticket goes without it`); return undefined; }
              return ensureLabel(work, String(l), actor);
            }).filter((l): l is string => !!l);
          }
          const ownerInput = input.owner !== undefined ? input.owner : input.assignee;
          const ownerBefore = card.owner;
          if (ownerInput !== undefined) { const o = cleanText(ownerInput, 80, `The owner of ${id}`)?.trim(); if (o) card.owner = o; else delete card.owner; }
          if (card.waiting && card.owner !== ownerBefore) {
            const { to: _was, queued: _q, ...kept } = card.waiting;
            card.waiting = card.owner && work.actors[card.owner]?.kind !== "human" && !work.people?.[card.owner] ? { ...kept, to: card.owner } : kept;
          }
          if (input.collaborators !== undefined) {
            if (who.role === "ai" && (existing ? existing.owner !== actor : card.owner !== actor)) throw new BoardForbidden(`Only the owner or a human can change collaborators on ${id}`);
            const collaborators = cleanPeople(input.collaborators, "collaborators");
            card.collaboratorGrants = Object.fromEntries(collaborators.map((name) => [name,
              who.kind === "human" ? { by: actor, v: nextVersion } : card.collaboratorGrants?.[name] ?? { by: actor, v: nextVersion }]));
            card.collaborators = collaborators;
          }
          if (input.workers !== undefined && !(existing && who.role === "ai")) card.workers = cleanPeople(input.workers, "workers");
          if (input.viewers !== undefined) card.viewers = cleanPeople(input.viewers, "viewers");
          if (input.due !== undefined) { const d = cleanDate(input.due, "due"); if (d) card.due = d; else delete card.due; }
          if (input.estimate !== undefined) {
            if (input.estimate === null) delete card.estimate;
            else if (typeof input.estimate !== "number" || !Number.isFinite(input.estimate) || input.estimate < 0) throw new BoardError("estimate must be a number >= 0");
            else card.estimate = input.estimate;
          }
          if (input.blockedBy !== undefined) {
            if (input.blockedBy !== null && !Array.isArray(input.blockedBy)) throw new BoardError("blockedBy must be an array of card ids");
            // Blockers hidden from the AI stay; ids it cannot see (hidden or nonexistent) are left out of its list.
            const hiddenKept = who.role === "ai" ? (card.blockedBy ?? []).filter((b) => work.cards[b]?.hiddenFromAi) : [];
            let wanted = cleanList(input.blockedBy ?? [], LIMITS.blockedBy, `blockedBy of ${id}`).map((b) => cleanId(b, "blockedBy")).filter((b) => b !== id);
            if (who.role === "ai") {
              const unseen = wanted.filter((b) => (work.cards[b] ? !!work.cards[b].hiddenFromAi : !ops.some((o) => o.op === "upsert" && o.card?.id === b)));
              if (unseen.length) { wanted = wanted.filter((b) => !unseen.includes(b)); notes.push(`${id}: left out of blockedBy (no such ticket): ${unseen.join(", ")}`); }
            }
            const nextBlockers = [...new Set([...wanted, ...hiddenKept])];
            const blockersBefore = card.blockedBy ?? [], byPerson = personBlockersOf(work, card);
            if (who.role === "ai") {
              const removed = byPerson.filter((b) => blockersBefore.includes(b) && !nextBlockers.includes(b));
              if (removed.length) throw new BoardForbidden(`A person set ${removed.join(", ")} as blocking ${id}; only a person removes that. Say what changed in a comment`);
              if (card.personBlockers || byPerson.length) card.personBlockers = byPerson.filter((b) => nextBlockers.includes(b));
            } else card.personBlockers = nextBlockers.filter((b) => !blockersBefore.includes(b) || byPerson.includes(b));
            card.blockedBy = nextBlockers;
            prunePmDelegation(card);
          }
          const notesInput = input.notes !== undefined ? input.notes : input.description;
          if (notesInput !== undefined) { const d = cleanText(notesInput, LIMITS.text, `The notes of ${id}`); if (d) card.notes = d; else delete card.notes; }
          const flagBefore = card.flag;
          if (input.flag !== undefined) {
            const f = cleanText(input.flag, 200, `The flag on ${id}`)?.trim();
            if (who.role === "ai" && existing && card.flag && (f || undefined) !== card.flag && !isAiActor(work, flagSetBy(card))) {
              throw new BoardForbidden(`${flagSetBy(card)} flagged ${id}; only a person clears or changes that flag. Say what changed in a comment`);
            }
            if (f) card.flag = f; else delete card.flag;
          }
          const decisionBefore = askContent(card.decision);
          if (input.decision !== undefined) {
            const next = parseAsk(input.decision, id, { state: work, ai: who.role === "ai" });
            if (askContent(next && { ...next.content, by: actor, at: ts }) !== decisionBefore) {
              if (who.role === "ai" && card.decision && card.decision.by !== actor) throw new BoardForbidden(`${id} already has a question from ${card.decision.by}; only a person or the agent who asked can change or clear it`);
              if (next) {
                const ref = next.structured ? `Q-${crypto.createHash("sha256").update(JSON.stringify([next.content, actor, ts, id])).digest("hex").slice(0, 12)}` : undefined;
                card.decision = { ask: next.content.ask, by: actor, at: ts, ...(ref ? { ref } : {}), ...Object.fromEntries(Object.entries(next.content).filter(([k]) => k !== "ask")) } as AskedDecision;
              } else delete card.decision;
              delete card.dropAsk;
            }
          }
          if (input.props !== undefined) {
            if (input.props !== null && !Array.isArray(input.props)) throw new BoardError("props must be an array of {key, value}");
            card.props = cleanList(input.props ?? [], LIMITS.props, `The props of ${id}`).map((p) => ({ key: cleanText(p?.key, 40, `A prop key on ${id}`) || "", value: cleanText(p?.value, 200, `A prop value on ${id}`) || "" }));
          }
          if (input.sections !== undefined) {
            if (!input.sections || typeof input.sections !== "object") throw new BoardError("sections must be an object with problem / solution / alternatives / value");
            for (const k of Object.keys(input.sections)) {
              if (!SECTION_KEYS.includes(k as SectionKey)) throw new BoardError(`Unknown section "${k}"; use ${SECTION_KEYS.join(", ")}`);
              applySectionInput(card, k as SectionKey, (input.sections as any)[k], who, ts, work);
            }
          }
          if (input.checks !== undefined) {
            if (input.checks !== null && !Array.isArray(input.checks)) throw new BoardError("checks must be a list of acceptance checks (text, or {text, evidence})");
            const next = mergeChecks(work, card, input.checks ?? [], who, ts);
            if (next) card.checks = next; else delete card.checks;
          }
          if (input.hiddenFromAi !== undefined) {
            requireRole(["admin"], "Choosing what the AI can see");
            if (input.hiddenFromAi) hideFromAi(card, nextVersion);
            else if (card.hiddenFromAi) { delete card.hiddenFromAi; showAgain(card, nextVersion); }
          }
          if (input.ordinal !== undefined && (typeof input.ordinal !== "number" || !Number.isFinite(input.ordinal))) throw new BoardError("ordinal must be a number");
          const words = sectionWords(card.sections);
          if (words > work.policy.maxDescriptionWords) throw new BoardError(`${id}: description is ${words} words; the limit is ${work.policy.maxDescriptionWords}. Tighten the four sections`);
          if (!existing && who.role === "ai" && work.tombstones.some((t) => t.kind === "card" && t.id === id)) {
            throw new BoardForbidden(`${id} was removed from this board; file it again without an id if the work is still needed`);
          }
          if (!existing && who.role === "ai" && work.policy.requireDescription) {
            const missing = missingSections(card);
            if (missing.length) notes.push(`${id}: fill ${missing.map((k) => SECTION_LABELS[k]).join(", ")} before it can be started`);
          }

          if (!existing) {
            bump();
            let column = input.column !== undefined ? requireColumn(work, input.column) : card.column;
            if (column !== card.column || kindOfColumn(work, column) !== "unstarted") column = gateMove(work, who, card, column, notes, true);
            const ordinal = input.ordinal ?? nextOrdinal(work, column);
            work.cards[id] = card;
            placeCard(work, card, column, ordinal, actor, ts, false);
            if (card.priority && card.priority !== "none" && input.ordinal === undefined) { card.ordinal = bandOrdinal(work, card); settleOrdinal(work, card); }
            pushActivity(work, { actor, op: "add", id, to: column, title: card.title });
            card.changes = [{ at: ts, by: actor, field: "created", to: columnLabel(work, column), v: nextVersion }];
            card.lastBy = { created: { by: actor, v: nextVersion } };
            // Filed hidden: shown and hidden at the same version, so no agent ever saw it.
            card.shownV = nextVersion;
            if (card.hiddenFromAi) card.hiddenV = nextVersion;
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
            if (who.role === "ai") {
              const dup = likelyDuplicate(work, card, existedBefore);
              if (dup) notes.push(`${id} looks like ${dup.id} "${dup.title}". If it is the same work, op drop {id: "${id}", supersededBy: "${dup.id}"}`);
            }
          } else {
            if (who.role === "ai") {
              const was = beforeFields as Record<string, unknown>, is = cardFields(card) as Record<string, unknown>;
              const edited = Object.keys({ ...was, ...is }).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(is[k]));
              if (edited.length) aiLeavesFinished(work, who, card);
              if (edited.some((k) => !OPEN_IN_REVIEW.has(k))) aiLeavesHandedIn(work, who, card);
            }
            let targetColumn = input.column !== undefined ? requireColumn(work, input.column) : undefined;
            const working = (col: string) => kindOfColumn(work, col) === "started" && !stageOfColumn(work, col);
            if (who.role === "ai" && targetColumn !== undefined && working(targetColumn) && !working(card.column) && card.owner && !actsFor(work, actor, card.owner)) {
              throw new BoardForbidden(`${id} is owned by ${card.owner}; take an unowned ticket (NEXT UP) with op "claim", or ask for a handoff`);
            }
            const afterFields = cardFields(card);
            const fieldsChanged = JSON.stringify(afterFields) !== before;
            const keys = Object.keys({ ...beforeFields, ...afterFields }).filter((k) => JSON.stringify((beforeFields as Record<string, unknown>)?.[k]) !== JSON.stringify((afterFields as Record<string, unknown>)[k]));
            const bf = beforeFields as Record<string, any>, af = afterFields as Record<string, any>;
            for (const k of keys) {
              if (k === "sections") {
                for (const sk of SECTION_KEYS) {
                  if (bf?.sections?.[sk]?.text !== af.sections?.[sk]?.text) recordChange(card, actor, `section:${sk}`, bf?.sections?.[sk]?.text, af.sections?.[sk]?.text, nextVersion);
                }
              } else recordChange(card, actor, k, bf?.[k], af[k], nextVersion);
            }
            if (input.checks !== undefined) {
              const proved = (card.checks ?? []).filter((k) => k.evidence && (k.evidence.order ?? 0) > orderBefore);
              for (const k of proved) if (k.evidence) k.evidence.order = nextEvent(card);
              if (proved.length && card.claim && actor !== card.claim.by && actor !== BOARD_ACTOR) rebaseClaim(card, card.claim, "checks");
            }
            if (targetColumn !== undefined && targetColumn !== card.column) targetColumn = gateMove(work, who, card, targetColumn, notes, false, undefined, settled);
            const wantsMove = targetColumn !== undefined && (targetColumn !== card.column || (input.ordinal !== undefined && input.ordinal !== card.ordinal));
            if (wantsMove || fieldsChanged) {
              bump();
              if (wantsMove) placeCard(work, card, targetColumn as string, input.ordinal, actor, ts, true);
              const prioAfter = card.priority ?? "none";
              if (PRIORITY_RANK[prioAfter] > PRIORITY_RANK[prioBefore] && input.ordinal === undefined) {
                const was = card.ordinal;
                card.ordinal = bandOrdinal(work, card);
                settleOrdinal(work, card);
                notes.push(card.ordinal < was ? `${id}: priority raised to ${prioAfter}, moved to the top of its band` : `${id}: priority raised to ${prioAfter}`);
              }
              if (fieldsChanged) {
                const short = new Set(["priority", "kind", "owner", "due", "estimate", "story", "parent"]);
                const val = (x: unknown) => (x === undefined || x === null || x === "" ? "none" : String(x));
                const detail = keys.map((k) => (k === "sections" ? "description" : short.has(k)
                  ? `${k} ${val((beforeFields as Record<string, unknown>)?.[k])} → ${val((afterFields as Record<string, unknown>)[k])}`
                  : k === "title" ? `title "${show(bf?.title, 60)}" → "${show(af.title, 60)}"` : k)).join(", ");
                if (askContent(card.decision) !== decisionBefore) pushActivity(work, { actor, op: card.decision ? "decision" : "decided", id, title: card.decision?.ask ?? card.title });
                else if (card.flag !== flagBefore) pushActivity(work, { actor, op: card.flag ? "flag" : "unflag", id, title: card.flag ?? card.title });
                else pushActivity(work, { actor, op: "update", id, title: card.title, detail });
                // Nobody can work on a ticket that waits for a person, so its claim ends now with the work kept, not by running out.
                if (card.decision && askContent(card.decision) !== decisionBefore && card.claim) {
                  const holder = card.claim.by;
                  card.contributors = [...new Set([...(card.contributors ?? []), holder])];
                  lapseClaim(work, card, nextVersion, ts, `it waits for a person's decision ("${clip(card.decision.ask, 80)}")`, "decision", holder === actor);
                  notes.push(holder === actor
                    ? `${id}: your claim ended because it now waits for a person's decision; your work stays on it. Take other work: the answer reaches you as a comment, then claim ${id} again`
                    : `${id}: ${holder}'s claim ended because it now waits for a person's decision; its work stays on it, and the answer reaches ${holder} as a comment`);
                }
              }
              card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
              changed.add(id);
            }
          }
          break;
        }
        case "section": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "edit");
          aiCanTouch(work, who, card, "edit");
          aiRespectsOwner(work, who, card, "edit");
          aiLeavesSettled(work, who, card);
          if (!SECTION_KEYS.includes(op.key)) throw new BoardError(`Unknown section "${op.key}"; use ${SECTION_KEYS.join(", ")}`);
          if (typeof op.baseV === "number" && op.text !== undefined) {
            const later = changedSince(card, `section:${op.key}`, op.baseV, actor);
            if (later.length) throw new BoardForbidden(`Changed since you read it: ${op.key} on ${id} (by ${later.join(", ")}). Read ${id} again (get_board_state cards) and send your change again`);
          }
          const prevText = card.sections[op.key].text;
          if (applySectionInput(card, op.key, op.text === undefined ? {} : { text: op.text }, who, ts, work)) {
            recordChange(card, actor, `section:${op.key}`, prevText, card.sections[op.key].text, nextVersion);
            const words = sectionWords(card.sections);
            if (words > work.policy.maxDescriptionWords) throw new BoardError(`${id}: description is ${words} words; the limit is ${work.policy.maxDescriptionWords}`);
            bump();
            pushActivity(work, { actor, op: "section_edit", id, to: op.key, title: SECTION_LABELS[op.key] });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          break;
        }
        case "pick": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "queue");
          if (who.role === "ai") throw new BoardForbidden("The AI queue is fed by humans; take tickets off it by starting them");
          if (kindOfColumn(work, card.column) === "done") throw new BoardError(`${id} is already completed`);
          if (kindOfColumn(work, card.column) === "canceled") throw new BoardError(`${id} was dropped; bring it back first`);
          if (card.hiddenFromAi) throw new BoardForbidden(`${id} is hidden from the AI; show it to the AI first`);
          if (stageOfColumn(work, card.column)) throw new BoardError(`${id} is already in ${columnLabel(work, card.column)}; there is nothing for an AI to start`);
          const forAgent = cleanText(op.for, 80, "The agent id in for")?.trim() || undefined;
          if (forAgent && work.actors[forAgent]?.kind === "human") throw new BoardError(`${forAgent} is a person, not an AI agent`);
          if (!card.queued || (op.now && !card.queued.now) || (card.queued.for ?? undefined) !== forAgent) {
            bump();
            card.queued = { by: actor, at: ts, ...(op.now ? { now: true } : {}), ...(forAgent ? { for: forAgent } : {}) };
            delete card.decision;
            delete card.dropAsk;
            if (work.policy.aiNeedsApproval && !card.aiApproved && (who.role === "admin" || who.role === "editor")) card.aiApproved = { by: actor, at: ts };
            pushActivity(work, { actor, op: "pick", id, title: card.title, ...(forAgent ? { detail: `for ${forAgent}` } : {}) });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          break;
        }
        case "unpick": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "unqueue");
          if (card.queued) {
            bump();
            delete card.queued;
            if (card.waiting?.to && card.owner && !isAiActor(work, card.owner)) { const { to: _was, queued: _q, ...kept } = card.waiting; card.waiting = kept; }
            pushActivity(work, { actor, op: "unpick", id, title: card.title });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          break;
        }
        case "approve_ai":
        case "revoke_ai": {
          requireRole(["admin", "editor"], "Approving a ticket for AI work");
          const id = cleanId(op.id, "card");
          const card = getCard(id, "approve");
          const want = op.op === "approve_ai";
          if (want !== !!card.aiApproved) {
            bump();
            if (want) card.aiApproved = { by: actor, at: ts }; else { delete card.aiApproved; delete card.queued; }
            pushActivity(work, { actor, op: op.op, id, title: card.title });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          break;
        }
        case "hide_from_ai": {
          requireRole(["admin"], "Choosing what the AI can see");
          const id = cleanId(op.id, "card");
          const card = getCard(id, "hide");
          if (!!card.hiddenFromAi !== !!op.hidden) {
            bump();
            if (op.hidden) { if (card.queued) notes.push(`${id}: taken off the AI queue (hidden from the AI)`); hideFromAi(card, nextVersion); }
            else { delete card.hiddenFromAi; showAgain(card, nextVersion); }
            for (const r of Object.values(work.requests)) if (r.card === id) { if (op.hidden) r.hiddenFromAi = true; else delete r.hiddenFromAi; }
            for (const a of work.activity) if (a.id === id || a.to === id) { if (op.hidden) a.hidden = true; else delete a.hidden; }
            pushActivity(work, { actor, op: op.hidden ? "hide_from_ai" : "show_to_ai", id, title: card.title, ...(notes.some((n) => n.startsWith(`${id}: taken off the AI queue`)) ? { detail: "and took it off the AI queue" } : {}) });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
          }
          break;
        }
        case "review": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "review");
          const verdict = op.verdict;
          if (verdict !== undefined && verdict !== "pass" && verdict !== "changes") throw new BoardError(`verdict must be "pass" or "changes"`);
          const note = cleanText(op.note, 1000, "The review note")?.trim() || undefined;
          const summary = cleanText(op.summary, 600, "The review summary")?.trim() || undefined;
          if (verdict === "changes" && !note) throw new BoardError(`Say what has to change (note) when you send ${id} back`);
          if (op.confidence !== undefined && !REVIEW_CONFIDENCE.includes(op.confidence)) throw new BoardError(`confidence must be "high", "medium" or "low"`);
          const effortIn: ReviewEffort | undefined = op.effort === "skim" ? "read" : op.effort;
          if (effortIn !== undefined && !REVIEW_EFFORT.includes(effortIn)) throw new BoardError(`effort must be "glance" (quick look advised) or "read" (a human should read it)`);
          const back = workColumn(work);
          if (verdict !== "changes") {
            const why = settleBlocker(work, card, "pass");
            if (why) throw new BoardForbidden(why);
            settled.push({ id, route: "pass", basis: basisParts(card) });
          }
          if (who.kind === "ai") {
            aiCanTouch(work, who, card, "review");
            if (!verdict) throw new BoardError(`An AI review needs a verdict: "pass", or "changes" with a note saying what to fix`);
            if (implementers(card).has(actor)) throw new BoardForbidden(`${actor} worked on ${id}; a different AI has to review it${stageOfColumn(work, card.column) ? ". To change it yourself, move it back, change it and hand it in again" : ""}`);
            const stalePass = verdict === "pass" && card.aiReview?.status === "passed" && !!stageOfColumn(work, card.column) && alignmentOf(work, card).staleReview;
            if (card.aiReview?.status !== "pending" && !stalePass && !(verdict === "changes" && stageOfColumn(work, card.column))) throw new BoardForbidden(`${id} is not waiting for an AI review (it is in ${columnLabel(work, card.column)})`);
            // The person reads one plain sentence first; the technical detail stays in note.
            if (!summary) throw new BoardError(`Start your review of ${id} with summary: one plain sentence for the person who approves it (what they should know, or what has to change), without file names, ids, tool or code names; the technical detail goes in note`);
            const summaryMarks = markList(plainWords(summary, `the summary of your review of ${id}`, 40));
            if (summaryMarks.length) notes.push(markNote(id, "your review summary", summaryMarks));
            // A pass tells the human how closely to look: confidence against the ask, and reading effort.
            if (verdict === "pass" && (!op.confidence || !note)) {
              throw new BoardError(`An AI pass tells the human how closely to look. Send confidence ("high", "medium" or "low": how sure you are that the work does what ${id} asks in its Problem, Solution and Value), effort ("glance": quick look advised, or "read": a human should read it, from its size and risk) and a note (what you checked, and what a human should look at)`);
            }
            // Only a high-confidence pass can say a human need not read it; unproven checks or a screen check without a picture are for a person to read.
            const unseen = unseenChecks(card).map((k) => k.id);
            if (verdict === "pass" && effortIn === "glance" && unseen.length) throw new BoardError(`A person has to read ${id}: nothing shows ${unseen.join(", ")} (not proven, or a screen check without a picture). Send effort "read", and say in note what you checked yourself`);
            if (verdict === "pass" && effortIn === "glance" && op.confidence !== "high") {
              throw new BoardError(`A ${op.confidence}-confidence pass needs effort "read": a human cannot approve at a glance what you are not sure of`);
            }
            // Someone who did the work writing on it after the hand-in could have steered the reviewer.
            const primed = !!card.handedIn && (card.comments ?? []).some((m) => implementers(card).has(m.by) && m.at > card.handedIn!.at);
            // A session that did work on it cannot vouch for it: a helper that session started, or the same agent under another name.
            const session: ReviewSession | undefined = sharesChatWith(work, card, actor) ? "same" : opts.session ? ((card.workSessions ?? []).includes(opts.session) ? "same" : "separate") : undefined;
            const graded: { confidence?: ReviewConfidence; effort?: ReviewEffort } = verdict === "pass" ? { confidence: op.confidence!, effort: effortIn ?? (op.confidence === "high" && !unseen.length ? "glance" : "read") } : {};
            bump();
            card.aiReview = { status: verdict === "pass" ? "passed" : "changes", by: actor, at: ts, summary, ...(summaryMarks.length ? { marks: summaryMarks } : {}), ...(note ? { note } : {}), ...graded, ...(primed && verdict === "pass" ? { primed: true } : {}), ...(session ? { session } : {}) };
            card.aiReview.order = addReview(card, { by: actor, kind: "ai", verdict, summary, ...(summaryMarks.length ? { marks: summaryMarks } : {}), ...(note ? { note } : {}), at: ts, ...graded, ...(session ? { session } : {}) });
            // "changes" sends an AI's work back to it; a person's own work stays in Review for them to decide.
            if (verdict === "changes" && hasAiWork(work, card)) {
              const to = repairRecipient(work, card);
              delete card.handedIn;
              if (back && back !== card.column) placeCard(work, card, back, undefined, actor, ts, true);
              returnForPickup(work, card, to, actor, "ai_review", summary ?? note ?? "", nextVersion, ts);
            }
            pushActivity(work, { actor, op: verdict === "pass" ? "ai_review_pass" : "ai_review_changes", id, title: summary, ...(graded.confidence ? { detail: `${graded.confidence} confidence, ${graded.effort}${session === "same" ? ", same chat" : ""}` } : {}) });
          } else if (verdict === "changes") {
            bump();
            addReview(card, { by: actor, kind: "human", verdict, note, ...(summary ? { summary } : {}), at: ts });
            card.reviewedBy = actor; card.reviewedAt = ts;
            delete card.aiReview;
            const to = repairRecipient(work, card);
            delete card.handedIn;
            if (back && back !== card.column) placeCard(work, card, back, undefined, actor, ts, true);
            returnForPickup(work, card, to, actor, "human_review", note ?? "", nextVersion, ts);
            pushActivity(work, { actor, op: "review_changes", id, title: note });
          } else {
            bump();
            card.reviewedBy = actor; card.reviewedAt = ts;
            addReview(card, { by: actor, kind: "human", verdict: "pass", ...(note ? { note } : {}), ...(summary ? { summary } : {}), at: ts });
            pushActivity(work, { actor, op: "review", id, title: card.title });
          }
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "recap": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "recap");
          aiCanTouch(work, who, card, "edit");
          aiRespectsOwner(work, who, card, "edit");
          aiLeavesSettled(work, who, card);
          if (who.kind === "human") requireRole(["admin", "editor"], "Writing a recap");
          const parts = { lookedFor: "", found: "", next: "" };
          const recapMarks: string[] = [];
          for (const k of Object.keys(RECAP_PARTS) as Array<keyof typeof RECAP_PARTS>) {
            const text = cleanText(op[k], 600, `The recap part ${k}`)?.trim();
            if (!text) throw new BoardError(`A recap of ${id} has three parts, one or two plain sentences each: lookedFor (what you set out to find or fix), found (what you found or did), next (what happens next, or what is left)`);
            if (who.kind === "ai") recapMarks.push(...plainWords(text, `${RECAP_PARTS[k]} (${k})`, 60));
            parts[k] = text;
          }
          const result = op.result ?? undefined;
          if ((result !== undefined && !RECAP_RESULTS.includes(result)) || (who.kind === "ai" && !result)) throw new BoardError(RESULT_HELP);
          // One sentence pasted onto many tickets tells the person nothing about any of them.
          const twin = who.kind === "ai" ? Object.values(work.cards).find((c) => c.id !== id && !c.hiddenFromAi && c.recap && proofKey(c.recap.found) === proofKey(parts.found)) : undefined;
          if (twin) throw new BoardError(`${twin.id}'s recap already says exactly this (found). Say what ${id} itself came to; if one change did both, say what it changed for ${id}`);
          bump();
          const marks = markList(recapMarks);
          if (marks.length) notes.push(markNote(id, "your recap", marks));
          card.recap = { ...parts, ...(result ? { result } : {}), ...(marks.length ? { marks } : {}), by: actor, at: ts, order: nextEvent(card) };
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          pushActivity(work, { actor, op: "recap", id, title: parts.found });
          changed.add(id);
          break;
        }
        case "evidence": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "prove");
          const looking = op.look !== undefined && op.look !== null;
          aiCanTouch(work, who, card, looking ? "review" : "edit");
          if (!looking) { aiRespectsOwner(work, who, card, "edit"); aiLeavesSettled(work, who, card); }
          const check = (card.checks ?? []).find((c) => c.id === op.check || c.text === op.check);
          if (!check) throw new BoardError(`${id} has no check "${op.check}"; its checks are ${(card.checks ?? []).map((c) => `${c.id} "${c.text.slice(0, 40)}"`).join(", ") || "none yet (add them with upsert checks)"}`);
          const revision = revisionOf(check);
          if (op.revision !== undefined && (typeof op.revision !== "number" || !Number.isSafeInteger(op.revision) || op.revision < 1)) throw new BoardError(`revision is the check's revision number from your read of ${id} (${check.id} is at ${revision})`);
          if (op.revision !== undefined ? op.revision !== revision : revision > 1) {
            throw new BoardStale(`${id} ${check.id} is at revision ${revision} ("${clip(check.text, 120)}")${op.revision !== undefined ? `, not ${op.revision}` : ""}. Read ${id} again, check the current requirement, and send the proof with revision: ${revision}`);
          }
          const revalidating = op.revision !== undefined && tokens.has(card.id);
          const text = cleanText(op.text, LIMITS.evidence, `The evidence for ${check.id} on ${id}`)?.trim();
          const before = check.evidence?.text;
          // A screen checker opened the screen itself: what it saw, with its own new picture.
          if (looking) {
            const result = op.look!;
            if (!LOOK_RESULTS.includes(result)) throw new BoardError(`look is "matches", "differs" or "could_not"`);
            if (who.kind !== "ai" || !(work.policy.screenCheckers ?? []).includes(actor)) throw new BoardForbidden(`Only a screen checker agent sends look; a person names them under People and settings`);
            if (implementers(card).has(actor)) throw new BoardForbidden(`${actor} worked on ${id}: a screen checker looks at work it did not do`);
            if (opts.session && (card.workSessions ?? []).includes(opts.session)) throw new BoardForbidden(`This chat did the work on ${id}: a screen checker runs in its own chat (its own session), never in the one that did the work`);
            if (!stageOfColumn(work, card.column)) throw new BoardError(`${id} is not in Review: look at its screen once it is handed in`);
            if (!text) throw new BoardError(`Say in text what you opened and what the screen shows against ${check.id}`);
            const shots = op.images === undefined || op.images === null ? [] : storedImages(op.images, "A look");
            if (result !== "could_not" && !shots.length) throw new BoardError(`A look carries the picture you took of the screen (images). Without one, send look "could_not" and say why in text`);
            const since = card.handedIn?.at ?? card.movedAt;
            for (const s of shots) {
              if (s.taken && s.taken < since) throw new BoardError(`That picture was saved before ${id} was handed in: open the screen now and take a new one`);
              const own = [...(check.evidence?.images ?? []), ...(check.before ?? [])].some((i) => i.file === s.file);
              const other = own ? `${id} ${check.id}` : pictureElsewhere(work, s.file, (c, k) => c.id === card.id && k.id === check.id);
              if (other) throw new BoardError(`That picture is already on ${other}: take your own picture of the screen as it is now`);
            }
            const sameShots = shots.map((i) => i.file).join() === (check.look?.images ?? []).map((i) => i.file).join();
            if (check.look?.result === result && check.look.note === text && sameShots) break;
            bump();
            check.look = { result, note: text, by: actor, at: ts, ...(shots.length ? { images: shots.map(keptImage) } : {}) };
            pushActivity(work, { actor, op: "look", id, to: check.id, title: `${LOOK_TEXT[result]}: ${text.slice(0, 140)}` });
            // A screen that does not match sends an agent's work back, like a review asking for changes.
            if (result === "differs" && hasAiWork(work, card)) {
              const summary = `The screen does not show what was asked: "${clip(check.text, 100)}"`;
              const note = `${check.id}: ${text}`;
              card.aiReview = { status: "changes", by: actor, at: ts, summary, note };
              addReview(card, { by: actor, kind: "ai", verdict: "changes", summary, note, at: ts });
              const to = repairRecipient(work, card);
              delete card.handedIn;
              const back = workColumn(work);
              if (back && back !== card.column) placeCard(work, card, back, undefined, actor, ts, true);
              returnForPickup(work, card, to, actor, "screen", summary, nextVersion, ts);
              pushActivity(work, { actor, op: "ai_review_changes", id, title: summary });
              notes.push(`${id}: sent back to its owner, the screen does not match ${check.id}`);
            }
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
            break;
          }
          const shotsBefore = op.before === undefined || op.before === null ? undefined : storedImages(op.before, "A before picture");
          const setBefore = () => { if (!shotsBefore) return; if (shotsBefore.length) check.before = shotsBefore.map(keptImage); else delete check.before; };
          const unprovenIn = op.unproven === undefined || op.unproven === null ? undefined : cleanText(op.unproven, 500, `Why ${check.id} on ${id} could not be proven`)?.trim();
          // A picture of the screen before the work, sent on its own.
          if (shotsBefore && op.text === undefined && unprovenIn === undefined) {
            if (who.kind === "human") requireRole(["admin", "editor"], "Changing a proof");
            if (shotsBefore.some((s) => (check.evidence?.images ?? []).some((i) => i.file === s.file))) throw new BoardError(`That is the proof's own picture of ${check.id}: the before picture shows the screen before the work`);
            if (shotsBefore.map((i) => i.file).join() === (check.before ?? []).map((i) => i.file).join()) break;
            bump();
            setBefore();
            card.proofMark = nextEvent(card);
            pushActivity(work, { actor, op: "before_picture", id, to: check.id, title: check.text.slice(0, 160) });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
            break;
          }
          if (unprovenIn !== undefined) {
            if (text || op.images?.length) throw new BoardError(`Send text (what proves ${check.id}) or unproven (why you could not prove it), not both`);
            if (!unprovenIn) throw new BoardError(`Say why ${check.id} could not be proven (unproven), so the person knows what is left to check`);
            if (unprovenIn === check.unproven?.reason && !check.evidence && proofOrder(check) >= checkRequirement(card, check) && !revalidating) break;
            if (who.kind === "human") requireRole(["admin", "editor"], "Changing a proof");
            bump();
            check.unproven = { reason: unprovenIn, by: actor, at: ts, order: nextEvent(card), revision };
            delete check.evidence; delete check.rejected; delete check.look;
            setBefore();
            recordChange(card, actor, `checks:${check.id}`, `${check.id} evidence: ${before ?? "none"}`, `${check.id} not proven: ${unprovenIn}`, nextVersion, ts);
            pushActivity(work, { actor, op: "unproven", id, to: check.id, title: unprovenIn.slice(0, 160) });
            card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
            changed.add(id);
            break;
          }
          if (op.text === undefined) throw new BoardError(`Send text (what proves ${check.id}), unproven (why you could not prove it), or text: null to clear its proof`);
          let images: ProofImage[] | undefined;
          if (op.images !== undefined && op.images !== null) {
            images = storedImages(op.images, "A proof");
            if (!text && images.length) throw new BoardError(`A picture goes with a proof: say in text what it shows and how it was made`);
          }
          // A proof's picture is new: not the before picture, not another ticket's picture.
          const firstShots = shotsBefore ?? check.before ?? [];
          if ((images ?? []).some((s) => firstShots.some((i) => i.file === s.file))) throw new BoardError(`The before and after pictures of ${check.id} are the same file: take the after picture once the work is done`);
          if (who.kind === "ai") for (const s of images ?? []) {
            const other = pictureElsewhere(work, s.file, (c) => c.id === card.id);
            if (other) throw new BoardError(`That picture is already on ${other}: attach a picture of what ${check.id} itself shows`);
          }
          // A picture is asked for, not required: the agent may have no tool to take one.
          if (who.kind === "ai" && text && check.picture && !images?.length) notes.push(`${id} ${check.id} is about the screen: attach a screenshot (images) if you can take one. If you did not see it (on screen, or in a test that reads the page), mark it unproven instead`);
          const sameImages = (images ?? []).map((i) => i.file).join() === (check.evidence?.images ?? []).map((i) => i.file).join();
          // The same proof sent again after a decision-governed change renews it.
          if ((text ?? "") === (before ?? "") && (images === undefined || sameImages) && !(!text && check.unproven) && shotsBefore === undefined && !(text && (proofOrder(check) < checkRequirement(card, check) || revalidating))) break;
          if (who.kind === "ai" && text) { const why = proofRefusal(card, check, text, card.checks ?? []); if (why) throw new BoardError(why); }
          if (who.kind === "human") requireRole(["admin", "editor"], "Changing a proof");
          // A person who clears an agent's proof says why, so the agent knows which check to prove again.
          const rejecting = who.kind === "human" && !text && !!check.evidence && isAiActor(work, check.evidence.by);
          const reason = rejecting ? cleanText(op.reason, 500, "The reason")?.trim() : undefined;
          if (rejecting && !reason) throw new BoardError(`Say why the proof for ${check.id} does not convince you (reason), so the agent knows what to prove`);
          bump();
          if (text) {
            const keep = images === undefined && text === before ? check.evidence?.images : images?.map(keptImage);
            check.evidence = { text, by: actor, at: ts, order: nextEvent(card), revision, ...(keep?.length ? { images: keep } : {}) };
            delete check.rejected; delete check.unproven;
          }
          else { if (reason) check.rejected = { by: actor, at: ts, reason, was: before ?? "" }; delete check.evidence; delete check.unproven; }
          if (text !== before || images !== undefined) delete check.look;
          setBefore();
          recordChange(card, actor, `checks:${check.id}`, `${check.id} evidence: ${before ?? "none"}`, `${check.id} evidence: ${text ?? "none"}`, nextVersion, ts);
          pushActivity(work, { actor, op: reason ? "evidence_rejected" : "evidence", id, to: check.id, title: reason ?? check.text.slice(0, 160) });
          // Rejecting a proof on handed-in work sends it back for that check, with the reason as the note.
          if (reason && stageOfColumn(work, card.column) && hasAiWork(work, card)) {
            const note = `${check.id} "${check.text.slice(0, 120)}": ${reason}`;
            addReview(card, { by: actor, kind: "human", verdict: "changes", note, at: ts });
            card.reviewedBy = actor; card.reviewedAt = ts;
            delete card.aiReview;
            const to = repairRecipient(work, card);
            delete card.handedIn;
            const back = workColumn(work);
            if (back && back !== card.column) placeCard(work, card, back, undefined, actor, ts, true);
            returnForPickup(work, card, to, actor, "proof", note, nextVersion, ts);
            pushActivity(work, { actor, op: "review_changes", id, title: note });
          }
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "decide": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "record a decision on");
          if (who.kind !== "ai") requireRole(["admin", "editor"], "Recording a decision");
          const why = op.why === undefined || op.why === null ? undefined : cleanText(op.why, 1000, "The reason")?.trim() || undefined;
          const entry = (to: DecisionEvent["to"], reason?: string): DecisionEvent => ({ to, by: actor, kind, at: ts, v: nextVersion, ...(reason ? { why: reason } : {}) });
          const note = (rec: DecisionRecord, detail: string) =>
            pushActivity(work, { actor, op: "decide", id, to: rec.id, detail, ...(hiddenScope(work, rec) ? { hidden: true } : {}) });
          const touch = (c: BoardCard) => { c.updatedAt = ts; c.updatedBy = actor; c.v = nextVersion; changed.add(c.id); };
          // A governing record supersedes what it replaces and asks each scoped part to be aligned.
          const activate = (rec: DecisionRecord) => {
            rec.status = "governing";
            for (const pid of rec.replaces ?? []) {
              const prev = work.decisions![pid];
              prev.status = "superseded"; prev.replacedBy = rec.id;
              prev.log.push(entry("superseded"));
            }
            for (const s of rec.scope) {
              const { card: cid, part } = splitScope(work, s);
              const c = ownValue(work.cards, cid);
              if (!c) continue;
              const parts = rec.info ? [...new Set((c.align ?? []).filter((i) => !i.done && rec.replaces?.includes(i.d)
                && (part === WHOLE || i.part === WHOLE || i.part === part)).map((i) => part === WHOLE ? i.part : part))] : [part];
              if (!parts.length) continue;
              c.align = [...(c.align ?? []), ...parts.map((p) => ({ d: rec.id, part: p, order: nextEvent(c) }))];
              touch(c);
            }
          };
          const act = op.act;
          if (act !== undefined && act !== "confirm" && act !== "reject" && act !== "withdraw" && act !== "answer") throw new BoardError(`act is "confirm", "reject", "withdraw" or "answer"`);
          if (act && act !== "answer") {
            const rec = getDecision(op.decision);
            if (!(card.decisions ?? []).includes(rec.id)) throw new BoardError(`${rec.id} is not a decision on ${id}`);
            if (act !== "withdraw" && who.kind !== "human") throw new BoardForbidden(`Only a person ${act === "confirm" ? "accepts" : "rejects"} a decision; an agent records its own with op decide {id, text}`);
            if (act === "confirm") {
              if (rec.status === "pending") {
                const gone = (rec.replaces ?? []).find((p) => work.decisions?.[p]?.status !== "governing");
                if (gone) throw new BoardError(`${rec.id} replaces ${gone}, which no longer governs: reject ${rec.id} and record the choice again`);
                bump();
                rec.source = "human";
                rec.log.push(entry("confirmed", why), entry("governing"));
                activate(rec);
              } else if (rec.status === "governing") {
                if (rec.source === "human") break;
                bump();
                rec.source = "human";
                rec.log.push(entry("confirmed", why));
              } else throw new BoardError(`${rec.id} is ${rec.status}; only a pending or governing decision can be confirmed`);
              note(rec, "confirmed");
            } else {
              if (rec.status !== "pending") throw new BoardError(`${rec.id} is ${rec.status}; only a pending decision can be ${act === "reject" ? "rejected" : "withdrawn"}`);
              if (act === "withdraw" && (who.kind !== "ai" || rec.by !== actor)) {
                if (who.kind === "ai") throw new BoardForbidden(`${rec.id} was recorded by ${rec.by}; only its recorder withdraws it, and a person rejects it`);
                throw new BoardError(`A person rejects a pending decision (act "reject"); withdraw is for the agent that recorded it`);
              }
              bump();
              rec.status = act === "reject" ? "rejected" : "withdrawn";
              rec.log.push(entry(rec.status, why));
              note(rec, rec.status);
            }
            for (const s of rec.scope) { const c = ownValue(work.cards, splitScope(work, s).card); if (c) touch(c); }
            touch(card);
            break;
          }
          let answers: DecisionRecord["answers"];
          let chosen: AskOption | undefined;
          let proposal: string[] | undefined;
          if (act !== "answer" && ((op.asked !== undefined && op.asked !== null) || (op.choice !== undefined && op.choice !== null))) throw new BoardError(`asked and choice belong to act "answer"`);
          if (act === "answer") {
            if (who.kind !== "human") throw new BoardForbidden("Only a person answers a ticket's question; record your own choice with op decide {id, text}");
            const q = card.decision;
            if (!q) throw new BoardError(`${id} asks no question: there is nothing to answer (it may already have been answered). Record a choice with op decide {id, text}`);
            if (op.asked !== undefined && op.asked !== null) {
              if (op.asked !== (q.ref ?? q.at)) throw new BoardError(`The question on ${id} changed, or was answered, after you opened it. Nothing was saved: read the current question and answer that one`);
            } else if (q.ref) throw new BoardError(`${id} asks a structured question: send asked with its ref (${q.ref}) so the answer goes to the question you saw. Nothing was saved`);
            if (op.choice !== undefined && op.choice !== null) {
              if (!q.options) throw new BoardError(`The question on ${id} offers no choices: answer in text`);
              chosen = typeof op.choice === "string" ? q.options.find((o) => o.id === op.choice) : undefined;
              if (!chosen) throw new BoardError(`"${clip(String(op.choice), 40)}" is not one of the choices on ${id} (${q.options.map((o) => o.id).join(", ")}). Nothing was saved`);
            }
            if (q.options && !chosen && !(typeof op.text === "string" && op.text.trim())) throw new BoardError(`Pick one of the choices on ${id} (${q.options.map((o) => o.id).join(", ")}), or say your answer in text`);
            // A proposed replacement applies only to the choice it names (or the written answer), only with consent, and its targets come from the stored question.
            const conflicting = !!q.replacement && (q.options ? chosen?.id === q.replacement.choice : true);
            if (op.acceptReplacement !== undefined && op.acceptReplacement !== null && typeof op.acceptReplacement !== "boolean") throw new BoardError("acceptReplacement is true or false");
            if (op.acceptReplacement === true && !conflicting) throw new BoardError(`${id}: there is no replacement to accept for this answer. Nothing was saved`);
            if (q.replacement) {
              if (op.replaces !== undefined && op.replaces !== null) throw new BoardError(`${id}: the question proposes the replacement; replaces cannot be sent with the answer. Nothing was saved`);
              if (conflicting) {
                if (op.scope !== undefined && op.scope !== null) throw new BoardError(`${id}: the scope of a proposed replacement is derived from the decisions it replaces; scope cannot be sent. Nothing was saved`);
                if (op.drop !== undefined && op.drop !== null) throw new BoardError(`${id}: a proposed replacement keeps the whole scope of what it replaces; drop cannot be sent. Nothing was saved`);
                if (op.acceptReplacement !== true) throw new BoardError(`${id}: this choice replaces ${q.replacement.replaces.join(", ")}. Agree to the replacement to save it, or pick another choice. Nothing was saved`);
                const stale = q.replacement.replaces.filter((d) => work.decisions?.[d]?.status !== "governing");
                if (stale.length) throw new BoardError(`${stale.join(", ")} changed after the question was asked, so the proposed replacement no longer applies. Nothing was saved: ask ${q.by} to revise the proposal`);
                proposal = q.replacement.replaces;
              }
            }
            const videoUrl = noteVideoLink(op.videoUrl);
            if (op.videoUrl !== undefined && !videoUrl) throw new BoardError("Enter a valid HTTP or HTTPS video link without credentials");
            answers = {
              card: id, ask: q.ask, by: q.by, ...(q.ref ? { ref: q.ref } : {}), ...(videoUrl ? { videoUrl } : {}),
              ...(chosen ? { choice: { id: chosen.id, label: chosen.label, ...(chosen.detail ? { detail: chosen.detail } : {}), ...(chosen.video ? { video: chosen.video } : {}) } } : {}),
            };
          }
          const typed = cleanText(op.text, 6000, "The decision text")?.trim();
          const text = chosen ? [`Chose "${chosen.label}"${chosen.detail ? ` (${chosen.detail})` : ""}.`, typed].filter(Boolean).join(" ") : typed;
          if (!text) throw new BoardError(`Say the choice in text: one or two plain sentences of what was decided for ${id}`);
          if (op.replaces !== undefined && op.replaces !== null && (!Array.isArray(op.replaces) || op.replaces.length > 20)) throw new BoardError("replaces is the list of decision ids this choice replaces");
          const prevs = (proposal ?? op.replaces ?? []).map((d) => getDecision(d));
          for (const p of prevs) if (p.status !== "governing") throw new BoardError(`${p.id} is ${p.status}${p.replacedBy ? ` (replaced by ${p.replacedBy})` : ""}: only a governing decision can be replaced`);
          const scopeEntry = (raw: unknown, what: string): string => {
            let s = typeof raw === "string" ? raw.trim() : "";
            if (!s) throw new BoardError(`${what} names a ticket, or a ticket part as "T-3:solution"`);
            if (!ownValue(work.cards, s) && isPartName(s)) s = s === WHOLE ? id : `${id}:${s}`;
            const { card: cid, part } = splitScope(work, s);
            const c = ownValue(work.cards, cid);
            if (!c || (kind === "ai" && c.hiddenFromAi)) throw new BoardError(`No card "${clip(cid, 40)}" for ${what}`);
            if (!isPartName(part)) throw new BoardError(`"${clip(part, 40)}" is not a part of a ticket: name title, problem, solution, alternatives, value or a check id`);
            if (/^K\d+$/.test(part) && !(c.checks ?? []).some((k) => k.id === part)) throw new BoardError(`${cid} has no check ${part}`);
            return part === WHOLE ? cid : `${cid}:${part}`;
          };
          let scope: string[];
          if (op.scope !== undefined && op.scope !== null) {
            if (!Array.isArray(op.scope) || !op.scope.length || op.scope.length > 50) throw new BoardError("scope is the list of tickets or ticket parts the choice applies to");
            scope = [...new Set(op.scope.map((x) => scopeEntry(x, "scope")))];
          } else if (prevs.length) {
            scope = [...new Set(prevs.flatMap((p) => p.scope).filter((s) => ownValue(work.cards, splitScope(work, s).card)))];
          } else scope = [id];
          if (!scope.some((s) => splitScope(work, s).card === id)) throw new BoardError(`The scope of a decision recorded on ${id} includes ${id}`);
          if (op.drop !== undefined && op.drop !== null && (!Array.isArray(op.drop) || op.drop.length > 50)) throw new BoardError("drop is the list of {part, why} the replaced decisions covered and this one does not");
          const covered = (e: string) => scope.includes(e) || scope.includes(splitScope(work, e).card);
          const uncovered = new Set(prevs.flatMap((p) => p.scope).filter((e) => ownValue(work.cards, splitScope(work, e).card) && !covered(e)));
          const dropped: Array<{ part: string; why: string }> = [];
          for (const d of op.drop ?? []) {
            const raw = typeof d?.part === "string" ? d.part.trim() : "";
            const { card: cid, part } = splitScope(work, raw);
            const e = part === WHOLE ? cid : `${cid}:${part}`;
            if (!uncovered.has(e)) throw new BoardError(`drop names "${clip(raw, 60)}", which the replaced decisions cover and this one does not: list only those`);
            const reason = cleanText(d.why, 500, "Why the part no longer follows the decision")?.trim();
            if (!reason) throw new BoardError(`Say why ${e} no longer follows the decision (why)`);
            dropped.push({ part: e, why: reason });
            uncovered.delete(e);
          }
          if (uncovered.size) throw new BoardError(`The replaced decision also covers ${[...uncovered].join(", ")}: keep it in scope, or list it in drop with why it no longer applies`);
          const maker = op.maker === undefined || op.maker === null ? undefined : cleanText(op.maker, 80, "The person who made the choice")?.trim() || undefined;
          const given = op.images === undefined || op.images === null ? [] : storedImages(op.images, "A decision");
          const images = [...(chosen?.image ? [chosen.image] : []), ...given].filter((i, n, all) => all.findIndex((x) => x.file === i.file) === n);
          // An agent's own choice governs only within work it may already change; anything else waits for a person.
          let status: DecisionStatus = "governing";
          if (kind === "ai") {
            const mayChange = (c: BoardCard): boolean => {
              const k = kindOfColumn(work, c.column);
              if (k === "done" || k === "canceled" || stageOfColumn(work, c.column)) return false;
              if (work.policy.aiNeedsApproval && !c.aiApproved) return false;
              try { aiFence(work, c, who); } catch { return false; }
              if (c.claim) return c.claim.by === actor;
              return !c.workers.some((x) => x !== actor) && !aiStartRefusal(work, c, actor, false, false);
            };
            const cards = [...new Set(scope.map((s) => splitScope(work, s).card))].map((cid) => work.cards[cid]);
            if (maker || prevs.some((p) => p.source === "human") || !cards.every(mayChange)) status = "pending";
          }
          const source: DecisionSource = kind === "human" ? "human" : maker ? "reported" : "ai";
          // Ids only grow: past the counter and past every record the ledger holds.
          const seq = Object.keys(work.decisions ?? {}).reduce((m, k) => Math.max(m, /^D\d{1,9}$/.test(k) ? Number(k.slice(1)) : 0), Number.isSafeInteger(work.decisionSeq) ? work.decisionSeq! : 0) + 1;
          const did = `D${seq}`;
          bump();
          work.decisionSeq = seq;
          const rec: DecisionRecord = {
            id: did, text, scope, ...(prevs.length ? { replaces: prevs.map((p) => p.id) } : {}), source, ...(maker ? { maker } : {}),
            by: actor, kind, at: ts, v: nextVersion, status: "pending", ...(op.info === true ? { info: true } : {}), ...(answers ? { answers } : {}),
            ...(dropped.length ? { dropped } : {}), ...(images.length ? { images: images.map(keptImage) } : {}), log: [entry(status)],
          };
          work.decisions = { ...(work.decisions ?? {}), [did]: rec };
          for (const cid of new Set(scope.map((s) => splitScope(work, s).card))) {
            const c = work.cards[cid];
            c.decisions = [...(c.decisions ?? []), did];
            touch(c);
          }
          if (status === "governing") activate(rec);
          if (answers) {
            const asker = answers.by;
            recordChange(card, actor, "decision", answers.ask, undefined, nextVersion, ts);
            delete card.decision;
            delete card.dropAsk;
            if ((card.comments?.length ?? 0) < MAX_COMMENTS) {
              const cid = `C${(card.comments?.length ? Number(card.comments[card.comments.length - 1].id.slice(1)) : 0) + 1}`;
              card.comments = [...(card.comments ?? []), { id: cid, by: actor, kind, text: `@${asker} ${text}`, at: ts, v: nextVersion, decision: did }];
            } else notes.push(`${id} has ${MAX_COMMENTS} comments, so the answer reaches ${asker} as decision ${did}, not as a comment`);
            pushActivity(work, { actor, op: "decided", id, to: did, title: card.title, ...(hiddenScope(work, rec) ? { hidden: true } : {}) });
          } else note(rec, status);
          touch(card);
          break;
        }
        case "reconcile": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "reconcile");
          const did = typeof op.decision === "string" ? op.decision.trim() : "";
          const rec = ownValue(work.decisions, did);
          if (!rec || !(card.decisions ?? []).includes(rec.id)) throw new BoardError(`${id} has no decision "${clip(did, 20)}" to reconcile`);
          if (kind === "ai" && hiddenScope(work, rec)) throw new BoardForbidden(`${rec.id} covers work you cannot see; a person reconciles it`);
          if (rec.status !== "governing") throw new BoardError(`${rec.id} is ${rec.status}: reconcile ${id} with its current decision${rec.replacedBy ? ` (${rec.replacedBy})` : ""}`);
          if (who.kind === "ai") {
            aiCanTouch(work, who, card, "reconcile");
            const k = kindOfColumn(work, card.column);
            if (k === "done" || k === "canceled" || stageOfColumn(work, card.column)) throw new BoardForbidden(`${id} is in ${columnLabel(work, card.column)}; a person reconciles settled work`);
            if (card.claim ? card.claim.by !== actor : (card.workers.some((x) => x !== actor) || !!aiStartRefusal(work, card, actor, false, false))) throw new BoardForbidden(`${id}: its holder, a person, or an agent already authorized on the unclaimed work reconciles it`);
          } else requireRole(["admin", "editor"], "Reconciling a decision");
          if (!Array.isArray(op.parts) || !op.parts.length || op.parts.length > 50) throw new BoardError(`parts lists each part of ${id} that ${rec.id} covers: [{part}] once it is updated, or [{part, unchanged: "why"}] to keep it`);
          const done: string[] = [];
          for (const p of op.parts) {
            const raw = typeof p?.part === "string" ? p.part.trim() : "";
            const part = raw === id || raw === WHOLE ? WHOLE : raw.startsWith(`${id}:`) ? raw.slice(id.length + 1) : raw;
            const item = (card.align ?? []).find((i) => i.d === rec.id && i.part === part);
            if (!item) {
              const parts = (card.align ?? []).filter((i) => i.d === rec.id).map((i) => (i.part === WHOLE ? id : i.part));
              throw new BoardError(`${rec.id} asks nothing of "${clip(raw, 40)}" on ${id}; its parts here are ${parts.join(", ") || "none"}`);
            }
            const unchanged = p.unchanged === undefined || p.unchanged === null ? undefined : cleanText(p.unchanged, 500, "Why the part stays as it is")?.trim();
            if (p.unchanged !== undefined && p.unchanged !== null && !unchanged) throw new BoardError(`Say why ${part === WHOLE ? id : part} stays as it is (unchanged)`);
            const edited = part === WHOLE ? Object.values(card.partOrder ?? {}).some((o) => o > item.order) : (card.partOrder?.[part] ?? 0) > item.order;
            if (unchanged && edited) throw new BoardError(`${part === WHOLE ? id : `${id} ${part}`} was changed after ${rec.id}: reconcile it as updated, without unchanged`);
            if (!unchanged && !edited) throw new BoardError(`${part === WHOLE ? id : `${id} ${part}`} has not changed after ${rec.id}: update it first, or keep it with {part, unchanged: "why"}`);
            item.done = { by: actor, at: ts, order: nextEvent(card), ...(unchanged ? { unchanged } : {}) };
            done.push(part);
          }
          bump();
          pushActivity(work, { actor, op: "reconcile", id, to: rec.id, detail: done.join(","), ...(hiddenScope(work, rec) ? { hidden: true } : {}) });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "hold": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "hold");
          if (who.kind !== "human") throw new BoardForbidden("Only a person holds a ticket for a human review");
          requireRole(["admin", "editor"], "Holding a ticket for a human review");
          if (!!card.holdForHuman === !!op.hold) break;
          bump();
          if (op.hold) card.holdForHuman = { by: actor, at: ts }; else delete card.holdForHuman;
          pushActivity(work, { actor, op: op.hold ? "hold" : "unhold", id, title: card.title });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "claim": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "claim");
          aiCanTouch(work, who, card, "claim");
          const hours = checkHours(work, op.hours);
          if (card.claim && card.claim.by === actor) {
            if (reclaims.has(op)) break;
            notes.push(`${id}: you already hold it; your claim ends ${utcTime(new Date(claimEndsAt(work, card.claim)).toISOString())}. Use op "extend" (hours, note) for more time`);
            break;
          }
          const k = kindOfColumn(work, card.column);
          // An agent is refused by the same rule that decides what its digest offers it.
          const no = who.role === "ai" ? claimRefusal(work, card, actor) : null;
          if (no && reclaims.has(op)) throw new BoardForbidden(`Your claim on ${id} had ended and the board could not claim it for you again: ${no.message}`);
          if (no) {
            if (no.invalid) throw new BoardError(no.message);
            const held = Object.values(work.cards).find((o) => !o.hiddenFromAi && o.id !== id && o.claim?.by === actor && claimEndsAt(work, o.claim) > Date.now());
            throw new BoardForbidden(held && no.message.startsWith(`${actor} already holds ${held.id}`)
              ? `${no.message}. To switch, release ${held.id} and claim ${id} in one write: ops [{"op":"release","id":"${held.id}"},{"op":"claim","id":"${id}"}]`
              : no.message);
          }
          if (reclaims.has(op)) {
            const ended = card.expired?.find((x) => x.by === actor && !x.cleared);
            notes.push(ended
              ? `${id}: your claim on ${id} had ended (${ended.reason}); the board claimed it for you again${ended.kept ? "" : ". What you changed under the ended claim was rolled back: read the ticket again before you go on"}`
              : `${id}: it was waiting for you; the board claimed it for you again`);
          }
          if (k === "done" || k === "canceled") throw new BoardError(`${id} is already ${k === "done" ? "completed" : "canceled"}`);
          if (stageOfColumn(work, card.column)) throw new BoardForbidden(`${id} is in ${columnLabel(work, card.column)}; review it (op "review") instead of claiming it`);
          if (card.claim && card.claim.by !== actor) throw new BoardForbidden(`${id} is already being worked on by ${card.claim.by}; take another ticket from your queue or NEXT UP`);
          if (card.queued?.for && !actsFor(work, actor, card.queued.for)) throw new BoardForbidden(`${id} is queued for ${card.queued.for}; take another ticket from your queue or NEXT UP`);
          const humanOwner = !!card.owner && !actsFor(work, actor, card.owner) && !isAiActor(work, card.owner);
          if (card.owner && !actsFor(work, actor, card.owner) && !(humanOwner && card.queued) && !waitRight(work, card, actor) && !card.collaborators?.includes(actor)) {
            throw new BoardForbidden(humanOwner
              ? `${id} belongs to ${card.owner}, who has not asked an AI to do it; they can queue it for you ("AI, do this now")`
              : aiOwnedText(work, id, card.owner));
          }
          const busy = card.workers.filter((w) => w !== actor && isAiActor(work, w));
          if (k === "started" && busy.length) throw new BoardForbidden(`${id} is already being worked on by ${busy.join(", ")}`);
          const blockers = (card.blockedBy ?? []).filter((b) => work.cards[b] && kindOfColumn(work, work.cards[b].column) !== "done");
          if (blockers.length) throw new BoardForbidden(`${id} is blocked by ${blockerText(work, blockers, who.role === "ai")}; those have to be done first${who.role === "ai" && blockers.some((b) => work.cards[b].hiddenFromAi) ? " (a human finishes or unblocks the hidden one)" : ""}`);
          const target = k === "started" ? card.column : workColumn(work);
          if (!target) throw new BoardError("This board has no started column to work in");
          const column = target !== card.column ? gateMove(work, who, card, target, notes) : target;
          const prior = card.waiting;
          bump();
          if (who.role === "ai") {
            if (card.claim?.by === actor && card.claim.v === -1) {
              if (hours !== undefined) { card.claim.deadline = new Date(Date.parse(card.claim.at) + hours * HOUR_MS).toISOString(); card.claim.declared = true; }
            } else startClaim(work, card, actor, hours, ts);
          }
          if (!card.owner) card.owner = ownerFor(work, actor);
          if (!card.workers.includes(actor)) card.workers.push(actor);
          addContributor(card, actor);
          delete card.queued;
          delete card.waiting;
          if (prior?.from && prior.from !== actor) notes.push(`${id}: you continue ${prior.from}'s work: read its progress and comments on the ticket and keep its approach; if you change it, say why in a comment first${prior.note ? ` (its last note: "${prior.note}")` : ""}`);
          else if (prior?.kind === "returned") notes.push(`${id}: ${prior.by} sent it back${prior.reason ? `: "${clip(prior.reason, 200)}"` : ""}. Read its review on the ticket, fix what it asks, prove it again and hand it in with a new recap`);
          if (card.resume) {
            if (card.resume.from === actor) delete card.resume;
            else notes.push(`${id}: you continue ${card.resume.from}'s work: read its progress and comments on the ticket and keep its approach; if you change it, say why in a comment first${card.resume.note ? ` (its last note: "${card.resume.note}")` : ""}`);
          }
          if (column !== card.column) placeCard(work, card, column, undefined, actor, ts, false);
          const screens = (card.checks ?? []).filter((k) => k.picture && !k.evidence && !k.before?.length).map((k) => k.id);
          if (who.role === "ai" && screens.length) notes.push(`${id}: ${screens.join(", ")} ${screens.length === 1 ? "is" : "are"} about the screen. Before you change anything, take a picture of it if you can (op evidence {id, check, before}), so the person sees before and after`);
          pushActivity(work, { actor, op: "claim", id, to: column, title: card.title });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "progress": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "update");
          aiCanTouch(work, who, card, "update");
          aiRespectsOwner(work, who, card, "post progress on");
          aiLeavesSettled(work, who, card);
          const note = cleanText(op.note, LIMITS.progress, `The progress note (one line on the card; put more in a comment) for ${id}`)?.trim();
          if (!note && !card.progress) break;
          bump();
          const fresh = note && card.progress?.note !== note;
          if (note) card.progress = { note, by: actor, at: ts }; else delete card.progress;
          if (note && isWorkColumn(work, card.column)) {
            if (who.role === "ai" && !card.claim && card.waiting) throw new BoardForbidden(`${id} is waiting for pickup (${card.waiting.kind === "returned" ? `${card.waiting.by} sent it back` : "its claim ended"}): claim it (op claim) before posting progress`);
            if (who.role === "ai" && !card.claim) {
              const why = claimRefusal(work, card, actor);
              if (why) throw new BoardForbidden(why.message);
              startClaim(work, card, actor, undefined, ts);
            }
            if (!card.workers.includes(actor)) card.workers.push(actor);
          }
          if (note && who.role === "ai") {
            addContributor(card, actor);
            if (!card.owner && kindOfColumn(work, card.column) === "started" && !stageOfColumn(work, card.column)) card.owner = ownerFor(work, actor);
          }
          if (card.progress && note) { card.progress.order = nextEvent(card); card.progress.v = nextVersion; card.progress.attempt = card.claim?.attempt ?? card.attempts ?? 0; }
          if (note && who.kind === "human" && card.waiting && card.owner === actor) delete card.waiting;
          if (fresh) pushActivity(work, { actor, op: "progress", id, title: note });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "comment": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "comment on");
          if (who.role === "ai" && card.hiddenFromAi) throw new BoardError(`No card "${id}" to comment on`);
          const text = cleanText(op.text, 4000, `The comment on ${id}`)?.trim();
          if (!text) throw new BoardError("comment needs text");
          if ((card.comments?.length ?? 0) >= MAX_COMMENTS) throw new BoardError(`${id} has ${MAX_COMMENTS} comments. Nothing was removed; continue the discussion on a follow-up ticket`);
          bump();
          const cid = `C${(card.comments?.length ? Number(card.comments[card.comments.length - 1].id.slice(1)) : 0) + 1}`;
          card.comments = [...(card.comments ?? []), { id: cid, by: actor, kind, text, at: ts, v: nextVersion }];
          const mentions = mentionsIn(text);
          pushActivity(work, { actor, op: "comment", id, title: text.slice(0, 160), ...(mentions.length ? { detail: mentions.join(",") } : {}) });
          card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "handoff": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "hand over");
          aiCanTouch(work, who, card, "hand over");
          aiLeavesFinished(work, who, card);
          const to = actorNamed(work.actors, cleanActor(op.to));
          if (!to) throw new BoardError("handoff needs 'to': the actor id taking the ticket over");
          if (who.role === "ai" && !actsFor(work, actor, card.owner) && !card.workers.includes(actor) && card.claim?.by !== actor && !waitsFor(work, card, actor)) {
            throw new BoardForbidden(card.owner ? `Only ${card.owner} (or a human) can hand ${id} over` : `${id} is not yours to hand over: take it with op "claim" first, or ask a human to assign it`);
          }
          if (who.role === "ai" && card.claim && card.claim.by !== actor) throw new BoardForbidden(`${id} is being worked on by ${card.claim.by}; only they or a human can hand over its active work`);
          if (who.role === "ai" && card.owner !== actor && (card.collaborators?.includes(actor) || (card.delegation?.collaborator && card.delegation.to === actor))
            && to !== card.owner && !card.collaborators?.includes(to) && work.actors[to]?.kind !== "human" && !work.people?.[to]) throw new BoardForbidden(`${id}: only its owner or a human can authorise a new collaborator; hand it to the owner or an existing collaborator`);
          const collaborativeHandoff = !!card.owner && (!!card.collaborators?.includes(actor) || !!card.collaborators?.includes(to) || (!!card.delegation?.collaborator && card.delegation.to === actor));
          const keepOwner = collaborativeHandoff || (who.role === "ai" && !!card.owner && card.owner !== actor && !isAiActor(work, card.owner));
          if (to === (keepOwner ? actor : card.owner)) break;
          if (isWorkColumn(work, card.column) && work.actors[to]?.kind !== "human" && !work.people?.[to]) {
            const why = aiStartRefusal(work, { ...card, owner: to, claim: undefined, queued: undefined }, to, true);
            if (why) throw new BoardForbidden(why);
          }
          bump();
          const from = keepOwner ? (card.claim?.by ?? card.waiting?.to ?? actor) : card.owner;
          if (!keepOwner) { card.owner = to; recordChange(card, actor, "owner", from, to, nextVersion, ts); }
          if (collaborativeHandoff && card.claim) {
            const prior = card.claim;
            card.waiting = { kind: "ended", by: actor, at: ts, reason: "Handed over; waiting for pickup", to, from: prior.by, attempt: prior.attempt, v: nextVersion, ...(prior.from.queued ? { queued: prior.from.queued } : {}), ...(card.progress ? { note: card.progress.note } : {}) };
            card.workers = card.workers.filter((w) => w !== prior.by);
            delete card.claim;
          }
          card.workers = card.workers.filter((w) => w !== actor && w !== from);
          const waitingHandoff = !!card.waiting && !card.claim;
          if (!waitingHandoff && kindOfColumn(work, card.column) === "started" && !stageOfColumn(work, card.column) && !card.workers.includes(to)) card.workers.push(to);
          if (waitingHandoff) {
            // Only the assignment moves: nothing starts, and no claim is made.
            const toAgent = work.actors[to]?.kind !== "human" && !work.people?.[to];
            const queued = card.waiting!.queued ? { ...card.waiting!.queued, ...(card.waiting!.queued.for ? { for: to } : {}) } : undefined;
            const { to: _was, queued: _q, ...kept } = card.waiting!;
            card.waiting = { ...kept, ...(kept.kind === "ended" ? { from: kept.from ?? _was } : {}), ...(toAgent ? { to, ...(queued ? { queued } : {}) } : {}) };
            if (toAgent) card.delegation = { to, at: ts, ...(queued ? { queued } : {}) }; else delete card.delegation;
          }
          if (card.claim) {
            // Someone who has not written on the board yet is taken to be an agent (people join through the page).
            if (work.actors[to]?.kind !== "human" && isWorkColumn(work, card.column)) {
              // The new holder declared nothing yet: the silence rule applies until it extends.
              const { declared: _declared, ...rest } = card.claim;
              card.claim = { ...rest, by: to, heartbeat: ts, deadline: new Date(Date.parse(card.claim.at) + work.policy.claimMaxHours * HOUR_MS).toISOString() };
            } else delete card.claim;
          }
          const note = cleanText(op.note, 1000, "The handoff note")?.trim();
          if (note) card.comments = [...(card.comments ?? []), { id: `C${(card.comments?.length ? Number(card.comments[card.comments.length - 1].id.slice(1)) : 0) + 1}`, by: actor, kind, text: `Handed over to @${to}: ${note}`, at: ts, v: nextVersion }];
          pushActivity(work, { actor, op: "handoff", id, from: from ?? "", to, title: note ?? card.title });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "release": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "release");
          if (!card.claim) throw new BoardError(`${id} has no claim to release`);
          const holder = card.claim.by;
          if (who.role === "ai") {
            if (holder !== actor) throw new BoardForbidden(`${id} is claimed by ${holder}; only they or a human release it`);
          } else requireRole(["admin", "editor"], "Releasing an agent's claim");
          bump();
          const note = cleanText(op.note, 500, "The release note")?.trim();
          if (op.rollback) {
            const summary = rollbackClaim(work, card, nextVersion, ts, `rolled back by ${actor}${note ? `: ${note}` : ""}`, "rollback", actor, kind);
            notes.push(`${id}: ${summary}`);
          } else {
            releaseClaim(work, card, actor, ts, true);
            pushActivity(work, { actor, op: "release", id, from: holder, title: card.title, ...(note ? { detail: note } : {}) });
            if (note) card.comments = [...(card.comments ?? []), { id: nextCommentId(card), by: actor, kind, text: `Released ${holder === actor ? "my" : `${holder}'s`} claim: ${note}`, at: ts, v: nextVersion }];
          }
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "extend": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "extend");
          aiCanTouch(work, who, card, "extend");
          if (!card.claim || card.claim.by !== actor) throw new BoardError(`You hold no claim on ${id}`);
          const note = cleanText(op.note, 300, "The extend note")?.trim();
          if (!note) throw new BoardError("extend needs a note: what is left, and why it takes longer");
          const hours = checkHours(work, op.hours);
          if (!hours) throw new BoardError("extend needs hours: how much longer from now");
          const cap = Date.parse(card.claim.at) + work.policy.claimMaxHours * HOUR_MS;
          const until = Date.parse(ts) + hours * HOUR_MS;
          if (until > cap) throw new BoardForbidden(`A claim lasts at most ${work.policy.claimMaxHours} h on this board (yours ends by ${utcTime(new Date(cap).toISOString())} at the latest). Hand in what you have, or release it`);
          bump();
          card.claim.deadline = new Date(until).toISOString();
          card.claim.declared = true;
          card.progress = { note, by: actor, at: ts, v: nextVersion, attempt: card.claim.attempt, order: nextEvent(card) };
          pushActivity(work, { actor, op: "extend", id, title: card.title, detail: `until ${utcTime(card.claim.deadline)}: ${note}` });
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "heartbeat": {
          // The holder says it is still at work: the claim's silence restarts; like a seen receipt it moves no version, and the page gets it in beats.
          const id = cleanId(op.id, "card");
          const card = getCard(id, "keep working on");
          if (who.role !== "ai") throw new BoardForbidden("A heartbeat comes from the agent holding the claim");
          aiFence(work, card, who);
          if (card.claim?.by !== actor) throw new BoardError(`You hold no claim on ${id}; take it with op "claim" first`);
          card.claim.heartbeat = ts;
          break;
        }
        case "guide": {
          if (who.kind !== "human") throw new BoardForbidden("The board guide is written by the humans (the AI follows it)");
          if (work.mode === "shared") requireRole(["admin"], "Changing the board guide");
          const text = cleanText(op.text, 2000, "The board guide")?.trim();
          if ((text ?? "") === (work.guide?.text ?? "")) break;
          bump();
          if (text) work.guide = { text, by: actor, at: ts, v: nextVersion, byKind: "human" }; else delete work.guide;
          pushActivity(work, { actor, op: "guide", id: work.boardId, title: text ? text.slice(0, 160) : "cleared" });
          break;
        }
        case "join": {
          if (who.kind !== "human") throw new BoardError("join is for people opening the page");
          break;
        }
        case "pair_start": {
          if (who.kind !== "human") throw new BoardForbidden("Pairing is for people's browsers");
          const bound = work.people?.[actor];
          if (!bound) throw new BoardError("Join the board with your name first");
          const code = startPairing(bound, actor);
          notes.push(`pairing code ${code.slice(0, 4)}-${code.slice(4)} (valid 10 minutes)`);
          break;
        }
        case "pair_finish":
          break;
        case "claim_admin": {
          if (who.kind !== "human") throw new BoardForbidden("Only a human can be the board admin");
          if (humanAdmin(work)) throw new BoardForbidden(`${work.admin} is already the admin of this board`);
          bump();
          work.admin = actor;
          pushActivity(work, { actor, op: "role", id: actor, title: "admin" });
          break;
        }
        case "release_name": {
          requireRole(["admin"], "Releasing a name");
          const target = cleanText(op.actor, 80, "The name")?.trim();
          if (!target || !work.people?.[target]) break;
          bump();
          const { [target]: _released, ...rest } = work.people;
          work.people = rest;
          pushActivity(work, { actor, op: "release_name", id: target });
          break;
        }
        case "settings": {
          if (who.kind !== "human") throw new BoardForbidden("Board settings are changed by a human in the page, or by render_board");
          if (work.mode === "shared") requireRole(["admin"], "Changing board settings");
          const newTitle = op.title !== undefined ? cleanText(op.title, LIMITS.title, "The board title")?.trim() : undefined;
          if (newTitle && newTitle !== work.title) {
            bump();
            pushActivity(work, { actor, op: "meta", id: work.boardId, detail: `renamed the board "${work.title}" → "${newTitle}"` });
            work.title = newTitle;
          }
          if (op.subtitle !== undefined && (cleanText(op.subtitle, LIMITS.title, "The board subtitle")?.trim() || undefined) !== work.subtitle) {
            bump();
            work.subtitle = cleanText(op.subtitle, LIMITS.title, "The board subtitle")?.trim() || undefined;
            pushActivity(work, { actor, op: "meta", id: work.boardId, detail: "changed the board subtitle" });
          }
          if (op.estimateUnit !== undefined) {
            if (!ESTIMATE_UNITS.includes(op.estimateUnit)) throw new BoardError(`estimateUnit must be one of ${ESTIMATE_UNITS.join(", ")}`);
            if (work.estimateUnit !== op.estimateUnit) {
              bump();
              work.estimateUnit = op.estimateUnit;
              pushActivity(work, { actor, op: "settings", id: work.boardId, title: `estimates in ${op.estimateUnit}` });
            }
          }
          break;
        }
        case "remove": {
          const id = cleanId(op.id, "card");
          const card = work.cards[id];
          // An agent gets the same answer for a ticket it cannot see as for one that does not exist.
          if (!card || (who.role === "ai" && card.hiddenFromAi)) { if (who.role === "ai") throw new BoardError(`No card "${id}" to delete`); break; }
          if (who.role === "ai") {
            if (!work.policy.aiCanDelete) throw new BoardForbidden(`The AI cannot delete tickets on this board; ask a person to drop it with op drop {id: "${id}", reason}`);
            aiCanTouch(work, who, card, "delete");
          }
          bump();
          delete work.cards[id];
          delete work.locks[id];
          for (const c of Object.values(work.cards)) {
            if (c.parent === id) { delete c.parent; recordChange(c, actor, "parent", id, undefined, nextVersion, ts); c.v = nextVersion; changed.add(c.id); }
            if (c.blockedBy?.includes(id)) { const was = c.blockedBy; c.blockedBy = c.blockedBy.filter((b) => b !== id); prunePmDelegation(c); recordChange(c, actor, "blockedBy", was, c.blockedBy, nextVersion, ts); c.v = nextVersion; changed.add(c.id); }
          }
          pushActivity(work, { actor, op: "remove", id, from: card.column, title: card.title, ...(card.hiddenFromAi ? { hidden: true } : {}) });
          pushTombstone(work, id, "card", card);
          changed.add(id);
          break;
        }
        case "pm_drop":
        case "drop": {
          const pm = op.op === "pm_drop";
          if (pm) requirePm();
          const id = cleanId(op.id, "card");
          const card = getCard(id, "drop");
          if (!pm && op.asked !== undefined && (!card.dropAsk || !card.decision || op.asked !== (card.decision.ref ?? card.decision.at))) {
            throw new BoardError(`The drop request on ${id} changed or was already answered. Nothing was saved.`);
          }
          if (kindOfColumn(work, card.column) === "canceled") throw new BoardError(`${id} is already dropped; a person brings it back with op restore`);
          const reason = cleanText(op.reason, 300, `The reason for dropping ${id}`)?.trim() || undefined;
          let sup: string | undefined;
          if (op.supersededBy !== undefined && op.supersededBy !== null && op.supersededBy !== "") {
            sup = cleanId(op.supersededBy, "supersededBy");
            const rep = work.cards[sup];
            if (!rep || (kind === "ai" && rep.hiddenFromAi)) throw new BoardError(`No card "${sup}" to replace ${id}`);
            if (sup === id) throw new BoardError(`${id} cannot replace itself`);
            if (kindOfColumn(work, rep.column) === "canceled") throw new BoardError(`${sup} is dropped too; name the ticket that carries the work now`);
          }
          if (!reason && !sup) throw new BoardError(`Say why ${id} goes: reason, or supersededBy with the ticket that replaces it`);
          const detail = sup ? `superseded by ${sup}${reason ? `: ${reason}` : ""}` : reason;
          if (pm) {
            pmReason(reason);
            pmIdle(card);
            if (card.kind === "bug" || (card.owner && !isAiActor(work, card.owner)) || Object.values(work.cards).some((c) => c.parent === id))
              throw new BoardForbidden("This ticket needs a person's drop decision");
            if (sup) checkPmLink(card, sup);
            for (const c of Object.values(work.cards)) {
              if (!c.blockedBy?.includes(id)) continue;
              if (c.hiddenFromAi || work.locks[c.id] || pmProtectedBlocker(work, c, id)) throw new BoardForbidden("This drop affects a dependency outside the Project Manager's scope");
              pmIdle(c);
              if (sup) checkPmLink(c, sup);
            }
          }
          if (who.role === "ai" && !pm) {
            aiRespectsOwner(work, who, card, "drop");
            if (kindOfColumn(work, card.column) === "done") throw new BoardForbidden(`${id} is completed; only a person reopens or drops it`);
            const ask = `Drop this ticket?${sup ? ` ${sup} replaces it.` : ""}${reason ? ` Why: ${reason}` : ""}`;
            if (card.dropAsk && card.decision?.ask === ask) break;
            if (card.decision && card.decision.by !== actor) throw new BoardForbidden(`${id} already has a pending question; ask a person before requesting a drop`);
            bump();
            recordChange(card, actor, "decision", card.decision?.ask, ask, nextVersion, ts);
            card.decision = { ask, by: actor, at: ts };
            card.dropAsk = { by: actor, at: ts, ...(reason ? { reason } : {}), ...(sup ? { supersededBy: sup } : {}) };
            pushActivity(work, { actor, op: "drop_ask", id, title: card.title, detail });
            if (card.claim) {
              const holder = card.claim.by;
              card.contributors = [...new Set([...(card.contributors ?? []), holder])];
              lapseClaim(work, card, nextVersion, ts, "a person decides whether to drop it", "decision", holder === actor);
            }
            notes.push(`${id}: a person decides whether to drop it; nobody starts it meanwhile`);
          } else {
            if (!pm) requireRole(["admin", "editor"], "Dropping a ticket");
            bump();
            if (card.claim) {
              const cl = card.claim;
              releaseClaim(work, card, actor, ts, false);
              card.expired = [...(card.expired ?? []), { by: cl.by, attempt: cl.attempt, at: ts, reason: `${actor} dropped it`, cause: "dropped" as const, kept: true }].slice(-5);
            }
            const from = card.column;
            let target = work.columns.find((c) => columnKind(c) === "canceled")?.id;
            if (!target) {
              let cid = "dropped", n = 2;
              while (work.columns.some((c) => c.id === cid)) cid = `dropped_${n++}`;
              work.columns.push({ id: cid, label: "Dropped", kind: "canceled" });
              target = cid;
            }
            const askWas = card.decision?.ask;
            placeCard(work, card, target, undefined, actor, ts, false);
            if (askWas) recordChange(card, actor, "decision", askWas, undefined, nextVersion, ts);
            card.dropped = { by: actor, at: ts, from, ...(reason ? { reason } : {}), ...(sup ? { supersededBy: sup } : {}) };
            recordChange(card, actor, "dropped", undefined, detail, nextVersion, ts);
            const rewired: string[] = [];
            const undo: NonNullable<BoardState["pmDropUndo"]>[string] = [];
            for (const c of Object.values(work.cards)) {
              if (c.id === id || !c.blockedBy?.includes(id)) continue;
              const was = c.blockedBy;
              const permissions = pm ? { person: [...personBlockersOf(work, c)], pm: [...(c.pmDelegatedBlockers ?? [])] } : undefined;
              const replacement = c.id === sup ? undefined : sup;
              const protectedLinks = permissions?.person ?? c.personBlockers;
              if (protectedLinks) c.personBlockers = replaceBlocker(protectedLinks, id, replacement);
              c.blockedBy = replaceBlocker(was, id, replacement);
              prunePmDelegation(c);
              if (permissions) undo.push({ id: c.id, createdAt: c.createdAt, version: nextVersion, before: [...was], after: [...c.blockedBy], permissions });
              recordChange(c, actor, "blockedBy", was, c.blockedBy, nextVersion, ts);
              c.v = nextVersion; changed.add(c.id);
              rewired.push(c.id);
            }
            if (pm && undo.length) work.pmDropUndo = { ...(work.pmDropUndo ?? {}), [id]: undo };
            const waits = rewired.length > 1 ? "wait" : "waits";
            if (rewired.length) notes.push(`${rewired.join(", ")} ${sup ? `now ${waits} for ${sup} instead of ${id}` : `no longer ${waits} for ${id}`}`);
            const open = Object.values(work.cards).filter((c) => c.parent === id && !["done", "canceled"].includes(kindOfColumn(work, c.column))).map((c) => c.id);
            if (open.length) notes.push(`${id} has open subtasks: ${open.join(", ")}; drop them too if they go with it`);
            pushActivity(work, { actor, op: pm ? "pm_drop" : "drop", id, from, to: target, title: card.title, detail, ...(card.hiddenFromAi ? { hidden: true } : {}) });
          }
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          delete work.locks[id];
          break;
        }
        case "restore": {
          const id = cleanId(op.id, "card");
          const card = getCard(id, "bring back");
          requireRole(["admin", "editor"], "Bringing a dropped ticket back");
          if (op.asked !== undefined && (!card.dropAsk || !card.decision || op.asked !== (card.decision.ref ?? card.decision.at))) {
            throw new BoardError(`The drop request on ${id} changed or was already answered. Nothing was saved.`);
          }
          bump();
          if (kindOfColumn(work, card.column) !== "canceled") {
            if (!card.dropAsk) throw new BoardError(`${id} is not dropped`);
            const ask = card.decision?.ask;
            delete card.dropAsk;
            if (ask) { delete card.decision; recordChange(card, actor, "decision", ask, undefined, nextVersion, ts); }
            pushActivity(work, { actor, op: "drop_kept", id, title: card.title });
          } else {
            const back = card.dropped?.from;
            const target = back && work.columns.some((c) => c.id === back) && ["backlog", "unstarted", "done"].includes(kindOfColumn(work, back)) ? back : defaultColumn(work);
            const from = card.column;
            if (kindOfColumn(work, target) === "done") {
              const why = settleBlocker(work, card, "done");
              if (why) throw new BoardForbidden(why);
              settled.push({ id, route: "done", basis: basisParts(card) });
            }
            const undo = ownValue(work.pmDropUndo, id);
            const kept: string[] = [];
            for (const link of undo ?? []) {
              const dependent = ownValue(work.cards, link.id);
              if (!dependent || dependent.createdAt !== link.createdAt) continue;
              if (dependent.lastBy?.blockedBy?.v !== link.version
                || (dependent.lastBy?.personBlockers?.v ?? 0) > link.version
                || (dependent.lastBy?.pmDelegatedBlockers?.v ?? 0) > link.version || work.locks[link.id]
                || JSON.stringify(dependent.blockedBy ?? []) !== JSON.stringify(link.after) || waitsOn(id, link.id)) { kept.push(link.id); continue; }
              dependent.blockedBy = link.before.filter((b) => b === id || ownValue(work.cards, b));
              if (link.permissions) {
                dependent.personBlockers = link.permissions.person;
                dependent.pmDelegatedBlockers = link.permissions.pm;
              }
              recordChange(dependent, actor, "blockedBy", link.after, dependent.blockedBy, nextVersion, ts);
              pmTouch(dependent);
            }
            if (kept.length) notes.push(`${kept.join(", ")} changed after the drop, so ${kept.length > 1 ? "their" : "its"} current dependencies were kept; add ${id} back by hand if ${kept.length > 1 ? "they" : "it"} should wait for it`);
            if (undo && work.pmDropUndo) delete work.pmDropUndo[id];
            placeCard(work, card, target, undefined, actor, ts, false);
            recordChange(card, actor, "dropped", "dropped", undefined, nextVersion, ts);
            pushActivity(work, { actor, op: "restore", id, from, to: target, title: card.title, ...(card.hiddenFromAi ? { hidden: true } : {}) });
          }
          card.updatedAt = ts; card.updatedBy = actor; card.v = nextVersion;
          changed.add(id);
          break;
        }
        case "upsert_story": {
          const input = op.story;
          if (!input || typeof input !== "object") throw new BoardError("upsert_story needs a story object");
          const id = cleanId(input.id, "story");
          const existing = work.stories[id];
          if (existing && typeof input.baseV === "number" && existing.v > input.baseV && existing.updatedBy !== actor) {
            throw new BoardForbidden(`Changed since you read it: story ${id} (by ${existing.updatedBy}). Read it again, or send it without baseV to overwrite`);
          }
          const story: BoardStory = existing ?? { id, title: "", createdAt: ts, createdBy: actor, updatedAt: ts, updatedBy: actor, v: nextVersion };
          const before = existing ? JSON.stringify(storyFields(existing)) : null;
          if (input.title !== undefined) story.title = cleanText(input.title, LIMITS.title, `The title of ${input.id}`) || story.title;
          if (!story.title) story.title = id;
          if (input.body !== undefined) { const b = cleanText(input.body, LIMITS.text, `The body of ${input.id}`); if (b) story.body = b; else delete story.body; }
          if (input.goal !== undefined) { const g = cleanText(input.goal, LIMITS.title, `The goal of ${input.id}`); if (g) story.goal = g; else delete story.goal; }
          if (input.owner !== undefined) { const o = cleanText(input.owner, 80, `The owner of ${input.id}`); if (o) story.owner = o; else delete story.owner; }
          if (input.targetDate !== undefined) { const d = cleanDate(input.targetDate, "targetDate"); if (d) story.targetDate = d; else delete story.targetDate; }
          if (!existing || JSON.stringify(storyFields(story)) !== before) {
            bump();
            work.stories[id] = story;
            story.updatedAt = ts; story.updatedBy = actor; story.v = nextVersion;
            pushActivity(work, { actor, op: existing ? "update_story" : "add_story", id, title: story.title });
            changed.add(`story:${id}`);
          }
          break;
        }
        case "remove_story": {
          const id = cleanId(op.id, "story");
          if (!work.stories[id]) break;
          if (who.role === "ai" && !work.policy.aiCanDelete) throw new BoardForbidden("The AI cannot delete stories on this board");
          bump();
          delete work.stories[id];
          for (const c of Object.values(work.cards)) {
            if (c.story === id) { delete c.story; recordChange(c, actor, "story", id, undefined, nextVersion, ts); c.v = nextVersion; changed.add(c.id); }
          }
          pushActivity(work, { actor, op: "remove_story", id });
          pushTombstone(work, id, "story");
          changed.add(`story:${id}`);
          break;
        }
        case "room_open": {
          if (!work.policy.roomsEnabled && !Object.keys(work.rooms ?? {}).length) throw new BoardForbidden("Discussion rooms are off. A person can enable them in People and settings.");
          if (who.kind === "human") requireRole(["admin", "editor"], "Opening a room");
          const question = cleanText(op.question, 1000, "The room question")?.trim();
          if (!question) throw new BoardError("A room needs a question");
          const cardId = op.card ? cleanId(op.card, "card") : undefined;
          if (cardId && (!work.cards[cardId] || (kind === "ai" && work.cards[cardId].hiddenFromAi))) throw new BoardError(`No card "${cardId}" for the room`);
          const participants: RoomParticipant[] = (Array.isArray(op.participants) ? op.participants : []).map((p) => ({ actor: cleanText(p?.actor, 80, "A participant id")?.trim() ?? "", role: cleanText(p?.role, 60, "A participant role")?.trim() ?? "", ...(cleanText(p?.model, 80, "A participant model")?.trim() ? { model: cleanText(p?.model, 80)!.trim() } : {}) }));
          if (participants.length < 2 || participants.length > ROOM_MAX_PARTICIPANTS) throw new BoardError(`A room has 2 to ${ROOM_MAX_PARTICIPANTS} participants: agents, each with a role`);
          for (const p of participants) {
            if (!p.actor || !p.role) throw new BoardError("Each participant needs an actor id and a role");
            if (work.actors[p.actor]?.kind === "human" || work.people?.[p.actor] || work.roles[p.actor] || work.admin === p.actor) throw new BoardError(`${p.actor} is a person; people post in any room without being listed`);
          }
          if (new Set(participants.map((p) => actorKey(p.actor))).size !== participants.length) throw new BoardError("Each participant is a different agent");
          if (new Set(participants.map((p) => p.role.toLowerCase())).size !== participants.length) throw new BoardError("Each participant needs a different role: the point is to look at the question from different sides");
          const lim = (k: keyof RoomLimits) => { const n = Number(op.limits?.[k]); return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), ROOM_MAX[k]) : ROOM_DEFAULTS[k]; };
          const limits: RoomLimits = { rounds: lim("rounds"), turns: lim("turns"), words: Math.max(50, lim("words")), idleHours: lim("idleHours") };
          const chair = cleanText(op.chair, 80, "The chair id")?.trim() || actor;
          if (chair !== actor && !participants.some((p) => p.actor === chair) && work.actors[chair]?.kind !== "human" && !work.people?.[chair]) throw new BoardError(`The chair (${chair}) is the one opening the room, a participant, or a person on the board`);
          const id = nextRoomId(work);
          bump();
          (work.rooms ??= {})[id] = { id, title: cleanText(op.title, 120, "The room title")?.trim() || question.slice(0, 80), question, ...(cardId ? { card: cardId } : {}), openedBy: actor, openedAt: ts, chair, status: "open", limits, participants, round: 1, turns: [], v: nextVersion };
          pushActivity(work, { actor, op: "room_open", id, to: cardId, title: question.slice(0, 160) });
          notes.push(`${id} is open with ${participants.map((p) => `${p.actor} as ${p.role}`).join(", ")}; round 1 of ${limits.rounds} is blind; chair ${chair}`);
          changed.add(`room:${id}`);
          break;
        }
        case "room_post": {
          const room = getRoom(op.room);
          if (room.status === "closed") throw new BoardForbidden(`${room.id} is closed`);
          const text = cleanText(op.text, 8000, "The turn")?.trim();
          if (!text) throw new BoardError("A turn needs text");
          if (wordCount(text) > room.limits.words) throw new BoardError(`${room.id} allows ${room.limits.words} words a turn; this one has ${wordCount(text)}`);
          const re = op.re === undefined || op.re === null ? undefined : Number(op.re);
          if (re !== undefined && !room.turns.some((t) => t.n === re)) throw new BoardError(`${room.id} has no turn #${re}`);
          const stance = op.stance ?? undefined;
          if (stance !== undefined && !STANCES.has(stance)) throw new BoardError(`stance is "agree", "disagree" or "builds"`);
          if (stance && re === undefined) throw new BoardError("A stance answers a turn: pass re, that turn's number");
          const n = room.turns.length + 1;
          let turn: RoomTurn;
          if (who.kind === "ai") {
            const p = room.participants.find((x) => x.actor === actor);
            if (!p) throw new BoardForbidden(`${actor} is not a participant of ${room.id}; its participants are ${room.participants.map((x) => x.actor).join(", ")}`);
            if (roomPhase(room) !== "round") throw new BoardForbidden(`${room.id} has used its ${room.round > room.limits.rounds ? "rounds" : "turns"}; it waits for ${room.chair}'s synthesis`);
            if (room.turns.some((t) => t.kind === "ai" && t.actor === actor && t.round === room.round)) throw new BoardForbidden(`You already spoke in round ${room.round} of ${room.id}; it waits for ${roomWaitingOn(room).join(", ")}`);
            if (room.round === 1 && re !== undefined && room.turns.find((t) => t.n === re)?.kind === "ai") throw new BoardError("Round 1 is blind: answer the question on your own; answer other turns from round 2");
            const model = cleanText(op.model, 80, "The model name")?.trim() || p.model;
            if (model && !p.model) p.model = model;
            turn = { n, round: room.round, actor, kind, role: p.role, ...(model ? { model } : {}), ...(opts.session ? { sessionTag: sessionTagOf(opts.session) } : {}), text, at: ts, ...(re !== undefined ? { re } : {}), ...(stance ? { stance } : {}) };
          } else {
            turn = { n, round: room.round, actor, kind, text, at: ts, ...(re !== undefined ? { re } : {}), ...(stance ? { stance } : {}) };
          }
          bump();
          room.turns.push(turn);
          if (who.kind === "ai") {
            const posted = new Set(room.turns.filter((t) => t.kind === "ai" && t.round === room.round).map((t) => t.actor));
            if (room.participants.every((x) => posted.has(x.actor))) room.round += 1;
          }
          room.v = nextVersion;
          pushActivity(work, { actor, op: "room_post", id: room.id, title: room.title, detail: `turn #${n}, round ${turn.round}` });
          if (roomPhase(room) === "synthesis") notes.push(`${room.id} has used its ${room.round > room.limits.rounds ? "rounds" : "turns"}; it waits for ${room.chair}'s synthesis`);
          changed.add(`room:${room.id}`);
          break;
        }
        case "room_advance": {
          const room = getRoom(op.room);
          if (who.kind === "human") requireRole(["admin", "editor"], "Ending a round early");
          else if (actor !== room.chair) throw new BoardForbidden(`Only ${room.chair} (the chair) or a person ends a round early`);
          if (roomPhase(room) !== "round") throw new BoardError(`${room.id} is not in a round`);
          const skipped = roomWaitingOn(room);
          bump();
          room.round += 1;
          room.v = nextVersion;
          pushActivity(work, { actor, op: "room_advance", id: room.id, title: room.title, ...(skipped.length ? { detail: `without ${skipped.join(", ")}` } : {}) });
          changed.add(`room:${room.id}`);
          break;
        }
        case "room_close": {
          const room = getRoom(op.room);
          if (room.status === "closed") break;
          if (who.kind === "human") requireRole(["admin", "editor"], "Closing a room");
          else if (actor !== room.chair) throw new BoardForbidden(`Only ${room.chair} (the chair) or a person closes ${room.id}`);
          const syn = op.synthesis ?? undefined;
          let synthesis: RoomSynthesis | undefined;
          if (syn) {
            const list = (xs: unknown) => cleanList(Array.isArray(xs) ? xs : [], 12, "A synthesis list").map((x) => cleanText(x, 500, "A synthesis point")?.trim()).filter((x): x is string => !!x);
            const cites = [...new Set((Array.isArray(syn.cites) ? syn.cites : []).map(Number))].filter((c) => room.turns.some((t) => t.n === c)).sort((a, b) => a - b);
            const note = cleanText(syn.text, 2000, "The synthesis text")?.trim();
            synthesis = { agree: list(syn.agree), disagree: list(syn.disagree), outliers: list(syn.outliers), ...(note ? { text: note } : {}), by: actor, at: ts, cites };
            if (!synthesis.agree.length && !synthesis.disagree.length && !synthesis.text) throw new BoardError("A synthesis says what the room agrees on, where it still disagrees, or both");
            if (who.kind === "ai" && room.turns.length && !cites.length) throw new BoardError("Cite the turns the synthesis rests on (cites: turn numbers)");
          } else if (who.kind === "ai") throw new BoardError("The chair closes a room with its synthesis: agree, disagree, outliers, and the turns it cites");
          bump();
          room.status = "closed"; room.closedAt = ts; room.closedBy = actor; room.closeReason = synthesis ? "synthesis" : "person";
          if (synthesis) room.synthesis = synthesis;
          room.v = nextVersion;
          pushActivity(work, { actor, op: "room_close", id: room.id, title: room.title, ...(synthesis ? { detail: `${synthesis.agree.length} agreed, ${synthesis.disagree.length} still open` } : {}) });
          // A linked ticket gets a pointer to the result; a room never moves, approves or completes it.
          const linked = room.card ? work.cards[room.card] : undefined;
          if (linked && synthesis && !(kind === "ai" && linked.hiddenFromAi)) {
            const cid = `C${(linked.comments?.length ? Number(linked.comments[linked.comments.length - 1].id.slice(1)) : 0) + 1}`;
            const text = `Room ${room.id} concluded. Agreed: ${synthesis.agree.join("; ") || "nothing"}.${synthesis.disagree.length ? ` Still open: ${synthesis.disagree.join("; ")}.` : ""}`;
            linked.comments = [...(linked.comments ?? []), { id: cid, by: actor, kind, text: text.slice(0, 4000), at: ts, v: nextVersion }];
            linked.v = nextVersion;
            changed.add(linked.id);
          }
          changed.add(`room:${room.id}`);
          break;
        }
        case "request": {
          const text = cleanText(op.text, 2000, "The request")?.trim();
          if (!text) throw new BoardError("request needs text");
          const cardId = op.card ? cleanId(op.card, "card") : undefined;
          if (cardId && (!work.cards[cardId] || (kind === "ai" && work.cards[cardId].hiddenFromAi))) throw new BoardError(`No card "${cardId}" for the request`);
          if (kind === "ai" && cardId) {
            // A request is for board-wide questions; a ticket's own question is its decision, and Review already waits on the person.
            if (work.cards[cardId].column === reviewColumn(work)) throw new BoardError(`${cardId} is in Review: it already waits for a person's approval, so no request is needed. Put what they should know in a comment on it`);
            throw new BoardError(`A question about ${cardId} goes on the ticket: upsert {card: {id: "${cardId}", decision: "what you need from them"}}. It shows first in the person's Needs you, and their answer reaches you as a comment`);
          }
          if (kind === "ai") {
            const same = Object.values(work.requests).find((r) => r.status === "open" && r.by === actor && r.text.replace(/\s+/g, " ").toLowerCase() === text.replace(/\s+/g, " ").toLowerCase());
            if (same) throw new BoardError(`${same.id} already asks this and is still open`);
          }
          const id = nextRequestId(work);
          bump();
          work.requests[id] = { id, text, by: actor, at: ts, card: cardId, to: kind === "ai" ? "human" : "ai", status: "open", v: nextVersion, ...(cardId && work.cards[cardId]?.hiddenFromAi ? { hiddenFromAi: true } : {}) };
          pushActivity(work, { actor, op: "request", id, to: cardId, title: text.slice(0, 160) });
          changed.add(`request:${id}`);
          break;
        }
        case "resolve_request": {
          const id = cleanId(op.id, "request");
          const req = work.requests[id];
          if (!req) throw new BoardError(`No request "${id}"`);
          if (req.status === "done") {
            if (req.to === "human") notes.push(`${id} was already answered${req.resolvedBy ? ` by ${req.resolvedBy}` : ""}; your answer was not recorded`);
            break;
          }
          if (who.kind === "ai" && req.to === "human" && req.by !== actor) throw new BoardForbidden(`${id} is ${req.by}'s question to the humans; only a human answers it (or ${req.by} withdraws it)`);
          bump();
          req.status = "done"; req.resolvedBy = actor; req.resolvedAt = ts;
          const note = cleanText(op.note, 500, "The note")?.trim();
          if (note) req.note = note;
          req.v = nextVersion;
          pushActivity(work, { actor, op: "resolve_request", id, to: req.card, title: note ?? req.text.slice(0, 160) });
          changed.add(`request:${id}`);
          break;
        }
        case "label_add": {
          const before = JSON.stringify(work.labels[cleanText(op.name, 40, "A label name")?.trim() ?? ""] ?? null);
          const name = ensureLabel(work, op.name, actor, op.color ?? undefined);
          if (!name) throw new BoardError("label_add needs a name");
          if (JSON.stringify(work.labels[name]) === before) break;
          bump();
          pushActivity(work, { actor, op: "label_add", id: name });
          changed.add(`label:${name}`);
          break;
        }
        case "label_remove": {
          requireRole(["admin", "editor"], "Removing a label");
          const name = cleanText(op.name, 40, "A label name")?.trim() ?? "";
          if (!work.labels[name]) break;
          bump();
          delete work.labels[name];
          work.labelsRemoved = { ...(work.labelsRemoved ?? {}), [name]: { by: actor, at: ts } };
          for (const c of Object.values(work.cards)) {
            if (c.labels?.includes(name)) {
              const before = [...c.labels];
              c.labels = c.labels.filter((l) => l !== name);
              recordChange(c, actor, "labels", before, c.labels, nextVersion);
              c.v = nextVersion; changed.add(c.id);
            }
          }
          pushActivity(work, { actor, op: "label_remove", id: name });
          changed.add(`label:${name}`);
          break;
        }
        case "role": {
          requireRole(["admin"], "Changing roles");
          const target = cleanText(op.actor, 80, "The actor id")?.trim();
          if (!target) throw new BoardError("role needs an actor");
          if (op.role !== null && !ROLES.has(op.role)) throw new BoardError(`role must be admin, editor, viewer or null`);
          if (target === work.admin && op.role !== "admin") throw new BoardError(`${target} is the board admin; hand admin to someone else first`);
          if (op.role === "admin" && target !== work.admin && work.actors[target]?.kind !== "human") {
            throw new BoardForbidden(work.actors[target]?.kind === "ai" ? "An AI cannot be the board admin" : `${target} has not joined this board yet; admin goes to someone who has opened it`);
          }
          bump();
          if (op.role === "admin" && target !== work.admin) {
            // Handing over: the new admin takes the board, the old one stays on as an editor.
            if (work.admin) work.roles[work.admin] = "editor";
            work.admin = target;
            delete work.roles[target];
          } else if (op.role === null) delete work.roles[target]; else work.roles[target] = op.role;
          const keys = work.people?.[target]?.keys ?? [];
          if (op.role === "blocked") work.blockedKeys = [...new Set([...(work.blockedKeys ?? []), ...keys])];
          else if (keys.length) work.blockedKeys = (work.blockedKeys ?? []).filter((k) => !keys.includes(k));
          pushActivity(work, { actor, op: "role", id: target, title: op.role ?? "removed" });
          break;
        }
        case "set_mode": {
          requireRole(["admin"], "Changing the board mode");
          if (op.mode !== "personal" && op.mode !== "shared") throw new BoardError("mode must be personal or shared");
          if (work.mode !== op.mode) {
            bump();
            work.mode = op.mode;
            if (op.mode === "shared" && !work.admin) work.admin = actor;
            pushActivity(work, { actor, op: "mode", id: work.boardId, title: op.mode });
          }
          break;
        }
        case "set_policy": {
          requireRole(["admin"], "Changing the board policy");
          const next = cleanPolicy(op.policy, work.policy);
          if (JSON.stringify(next) !== JSON.stringify(work.policy)) {
            bump();
            const detail = (Object.keys(next) as Array<keyof BoardPolicy>).filter((k) => next[k] !== work.policy[k]).map((k) => `${k} ${work.policy[k]} → ${next[k]}`).join(", ");
            work.policy = next;
            pushActivity(work, { actor, op: "policy", id: work.boardId, detail });
          }
          break;
        }
        case "lifecycle": {
          if (who.kind !== "human") throw new BoardForbidden("Only a human opens, closes or archives a board");
          if (work.mode === "shared") requireRole(["admin"], "Changing the board lifecycle");
          if (!["hot", "cold", "archived"].includes(op.status)) throw new BoardError("lifecycle status must be hot, cold or archived");
          if (work.lifecycle.status !== op.status) {
            bump();
            work.lifecycle = { ...work.lifecycle, status: op.status, by: actor, ...(op.status === "hot" ? { openedAt: ts } : op.status === "cold" ? { closedAt: ts } : { archivedAt: ts }) };
            pushActivity(work, { actor, op: "lifecycle", id: work.boardId, title: op.status });
          }
          break;
        }
      }
    }
    for (const check of settled) {
      const { id } = check;
      const card = work.cards[id];
      if (!card) throw new BoardForbidden(`${id} was removed after its hand-in, review or approval in this batch`);
      const current = basisParts(card);
      if (current.r !== check.basis.r || current.p !== check.basis.p) throw new BoardForbidden(`${id} changed after its hand-in, review or approval in this batch. Put requirement changes and fresh proof before that action`);
      const why = settleBlocker(work, card, check.route);
      if (why) throw new BoardForbidden(why);
    }
  } catch (err) {
    if (err instanceof BoardForbidden) return refuse("forbidden", err.message);
    if (err instanceof BoardStale) return refuse("stale_version", err.message);
    if (err instanceof BoardError) return refuse("invalid", err.message);
    throw err;
  }

  for (const c of Object.values(work.cards)) {
    if (!c.claim) continue;
    if (c.claim.v === -1) c.claim.v = work.version;
    const holding = isWorkColumn(work, c.column) && !c.handedIn && (c.workers.includes(c.claim.by) || c.owner === c.claim.by);
    if (!holding) { delete c.claim; continue; }
    if (changed.has(c.id) && c.claim.by === actor) c.claim.heartbeat = ts;
  }
  // A human giving the ticket back to an agent lifts that agent's fence.
  if (kind === "human") {
    for (const id of changed) {
      const c = work.cards[id];
      if (!c?.expired) continue;
      const people = new Set([c.owner, ...c.workers]);
      if (c.expired.some((e) => !e.cleared && people.has(e.by))) c.expired = c.expired.map((e) => (people.has(e.by) ? { ...e, cleared: true } : e));
    }
  }
  // Remember the sessions the work came from, so a review from one of them is known not to be independent.
  if (kind === "ai" && opts.session) {
    for (const id of changed) {
      const c = work.cards[id];
      if (c && implementers(c).has(actor) && !c.workSessions?.includes(opts.session)) c.workSessions = [...(c.workSessions ?? []), opts.session].slice(-8);
    }
  }
  if (work.version !== state.version) syncAutoAt(work);
  const hiddenNow = new Set(Object.values(work.cards).filter((c) => c.hiddenFromAi).map((c) => c.id));
  for (const id of Object.keys(state.cards)) if (state.cards[id].hiddenFromAi && !work.cards[id]) hiddenNow.add(id);
  for (const a of work.activity) if (a.v === work.version && (hiddenNow.has(a.id) || (a.to && hiddenNow.has(a.to)))) a.hidden = true;
  const resolved = Object.values(work.requests).filter((r) => r.status === "done").sort((a, b) => (a.resolvedAt ?? a.at).localeCompare(b.resolvedAt ?? b.at));
  for (const r of resolved.slice(0, Math.max(0, resolved.length - 100))) delete work.requests[r.id];
  work.updatedAt = ts;
  Object.assign(state, work);
  return { ok: true, version: state.version, changed: [...changed], notes: notes.length ? notes : undefined,
    bases: [...changed].flatMap((id) => { const c = state.cards[id]; return c && (kind !== "ai" || !c.hiddenFromAi) ? [basisOf(c)] : []; }) };
}
