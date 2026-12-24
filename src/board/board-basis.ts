// Decision alignment and proof freshness: what a ticket's proof, recap and review must be newer than.
// Pure and free of runtime imports; reads only the persisted per-ticket event orders, never clocks or process memory.
import type { AcceptanceCheck, BoardCard, BoardState, CheckRevision, DecisionRecord, DecisionStatus } from "./board-model.js";

/** The part name for a whole ticket. */
export const WHOLE = "*";

/** Ticket parts a decision can name besides its checks. */
export const CONTENT_PARTS = ["title", "problem", "solution", "alternatives", "value"] as const;

export type SettleRoute = "handin" | "pass" | "done" | "auto";

export function isPartName(part: string): boolean {
  return part === WHOLE || (CONTENT_PARTS as readonly string[]).includes(part) || /^K\d+$/.test(part);
}

const knownCard = (state: BoardState, id: string) => Object.hasOwn(state.cards, id) || (state.tombstones ?? []).some((t) => t.id === id && t.kind === "card");

/** "T-3" is the whole ticket, "T-3:solution" one part. Ticket ids may hold ":", so a known ticket id is whole; otherwise the longest known ticket id plus a part name wins. */
export function splitScope(state: BoardState, entry: string): { card: string; part: string } {
  if (knownCard(state, entry)) return { card: entry, part: WHOLE };
  let fallback: { card: string; part: string } | undefined;
  for (let i = entry.lastIndexOf(":"); i > 0; i = entry.lastIndexOf(":", i - 1)) {
    const card = entry.slice(0, i), part = entry.slice(i + 1);
    if (!isPartName(part)) continue;
    if (knownCard(state, card)) return { card, part };
    fallback ??= { card, part };
  }
  return fallback ?? { card: entry, part: WHOLE };
}

/** Order of the last material change to a part (0: none recorded). */
export function requirementOrder(card: BoardCard, part: string): number {
  return card.partOrder?.[part] ?? 0;
}

export const revisionOf = (check: { revision?: number }): number => check.revision ?? 1;

/** Event order of the newest check revision on the ticket (0: every check is at its first revision). */
export function revisionOrder(card: BoardCard): number {
  return Math.max(0, ...(card.checks ?? []).map((k) => k.revisedOrder ?? 0));
}

/** The newest change a check's proof must follow: its own requirement or a change to the shared ticket contract. */
export function checkRequirement(card: BoardCard, check: AcceptanceCheck): number {
  let m = Math.max(requirementOrder(card, check.id), check.revisedOrder ?? 0);
  for (const p of CONTENT_PARTS) m = Math.max(m, requirementOrder(card, p));
  return m;
}

/** The newest material change anywhere on the ticket. */
export function latestRequirement(card: BoardCard): number {
  return Math.max(revisionOrder(card), ...Object.values(card.partOrder ?? {}));
}

/** A check whose proof does not stand for its current requirement: older than a change to it, naming another revision, or missing on a revised check. */
function staleCheck(card: BoardCard, k: AcceptanceCheck): boolean {
  const proofRevision = k.evidence ? k.evidence.revision : k.unproven?.revision;
  if (!k.evidence && !k.unproven) return revisionOf(k) > 1;
  return (proofRevision ?? 1) !== revisionOf(k) || proofOrder(k) < checkRequirement(card, k);
}

export function proofOrder(check: AcceptanceCheck): number {
  return check.evidence?.order ?? check.unproven?.order ?? 0;
}

function latestProof(card: BoardCard): number {
  return Math.max(card.recap?.order ?? 0, card.proofMark ?? 0, ...(card.checks ?? []).map(proofOrder));
}

function passOrder(card: BoardCard): number {
  const r = card.aiReview;
  if (r?.order !== undefined) return r.order;
  const entry = [...(card.reviews ?? [])].reverse().find((e) => e.kind === "ai" && e.verdict === "pass" && e.by === r?.by);
  return entry?.order ?? 0;
}

const statusOf = (state: BoardState, id: string): DecisionStatus | undefined =>
  state.decisions && Object.hasOwn(state.decisions, id) ? state.decisions[id].status : undefined;

export interface Alignment {
  /** Reported decisions naming the ticket that a person has not accepted or rejected. */
  pending: string[];
  /** Governing decision scope not yet reconciled. */
  open: Array<{ d: string; part: string }>;
  /** Checks whose proof is older than a decision-governed change. */
  staleChecks: string[];
  staleRecap: boolean;
  /** A passed AI review older than the current requirements or proof. */
  staleReview: boolean;
  blocked: boolean;
}

export function alignmentOf(state: BoardState, card: BoardCard): Alignment {
  const pending = (card.decisions ?? []).filter((d) => statusOf(state, d) === "pending");
  const open = (card.align ?? []).filter((i) => !i.done && statusOf(state, i.d) === "governing").map((i) => ({ d: i.d, part: i.part }));
  const staleChecks = (card.checks ?? []).filter((k) => staleCheck(card, k)).map((k) => k.id);
  const req = latestRequirement(card);
  const staleRecap = !!card.recap && (card.recap.order ?? 0) < req;
  const pass = card.aiReview?.status === "passed" ? passOrder(card) : undefined;
  const staleReview = pass !== undefined && (pass < req || pass < latestProof(card));
  return { pending, open, staleChecks, staleRecap, staleReview, blocked: !!(pending.length || open.length || staleChecks.length || staleRecap || staleReview) };
}

const partText = (p: string) => (p === WHOLE ? "the whole ticket" : p);

/** Why the ticket cannot be handed in, passed or completed now (null: it can). The same gate serves every route. */
export function settleBlocker(state: BoardState, card: BoardCard, route: SettleRoute): string | null {
  if (card.decision) return `${card.id} has an unanswered question; answer it before handing in, passing or completing the ticket`;
  const a = alignmentOf(state, card);
  if (a.pending.length) return `${card.id} waits for a person to accept or reject the reported decision ${a.pending.join(", ")}`;
  if (a.open.length) {
    const ds = [...new Set(a.open.map((o) => o.d))];
    return `${card.id} is not aligned with ${ds.join(", ")} yet (${a.open.map((o) => partText(o.part)).join(", ")}): update each part after the decision, then op reconcile {id, decision, parts: [{part}]}, or keep a part with {part, unchanged: "why"}`;
  }
  if (a.staleChecks.length) return `${card.id}: the proof of ${a.staleChecks.join(", ")} is missing or older than a change to its requirement; prove it again with op evidence and the check's current revision`;
  if (a.staleRecap) return `${card.id}: its recap is older than a change to its requirements; write op recap again`;
  if ((route === "done" || route === "auto") && a.staleReview) return `${card.id}: its AI review is older than the current work; it needs a fresh review before it is completed`;
  return null;
}

/** A ticket a decision is open on or still applies to, or with a revised check: callers send the read basis to write its work. */
export function decisionSensitive(state: BoardState, card: BoardCard): boolean {
  return !!card.align?.length || (card.decisions ?? []).some((d) => statusOf(state, d) === "pending") || (card.checks ?? []).some((k) => revisionOf(k) > 1);
}

const b36 = (n: number) => Math.max(0, Math.floor(n)).toString(36);

/** The ticket's read basis: requirement, proof and hand-in revisions. Unrelated comments, progress and claims leave it alone. */
export function basisParts(card: BoardCard): { r: number; p: number; h: number } {
  const r = Math.max(revisionOrder(card), ...Object.values(card.partOrder ?? {}), ...(card.align ?? []).flatMap((i) => [i.order, i.done?.order ?? 0]));
  const p = latestProof(card);
  const last = card.reviews?.[card.reviews.length - 1];
  const h = Math.max(card.handedIn?.order ?? 0, card.lastReturn?.order ?? 0, last?.order ?? 0, card.movedOrder ?? 0, card.aiReview?.order ?? 0);
  return { r, p, h };
}

export function basisOf(card: BoardCard): string {
  const { r, p, h } = basisParts(card);
  return `${card.id}~${b36(r)}.${b36(p)}.${b36(h)}`;
}

export function parseBasis(token: unknown): { card: string; r: number; p: number; h: number } | null {
  if (typeof token !== "string" || token.length > 120) return null;
  const m = /^(.+)~([0-9a-z]{1,10})\.([0-9a-z]{1,10})\.([0-9a-z]{1,10})$/.exec(token);
  if (!m) return null;
  const [r, p, h] = [m[2], m[3], m[4]].map((x) => parseInt(x, 36));
  return [r, p, h].every(Number.isSafeInteger) ? { card: m[1], r, p, h } : null;
}

const cardHidden = (state: BoardState, id: string): boolean => {
  if (Object.hasOwn(state.cards, id)) return !!state.cards[id].hiddenFromAi;
  const t = [...(state.tombstones ?? [])].reverse().find((x) => x.id === id && x.kind === "card");
  return !t || !!t.hidden;
};

/** A record that names a ticket the AI cannot see (hidden or deleted) in its scope, dropped parts, or the scope of any record it replaced. */
export function hiddenScope(state: BoardState, rec: DecisionRecord, isHidden = (id: string) => cardHidden(state, id)): boolean {
  const seen = new Set<string>();
  const visit = (r: DecisionRecord): boolean => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    const entries = [...r.scope, ...(r.dropped ?? []).map((d) => d.part)];
    if (entries.some((s) => isHidden(splitScope(state, s).card))) return true;
    return (r.replaces ?? []).some((p) => !!state.decisions && Object.hasOwn(state.decisions, p) && visit(state.decisions[p]));
  };
  return visit(rec);
}

export type DecisionView = DecisionRecord | { id: string; status: DecisionStatus; hidden: true };

/** A record as one reader may see it: an agent gets only the id and state of one that also covers work hidden from it. */
export function decisionView(state: BoardState, rec: DecisionRecord, forAi: boolean): DecisionView {
  return forAi && hiddenScope(state, rec) ? { id: rec.id, status: rec.status, hidden: true } : rec;
}

const num = (id: string) => Number(id.slice(1)) || 0;

/** The ticket's decisions: governing and pending ones first (newest first), then the ids of earlier ones. */
export function cardDecisions(state: BoardState, card: BoardCard, forAi: boolean): { current: DecisionView[]; earlier: string[] } {
  const recs = (card.decisions ?? []).filter((d) => statusOf(state, d)).map((d) => state.decisions![d]).sort((a, b) => num(b.id) - num(a.id));
  const live = (r: DecisionRecord) => r.status === "governing" || r.status === "pending";
  return { current: recs.filter(live).map((r) => decisionView(state, r, forAi)), earlier: recs.filter((r) => !live(r)).map((r) => r.id) };
}

/** History links of one record: what it replaced and what replaced it. */
export function decisionLinks(state: BoardState, id: string): { previous: string[]; next?: string } | null {
  if (!statusOf(state, id)) return null;
  const rec = state.decisions![id];
  return { previous: [...(rec.replaces ?? [])], ...(rec.replacedBy ? { next: rec.replacedBy } : {}) };
}

/** Earlier revisions of one check, oldest first (retired and rolled-back ones included). */
export function checkHistory(card: BoardCard, id: string): CheckRevision[] {
  return (card.checkArchive ?? []).filter((h) => h.id === id);
}

/** Checks no longer on the ticket: the last revision each one had. */
export function retiredChecks(card: BoardCard): CheckRevision[] {
  const live = new Set((card.checks ?? []).map((k) => k.id));
  const last = new Map<string, CheckRevision>();
  for (const h of card.checkArchive ?? []) if (!live.has(h.id)) last.set(h.id, h);
  return [...last.values()];
}
