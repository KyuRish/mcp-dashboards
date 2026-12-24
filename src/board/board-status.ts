// One reading of where a ticket stands right now, shared by the digest, the health counts, the page and the exports.
// Pure and free of imports: each reader passes in its own column rules.

export type StatusColumnKind = "backlog" | "unstarted" | "started" | "done" | "canceled";

export interface StatusWaiting {
  kind: "returned" | "ended";
  by: string; at: string; reason: string;
  to?: string; from?: string;
  attempt: number; v: number;
  note?: string;
}

export interface StatusProgress { note: string; by: string; at: string; order?: number; v?: number; attempt?: number; }

export interface StatusCard {
  id?: string;
  column: string;
  decision?: unknown;
  handedIn?: { by: string; at: string; order?: number };
  claim?: { by: string; attempt: number; at: string; v: number; order?: number; origin?: "unrecorded" };
  waiting?: StatusWaiting;
  progress?: StatusProgress;
  reviews?: Array<{ at: string; order?: number }>;
  aiReview?: { status: string };
  owner?: string; workers?: string[]; movedOrder?: number;
  movedAt: string; movedBy?: string;
}

export interface StatusEnv {
  nowMs: number;
  kindOf(column: string): StatusColumnKind;
  stageOf(column: string): "ai" | "human" | undefined;
  isHuman?(actor: string): boolean;
  alignment?(card: StatusCard): "pending" | "open" | undefined;
  claimEnds(claim: NonNullable<StatusCard["claim"]>): number;
}

export type StatusPhase = "finished" | "dropped" | "not_started" | "question" | "alignment" | "review" | "waiting" | "working" | "direct";

export interface CardStatus {
  phase: StatusPhase;
  /** The state in words a person reads first. */
  label: string;
  /** Sent back, or its claim ended (also when the clock ended it and the board has not saved that yet). */
  waiting?: StatusWaiting & { virtual?: boolean };
  /** The agent holding a live claim. */
  holder?: string;
  /** Time left on the live claim; unrelated to how old the progress note is. */
  claimLeftMs?: number;
  /** Progress that is still true: written after the latest claim, return, review, hand-in and move. */
  now?: StatusProgress;
  /** Progress from before that, kept as dated history. */
  earlier?: StatusProgress;
  noteAgeMs?: number;
  /** Someone is working on it now (a live claim, or a person working on it directly). Waiting work is not. */
  active: boolean;
  /** Started and not finished: counts toward flow work in progress and cycle time, waiting or not. */
  flow: boolean;
}

interface Mark { at: string; order?: number; v?: number; attempt?: number; claim?: boolean; moved?: boolean }

// Persisted event order resolves equal clocks and versions. Legacy notes use their recorded attempt or time.
function writtenAfter(p: StatusProgress, e: Mark, movedBy?: string): boolean {
  if (p.order !== undefined && e.order !== undefined) return p.order > e.order;
  if (p.v !== undefined && e.v !== undefined) {
    if (p.v !== e.v) return p.v > e.v;
    return !!e.claim && p.attempt !== undefined && p.attempt === e.attempt;
  }
  const a = Date.parse(p.at), b = Date.parse(e.at);
  if (a !== b) return a > b;
  if (e.claim) return p.attempt !== undefined && p.attempt === e.attempt;
  if (e.moved) return !!movedBy && p.by === movedBy;
  return false;
}

export function progressIsCurrent(card: StatusCard, progress: StatusProgress, waiting?: StatusWaiting): boolean {
  const marks: Mark[] = [{ at: card.movedAt, order: card.movedOrder, moved: true }];
  if (card.claim) marks.push({ at: card.claim.at, order: card.claim.order, v: card.claim.v > 0 ? card.claim.v : undefined, attempt: card.claim.attempt, claim: true });
  if (waiting) marks.push({ at: waiting.at, v: waiting.v });
  const last = card.reviews?.[card.reviews.length - 1];
  if (last) marks.push({ at: last.at, order: last.order });
  if (card.handedIn) marks.push({ at: card.handedIn.at, order: card.handedIn.order });
  return marks.every((m) => writtenAfter(progress, m, card.movedBy));
}

export function cardStatus(card: StatusCard, env: StatusEnv): CardStatus {
  const kind = env.kindOf(card.column);
  const base = { active: false, flow: false };
  if (kind === "done") return { ...base, phase: "finished", label: "Done" };
  if (kind === "canceled") return { ...base, phase: "dropped", label: "Dropped" };
  const p = card.progress;
  const flow = { active: false, flow: kind === "started" };
  const earlier = (note: StatusProgress | undefined) => (note ? { earlier: note, noteAgeMs: Math.max(0, env.nowMs - Date.parse(note.at)) } : {});
  if (card.decision) return { ...flow, phase: "question", label: "Waiting for a person's decision", ...earlier(p) };
  const alignment = env.alignment?.(card);
  if (alignment) return { ...flow, phase: "alignment", label: alignment === "pending" ? "Waiting for a decision to be accepted" : "Needs alignment", ...earlier(p) };
  if (kind !== "started") return { ...base, phase: "not_started", label: "Not started" };
  if (env.stageOf(card.column) || card.handedIn) {
    return { ...flow, phase: "review", label: card.aiReview?.status === "pending" ? "Waiting for AI review" : "Waiting for review", ...earlier(p) };
  }
  let waiting: CardStatus["waiting"] = card.waiting;
  const claimEnd = card.claim ? env.claimEnds(card.claim) : undefined;
  if (!waiting && card.claim && claimEnd !== undefined && claimEnd <= env.nowMs) {
    waiting = { kind: "ended", by: "board", at: new Date(claimEnd).toISOString(), reason: "the claim ran out", to: card.claim.by, attempt: card.claim.attempt, v: card.claim.v, virtual: true };
  }
  if (waiting) {
    return {
      ...flow, phase: "waiting", waiting,
      label: waiting.kind === "returned" ? "Changes requested - waiting for pickup" : "Claim ended - work kept; claim again to continue",
      ...earlier(p),
    };
  }
  const current = !!p && progressIsCurrent(card, p);
  const note = p ? { ...(current ? { now: p } : { earlier: p }), noteAgeMs: Math.max(0, env.nowMs - Date.parse(p.at)) } : {};
  if (card.claim && claimEnd !== undefined) {
    return { ...flow, active: true, phase: "working", label: card.claim.origin === "unrecorded" ? `${card.claim.by} holds a claim - its start was not recorded` : `${card.claim.by} is working on it`, holder: card.claim.by, claimLeftMs: claimEnd - env.nowMs, ...note };
  }
  const person = [card.owner, ...(card.workers ?? []), ...(!card.owner ? [card.movedBy] : [])].some((a) => !!a && env.isHuman?.(a));
  if (person) return { ...flow, active: true, phase: "direct", label: "In progress", ...note };
  return { ...flow, phase: "waiting", label: "Waiting for pickup", ...earlier(p) };
}
