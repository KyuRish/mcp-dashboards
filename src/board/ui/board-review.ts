// What an AI review asks of the person, in plain words; pure functions.

export type ReviewSession = "same" | "separate" | undefined;
export interface ReviewGrade {
  status?: "pending" | "passed" | "changes";
  confidence?: "high" | "medium" | "low";
  effort?: string;
  primed?: boolean;
  session?: ReviewSession;
}

/** Reviewer advises a quick look: a high-confidence "glance" pass that nobody who did the work briefed. */
export const quickLook = (ar?: ReviewGrade): boolean =>
  !!ar && ar.status === "passed" && ar.confidence === "high" && ar.effort === "glance" && !ar.primed;

export const adviceShort = (ar?: ReviewGrade): string => (quickLook(ar) ? "quick look advised" : "read it closely");

/** Sentence: the advice, and why a briefed review is read in full. */
export function adviceLong(ar?: ReviewGrade): string {
  if (quickLook(ar)) return "The AI reviewer advises a quick look before you approve.";
  if (ar?.primed) return "Someone who did the work wrote on the ticket before the review, so read it closely yourself.";
  if (ar?.status === "passed" && ar.effort === "glance") return "The AI reviewer advises a quick look, but its confidence is not high: read it closely.";
  return "The AI reviewer advises you read it closely before you approve.";
}

export const sessionShort = (s: ReviewSession): string =>
  s === "same" ? "same chat" : s === "separate" ? "separate chat" : "chat not known";

/** Sentence for where the review ran; never claims more independence than known. */
export const sessionLong = (s: ReviewSession): string =>
  s === "same" ? "Reviewed from the same chat that did the work. It counts toward manual approval, not automatic completion."
    : s === "separate" ? "Reviewed in a separate chat from the one that did the work."
    : "The board cannot tell whether the review ran in the chat that did the work.";
