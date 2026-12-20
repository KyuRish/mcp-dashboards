import { clip, IDLE_AFTER_MS, MAX_ACTIVITY, PRIORITY_RANK, workOrder,aiReviewOverdue, autoCompleteBlocker, claimEndsAt, claimRefusal, columnKind, humanAssigned, implementers, isAiActor, kindOfColumn, leftText, localYmd, mentionsIn, missingSections, now, passkeyNames, reviewColumn, reviewStageOf, roomForReader, roomPhase, roomWaitingOn, stageOfColumn, sweepLocks, unseenChecks, utcTime } from "./board-model.js";
import { cardStatus } from "./board-status.js";
import { alignmentOf, basisOf, decisionView, hiddenScope, splitScope } from "./board-basis.js";
import type { DecisionView } from "./board-basis.js";
import type { CardStatus, StatusEnv } from "./board-status.js";
import type {
  AcceptanceCheck, BoardActivity, BoardActor, BoardCard, BoardColumn, BoardComment,
  BoardGuide, BoardLabel, BoardLifecycle, BoardLock, BoardMode, BoardPolicy,
  BoardRequest, BoardRoom, BoardState, BoardStory, CardClaim, EstimateUnit, Role,
} from "./board-model.js";

// -- Reads --------------------------------------------------------------------

export interface BoardDelta {
  /** Count and hash of the reader's cards (id:version), to notice a restore. */
  check?: { n: number; h: string };
  version: number;
  since: number;
  title: string;
  subtitle?: string;
  mode: BoardMode;
  admin?: string;
  roles: Record<string, Role>;
  policy: BoardPolicy;
  pmOffer?: BoardState["pmOffer"];
  projectManager?: BoardState["projectManager"];
  columns: BoardColumn[];
  staleAfterDays: number;
  estimateUnit: EstimateUnit;
  labels: Record<string, BoardLabel>;
  lifecycle: BoardLifecycle;
  cards: BoardCard[];
  decisions: Record<string, DecisionView>;
  bases: string[];
  stories: BoardStory[];
  removed: string[];
  removedStories: string[];
  activity: BoardActivity[];
  locks: Record<string, BoardLock>;
  actors: Record<string, BoardActor>;
  requests: Record<string, BoardRequest>;
  guide?: BoardGuide;
  /** Shared boards: names already tied to a browser (no keys, just the names). */
  boundNames: string[];
  /** Names that have a passkey (no key material). */
  passkeyNames: string[];
  hiddenCount?: number;
  /** Seen receipts, for the page (empty for the AI). */
  seen: Record<string, Record<string, string>>;
  /** Rooms changed since. */
  rooms: BoardRoom[];
  /** The last heartbeat of every live claim (heartbeats move no version). */
  beats: Record<string, string>;
}

// forAi strips what the AI may not read.
function hiddenCards(state: BoardState): Set<string> {
  return new Set([
    ...Object.values(state.cards).filter((c) => c.hiddenFromAi).map((c) => c.id),
    ...state.tombstones.filter((t) => t.hidden && t.kind === "card").map((t) => t.id),
  ]);
}

const namesCard = (ids: Iterable<string>, text?: string) => !!text && [...ids].some((id) => new RegExp(`(^|[^A-Za-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9_-]|$)`).test(text));
const boardActivityOps = new Set(["meta", "guide", "role", "release_name", "passkey_added", "passkey_signin", "settings", "mode", "policy", "lifecycle", "label_add", "label_remove", "add_story", "update_story", "remove_story", "pm_offer", "pm_appoint", "pm_revoke", "pm_dismiss", "pm_reorder"]);

export function activityForAi(state: BoardState, retained = false, hidden = hiddenCards(state)): (a: BoardActivity) => BoardActivity | undefined {
  const tombs = retained ? new Map(state.tombstones.filter((t) => t.kind === "card").map((t) => [t.id, t])) : undefined;
  const visibilityHistory = retained ? [...Object.values(state.cards)
    .filter((c) => c.shownV !== undefined || c.hiddenV !== undefined || c.hiddenSpans?.length).map((c) => c.id), ...tombs!.keys()] : [];
  const hiddenAt = (id: string, a: BoardActivity): boolean => {
    if (hidden.has(id)) return true;
    const card = Object.hasOwn(state.cards, id) ? state.cards[id] : undefined;
    const tomb = tombs?.get(id);
    if (!card && tomb) {
      if (a.v > tomb.v) return true;
      if (tomb.shownV === undefined && !tomb.hiddenSpans?.length) return a.op !== "remove" || a.id !== id || a.v !== tomb.v;
    }
    const mark = card ?? tomb;
    return !mark || (!!card && Date.parse(a.ts) < Date.parse(card.createdAt)) || (mark.shownV ?? 0) > a.v
      || (mark.hiddenV !== undefined && mark.hiddenV <= a.v)
      || (mark.hiddenSpans ?? []).some(([lo, hi]) => lo <= a.v && a.v < hi)
      || ((mark.hiddenSpans?.length ?? 0) >= 20 && a.v < mark.hiddenSpans![0][0]);
  };
  return (a) => {
    if (a.hidden || hidden.has(a.id) || (a.to && hidden.has(a.to))) return;
    if (!retained) {
      const fromHidden = namesCard(hidden, a.from);
      return namesCard(hidden, a.detail) || fromHidden ? { ...a, detail: undefined, from: fromHidden ? undefined : a.from } : a;
    }
    if (a.op.startsWith("room_")) {
      const room = state.rooms && Object.hasOwn(state.rooms, a.id) ? state.rooms[a.id] : undefined;
      if (!room || (room.card && hiddenAt(room.card, a)) || (a.op === "room_open" && a.to && hiddenAt(a.to, a))) return;
    } else if (a.op === "request" || a.op === "resolve_request") {
      const request = Object.hasOwn(state.requests, a.id) ? state.requests[a.id] : undefined;
      if (request?.hiddenFromAi || (request?.card && hiddenAt(request.card, a)) || (a.to && hiddenAt(a.to, a)) || (!request && !a.to)) return;
    } else if (!boardActivityOps.has(a.op) && hiddenAt(a.id, a)) return;
    if ((a.op === "decide" || a.op === "decided" || a.op === "reconcile") && a.to) {
      const decision = state.decisions && Object.hasOwn(state.decisions, a.to) ? state.decisions[a.to] : undefined;
      if (!decision || hiddenScope(state, decision, (id) => hiddenAt(id, a))) return;
    }
    const restricted = [...hidden, ...visibilityHistory.filter((id) => hiddenAt(id, a))];
    const redact = (text?: string): string | undefined => namesCard(restricted, text) ? undefined : text;
    if (redact(a.actor) === undefined || redact(a.op) === undefined || redact(a.id) === undefined) return;
    return { v: a.v, ts: a.ts, actor: a.actor, op: a.op, id: a.id, from: redact(a.from), to: redact(a.to), title: redact(a.title), detail: redact(a.detail) };
  };
}

// A hidden ticket leaves no trace for the AI: its card, requests, comments, lock, history and references.
export function viewFor(state: BoardState, forAi: boolean): BoardState {
  const { pmBinding: _pmBinding, pmDropUndo: _undo, ...visibleState } = state;
  if (!forAi) return visibleState;
  const hidden = hiddenCards(state);
  const { people: _keys, blockedKeys: _blocked, ownerSetup: _setup, seen: _seen, pmOffer: _offer, ...pub } = visibleState;
  const visible = (id: string) => !hidden.has(id) && (!!state.cards[id] || state.tombstones.some((t) => t.id === id && t.kind === "card" && !t.hidden));
  const decisions = Object.fromEntries(Object.entries(state.decisions ?? {}).filter(([id, rec]) =>
    Object.values(state.cards).some((c) => visible(c.id) && c.decisions?.includes(id))
    || (!("hidden" in rec) && rec.scope.some((part) => visible(splitScope(state, part).card)))
  ).map(([id, rec]) => [id, "hidden" in rec ? rec : decisionView(state, rec, true)]));
  const answerCards = Object.fromEntries(Object.values(state.cards).sort(workOrder(state)).map((c) => {
    const comments = c.comments?.filter((m) => !m.decision || (!!decisions[m.decision] && !("hidden" in decisions[m.decision])));
    return [c.id, comments?.length === c.comments?.length ? c : { ...c, comments }];
  }));
  // This read-only projection retains opaque decision states, not canonical writable records.
  const tombstones = state.tombstones.filter((t) => !t.hidden).map(({ id, kind, v }) => ({ id, kind, v }));
  const publicView = { ...pub, cards: answerCards, decisions, tombstones } as BoardState;
  const rooms = state.rooms ? Object.fromEntries(Object.entries(state.rooms).map(([id, r]) => { const seen = roomForReader(r, true); return [id, r.card && hidden.has(r.card) ? { ...seen, card: undefined } : seen]; })) : undefined;
  if (!hidden.size && !Object.values(state.requests).some((r) => r.hiddenFromAi) && !state.activity.some((a) => a.hidden) && !state.tombstones.some((t) => t.hidden)) return rooms ? { ...publicView, rooms } : publicView;
  const namesHidden = (text?: string) => namesCard(hidden, text);
  const cards: Record<string, BoardCard> = {};
  for (const [id, c] of Object.entries(answerCards)) {
    if (hidden.has(id)) continue;
    const refsHidden = (c.parent && hidden.has(c.parent)) || c.blockedBy?.some((b) => hidden.has(b));
    const changesHidden = c.changes?.some((ch) => namesHidden(ch.from) || namesHidden(ch.to));
    const snap = c.claim?.snap;
    const snapHidden = !!snap && ((!!snap.parent && hidden.has(snap.parent)) || !!snap.blockedBy?.some((b) => hidden.has(b)));
    cards[id] = refsHidden || changesHidden || snapHidden ? {
      ...c,
      parent: c.parent && hidden.has(c.parent) ? undefined : c.parent,
      blockedBy: c.blockedBy?.filter((b) => !hidden.has(b)),
      personBlockers: c.personBlockers?.filter((b) => !hidden.has(b)),
      pmDelegatedBlockers: c.pmDelegatedBlockers?.filter((b) => !hidden.has(b)),
      changes: c.changes?.filter((ch) => !namesHidden(ch.from) && !namesHidden(ch.to)),
      ...(snap && snapHidden ? { claim: { ...c.claim!, snap: { ...snap, parent: snap.parent && hidden.has(snap.parent) ? undefined : snap.parent, blockedBy: snap.blockedBy?.filter((b) => !hidden.has(b)) } } } : {}),
    } : c;
  }
  const requests = Object.fromEntries(Object.entries(state.requests).filter(([, r]) => !r.hiddenFromAi && !(r.card && hidden.has(r.card))));
  const locks = Object.fromEntries(Object.entries(state.locks).filter(([id]) => !hidden.has(id)));
  const projectActivity = activityForAi(state, false, hidden);
  const activity = state.activity.flatMap((a) => projectActivity(a) ?? []);
  return { ...publicView, cards, requests, locks, activity, ...(rooms ? { rooms } : {}) };
}

/** Count and hash of every card's id:version in a view; the page compares it with its own copy. */
export function viewCheck(view: BoardState): { n: number; h: string } {
  const pairs = Object.values(view.cards).map((c) => `${c.id}:${c.v}:${c.createdAt}`).sort();
  let h = 2166136261;
  for (const p of pairs) for (let i = 0; i < p.length; i++) { h ^= p.charCodeAt(i); h = Math.imul(h, 16777619); }
  return { n: pairs.length, h: (h >>> 0).toString(36) };
}

/** A short check of the board's history at version v (its rows at the last version at or before v); it differs after a restore followed by writes. */
export function versionCheck(state: BoardState, v: number): string | undefined {
  let at = -1;
  for (const a of state.activity) if (a.v <= v && a.v > at) at = a.v;
  // Older than the kept history, or cut through by trimming: nothing to compare.
  if (at < 0 || (at === state.activity[0]?.v && state.activity.length >= MAX_ACTIVITY)) return undefined;
  const rows = state.activity.filter((a) => a.v === at).map((a) => `${a.v}|${a.ts}|${a.actor}|${a.op}|${a.id}`).join("\n");
  let h = 2166136261;
  for (let i = 0; i < rows.length; i++) { h ^= rows.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${at.toString(36)}.${(h >>> 0).toString(36)}`;
}

/** Tickets an AI reader could see at `since` that are hidden from it now (also when deleted since). */
export function hiddenSince(state: BoardState, since: number): string[] {
  // Visible at `since`, hidden after it, and `since` not inside an earlier hidden stretch; older files fall back to the ticket's version.
  const sawIt = (x: { shownV?: number; hiddenV?: number; hiddenSpans?: Array<[number, number]>; v: number }) =>
    (x.shownV ?? 0) <= since && (x.hiddenV ?? x.v) > since && !(x.hiddenSpans ?? []).some(([h, s]) => h <= since && since < s);
  return [...new Set([
    ...Object.values(state.cards).filter((c) => c.hiddenFromAi && sawIt(c)).map((c) => c.id),
    ...state.tombstones.filter((t) => t.kind === "card" && t.hidden && sawIt(t)).map((t) => t.id),
  ])];
}

/** Clears expired drag locks, then returns the changes visible to this reader. */
export function boardDelta(state: BoardState, since: number, forAi = false): BoardDelta {
  sweepLocks(state);
  const v = viewFor(state, forAi);
  const hiddenCount = forAi ? Object.values(state.cards).filter((c) => c.hiddenFromAi).length : undefined;
  return {
    version: v.version,
    since,
    title: v.title,
    subtitle: v.subtitle,
    mode: v.mode,
    admin: v.admin,
    roles: v.roles,
    policy: v.policy,
    ...(!forAi ? { pmOffer: v.pmOffer ?? null, projectManager: v.projectManager ?? null } : {}),
    columns: v.columns,
    staleAfterDays: v.staleAfterDays,
    estimateUnit: v.estimateUnit,
    labels: v.labels,
    lifecycle: v.lifecycle,
    cards: Object.values(v.cards).filter((c) => c.v > since),
    decisions: v.decisions ?? {},
    bases: Object.values(v.cards).map(basisOf),
    stories: Object.values(v.stories).filter((s) => s.v > since),
    removed: [...new Set([
      ...v.tombstones.filter((t) => t.kind === "card" && t.v > since).map((t) => t.id),
      ...(forAi ? hiddenSince(state, since) : []),
    ])],
    check: viewCheck(v),
    removedStories: v.tombstones.filter((t) => t.kind === "story" && t.v > since).map((t) => t.id),
    activity: v.activity.filter((a) => a.v > since),
    locks: v.locks,
    actors: v.actors,
    requests: v.requests,
    guide: v.guide,
    boundNames: Object.keys(v.people ?? {}),
    passkeyNames: forAi ? [] : passkeyNames(v),
    ...(hiddenCount ? { hiddenCount } : {}),
    seen: forAi ? {} : (v.seen ?? {}),
    rooms: Object.values(v.rooms ?? {}).filter((r) => r.v > since),
    beats: Object.fromEntries(Object.values(v.cards).filter((c) => c.claim).map((c) => [c.id, c.claim!.heartbeat])),
  };
}

export interface BoardHealth {
  total: number;
  byColumn: Record<string, number>;
  late: string[];
  dueSoon: string[];
  stale: string[];
  blocked: string[];
  flagged: string[];
  queued: string[];
  inReview: string[];
  /** Waiting for an AI (not the one who did it) to review. */
  aiReviewPending: string[];
  /** In a work column with nothing happening for a day: "in progress" is not true any more. */
  idle: string[];
  /** In a work column with nobody holding it: sent back for changes, or its claim ended. Still counted in its column. */
  waiting: string[];
  /** Completed after their due date (last 14 days). */
  finishedLate: string[];
  /** Completed, but a bug under it is still open. */
  doneWithOpenBugs: string[];
  awaitingApproval: string[];
  missingDescription: string[];
  openRequests: number;
  done: number;
  active: number;
}

/** The column and claim rules a status reading needs, taken from this board. */
export function statusEnvOf(state: BoardState, nowMs: number = Date.now()): StatusEnv {
  return {
    nowMs,
    isHuman: (actor) => state.actors[actor]?.kind === "human" || !!state.people?.[actor],
    kindOf: (col) => kindOfColumn(state, col),
    stageOf: (col) => stageOfColumn(state, col),
    claimEnds: (cl) => claimEndsAt(state, cl as CardClaim),
    alignment: (card) => {
      const c = card.id ? state.cards[card.id] : undefined;
      if (!c) return undefined;
      const a = alignmentOf(state, c);
      return a.pending.length ? "pending" : a.blocked ? "open" : undefined;
    },
  };
}

/** Where one ticket stands right now (see board-status). */
export function statusOf(state: BoardState, card: BoardCard, nowMs: number = Date.now()): CardStatus {
  return cardStatus(card, statusEnvOf(state, nowMs));
}

/** Last time anyone did something on the card. */
export function lastTouched(card: BoardCard): number {
  return Math.max(Date.parse(card.updatedAt) || 0, Date.parse(card.movedAt) || 0, card.progress ? Date.parse(card.progress.at) || 0 : 0);
}

const DAY_MS = 86_400_000;

export function boardHealth(state: BoardState, nowMs = Date.now()): BoardHealth {
  const kinds = new Map(state.columns.map((c) => [c.id, columnKind(c)]));
  const review = reviewColumn(state);
  const byColumn: Record<string, number> = {};
  for (const c of state.columns) byColumn[c.id] = 0;
  const late: string[] = [], dueSoon: string[] = [], stale: string[] = [], blocked: string[] = [], flagged: string[] = [];
  const queued: string[] = [], inReview: string[] = [], awaitingApproval: string[] = [], missingDescription: string[] = [];
  const aiReviewPending: string[] = [], idle: string[] = [], waiting: string[] = [], finishedLate: string[] = [], doneWithOpenBugs: string[] = [];
  const openRequests = Object.values(state.requests ?? {}).filter((r) => r.status === "open").length;
  let done = 0, active = 0;
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const weekOut = new Date(nowMs + 7 * DAY_MS).toISOString().slice(0, 10);
  const staleMs = state.staleAfterDays * DAY_MS;
  const stages = new Map(state.columns.map((c) => [c.id, reviewStageOf(c)]));
  const order = workOrder(state);
  const env = statusEnvOf(state, nowMs);
  for (const card of Object.values(state.cards).sort((a, b) => Number(!!b.queued?.now) - Number(!!a.queued?.now) || order(a, b))) {
    byColumn[card.column] = (byColumn[card.column] ?? 0) + 1;
    const kind = kinds.get(card.column) ?? "unstarted";
    if (kind === "done") {
      done++;
      if (card.due && card.completedAt && localYmd(card.completedAt) > card.due && nowMs - Date.parse(card.completedAt) < 14 * DAY_MS) finishedLate.push(card.id);
      if (Object.values(state.cards).some((c) => c.parent === card.id && c.kind === "bug" && kinds.get(c.column) !== "done" && kinds.get(c.column) !== "canceled")) doneWithOpenBugs.push(card.id);
      continue;
    }
    if (kind === "canceled") continue;
    const st = cardStatus(card, env);
    if (st.active) active++;
    if (st.phase === "waiting") waiting.push(card.id);
    if (card.due) {
      if (card.due < today) late.push(card.id);
      else if (card.due <= weekOut) dueSoon.push(card.id);
    }
    if (kind !== "backlog" && nowMs - Date.parse(card.movedAt) > staleMs) stale.push(card.id);
    if (card.blockedBy?.some((b) => { const other = state.cards[b]; return other && kinds.get(other.column) !== "done"; })) blocked.push(card.id);
    if (card.flag) flagged.push(card.id);
    if (card.queued) queued.push(card.id);
    if (card.aiReview?.status === "pending") aiReviewPending.push(card.id);
    else if ((review && card.column === review && review !== state.columns.find((c) => columnKind(c) === "started")?.id) || card.handedIn) inReview.push(card.id);
    if (kind === "started" && !stages.get(card.column) && !card.handedIn && !card.claim && st.phase !== "waiting" && nowMs - lastTouched(card) > IDLE_AFTER_MS) idle.push(card.id);
    if (state.policy.aiNeedsApproval && !card.aiApproved && !card.hiddenFromAi) awaitingApproval.push(card.id);
    if ((kind === "started" || card.queued) && missingSections(card).length) missingDescription.push(card.id);
  }
  return { total: Object.keys(state.cards).length, byColumn, late, dueSoon, stale, blocked, flagged, queued, inReview, aiReviewPending, idle, waiting, finishedLate, doneWithOpenBugs, awaitingApproval, missingDescription, openRequests, done, active };
}

function relTime(iso: string, nowMs: number): string {
  const d = Math.max(0, nowMs - Date.parse(iso));
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < DAY_MS) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / DAY_MS)}d ago`;
}

export function describeActivity(a: BoardActivity, actors: BoardState["actors"] = {}): string {
  switch (a.op) {
    case "move": return `moved ${a.id} ${a.from} -> ${a.to}`;
    case "add": return `added ${a.id} "${a.title ?? ""}" in ${a.to}`;
    case "update": return `updated ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "comment": return `commented on ${a.id}: "${a.title ?? ""}"`;
    case "handoff": return `handed ${a.id} from ${a.from || "nobody"} to ${a.to}${a.title ? `: "${a.title}"` : ""}`;
    case "guide": return `set the board guide: "${a.title ?? ""}"`;
    case "release_name": return `released the name ${a.id}`;
    case "remove": return `removed ${a.id}`;
    case "drop": return `dropped ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "pm_offer": return "requested appointment as AI Project Manager";
    case "pm_appoint": return `appointed ${a.detail ?? "an AI"} as Project Manager`;
    case "pm_revoke": return `revoked ${a.detail ?? "the AI"}'s Project Manager appointment`;
    case "pm_dismiss": return `dismissed ${a.detail ?? "an AI"}'s Project Manager request`;
    case "pm_drop": return `dropped ${a.id} as Project Manager${a.detail ? ` (${a.detail})` : ""}`;
    case "pm_triage": return `triaged ${a.id}: ${a.detail ?? ""}`;
    case "pm_reorder": return `reordered ${a.detail ?? "To Do tickets"} on the board`;
    case "pm_review": return `requested an independent review of ${a.id}: ${a.detail ?? ""}`;
    case "pm_protect": return `${a.detail ?? "updated dependency"} ${a.to ?? ""} on ${a.id}`;
    case "drop_ask": return `asked a person to drop ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "drop_kept": return `kept ${a.id} (not dropped)`;
    case "restore": return `brought ${a.id} back to ${a.to}`;
    case "decision": return `asked a person to decide on ${a.id}: "${a.title ?? ""}"`;
    case "decided": return a.to ? `answered the question on ${a.id} (${a.to})` : `cleared the question on ${a.id}`;
    case "decide": return `recorded ${a.to ?? "a choice"} on ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "reconcile": return `aligned ${a.id} with ${a.to ?? "its current decision"}${a.detail ? ` (${a.detail})` : ""}`;
    case "flag": return `flagged ${a.id}: "${a.title ?? ""}"`;
    case "unflag": return `cleared the flag on ${a.id}`;
    case "request": return `${actors[a.actor]?.kind === "ai" ? "asked the humans" : "asked the AI"}${a.to ? ` about ${a.to}` : ""} (${a.id}): "${a.title ?? ""}"`;
    case "resolve_request": return `resolved request ${a.id}${a.title ? `: "${a.title}"` : ""}`;
    case "section_done": return `ticked "${a.title}" on ${a.id}`;
    case "section_dropped": return `dropped "${a.title}" on ${a.id}`;
    case "section_reopened": return `reopened "${a.title}" on ${a.id}`;
    case "section_edit": return `edited "${a.title}" on ${a.id}`;
    case "pick": return `queued ${a.id} ${a.detail ?? "for the AI"}`;
    case "claim_expired": return `ended ${a.from}'s claim on ${a.id} (${a.detail ?? ""})`;
    case "rollback": return `rolled back ${a.from}'s claim on ${a.id} (${a.detail ?? ""})`;
    case "release": return `released ${a.from}'s claim on ${a.id}${a.detail ? `: "${a.detail}"` : ""}`;
    case "extend": return `extended the claim on ${a.id} ${a.detail ?? ""}`;
    case "unpick": return `took ${a.id} off the AI queue`;
    case "approve_ai": return `approved ${a.id} for AI work`;
    case "revoke_ai": return `revoked AI approval on ${a.id}`;
    case "hide_from_ai": return `hid ${a.id} from the AI${a.detail ? ` ${a.detail}` : ""}`;
    case "show_to_ai": return `made ${a.id} visible to the AI again`;
    case "review": return `reviewed ${a.id}`;
    case "review_changes": return `sent ${a.id} back: "${a.title ?? ""}"`;
    case "ai_review_pass": return `passed the AI review of ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "auto_complete": return `completed ${a.id} under the pre-approved rule${a.detail ? ` (${a.detail})` : ""}`;
    case "hold": return `held ${a.id} for a human review`;
    case "evidence": return `proved ${a.id} ${a.to ?? ""}: "${a.title ?? ""}"`;
    case "recap": return `told what ${a.id} came to: "${a.title ?? ""}"`;
    case "evidence_rejected": return `rejected the proof for ${a.id} ${a.to ?? ""}: "${a.title ?? ""}"`;
    case "unproven": return `could not prove ${a.id} ${a.to ?? ""}: "${a.title ?? ""}"`;
    case "look": return `looked at the screen for ${a.id} ${a.to ?? ""}: "${a.title ?? ""}"`;
    case "before_picture": return `added a picture from before the work to ${a.id} ${a.to ?? ""}`;
    case "room_open": return `opened room ${a.id}: "${a.title ?? ""}"`;
    case "room_post": return `spoke in ${a.id} (${a.detail ?? ""})`;
    case "room_advance": return `ended a round in ${a.id}${a.detail ? ` ${a.detail}` : ""}`;
    case "room_close": return `closed room ${a.id}${a.detail ? ` (${a.detail})` : ""}`;
    case "passkey_added": return "added a passkey for their name";
    case "passkey_signin": return "used a passkey to take their name in a new browser";
    case "unhold": return `let ${a.id} complete under the pre-approved rule again`;
    case "untrust": return `reopened ${a.id}, so ${a.from} is no longer a trusted reviewer`;
    case "ai_review_changes": return `sent ${a.id} back from AI review: "${a.title ?? ""}"`;
    case "claim": return `took ${a.id} and started it`;
    case "handin": return `handed in ${a.id} for review`;
    case "progress": return `on ${a.id}: "${a.title ?? ""}"`;
    case "settings": return `changed board settings (${a.title ?? ""})`;
    case "label_add": return `added label "${a.id}"`;
    case "label_remove": return `removed label "${a.id}"`;
    case "role": return `set ${a.id} to ${a.title}`;
    case "mode": return `made the board ${a.title}`;
    case "policy": return `changed the board policy${a.detail ? ` (${a.detail})` : ""}`;
    case "lifecycle": return `set the board to ${a.title}`;
    case "add_story": return `added story ${a.id} "${a.title ?? ""}"`;
    case "update_story": return `updated story ${a.id}`;
    case "remove_story": return `removed story ${a.id}`;
    case "meta": return `changed the board: ${a.detail ?? "title, columns or settings"}`;
    default: return `${a.op} ${a.id}`;
  }
}

// -- Seen receipts ------------------------------------------------------------
// A person's message counts as seen by an agent once a board reply to that agent carried it; the page shows it, board-watch wakes a chat for the rest.
// The same receipts keep the digest from repeating what an agent was told; AI-side items use their own keys, pruned after a week.

const MAX_SEEN = 1000;

const SHORT_LIVED_SEEN = ["note:", "answer:", "peer:", "ended:", "look:"];

const SHORT_LIVED_MS = 7 * 86_400_000;

/** Keys of what a reply carried: a person's send-back, queued ticket, request, comment (these reach the page as receipts), and the AI-side items. */
export const seenKey = {
  back: (card: string, at: string) => `back:${card}:${at}`,
  queue: (card: string, at: string) => `queue:${card}:${at}`,
  collaborator: (card: BoardCard, actor: string) => `collaborator:${card.id}:${card.collaboratorGrants?.[actor]?.v ?? 0}:${card.waiting ? `wait${card.waiting.v}` : card.claim ? `claim${card.claim.attempt}` : "ready"}`,
  request: (id: string) => `request:${id}`,
  comment: (card: string, id: string) => `comment:${card}:${id}`,
  reject: (card: string, check: string, at: string) => `reject:${card}:${check}:${at}`,
  roomTurn: (room: string, round: number) => `room:${room}:r${round}`,
  roomSynthesis: (room: string) => `room:${room}:synthesis`,
  /** An agent's or the board's comment. */
  note: (card: string, id: string) => `note:${card}:${id}`,
  /** A person's answer to an agent's request. */
  answer: (id: string) => `answer:${id}`,
  /** A ticket waiting for this agent's peer review, since it entered Review. */
  peer: (card: string, at: string) => `peer:${card}:${at}`,
  /** This agent's claim that ran out. */
  ended: (card: string, attempt: number) => `ended:${card}:${attempt}`,
  /** A screen nobody saw, for a screen checker agent, since the check's proof was last set. */
  look: (card: string, check: string, at: string) => `look:${card}:${check}:${at}`,
  decision: (card: string, record: DecisionView) => `decision:${card}:${record.id}:${record.status}:${"hidden" in record ? "0" : `${record.log.at(-1)?.v ?? record.v}.${record.log.length}`}`,
};

/** Stamps what a reply carried to an agent (the first time counts). True when something new was stamped. */
export function recordSeen(state: BoardState, actor: string, keys: string[], ts = now()): boolean {
  const seen = state.seen ?? {};
  let stamped = false;
  for (const k of keys) {
    if (seen[k]?.[actor]) continue;
    seen[k] = { ...seen[k], [actor]: ts };
    stamped = true;
  }
  if (!stamped) return false;
  const cutoff = Date.parse(ts) - SHORT_LIVED_MS;
  for (const [k, by] of Object.entries(seen)) {
    if (SHORT_LIVED_SEEN.some((p) => k.startsWith(p)) && Object.values(by).every((at) => Date.parse(at) < cutoff)) delete seen[k];
  }
  const all = Object.keys(seen);
  for (const k of all.slice(0, Math.max(0, all.length - MAX_SEEN))) delete seen[k];
  state.seen = seen;
  return true;
}

const seenBy = (state: BoardState, key: string, actor: string | undefined): boolean => !!actor && !!state.seen?.[key]?.[actor];

/** The messages people left for this agent that no board reply has carried to it yet. */
export function unseenFor(state: BoardState, actor: string): string[] {
  const delivered: string[] = [];
  summarizeBoard(state, undefined, true, actor, { delivered, everything: true });
  return delivered.filter((k) => !state.seen?.[k]?.[actor]);
}

// -- Lists in a reply -----------------------------------------------------------
// Every list is capped: the first few in full, then "and N more" with their ids (bounded too).

const LIST_CAP = 5;

const ID_CAP = 15;

function idRun(ids: string[], cap = ID_CAP): string {
  return ids.length > cap ? `${ids.slice(0, cap).join(", ")} and ${ids.length - cap} others` : ids.join(", ");
}

/** Bare ids: up to ID_CAP, then a count. */
function capIds(ids: string[]): string {
  return idRun(ids);
}

// An entry may carry the seen key of what it delivers: only entries actually printed are stamped.
type Seen = (key: string, person: boolean) => void;

interface Entry { id: string; key?: string; person?: boolean }

/** Entries on one line: the first LIST_CAP in full, the rest by id. */
function capInline(entries: Array<Entry & { text: string }>, show?: Seen, cap = LIST_CAP): string {
  for (const e of entries.slice(0, cap)) if (e.key) show?.(e.key, !!e.person);
  const shown = entries.slice(0, cap).map((e) => e.text).join(", ");
  return entries.length > cap ? `${shown} and ${entries.length - cap} more: ${idRun(entries.slice(cap).map((e) => e.id))}` : shown;
}

/** Entries one per line, the same way. */
function capRows(entries: Array<Entry & { line: string }>, show?: Seen, cap = LIST_CAP): string[] {
  for (const e of entries.slice(0, cap)) if (e.key) show?.(e.key, !!e.person);
  const out = entries.slice(0, cap).map((e) => `  ${e.line}`);
  if (entries.length > cap) out.push(`  and ${entries.length - cap} more: ${idRun(entries.slice(cap).map((e) => e.id))}`);
  return out;
}

// -- What needs one agent -------------------------------------------------------

interface FreshComment { c: BoardCard; m: BoardComment; mentioned: boolean; key: string; human: boolean }

// Comments for this agent: on its tickets or mentioning it, newer than its own latest comment there.
function freshComments(v: BoardState, actor: string, since: number | undefined, nowMs: number): FreshComment[] {
  const dayAgo = nowMs - 86_400_000;
  const related = (c: BoardCard) => c.owner === actor || c.collaborators?.includes(actor) || c.workers.includes(actor) || (c.contributors ?? []).includes(actor) || c.viewers.includes(actor);
  const out: FreshComment[] = [];
  for (const c of Object.values(v.cards)) {
    const replied = Math.max(-1, ...(c.comments ?? []).filter((m) => m.by === actor).map((m) => m.v));
    for (const m of c.comments ?? []) {
      if (m.by === actor || m.v < replied) continue;
      if (!(since !== undefined ? m.v > since : Date.parse(m.at) > dayAgo)) continue;
      const mentioned = mentionsIn(m.text).includes(actor);
      if (!mentioned && !related(c)) continue;
      const human = m.kind === "human";
      out.push({ c, m, mentioned, human, key: human ? seenKey.comment(c.id, m.id) : seenKey.note(c.id, m.id) });
    }
  }
  return out.sort((a, b) => a.m.v - b.m.v || a.c.id.localeCompare(b.c.id));
}

function decisionNotices(v: BoardState, actor: string): Array<{ c: BoardCard; d: DecisionView; key: string; line: string }> {
  return Object.values(v.cards).flatMap((c) => (c.decisions ?? []).flatMap((id) => {
    const d: DecisionView | undefined = v.decisions?.[id];
    if (!d) return [];
    const related = c.owner === actor || c.collaborators?.includes(actor) || c.workers.includes(actor) || c.viewers.includes(actor) || c.contributors?.includes(actor) || c.waiting?.to === actor
      || (!("hidden" in d) && (d.by === actor || d.answers?.by === actor));
    if (!related) return [];
    const provenance = "hidden" in d ? "details need a person's attention" : d.source === "reported" ? `reported by ${d.by} (AI), not a confirmed human choice` : d.source === "human" ? `human-confirmed; recorded by ${d.by}` : `AI choice recorded by ${d.by}`;
    return [{ c, d, key: seenKey.decision(c.id, d), line: `${c.id} ${d.id} is ${d.status} (${provenance}). Read get_board_state cards: ["${c.id}"], decision: "${d.id}".` }];
  }));
}

function wipOf(v: BoardState, actor: string, nowMs: number = Date.now()): BoardCard[] {
  const env = statusEnvOf(v, nowMs);
  return Object.values(v.cards)
    .filter((c) => kindOfColumn(v, c.column) === "started" && !stageOfColumn(v, c.column) && !c.handedIn && (c.claim ? c.claim.by === actor : c.owner === actor || c.workers.includes(actor)) && cardStatus(c, env).active)
    .sort(workOrder(v));
}

// Work in its column that nobody holds and that waits for this agent (or its person) to claim it again.
function waitingOf(v: BoardState, actor: string, nowMs: number): Array<{ c: BoardCard; w: NonNullable<CardStatus["waiting"]> }> {
  const env = statusEnvOf(v, nowMs);
  return Object.values(v.cards).flatMap((c) => {
    const w = cardStatus(c, env).waiting;
    const mine = w?.to === actor || (!w?.to && (c.owner === actor || c.workers.includes(actor)));
    const collaborator = c.collaborators?.includes(actor) || (c.delegation?.collaborator && c.delegation.to === actor);
    const available = collaborator && !claimRefusal(v, c, actor);
    return w && (!c.queued?.for || c.queued.for === actor) && (collaborator ? available : mine) ? [{ c, w }] : [];
  }).sort((a, b) => workOrder(v)(a.c, b.c));
}

function collaborationsFor(v: BoardState, actor: string): BoardCard[] {
  return Object.values(v.cards).filter((c) => c.collaborators?.includes(actor) && c.owner !== actor && c.claim?.by !== actor
    && !["done", "canceled"].includes(kindOfColumn(v, c.column)) && !stageOfColumn(v, c.column) && !c.handedIn);
}

// A ticket a named reviewer agent can take is offered to the named reviewers only.
function peerReviewsFor(v: BoardState, actor: string | undefined, pendingIds: string[]): BoardCard[] {
  const pending = pendingIds.map((id) => v.cards[id]).filter(Boolean);
  if (!actor) return pending;
  const named = v.policy.aiReviewers ?? [];
  return pending.filter((c) => { const did = implementers(c); return !did.has(actor) && (named.includes(actor) || !named.some((r) => !did.has(r))); });
}

const peerKey = (c: BoardCard) => seenKey.peer(c.id, c.handedIn?.at ?? c.movedAt);

/** For a screen checker agent: the checks on work in Review that nobody saw and it has not looked at yet. */
function screensFor(v: BoardState, actor: string | undefined): Array<{ c: BoardCard; k: AcceptanceCheck; key: string }> {
  if (!actor || !(v.policy.screenCheckers ?? []).includes(actor)) return [];
  return Object.values(v.cards).filter((c) => stageOfColumn(v, c.column) && !implementers(c).has(actor))
    .flatMap((c) => unseenChecks(c).filter((k) => !k.look).map((k) => ({ c, k, key: seenKey.look(c.id, k.id, k.evidence?.at ?? k.unproven?.at ?? c.movedAt) })));
}

/** What still waits on this agent as a named reviewer or screen checker, told before or not: a scheduled sweep wakes it for these. */
export function waitingFor(state: BoardState, actor: string): string[] {
  const v = viewFor(state, true);
  const reviews = (v.policy.aiReviewers ?? []).includes(actor) ? peerReviewsFor(v, actor, boardHealth(v, Date.now()).aiReviewPending).map(peerKey) : [];
  return [...reviews, ...screensFor(v, actor).map((s) => s.key)];
}

function answersFor(v: BoardState, actor: string, since: number | undefined, nowMs: number): BoardRequest[] {
  const dayAgo = nowMs - 86_400_000;
  return Object.values(v.requests ?? {}).filter((r) => r.to === "human" && r.by === actor && r.status === "done" && r.resolvedBy !== actor
    && (since !== undefined ? r.v > since : Date.parse(r.resolvedAt ?? r.at) > dayAgo));
}

function claimLeft(v: BoardState, cl: CardClaim, nowMs: number): string {
  return `${leftText(claimEndsAt(v, cl) - nowMs)} (${cl.declared ? "the time you declared; op extend for more" : `${v.policy.claimSilenceHours} h after your last write; declare hours, or op heartbeat, on long runs`})`;
}

/** The digest for a reader: what needs it first, then the board's state, then what changed. */
export function summarizeBoard(state: BoardState, since?: number, forAi = true, actor?: string, opts: { guide?: boolean; delivered?: string[]; shown?: string[]; everything?: boolean } = {}): string {
  const nowMs = Date.now();
  const v = viewFor(state, forAi);
  const h = boardHealth(v, nowMs);
  const cols = v.columns.map((c) => `${c.label} ${h.byColumn[c.id] ?? 0}`).join(", ");
  const kindOf = (colId: string) => kindOfColumn(v, colId);
  const brief = (c: BoardCard) => `${c.id} [${c.priority ?? "none"}] "${c.title}"`;
  // A message this reader was already given is not repeated (everything: list it anyway, for unseenFor).
  const old = (key: string) => !opts.everything && seenBy(state, key, actor);
  const show = (key: string, person: boolean) => { opts.shown?.push(key); if (person) opts.delivered?.push(key); };
  const lines: string[] = [];
  lines.push(`Board "${v.title}" (${v.boardId}) v${v.version}${v.mode === "shared" ? ", shared" : ""}: ${h.total} cards - ${cols}.`);
  if (since !== undefined && since > v.version) lines.push(`The board is at v${v.version}, older than the v${since} you last read: it was restored or replaced. Read it again without sinceVersion and re-plan from that.`);
  if (v.lifecycle.status !== "hot") lines.push(`BOARD IS ${v.lifecycle.status.toUpperCase()}${v.lifecycle.by ? ` (by ${v.lifecycle.by})` : ""}; no changes accepted until a human reopens it.`);
  // Nothing changed since the reader's last read: what needs it, not the standing lists again.
  if (actor && since !== undefined && since <= v.version && !v.activity.some((a) => a.v > since) && !(forAi && hiddenSince(state, since).length) && !(v.guide && v.guide.v > since)) {
    lines.push(...needsYou(state, actor, { shown: opts.shown, delivered: opts.delivered }), `No changes since v${since}.`);
    return lines.join("\n");
  }
  if (v.guide && opts.guide !== false && (since === undefined || v.guide.v > since)) {
    lines.push(`BOARD GUIDE ${v.guide.byKind === "ai" ? `(drafted by ${v.guide.by}, an AI; the humans can change it under People and settings)` : `from ${v.guide.by}`}, follow it:\n  ${v.guide.text.replace(/\n/g, "\n  ")}`);
  }
  if (v.mode === "shared" && !v.admin) lines.push(`This shared board has no admin yet: a human claims it from the banner on the board page.`);
  if (actor) {
    const decisions = decisionNotices(v, actor).filter((d) => !old(d.key));
    if (decisions.length) {
      lines.push("DECISIONS FOR YOU:");
      lines.push(...capRows(decisions.map((d) => ({ id: d.c.id, key: d.key, person: true, line: d.line })), show));
    }
    const fresh = freshComments(v, actor, since, nowMs).filter((f) => !old(f.key));
    if (fresh.length) {
      const shown = fresh.slice(-LIST_CAP);
      lines.push(`NEW COMMENTS for you:`);
      // A person's words reach the agent whole; an agent's are cut, visibly.
      for (const f of shown) {
        lines.push(`  ${f.c.id} ${f.mentioned ? "@you " : ""}by ${f.m.by} (${f.m.kind}) ${relTime(f.m.at, nowMs)}: "${f.human ? f.m.text : clip(f.m.text, 240)}"`);
        show(f.key, f.human);
      }
      const rest = fresh.slice(0, -LIST_CAP);
      if (rest.length) lines.push(`  and ${rest.length} more on ${idRun([...new Set(rest.map((f) => f.c.id))])} (the next read shows them)`);
    }
  }
  if (actor) {
    const mine = wipOf(v, actor, nowMs);
    if (mine.length) {
      lines.push(`YOUR WORK IN PROGRESS:`);
      for (const c of mine.slice(0, LIST_CAP)) {
        const last = c.reviews?.[c.reviews.length - 1];
        const cl = c.claim?.by === actor ? c.claim : undefined;
        const idle = !cl && nowMs - lastTouched(c) > IDLE_AFTER_MS;
        let back = "";
        if (last?.verdict === "changes") {
          const key = seenKey.back(c.id, last.at);
          const person = last.kind === "human";
          if (person && old(key)) back = `; SENT BACK by ${last.by} (you have the note; it is on the ticket)`;
          else { back = `; SENT BACK by ${last.by}: "${person ? last.note ?? "" : clip(last.note ?? "", 160)}"`; if (person) show(key, true); }
        }
        lines.push(`  ${brief(c)} started ${relTime(c.startedAt ?? c.movedAt, nowMs)}, last touched ${relTime(new Date(lastTouched(c)).toISOString(), nowMs)}${idle ? " - IDLE" : ""}${cl ? `; your claim ends ${claimLeft(v, cl, nowMs)}` : ""}${back}`);
        for (const k of (c.checks ?? []).filter((x) => x.rejected && !x.evidence)) {
          const key = seenKey.reject(c.id, k.id, k.rejected!.at);
          if (old(key)) { lines.push(`    ${k.id}: ${k.rejected!.by} rejected the proof (you have the reason; it is on the ticket). Prove it again with op evidence.`); continue; }
          lines.push(`    ${k.id} "${clip(k.text, 100)}": ${k.rejected!.by} rejected the proof ("${clip(k.rejected!.was, 160)}"): "${k.rejected!.reason}". Prove it again with op evidence.`);
          show(key, true);
        }
      }
      if (mine.length > LIST_CAP) lines.push(`  and ${mine.length - LIST_CAP} more: ${idRun(mine.slice(LIST_CAP).map((c) => c.id))}`);
    }
    const endedAll = Object.values(v.cards).flatMap((c) => (c.expired ?? []).filter((e) => e.by === actor && !e.cleared).map((e) => ({ c, e })));
    const pickup = waitingOf(v, actor, nowMs).filter(({ c, w }) => w.kind === "returned" || !endedAll.some((x) => x.c.id === c.id));
    if (pickup.length) {
      lines.push(`WAITING FOR YOUR PICKUP (nobody is working on these; claim one with op claim when you start it):`);
      lines.push(...capRows(pickup.map(({ c, w }) => {
        const key = w.kind === "returned" ? seenKey.back(c.id, w.at) : seenKey.ended(c.id, w.attempt);
        const last = c.reviews?.[c.reviews.length - 1];
        const person = last?.kind === "human" && last.at === w.at;
        const text = w.kind === "returned"
          ? (old(key) ? `${w.by} sent it back ${relTime(w.at, nowMs)} (you have the note; it is on the ticket)` : `${w.by} sent it back ${relTime(w.at, nowMs)}: "${person ? last!.note ?? w.reason : clip((last?.at === w.at ? last.note : undefined) ?? w.reason, 160)}"`)
          : `the claim ended ${relTime(w.at, nowMs)} (${w.reason}); the work is kept`;
        return { id: c.id, key, person: true, line: `${brief(c)} ${text}` };
      }), show));
      for (const { c } of pickup) {
        for (const k of (c.checks ?? []).filter((x) => x.rejected && !x.evidence)) {
          const key = seenKey.reject(c.id, k.id, k.rejected!.at);
          if (old(key)) { lines.push(`    ${c.id} ${k.id}: ${k.rejected!.by} rejected the proof (you have the reason; it is on the ticket). Prove it again with op evidence.`); continue; }
          lines.push(`    ${c.id} ${k.id} "${clip(k.text, 100)}": ${k.rejected!.by} rejected the proof ("${clip(k.rejected!.was, 160)}"): "${k.rejected!.reason}". Prove it again with op evidence.`);
          show(key, true);
        }
      }
    }
    const ended = endedAll.filter(({ c, e }) => !old(seenKey.ended(c.id, e.attempt)));
    const told = endedAll.filter((x) => !ended.includes(x) && x.e.cause !== "dropped");
    if (told.length) lines.push(`Your claims that ended earlier (you were told why; read and claim again to continue): ${capIds([...new Set(told.map(({ c }) => c.id))])}.`);
    if (ended.length) {
      lines.push(`YOUR CLAIM ENDED (read the ticket again, and claim it before writing on it):`);
      lines.push(...capRows(ended.map(({ c, e }) => ({
        id: c.id, key: seenKey.ended(c.id, e.attempt), person: true,
        line: `${c.id} "${clip(c.title, 60)}" at ${utcTime(e.at)}: ${e.reason}${e.cause === "dropped" ? "; it was dropped, leave it" : e.cause === "decision" ? "; your work is still on it: the answer reaches you as a comment, then claim it again" : e.kept ? "; your work is still on it: claim it again to continue it" : "; your changes were rolled back"}.`,
      })), show));
    }
  }
  const openAll = Object.values(v.requests ?? {}).filter((r) => r.status === "open").sort((a, b) => a.at.localeCompare(b.at));
  // What this reader has not been given yet comes first, so the cap never hides it.
  const open = openAll.filter((r) => r.to !== "human").sort((a, b) => Number(old(seenKey.request(a.id))) - Number(old(seenKey.request(b.id))));
  if (open.length) {
    lines.push(`OPEN REQUESTS FOR YOU from humans:`);
    lines.push(...capRows(open.map((r) => {
      const key = seenKey.request(r.id);
      if (old(key)) return { id: r.id, line: `${r.id} by ${r.by}${r.card ? ` on ${r.card}` : ""} (you have it; still open)` };
      return { id: r.id, key, person: true, line: `${r.id} by ${r.by} ${relTime(r.at, nowMs)}${r.card ? ` on ${r.card}` : ""}: "${r.text}"` };
    }), show));
  }
  if (actor) {
    const openRooms = Object.values(v.rooms ?? {}).filter((r) => r.status === "open");
    for (const r of openRooms) {
      const me = r.participants.find((p) => p.actor === actor);
      if (me && roomWaitingOn(r).includes(actor)) {
        lines.push(`YOUR TURN in ${r.id} "${r.title}" (round ${r.round} of ${r.limits.rounds}${r.round === 1 ? ", blind: answer on your own" : ""}; your role: ${me.role}; at most ${r.limits.words} words).`);
        show(seenKey.roomTurn(r.id, r.round), true);
      }
      if (r.chair === actor && roomPhase(r) === "synthesis") {
        lines.push(`${r.id} WAITS FOR YOUR SYNTHESIS as its chair.`);
        show(seenKey.roomSynthesis(r.id), true);
      }
    }
    const others = openRooms.filter((r) => r.chair !== actor && !r.participants.some((p) => p.actor === actor));
    if (others.length) lines.push(`Open rooms: ${capInline(others.map((r) => ({ id: r.id, text: `${r.id} "${clip(r.question, 60)}" (${roomPhase(r) === "round" ? `round ${r.round} of ${r.limits.rounds}` : "waiting for its synthesis"})` })))}.`);
  }
  if (actor) {
    const answers = answersFor(v, actor, since, nowMs).filter((r) => !old(seenKey.answer(r.id)));
    if (answers.length) {
      lines.push(`ANSWERS FOR YOU from humans:`);
      lines.push(...capRows(answers.map((r) => ({ id: r.id, key: seenKey.answer(r.id), line: `${r.id}${r.card ? ` on ${r.card}` : ""} "${clip(r.text, 120)}" -> ${r.resolvedBy}: "${r.note ?? "(no note)"}"` })), show));
    }
  }
  const toHumans = openAll.filter((r) => r.to === "human");
  if (toHumans.length) lines.push(`Waiting on a human to answer: ${capInline(toHumans.map((r) => ({ id: r.id, text: `${r.id}${r.card ? ` (${r.card})` : ""} "${clip(r.text, 80)}"` })))}.`);
  if (h.aiReviewPending.length) {
    const forMe = peerReviewsFor(v, actor, h.aiReviewPending);
    const mineWaiting = actor ? h.aiReviewPending.map((id) => v.cards[id]).filter((c) => implementers(c).has(actor)) : [];
    if (forMe.length) {
      // A named reviewer agent gets these as messages for it, so its board watcher wakes it.
      const named = !!actor && (v.policy.aiReviewers ?? []).includes(actor);
      lines.push(named ? `REVIEWS FOR YOU, a person made you this board's reviewer agent (a fresh subagent on a mid-size model is enough; how: help "review"):` : `AI PEER REVIEW NEEDED (not your work; a fresh subagent on a mid-size model is enough; how: help "review"):`);
      lines.push(...capRows(forMe.map((c) => ({ id: c.id, key: peerKey(c), person: named, line: `${brief(c)} by ${[...implementers(c)].join(", ") || c.movedBy}, waiting ${relTime(c.movedAt, nowMs).replace(" ago", "")}` })), show));
    }
    const theirs = actor ? h.aiReviewPending.filter((id) => !implementers(v.cards[id]).has(actor) && !forMe.some((c) => c.id === id)) : [];
    if (theirs.length) lines.push(`Reviews waiting for the board's reviewer agent (you may take one it is slow on): ${capIds(theirs)}.`);
    const ready = actor ? Object.values(v.cards).filter((c) => implementers(c).has(actor) && !autoCompleteBlocker(state, state.cards[c.id] ?? c)) : [];
    if (ready.length) lines.push(`READY TO COMPLETE (a trusted reviewer passed these with high confidence and advises a quick look; board policy permits completion without a person): ${capIds(ready.map((c) => c.id))}.`);
    if (mineWaiting.length) lines.push(`Your work waiting for another AI's review: ${capIds(mineWaiting.map((c) => c.id))} (never review it yourself).`);
  }
  const screens = screensFor(v, actor);
  if (screens.length) {
    lines.push(`SCREENS TO CHECK FOR YOU, a person made you this board's screen checker (open each screen yourself, take a new picture, then op evidence with look; how: help "review"):`);
    lines.push(...capRows(screens.map(({ c, k, key }) => ({ id: c.id, key, person: true, line: `${c.id} ${k.id} "${clip(k.text, 100)}": ${k.unproven && !k.evidence ? `not proven (${clip(k.unproven.reason, 80)})` : "proven in words only"}` })), show));
  }
  const queueMine = h.queued.filter((id) => {
    const c = v.cards[id];
    if (!actor) return true;
    if (c.queued?.for) return c.queued.for === actor;
    return !c.owner || c.owner === actor || !isAiActor(v, c.owner);
  });
  const queueOthers = h.queued.filter((id) => !queueMine.includes(id));
  // What the claim op would say, shown beside anything this agent is told to claim.
  const why = (c: BoardCard) => { const no = actor ? claimRefusal(state, state.cards[c.id] ?? c, actor) : null; return no ? ` (not yet: ${clip(no.message, 120)})` : ""; };
  const continues = (c: BoardCard) => (c.resume && c.resume.from !== actor ? ` (continues ${c.resume.from}'s work)` : "");
  if (queueMine.length) {
    lines.push(`AI QUEUE, humans asked for these (claim the first when your current work is done):`);
    lines.push(...capRows(queueMine.map((id) => {
      const c = v.cards[id];
      const key = c.queued?.at ? seenKey.queue(c.id, c.queued.at) : undefined;
      if (c.queued?.for) return { id, key, person: true, line: `${brief(c)}${c.queued.now ? " NOW" : ""} queued for you by ${c.queued.by}${c.owner && c.owner !== actor ? ` (owner ${c.owner})` : ""}${continues(c)}${why(c)}` };
      return { id, key, person: true, line: `${brief(c)}${c.queued?.now ? " NOW" : ""}${c.owner ? ` for ${c.owner}` : ""} queued by ${c.queued?.by} ${relTime(c.queued?.at ?? c.updatedAt, nowMs)}${continues(c)}${why(c)}` };
    }), show));
  }
  if (queueOthers.length) lines.push(`Queued for other agents: ${capInline(queueOthers.map((id) => ({ id, text: `${id} (for ${v.cards[id].queued?.for ?? v.cards[id].owner})` })))}.`);
  if (actor) {
    const mineToStart = Object.values(v.cards).filter((c) => c.owner === actor && !c.queued && (kindOf(c.column) === "unstarted" || kindOf(c.column) === "backlog")).sort(workOrder(v));
    const assigned = mineToStart.filter((c) => v.policy.aiAutoPick || humanAssigned(state, state.cards[c.id] ?? c, actor));
    const handed = mineToStart.filter((c) => !assigned.includes(c));
    if (handed.length) lines.push(`HANDED TO YOU by another agent: ${capIds(handed.map((c) => c.id))}. This board starts only work a human queued or assigned: ask a human to queue it for you, or hand it back.`);
    if (assigned.length) lines.push(`ASSIGNED TO YOU, not started yet (claim when ready): ${capInline(assigned.map((c) => ({ id: c.id, text: `${c.id} [${c.priority ?? "none"}] "${clip(c.title, 60)}"${continues(c)}${why(c)}` })))}.`);
  }
  if (actor) {
    const collaboration = collaborationsFor(v, actor);
    if (collaboration.length) lines.push(`COLLABORATION FOR YOU (permission to help, not active work; claim unclaimed work when ready; the owner stays): ${capInline(collaboration.map((c) => ({ id: c.id, key: seenKey.collaborator(c, actor), person: true, text: `${c.id} "${clip(c.title, 60)}" (owner ${c.owner ?? "unassigned"})${c.claim ? `; ${c.claim.by} is working: coordinate by comment or handoff` : why(c)}` })), show)}.`);
  }
  // A named reviewer or screen checker with work of that kind waiting is not offered new tickets.
  const roleWork = !!actor && (screens.length > 0 || ((v.policy.aiReviewers ?? []).includes(actor) && peerReviewsFor(v, actor, h.aiReviewPending).length > 0));
  if (actor && v.policy.aiAutoPick && v.lifecycle.status === "hot" && !roleWork) {
    const next = Object.values(v.cards)
      .filter((c) => kindOf(c.column) === "unstarted" && !c.queued && !c.flag && (!c.owner || c.owner === actor) && !claimRefusal(state, state.cards[c.id] ?? c, actor))
      .sort(workOrder(v))
      .slice(0, LIST_CAP);
    if (next.length) lines.push(`NEXT UP from To Do (you may pick on your own; claim to start): ${next.map((c) => `${c.id} [${c.priority ?? "none"}] "${clip(c.title, 60)}"${continues(c)}`).join("; ")}.`);
  }
  if (h.missingDescription.length) lines.push(`NEEDS A FULL DESCRIPTION (all four sections, under ${v.policy.maxDescriptionWords} words) before it can be worked: ${capIds(h.missingDescription)}.`);
  const overdue = h.aiReviewPending.filter((id) => aiReviewOverdue(v, v.cards[id], nowMs));
  if (h.inReview.length || overdue.length) lines.push(`Awaiting human review: ${capInline([
    ...h.inReview.map((id) => { const r = v.cards[id]?.aiReview; return { id, text: r?.status === "passed" && r.confidence ? `${id} (AI: ${r.confidence} confidence, ${r.effort === "glance" ? "glance" : "read"}${r.session === "same" ? ", same chat" : ""}${v.cards[id]?.autoAt ? `; completes itself at ${utcTime(v.cards[id].autoAt!)} unless a human holds it` : ""})` : id }; }),
    ...overdue.map((id) => ({ id, text: `${id} (no AI review after ${v.policy.aiReviewWaitHours} h; a person may approve it without one)` })),
  ])}.`);
  if (h.doneWithOpenBugs.length) lines.push(`DONE BUT A BUG UNDER IT IS STILL OPEN (a human decides whether to reopen): ${capIds(h.doneWithOpenBugs)}.`);
  if (h.finishedLate.length) lines.push(`Finished after the due date (last 14 days): ${capIds(h.finishedLate)}.`);
  const waitingOthers = h.waiting.filter((id) => !actor || !waitingOf(v, actor, nowMs).some((x) => x.c.id === id));
  if (waitingOthers.length) lines.push(`WAITING FOR PICKUP, nobody is working on these (sent back or their claim ended): ${capInline(waitingOthers.map((id) => { const w = statusOf(v, v.cards[id], nowMs).waiting; return { id, text: `${id}${w?.to ?? v.cards[id].owner ? ` (${w?.to ?? v.cards[id].owner})` : ""}` }; }))}.`);
  if (h.idle.length) lines.push(`IN PROGRESS BUT IDLE for over a day: ${capInline(h.idle.map((id) => ({ id, text: `${id}${v.cards[id].owner ? ` (${v.cards[id].owner})` : ""}` })))}.`);
  if (v.policy.aiNeedsApproval && h.awaitingApproval.length) lines.push(`Not yet approved for AI work (do not touch): ${h.awaitingApproval.length} ticket(s)${h.awaitingApproval.length <= 12 ? `: ${h.awaitingApproval.join(", ")}` : ""}.`);
  const flags: string[] = [];
  if (h.flagged.length) flags.push(`FLAGGED: ${capInline(h.flagged.map((id) => ({ id, text: `${id} ("${clip(v.cards[id]?.flag ?? "", 60)}")` })))}`);
  if (h.late.length) flags.push(`LATE: ${capIds(h.late)}`);
  if (h.stale.length) flags.push(`STALE (>${v.staleAfterDays}d without moving): ${capIds(h.stale)}`);
  if (h.blocked.length) flags.push(`BLOCKED: ${capIds(h.blocked)}`);
  if (h.dueSoon.length) flags.push(`due within 7d: ${capIds(h.dueSoon)}`);
  if (flags.length) lines.push(flags.join(". ") + ".");
  const alignment = Object.values(v.cards).filter((c) => statusOf(v, c, nowMs).phase === "alignment");
  if (alignment.length) lines.push(`ALIGNMENT NEEDED (read the ticket's current requirements and decisions before acting): ${capIds(alignment.map((c) => c.id))}.`);
  const asks = Object.values(v.cards).filter((c) => c.decision && kindOf(c.column) !== "done" && kindOf(c.column) !== "canceled");
  if (asks.length) lines.push(`WAITING FOR A PERSON'S DECISION (do not start these; the answer reaches you as a comment): ${capInline(asks.map((c) => ({ id: c.id, text: `${c.id} ("${clip(c.decision!.ask, 80)}")` })))}.`);
  // Stories, labels and the estimate unit come with a full read; a read since a version leaves them out.
  if (since === undefined) {
    const storyIds = Object.keys(v.stories);
    if (storyIds.length) lines.push(`${storyIds.length} stor${storyIds.length === 1 ? "y" : "ies"}: ${capIds(storyIds)}.`);
    const labelNames = Object.keys(v.labels);
    if (labelNames.length) lines.push(`Labels in use: ${capIds(labelNames)}.`);
    if (Object.values(v.cards).some((c) => typeof c.estimate === "number")) lines.push(`Estimates are in ${v.estimateUnit}.`);
  }
  const hidden = forAi ? Object.values(state.cards).filter((c) => c.hiddenFromAi).length : 0;
  if (hidden) lines.push(`${hidden} ticket(s) are hidden from you by the board admin.`);
  const locked = Object.entries(v.locks);
  if (locked.length) lines.push(`Being moved right now: ${capInline(locked.map(([id, l]) => ({ id, text: `${id} by ${l.actor}` })))}.`);
  if (since !== undefined) {
    const acts = v.activity.filter((a) => a.v > since && (!forAi || !state.cards[a.id]?.hiddenFromAi));
    const gone = forAi ? hiddenSince(state, since) : [];
    if (gone.length) lines.push(`NO LONGER VISIBLE TO YOU since v${since} (a human hid or removed them; drop them from your plan and notes): ${idRun(gone, 20)}.`);
    if (!acts.length) lines.push(gone.length ? `No other changes since v${since}.` : `No changes since v${since}.`);
    else {
      const CHANGE_CAP = 20;
      lines.push(`Changes since v${since} (${acts.length}${acts.length > CHANGE_CAP ? `, the last ${CHANGE_CAP} here; read with full: true for all` : ""}):`);
      for (const a of acts.slice(-CHANGE_CAP)) lines.push(`  v${a.v} ${relTime(a.ts, nowMs)} ${a.actor}: ${describeActivity(a, v.actors)}`);
    }
  }
  return lines.join("\n");
}

/** A write reply's "needs you" block: work in progress, reviews waiting, open requests (each capped) and a count of what is new; never the whole digest. */
export function needsYou(state: BoardState, actor: string, opts: { shown?: string[]; delivered?: string[] } = {}): string[] {
  const nowMs = Date.now();
  const v = viewFor(state, true);
  const h = boardHealth(v, nowMs);
  const show = (key: string, person: boolean) => { opts.shown?.push(key); if (person) opts.delivered?.push(key); };
  const lines: string[] = [];
  const decisions = decisionNotices(v, actor).filter((d) => !seenBy(state, d.key, actor));
  if (decisions.length) lines.push(`DECISIONS FOR YOU: ${capInline(decisions.map((d) => ({ id: d.c.id, key: d.key, person: true, text: `${d.c.id} ${d.d.id} (${d.d.status})` })), show)}. Read the ticket before acting.`);
  const alignment = Object.values(v.cards).filter((c) => (c.owner === actor || c.workers.includes(actor) || c.waiting?.to === actor) && statusOf(v, c, nowMs).phase === "alignment");
  if (alignment.length) lines.push(`NEEDS ALIGNMENT: ${capIds(alignment.map((c) => c.id))}. Settlement waits for a choice or fresh instructions and proof.`);
  const collaboration = collaborationsFor(v, actor).filter((c) => !seenBy(state, seenKey.collaborator(c, actor), actor));
  if (collaboration.length) lines.push(`COLLABORATION FOR YOU: ${capInline(collaboration.map((c) => {
    const no = claimRefusal(state, state.cards[c.id] ?? c, actor);
    return { id: c.id, key: seenKey.collaborator(c, actor), person: true, text: `${c.id}${no ? ` (not yet: ${clip(no.message, 120)})` : " (claim when ready; owner stays)"}` };
  }), show)}. Read the ticket first.`);
  const mine = wipOf(v, actor, nowMs);
  const pickup = waitingOf(v, actor, nowMs);
  if (pickup.length) {
    for (const { c, w } of pickup) if (w.kind === "returned") show(seenKey.back(c.id, w.at), true);
    lines.push(`WAITING FOR YOUR PICKUP: ${capIds(pickup.map(({ c }) => c.id))} (op claim when you start).`);
  }
  if (mine.length) {
    lines.push(`YOUR WORK IN PROGRESS: ${capInline(mine.map((c) => {
      const cl = c.claim?.by === actor ? c.claim : undefined;
      const last = c.reviews?.[c.reviews.length - 1];
      const back = last?.verdict === "changes" ? `, sent back by ${last.by}` : "";
      return { id: c.id, text: `${c.id}${cl ? ` (claim ends ${leftText(claimEndsAt(v, cl) - nowMs)}${back})` : back ? ` (${back.slice(2)})` : ""}` };
    }))}.`);
  }
  const reviews = peerReviewsFor(v, actor, h.aiReviewPending);
  if (reviews.length) {
    const named = (v.policy.aiReviewers ?? []).includes(actor);
    for (const c of reviews.slice(0, ID_CAP)) show(peerKey(c), named);
    lines.push(`${named ? "REVIEWS FOR YOU as the board's reviewer agent" : "AI PEER REVIEW NEEDED (not your work)"}: ${capIds(reviews.map((c) => c.id))}.`);
  }
  const screens = screensFor(v, actor);
  if (screens.length) {
    for (const s of screens.slice(0, ID_CAP)) show(s.key, true);
    lines.push(`SCREENS TO CHECK FOR YOU as the board's screen checker: ${capIds(screens.map((s) => `${s.c.id} ${s.k.id}`))}.`);
  }
  const had = (r: BoardRequest) => Number(seenBy(state, seenKey.request(r.id), actor));
  const open = Object.values(v.requests ?? {}).filter((r) => r.status === "open" && r.to !== "human").sort((a, b) => had(a) - had(b) || a.at.localeCompare(b.at));
  if (open.length) {
    lines.push(`OPEN REQUESTS FOR YOU: ${capInline(open.map((r) => {
      const key = seenKey.request(r.id);
      if (seenBy(state, key, actor)) return { id: r.id, text: r.id };
      return { id: r.id, key, person: true, text: `${r.id} by ${r.by}${r.card ? ` on ${r.card}` : ""}: "${r.text}"` };
    }), show)}.`);
  }
  const fresh = newFor(state, v, actor, nowMs);
  if (fresh) lines.push(`NEW FOR YOU (read it with get_board_state): ${fresh}.`);
  return lines;
}

// What this agent was not told yet, as counts with ids; empty when nothing is new.
function newFor(state: BoardState, v: BoardState, actor: string, nowMs: number): string {
  const unseen = (key: string) => !seenBy(state, key, actor);
  const parts: string[] = [];
  const group = (what: string, ids: string[]) => { if (ids.length) parts.push(`${ids.length} ${what}${ids.length === 1 ? "" : "s"} (${capIds([...new Set(ids)])})`); };
  group("decision", decisionNotices(v, actor).filter((d) => unseen(d.key)).map((d) => `${d.c.id} ${d.d.id}`));
  group("comment", freshComments(v, actor, undefined, nowMs).filter((f) => unseen(f.key)).map((f) => f.c.id));
  group("collaboration", collaborationsFor(v, actor).filter((c) => unseen(seenKey.collaborator(c, actor))).map((c) => c.id));
  const wip = wipOf(v, actor, nowMs);
  group("returned ticket", waitingOf(v, actor, nowMs).filter(({ c, w }) => w.kind === "returned" && unseen(seenKey.back(c.id, w.at))).map(({ c }) => c.id));
  group("send-back", wip.filter((c) => { const r = c.reviews?.[c.reviews.length - 1]; return r?.verdict === "changes" && r.kind === "human" && unseen(seenKey.back(c.id, r.at)); }).map((c) => c.id));
  group("rejected proof", wip.flatMap((c) => (c.checks ?? []).filter((k) => k.rejected && !k.evidence && unseen(seenKey.reject(c.id, k.id, k.rejected.at))).map(() => c.id)));
  group("answer", answersFor(v, actor, undefined, nowMs).filter((r) => unseen(seenKey.answer(r.id))).map((r) => r.id));
  group("request", Object.values(v.requests ?? {}).filter((r) => r.status === "open" && r.to !== "human" && unseen(seenKey.request(r.id))).map((r) => r.id));
  group("queued ticket", Object.values(v.cards).filter((c) => c.queued?.at && (c.queued.for ? c.queued.for === actor : !c.owner || c.owner === actor || !isAiActor(v, c.owner)) && unseen(seenKey.queue(c.id, c.queued.at))).map((c) => c.id));
  group("review waiting", peerReviewsFor(v, actor, boardHealth(v, nowMs).aiReviewPending).filter((c) => unseen(peerKey(c))).map((c) => c.id));
  group("screen to check", screensFor(v, actor).filter((s) => unseen(s.key)).map((s) => s.c.id));
  group("ended claim", Object.values(v.cards).flatMap((c) => (c.expired ?? []).filter((e) => e.by === actor && !e.cleared && unseen(seenKey.ended(c.id, e.attempt))).map(() => c.id)));
  const rooms = Object.values(v.rooms ?? {}).filter((r) => r.status === "open" && ((r.participants.some((p) => p.actor === actor) && roomWaitingOn(r).includes(actor) && unseen(seenKey.roomTurn(r.id, r.round)))
    || (r.chair === actor && roomPhase(r) === "synthesis" && unseen(seenKey.roomSynthesis(r.id)))));
  group("room turn", rooms.map((r) => r.id));
  return parts.join(", ");
}

/** When the earliest claim this agent holds ends, after `nowMs` (Infinity when none): a watcher wakes itself then. */
export function nextClaimEnd(state: BoardState, actor: string, nowMs: number = Date.now()): number {
  let next = Infinity;
  for (const c of Object.values(viewFor(state, true).cards)) {
    if (c.claim?.by !== actor) continue;
    const end = claimEndsAt(state, c.claim);
    if (end > nowMs && end < next) next = end;
  }
  return next;
}

/** "Anything for me?" in one short line, without marking anything as seen. */
export function peekBoard(state: BoardState, actor: string): string {
  const nowMs = Date.now();
  const v = viewFor(state, true);
  const fresh = newFor(state, v, actor, nowMs);
  const claims = Object.values(v.cards).filter((c) => c.claim?.by === actor).map((c) => `${c.id} ends ${leftText(claimEndsAt(v, c.claim!) - nowMs)}`);
  const claimTxt = claims.length ? ` Your claim${claims.length === 1 ? "" : "s"}: ${capIds(claims)}.` : "";
  return fresh
    ? `Board v${v.version}, new for ${actor}: ${fresh}. Read it with get_board_state.${claimTxt}`
    : `Board v${v.version}: nothing new for ${actor} since your last read.${claimTxt}`;
}
