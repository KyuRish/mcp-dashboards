// Board shapes and the rules shared by writes and reader recommendations.
import { settleBlocker } from "./board-basis.js";

export type ColumnKind = "backlog" | "unstarted" | "started" | "done" | "canceled";

export type Priority = "none" | "low" | "medium" | "high" | "urgent";

export type CardKind = "task" | "bug" | "feature" | "chore";

export type ActorKind = "human" | "ai";

export type Role = "admin" | "editor" | "viewer" | "blocked";

export type BoardMode = "personal" | "shared";

export type SectionKey = "problem" | "solution" | "alternatives" | "value";

export type LifecycleStatus = "hot" | "cold" | "archived";

export const SECTION_KEYS: SectionKey[] = ["problem", "solution", "alternatives", "value"];

export const SECTION_LABELS: Record<SectionKey, string> = {
  problem: "Problem statement", solution: "Solution finalised", alternatives: "Alternatives not used", value: "Value created",
};

export type ReviewStage = "ai" | "human";

export type EstimateUnit = "points" | "hours" | "days";

export interface BoardColumn { id: string; label: string; kind?: ColumnKind; color?: string; wip?: number; review?: ReviewStage; }

/** Reviewer's confidence that the work does what the ticket asks. */
export type ReviewConfidence = "high" | "medium" | "low";

/** "glance": no human read needed; "read": a human should read it. */
export type ReviewEffort = "glance" | "read";

/** "same": a server session that also worked on the ticket; "separate": one that did not. */
export type ReviewSession = "same" | "separate";

export interface ReviewEntry { by: string; kind: ActorKind; verdict: "pass" | "changes" | "approve"; order?: number; note?: string; summary?: string; marks?: string[]; at: string; confidence?: ReviewConfidence; effort?: ReviewEffort; session?: ReviewSession; }

export interface AiReviewState {
  status: "pending" | "passed" | "changes"; by?: string; at?: string; order?: number; note?: string; confidence?: ReviewConfidence; effort?: ReviewEffort;
  /** One plain sentence for the approver; detail goes in note. */
  summary?: string;
  /** Technical words in summary that were saved anyway. */
  marks?: string[];
  /** A worker wrote on the ticket between hand-in and this review. */
  primed?: boolean;
  /** "same" when the review came from a session that worked on the ticket; absent when unknown. */
  session?: ReviewSession;
}

/** The agent's plain account of finished work: what it looked for, found, and what is next. */
/** What the work came to. */
export type RecapResult = "solved" | "recommends" | "answer" | "partial" | "unsolved";

export interface CardRecap { order?: number; lookedFor: string; found: string; next: string; by: string; at: string; result?: RecapResult; /** Technical words that were saved anyway (ids, code names, token counts, hashes); shown on the page. */ marks?: string[]; }

export interface CardProp { key: string; value: string; }

export interface Section { text: string; }

export type SectionInput = string | null | { text?: string | null };

/** An observable requirement and the proof attached before hand-in. */
export interface AcceptanceCheck {
  /** Stable across edits; an edit bumps revision. */
  id: string; text: string; by: string;
  /** From 1; advances when the text or picture requirement changes. */
  revision?: number;
  /** Event order when the current revision began. */
  revisedOrder?: number;
  /** The proof and the revision it observed. */
  evidence?: { text: string; by: string; at: string; images?: ProofImage[]; order?: number; revision?: number };
  /** A person sees it on screen: proven with a picture. */
  picture?: boolean;
  /** A person rejected the proof: why, and what it said. Cleared on new proof. */
  rejected?: { by: string; at: string; reason: string; was: string };
  /** The agent could not prove it, with the reason. Cleared on new proof. */
  unproven?: { reason: string; by: string; at: string; order?: number; revision?: number };
  /** Screen pictures from before the work. */
  before?: ProofImage[];
  /** What a screen checker saw. Cleared when the proof changes. */
  look?: CheckLook;
}

export type LookResult = "matches" | "differs" | "could_not";

export interface CheckLook { result: LookResult; note: string; by: string; at: string; images?: ProofImage[]; }

/** An earlier revision or retired check, as it was when it stopped being current. */
export interface CheckRevision {
  id: string; revision: number; text: string; by: string; picture?: boolean;
  evidence?: AcceptanceCheck["evidence"]; unproven?: AcceptanceCheck["unproven"]; rejected?: AcceptanceCheck["rejected"];
  look?: CheckLook; before?: ProofImage[];
  ended: { why: "revised" | "retired" | "rollback"; by: string; at: string; order: number };
}

/** id edits that check; without id, identical text matches a current check and other text is new. */
export type CheckInput = string | { id?: string; text: string; evidence?: string | null; picture?: boolean };

export type ImageType = "png" | "jpg" | "webp" | "gif";

/** A proof picture copied into the media folder; removed 3 days after the ticket is done. */
export interface ProofImage {
  file: string; type: ImageType; bytes: number; removed?: string;
  /** File save time on the agent's computer; read at copy-in, never stored. */
  taken?: string;
}

/** A structured-question choice. image: path on the agent's computer (copied in); video: existing mp4/webm in the project. */
export interface AskOptionInput { id: string; label: string; detail?: string; image?: ProofImage | string | null; video?: string | null }

/** Illustrative help for the answerer: a flow or a bar/line/pie chart. */
export interface ExplainerFlow {
  kind: "flow"; title?: string; caption?: string;
  nodes: Array<{ id: string; label: string }>;
  edges: Array<{ from: string; to: string; label?: string }>;
  decisionPoint?: string;
}
export interface ExplainerChart {
  kind: "bar" | "line" | "pie"; title?: string; caption?: string;
  labels: string[];
  series: Array<{ label: string; values: number[] }>;
}
export type AskExplainer = ExplainerFlow | ExplainerChart;

/** Proposes that a choice (or the written answer) replaces governing decisions; needs a person's consent. */
export interface AskReplacement { replaces: string[]; choice?: string; detail: string }

/** A ticket's structured question; a plain string also works. */
export interface AskInput {
  ask: string; context?: string | null; options?: AskOptionInput[] | null;
  recommended?: string | null; recommendationReason?: string | null;
  image?: ProofImage | string | null; video?: string | null;
  explainer?: AskExplainer | null; showStatusPath?: boolean | null; replacement?: AskReplacement | null;
}

/** A stored choice: picture in the media folder, video a project-relative path. */
export interface AskOption { id: string; label: string; detail?: string; image?: ProofImage; video?: string }

/** A question asked of a person; ref changes whenever the question or choices change. */
export interface AskedDecision {
  ask: string; by: string; at: string; ref?: string; context?: string;
  options?: AskOption[]; recommended?: string; recommendationReason?: string;
  image?: ProofImage; video?: string;
  explainer?: AskExplainer;
  /** Only stored as false: hides the status path. */
  showStatusPath?: false;
  replacement?: AskReplacement;
}

export interface CardInput {
  /** Omit to create; the board assigns the id. */
  id?: string; title?: string;
  /** Ticket version when read; fields changed since are refused, not overwritten. */
  baseV?: number;
  /** Set to rename a ticket someone else created. */
  rename?: boolean; column?: string; ordinal?: number; parent?: string | null; story?: string | null;
  kind?: CardKind; priority?: Priority; labels?: string[]; due?: string | null;
  estimate?: number | null; blockedBy?: string[]; props?: CardProp[]; flag?: string | null;
  /** What only a person can do next; no agent starts the ticket while set; null clears. */
  decision?: string | AskInput | null | unknown;
  owner?: string | null; collaborators?: string[]; workers?: string[]; viewers?: string[];
  sections?: Partial<Record<SectionKey, SectionInput>>;
  /** 2 to 5 acceptance checks; evidence may come with each. */
  checks?: CheckInput[] | null;
  notes?: string | null;
  /** Admin/editor only: hide the ticket from every AI read. */
  hiddenFromAi?: boolean;
  /** Legacy aliases of owner / notes. */
  assignee?: string | null; description?: string | null;
}

export interface BoardCard {
  id: string; title: string; column: string; ordinal: number; parent?: string; story?: string;
  kind?: CardKind; priority?: Priority; labels?: string[]; due?: string;
  estimate?: number; blockedBy?: string[]; props?: CardProp[]; flag?: string;
  owner?: string; collaborators?: string[]; workers: string[]; viewers: string[];
  collaboratorGrants?: Record<string, { by: string; v: number }>;
  sections: Record<SectionKey, Section>;
  checks?: AcceptanceCheck[];
  notes?: string;
  aiApproved?: { by: string; at: string };
  hiddenFromAi?: boolean;
  queued?: { by: string; at: string; now?: boolean; for?: string };
  reviewedBy?: string; reviewedAt?: string;
  aiReview?: AiReviewState;
  reviews?: ReviewEntry[];
  /** Current activity note from the worker. */
  progress?: { note: string; by: string; at: string; order?: number; v?: number; attempt?: number };
  /** Everyone who worked on it; kept after workers clear at hand-in. */
  contributors?: string[];
  changes?: CardChange[];
  /** An AI marked it finished; waits for review. */
  handedIn?: { by: string; at: string; order?: number };
  /** Plain-words result written by the agent at hand-in. */
  recap?: CardRecap;
  /** Server sessions that worked on it, so their reviews count as not independent. */
  workSessions?: string[];
  comments?: BoardComment[];
  /** Agent's lease (see CardClaim). */
  claim?: CardClaim;
  /** Claims so far; the next claim's fencing token. */
  attempts?: number;
  /** Claims that ran out or were rolled back (last 5). */
  expired?: ExpiredClaim[];
  /** Only a person can take the next step; no agent starts it while set. */
  decision?: AskedDecision;
  /** Dropped by a person into a canceled column: origin, reason, replacement ticket. */
  dropped?: { by: string; at: string; from: string; reason?: string; supersededBy?: string };
  /** An agent asked a person to drop it; decision holds the question. */
  dropAsk?: { by: string; at: string; reason?: string; supersededBy?: string };
  /** A claim ran out: the next taker continues that agent's work. */
  resume?: { from: string; at: string; note?: string };
  /** In its column with no holder: sent back or claim ended; a claim consumes it. */
  waiting?: WaitingMark;
  /** Who was authorized to start and the queue entry it started under. */
  delegation?: Delegation;
  /** Who last changed each field and at which version (the change list keeps 60). */
  lastBy?: Record<string, { by: string; v: number }>;
  /** blockedBy entries that agents cannot remove. */
  personBlockers?: string[];
  pmDelegatedBlockers?: string[];
  /** Versions when the AI last saw it and lost sight of it. */
  shownV?: number; hiddenV?: number;
  /** Earlier hidden stretches [hidden at, shown again at). */
  hiddenSpans?: Array<[number, number]>;
  /** Completed without a human under the pre-approved rule. */
  autoCompleted?: { via: "owner" | "board"; by: string; reviewer: string; at: string; reversed?: boolean };
  /** A person asked to review it: never completes on its own. */
  holdForHuman?: { by: string; at: string };
  /** When the board completes it on its own; set while it qualifies. */
  autoAt?: string;
  createdAt: string; createdBy: string; updatedAt: string; updatedBy: string;
  eventSeq?: number; movedOrder?: number; lastReturn?: { at: string; order?: number };
  /** Event order of the last check or proof change, clears included. */
  proofMark?: number;
  /** Highest check number given; never reused. */
  checkSeq?: number;
  /** Earlier revisions and retired checks, oldest first. */
  checkArchive?: CheckRevision[];
  /** Every decision record naming this ticket. */
  decisions?: string[];
  /** Governing decision scope, open until reconciled. */
  align?: AlignItem[];
  /** Event order of the last change to each requirement part. */
  partOrder?: Record<string, number>;
  movedAt: string; movedBy: string; startedAt?: string; completedAt?: string; v: number;
}

/** Applicability of a decision record. */
export type DecisionStatus = "pending" | "governing" | "rejected" | "withdrawn" | "superseded";

/** Who made the choice: an AI, a human reported by an AI, or a person on the board. */
export type DecisionSource = "ai" | "reported" | "human";

export interface DecisionEvent { to: DecisionStatus | "confirmed"; by: string; kind: ActorKind; at: string; v: number; why?: string; }

/** One recorded choice; text and scope never change, a changed choice is a new record. */
export interface DecisionRecord {
  id: string; text: string;
  /** "T-3" whole ticket; "T-3:solution", "T-3:title" or "T-3:K2" one part. */
  scope: string[];
  replaces?: string[]; replacedBy?: string;
  source: DecisionSource;
  /** Person an agent says made the choice (unverified). */
  maker?: string;
  by: string; kind: ActorKind; at: string; v: number;
  status: DecisionStatus;
  /** Information only: no new requirement; unresolved replaced scope still needs alignment. */
  info?: boolean;
  /** The ticket question this record answered. */
  answers?: { card: string; ask: string; by: string; ref?: string; videoUrl?: string; choice?: { id: string; label: string; detail?: string; video?: string } };
  /** Parts of the replaced scope this record no longer covers, and why. */
  dropped?: Array<{ part: string; why: string }>;
  images?: ProofImage[];
  log: DecisionEvent[];
}

/** A governing decision's scope on a ticket: open until the part is updated, or kept with a reason. */
export interface AlignItem {
  d: string;
  /** "*" for the whole ticket, otherwise title, a section key or a check id. */
  part: string;
  /** Event order when the decision applied. */
  order: number;
  done?: { by: string; at: string; order: number; unchanged?: string };
}

export interface StoryInput { id: string; title?: string; body?: string | null; goal?: string | null; owner?: string | null; targetDate?: string | null; baseV?: number; }

export interface BoardStory {
  id: string; title: string; body?: string; goal?: string; owner?: string; targetDate?: string;
  createdAt: string; createdBy: string; updatedAt: string; updatedBy: string; v: number;
}

export interface CardChange { at: string; by: string; field: string; from?: string; to?: string; v?: number; }

export interface BoardComment { id: string; by: string; kind: ActorKind | "board"; text: string; at: string; v: number; decision?: string; }

/** The ticket's editable content when a claim began: what a rollback restores. */
export interface ClaimSnapshot {
  title: string; kind?: CardKind; priority?: Priority; labels?: string[]; due?: string; estimate?: number;
  blockedBy?: string[]; props?: CardProp[]; flag?: string; notes?: string; story?: string; parent?: string;
  sections: Record<SectionKey, Section>;
  checks?: AcceptanceCheck[];
}

export type QueueEntry = { by: string; at: string; now?: boolean; for?: string };

/** How a ticket returned to the work column: sender, who may pick it up, what authorized the start. */
export interface WaitingMark {
  kind: "returned" | "ended";
  /** Who sent it back; the board for an ended claim. */
  by: string; at: string; reason: string;
  via?: "ai_review" | "human_review" | "screen" | "proof";
  /** Agent that may claim it again; absent when only a person continues. */
  to?: string;
  /** Queue entry the work started under. */
  queued?: QueueEntry;
  /** Attempt count and board version when it started waiting. */
  attempt: number; v: number;
  /** Holder whose claim ended; kept when handed on so the next keeps its approach. */
  from?: string;
  /** Holder's last progress note. */
  note?: string;
  cause?: ExpiredClaim["cause"];
}

export interface Delegation { to: string; at: string; queued?: QueueEntry; collaborator?: boolean; }

/** An agent's lease: ends at its declared deadline, or after a silence if none was declared. */
export interface CardClaim {
  by: string;
  /** Fencing token: the ticket's claim count when this claim began. */
  attempt: number;
  order?: number;
  at: string;
  /** Board version at claim time. */
  v: number;
  /** Declared finish time, or the board's longest claim if none. */
  deadline: string;
  /** Agent declared its hours: silence does not end the claim before the deadline. */
  declared?: boolean;
  /** The holder's last write on this ticket. */
  heartbeat: string;
  from: { column: string; owner?: string; queued?: { by: string; at: string; now?: boolean; for?: string } };
  snap: ClaimSnapshot;
  /** Stored events do not show whether the agent or the board started this claim. */
  origin?: "unrecorded";
  /** Fields others changed during the claim; the snapshot keeps their value on rollback. */
  others?: string[];
}

/** A claim that ran out or was rolled back; keeps that agent off the ticket until cleared. */
export interface ExpiredClaim {
  by: string; attempt: number; at: string; reason: string; cause: "deadline" | "silence" | "rollback" | "decision" | "dropped"; cleared?: boolean;
  /** The run-out kept the holder's work; absent on older run-outs, which rolled back. */
  kept?: boolean;
}

export interface BoardActor {
  id: string; kind: ActorKind; firstSeen: string; lastSeen: string; lastChat?: string; chatChanges?: number;
  /** For a "chat/worker" actor whose chat is an AI: the chat that owns what it starts. */
  chat?: string;
}

export interface BoardRequest {
  id: string; text: string; by: string; at: string; card?: string;
  /** Who is asked: "ai" or "human". */
  to?: "ai" | "human";
  /** About a ticket hidden from the AI; stays hidden after the ticket is deleted. */
  hiddenFromAi?: boolean;
  status: "open" | "done"; note?: string; resolvedBy?: string; resolvedAt?: string; v: number;
}

export interface BoardLock { actor: string; token: string; expiresAt: string; }

export interface BoardActivity { v: number; ts: string; actor: string; op: string; id: string; from?: string; to?: string; title?: string; detail?: string; hidden?: boolean; }

export interface BoardGuide { text: string; by: string; at: string; v: number; byKind?: ActorKind; }

/** Shared boards: a human name belongs to the browser that first used it. */
/** A passkey a person added for their name on this board: only its public half. */
export interface BoardPasskey { id: string; publicKey: string; counter: number; transports?: string[]; at: string; }

export interface BoundName { keys: string[]; boundAt: string; pairing?: { codeHash: string; expiresAt: string }; passkeys?: BoardPasskey[]; challenges?: Partial<Record<"add" | "use", { challenge: string; expiresAt: string }>> }

export interface Tombstone { id: string; v: number; kind: "card" | "story"; hidden?: boolean; shownV?: number; hiddenV?: number; hiddenSpans?: Array<[number, number]>; }

export interface BoardLabel { name: string; color?: string; createdBy: string; }

export interface BoardLifecycle { status: LifecycleStatus; openedAt: string; closedAt?: string; archivedAt?: string; by?: string; }

// What the AI may do; humans are never limited by it.
export interface BoardPolicy {
  /** The AI needs an explicit "AI may work on this" mark to move or edit a ticket. */
  aiNeedsApproval: boolean;
  /** AI may move a ticket to done; when false it lands in review for a human to approve. */
  aiCanComplete: boolean;
  aiCanDelete: boolean;
  /** AI-created or AI-started tickets must carry all four description sections. */
  requireDescription: boolean;
  maxDescriptionWords: number;
  /** A bug needs a human review before a done column (a human move counts). */
  humanReviewForBugs: boolean;
  /** Tickets entering Review get an AI review from an agent that did not do the work. */
  aiPeerReview: boolean;
  /** The AI may take unowned To Do tickets itself (op claim). */
  aiAutoPick: boolean;
  /** A claim ends after this many hours without a write from the agent. */
  claimSilenceHours: number;
  /** Longest claim an agent may hold, extensions included. */
  claimMaxHours: number;
  /** Pre-approved work may complete after a trusted high-confidence review advising a quick look. */
  autoComplete: boolean;
  roomsEnabled: boolean;
  autoCompleteKinds: CardKind[];
  /** Largest qualifying estimate; a ticket with none does not qualify. */
  autoCompleteMaxEstimate: number;
  autoCompleteAfterHours: number;
  /** Every Nth qualifying ticket still goes to a human (0: none). */
  autoCompleteSampleEvery: number;
  /** Reviewers whose passes may complete work without a human; only people change this list. */
  trustedReviewers: string[];
  /** Hours an AI review may keep a person waiting; after that a person may approve without it. */
  aiReviewWaitHours: number;
  /** Named reviewer agents: they review tickets waiting for an AI review and are woken for it. */
  aiReviewers: string[];
  /** Named screen checkers: they open unseen screens in Review and take their own picture. */
  screenCheckers: string[];
}

export interface BoardState {
  mcpDashboardsBoard: 1;
  boardId: string;
  title: string;
  subtitle?: string;
  version: number;
  mode: BoardMode;
  admin?: string;
  roles: Record<string, Role>;
  policy: BoardPolicy;
  columns: BoardColumn[];
  staleAfterDays: number;
  estimateUnit: EstimateUnit;
  labels: Record<string, BoardLabel>;
  cards: Record<string, BoardCard>;
  stories: Record<string, BoardStory>;
  locks: Record<string, BoardLock>;
  activity: BoardActivity[];
  tombstones: Tombstone[];
  /** Next request number; never reused. */
  requestSeq?: number;
  actors: Record<string, BoardActor>;
  requests: Record<string, BoardRequest>;
  /** Agent debate rooms (see BoardRoom). */
  rooms?: Record<string, BoardRoom>;
  /** Next room number; never reused. */
  roomSeq?: number;
  /** Every recorded choice, never pruned. */
  decisions?: Record<string, DecisionRecord>;
  /** Last decision number; never reused. */
  decisionSeq?: number;
  /** Per message a person left for agents (see seenKey): which agent's reply first carried it, and when. */
  seen?: Record<string, Record<string, string>>;
  lifecycle: BoardLifecycle;
  /** Working agreement shown at the top of the digest. */
  guide?: BoardGuide;
  people?: Record<string, BoundName>;
  ownerSetup?: { codeHash: string; expiresAt: string };
  pmOffer?: { actor: string; expiresAt: string; id: string } | null;
  projectManager?: { actor: string; by: string; at: string } | null;
  pmBinding?: { offer?: string; grant?: string } | null;
  pmDropUndo?: Record<string, Array<{
    id: string; createdAt: string; version: number; before: string[]; after: string[];
    permissions?: { person: string[]; pm: string[] };
  }>>;
  /** Browser keys of blocked people. */
  blockedKeys?: string[];
  /** Labels a human removed; the AI does not restore them. */
  labelsRemoved?: Record<string, { by: string; at: string }>;
  updatedAt: string;
}

export type BoardOp =
  | { op: "move"; id: string; column: string; ordinal?: number; overrideReason?: string }
  | { op: "upsert"; card: CardInput }
  | { op: "remove"; id: string }
  | { op: "drop"; id: string; reason?: string | null; supersededBy?: string | null; asked?: string }
  | { op: "restore"; id: string; asked?: string }
  | { op: "pm_offer" }
  | { op: "pm_appoint"; offer: string }
  | { op: "pm_revoke"; actor: string }
  | { op: "pm_dismiss"; offer: string }
  | { op: "pm_drop"; id: string; reason: string; supersededBy?: string }
  | { op: "pm_triage"; id: string; reason: string; priority?: Priority; owner?: string; removeBlocker?: string; replacement?: string }
  | { op: "pm_review"; id: string; reviewer: string; reason: string }
  | { op: "pm_reorder"; ids: string[] }
  | { op: "pm_protect"; id: string; blocker: string; protect: boolean }
  | { op: "upsert_story"; story: StoryInput }
  | { op: "remove_story"; id: string }
  | { op: "request"; text: string; card?: string | null }
  | { op: "resolve_request"; id: string; note?: string | null }
  | { op: "section"; id: string; key: SectionKey; text?: string | null; baseV?: number }
  | { op: "evidence"; id: string; check: string; revision?: number; text?: string | null; unproven?: string | null; reason?: string | null; images?: Array<ProofImage | string> | null; before?: Array<ProofImage | string> | null; look?: LookResult | null }
  | { op: "recap"; id: string; lookedFor: string; found: string; next: string; result?: RecapResult }
  | { op: "pick"; id: string; now?: boolean; for?: string | null }
  | { op: "unpick"; id: string }
  | { op: "claim"; id: string; hours?: number }
  | { op: "release"; id: string; rollback?: boolean; note?: string | null }
  | { op: "extend"; id: string; hours: number; note: string }
  | { op: "heartbeat"; id: string }
  | { op: "progress"; id: string; note: string | null }
  | { op: "approve_ai"; id: string }
  | { op: "revoke_ai"; id: string }
  | { op: "hide_from_ai"; id: string; hidden: boolean }
  | { op: "review"; id: string; verdict?: "pass" | "changes"; note?: string | null; summary?: string | null; confidence?: ReviewConfidence; effort?: ReviewEffort | "skim" }
  | { op: "hold"; id: string; hold: boolean }
  | { op: "settings"; estimateUnit?: EstimateUnit; title?: string; subtitle?: string | null }
  | { op: "comment"; id: string; text: string }
  | { op: "handoff"; id: string; to: string; note?: string | null }
  | { op: "guide"; text: string | null }
  | { op: "join"; setupCode?: string }
  | { op: "claim_admin" }
  | { op: "release_name"; actor: string }
  | { op: "pair_start" }
  | { op: "pair_finish"; code: string }
  | { op: "label_add"; name: string; color?: string | null }
  | { op: "label_remove"; name: string }
  | { op: "role"; actor: string; role: Role | null }
  | { op: "set_mode"; mode: BoardMode }
  | { op: "set_policy"; policy: Partial<BoardPolicy> }
  | { op: "lifecycle"; status: LifecycleStatus }
  | { op: "lock"; id: string }
  | { op: "unlock"; id: string }
  | { op: "decide"; id: string; text?: string; scope?: string[]; replaces?: string[]; drop?: Array<{ part: string; why: string }>; maker?: string; info?: boolean; act?: "confirm" | "reject" | "withdraw" | "answer"; asked?: string; choice?: string; acceptReplacement?: boolean; videoUrl?: string; decision?: string; why?: string; images?: Array<ProofImage | string> | null }
  | { op: "reconcile"; id: string; decision: string; parts: Array<{ part: string; unchanged?: string }> }
  | { op: "room_open"; question: string; title?: string; card?: string | null; chair?: string; participants: Array<{ actor: string; role: string; model?: string }>; limits?: Partial<RoomLimits> }
  | { op: "room_post"; room: string; text: string; re?: number | null; stance?: RoomStance | null; model?: string }
  | { op: "room_advance"; room: string }
  | { op: "room_close"; room: string; synthesis?: { agree?: string[]; disagree?: string[]; outliers?: string[]; text?: string | null; cites?: number[] } | null };

export interface ApplyResult {
  ok: boolean;
  version: number;
  error?: "stale_version" | "locked" | "invalid" | "forbidden";
  message?: string;
  lockedIds?: string[];
  changed: string[];
  /** Notes on what the store did for the caller (e.g. redirected a move to Review). */
  notes?: string[];
  /** Read basis of each changed ticket, for the caller's next write. */
  bases?: string[];
}

/** A started card untouched this long reads as idle. */
export const IDLE_AFTER_MS = 24 * 3_600_000;

export const PRIORITY_RANK: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 };

export const COLUMN_KINDS = new Set<string>(["backlog", "unstarted", "started", "done", "canceled"]);

export const MAX_ACTIVITY = 1000;

// -- Board registry (boardId -> file + page token + render meta), per process --

export interface BoardRenderMeta { interval?: number; theme?: string; palette?: string; typography?: string; effects?: string; offline?: boolean; }

export interface BoardRegistration { file: string; token: string; meta: BoardRenderMeta; }

/** Names that have a passkey (no key material). */
export function passkeyNames(state: BoardState): string[] {
  return Object.entries(state.people ?? {}).filter(([, b]) => b.passkeys?.length).map(([n]) => n);
}

// -- Rooms: agents with distinct roles debate one question --------------------
// Round 1 is blind: an agent cannot read others' first answers until it ends. A room never changes a ticket.

export type RoomStance = "agree" | "disagree" | "builds";

export interface RoomParticipant { actor: string; role: string; model?: string }

export interface RoomTurn {
  n: number; round: number; actor: string; kind: ActorKind; role?: string; model?: string;
  /** First 8 hex of sha256 of the writing server's session id; equal tags = one session. */
  sessionTag?: string;
  text: string; at: string; re?: number; stance?: RoomStance;
  /** Only in an agent's view during round 1: another agent's unreadable first answer. */
  sealed?: boolean;
}

export interface RoomSynthesis { agree: string[]; disagree: string[]; outliers: string[]; text?: string; by: string; at: string; cites: number[] }

export interface RoomLimits { rounds: number; turns: number; words: number; idleHours: number }

export interface BoardRoom {
  id: string; title: string; question: string; card?: string;
  openedBy: string; openedAt: string; chair: string;
  status: "open" | "closed"; closeReason?: "synthesis" | "idle" | "person"; closedAt?: string; closedBy?: string;
  limits: RoomLimits; participants: RoomParticipant[]; round: number; turns: RoomTurn[]; synthesis?: RoomSynthesis; v: number;
}

/** Room state: round, synthesis or closed. */
export function roomPhase(room: BoardRoom): "round" | "synthesis" | "closed" {
  if (room.status === "closed") return "closed";
  const aiTurns = room.turns.filter((t) => t.kind === "ai").length;
  return room.round > room.limits.rounds || aiTurns >= room.limits.turns ? "synthesis" : "round";
}

/** Participants who still owe a turn in the current round. */
export function roomWaitingOn(room: BoardRoom): string[] {
  if (roomPhase(room) !== "round") return [];
  const posted = new Set(room.turns.filter((t) => t.kind === "ai" && t.round === room.round).map((t) => t.actor));
  return room.participants.map((p) => p.actor).filter((a) => !posted.has(a));
}

/** A room as one reader may see it: during round 1 an agent reads only its own first answer. */
export function roomForReader(room: BoardRoom, forAi: boolean, actor?: string): BoardRoom {
  if (!forAi || room.round > 1 || roomPhase(room) !== "round") return room;
  return { ...room, turns: room.turns.map((t) => (t.round === 1 && t.kind === "ai" && t.actor !== actor ? { ...t, text: "", sealed: true } : t)) };
}

// -- Helpers ------------------------------------------------------------------

export function now(): string { return new Date().toISOString(); }

/** Calendar date in the machine's time zone. */
export function localYmd(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Sections still to write; a section a human dropped is not missing. */
export function missingSections(card: BoardCard): SectionKey[] {
  return SECTION_KEYS.filter((k) => !card.sections[k]?.text.trim());
}

export function columnKind(col: BoardColumn): ColumnKind {
  if (col.kind && COLUMN_KINDS.has(col.kind)) return col.kind;
  const s = `${col.id} ${col.label}`.toLowerCase();
  if (/cancel|won'?t|dropped/.test(s)) return "canceled";
  if (/backlog|icebox|later|someday/.test(s)) return "backlog";
  if (/not done|undone|to ?do/.test(s)) return "unstarted";
  if (/done|complete|closed|finished|shipped|released/.test(s)) return "done";
  if (/progress|doing|review|active|started|testing|qa|blocked|approv|verif/.test(s)) return "started";
  return "unstarted";
}

/** Review stage of a column: "ai", "human" or none. */
export function reviewStageOf(col: BoardColumn): ReviewStage | undefined {
  if (col.review === "ai" || col.review === "human") return col.review;
  if (columnKind(col) !== "started") return undefined;
  const s = `${col.id} ${col.label}`.toLowerCase().replace(/[_-]+/g, " ");
  if (/\b(ai|peer|agent)\s*review/.test(s)) return "ai";
  if (/review|approv|verif|\bqa\b|sign ?off/.test(s)) return "human";
  return undefined;
}

// The human review column: the one marked or named as such, else the last started column that is not the AI stage.
export function reviewColumn(state: BoardState): string | undefined {
  const human = state.columns.filter((c) => reviewStageOf(c) === "human");
  if (human.length) return human[human.length - 1].id;
  const started = state.columns.filter((c) => columnKind(c) === "started" && reviewStageOf(c) !== "ai");
  return started.length ? started[started.length - 1].id : undefined;
}

export function isAiActor(state: BoardState, id: string | undefined): boolean {
  return !!id && state.actors[id]?.kind === "ai";
}

/** A person's name on this board (never an AI). */
export function isPersonName(state: BoardState, id: string): boolean {
  return state.actors[id]?.kind === "human" || !!state.people?.[id] || state.admin === id || (!!state.roles[id] && state.roles[id] !== "blocked");
}

/** Chat part of a "chat/worker" name; undefined for a plain name. */
export function chatPartOf(name: string): string | undefined {
  const slash = name.indexOf("/");
  return slash > 0 && slash < name.length - 1 ? name.slice(0, slash) : undefined;
}

/** The AI chat a "chat/worker" belongs to: a known AI or a new non-person name; none in a person's namespace. */
export function owningChat(state: BoardState, actor: string | undefined): string | undefined {
  if (!actor || !isAiActor(state, actor)) return undefined;
  const chat = chatPartOf(actor);
  if (!chat || isPersonName(state, chat)) return undefined;
  const kind = state.actors[chat]?.kind;
  return kind === undefined || kind === "ai" ? chat : undefined;
}

/** The name that owns what this agent starts: its chat for a worker, else itself. */
export function ownerFor(state: BoardState, actor: string): string {
  return owningChat(state, actor) ?? actor;
}

/** The agent is `name` or a worker of chat `name`. */
export function actsFor(state: BoardState, actor: string, name: string | undefined): boolean {
  return !!name && (name === actor || owningChat(state, actor) === name);
}

/** Who a ticket waits for after this agent's claim ends or work is sent back: its chat, else the agent. */
export function waitTarget(state: BoardState, actor: string): string {
  return owningChat(state, actor) ?? actor;
}

/** The ticket waits for this agent by name or for its chat. */
export function waitsFor(state: BoardState, card: BoardCard, actor: string): boolean {
  return actsFor(state, actor, card.waiting?.to);
}

/** The agent shares a chat with someone who did the work. */
export function sharesChatWith(state: BoardState, card: BoardCard, actor: string): boolean {
  const mine = owningChat(state, actor) ?? actor;
  return [...implementers(card)].some((w) => w !== actor && (owningChat(state, w) ?? w) === mine);
}

/** Who did the work, and so may not review it. */
export function implementers(card: BoardCard): Set<string> {
  return new Set([card.owner, ...card.workers, ...(card.contributors ?? [])].filter((x): x is string => !!x));
}

export function mentionsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/(?:^|[\s(])@([A-Za-z0-9_.:+-]{1,64})/g)].map((m) => m[1].replace(/[.:]+$/, "")))];
}

/** An agent's name as people see it: its id with AI- in front, never twice. */
export function aiName(id: string): string {
  return id === BOARD_ACTOR || /^ai(?![a-z0-9])/i.test(id) ? id : `AI-${id}`;
}

/** The id a typed name stands for: AI-Echo is the agent Echo unless an actor has that very id. */
export function actorNamed(actors: Record<string, { kind: string }>, name: string): string {
  if (actors[name]) return name;
  const id = name.replace(/^ai-/i, "");
  return id !== name && actors[id]?.kind === "ai" ? id : name;
}

export function mentionsActor(text: string, actor: string): boolean {
  return mentionsIn(text).some((n) => n === actor || n === aiName(actor));
}

export function kindOfColumn(state: BoardState, colId: string): ColumnKind {
  const col = state.columns.find((c) => c.id === colId);
  return col ? columnKind(col) : "unstarted";
}

export function sweepLocks(state: BoardState): void {
  const t = Date.now();
  for (const [id, lock] of Object.entries(state.locks)) {
    if (!lock || Date.parse(lock.expiresAt) <= t || !state.cards[id]) delete state.locks[id];
  }
}

// Claims end at their declared deadline or after the board's silence limit.
export const HOUR_MS = 3_600_000;

/** Actor id for the board's own automatic changes. */
export const BOARD_ACTOR = "board";

export function utcTime(iso: string): string { return `${iso.slice(0, 16).replace("T", " ")} UTC`; }

export function leftText(ms: number): string {
  if (ms <= 0) return "now";
  const m = Math.round(ms / 60_000);
  return m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

// The owner was last set by a human.
export function humanAssigned(state: BoardState, card: BoardCard, actor: string): boolean {
  if (!actsFor(state, actor, card.owner)) return false;
  const by = card.lastBy?.owner?.by ?? [...(card.changes ?? [])].reverse().find((ch) => ch.field === "owner")?.by ?? card.createdBy;
  return !!by && by !== BOARD_ACTOR && !isAiActor(state, by);
}

// The priority was last set by a human.
export function prioritySetByPerson(state: BoardState, card: BoardCard): boolean {
  const by = card.lastBy?.priority?.by ?? [...(card.changes ?? [])].reverse().find((ch) => ch.field === "priority")?.by ?? (card.priority ? card.createdBy : undefined);
  return !!by && by !== BOARD_ACTOR && !isAiActor(state, by);
}

// The order an AI reads tickets in: a person's urgent first, then by priority, oldest first.
export function workOrder(state: BoardState): (a: BoardCard, b: BoardCard) => number {
  const rank = (c: BoardCard) => (PRIORITY_RANK[c.priority ?? "none"] ?? 0) * 2 + (c.priority === "urgent" && prioritySetByPerson(state, c) ? 1 : 0);
  return (a, b) => rank(b) - rank(a) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** Explicit collaborator permission inherits only existing human assignment or retained start authority. */
export function collaboratorAssigned(state: BoardState, card: BoardCard, actor: string): boolean {
  if (!card.collaborators?.includes(actor)) return false;
  const by = card.collaboratorGrants?.[actor]?.by;
  return (!!by && by !== BOARD_ACTOR && !isAiActor(state, by))
    || (!!card.owner && humanAssigned(state, card, card.owner))
    || (!!card.delegation?.queued && card.delegation.queued.by !== BOARD_ACTOR && !isAiActor(state, card.delegation.queued.by)
      && (card.delegation.to === actor || card.delegation.to === card.owner));
}

// Blockers as an agent sees them: a count of hidden ones, never which.
export function blockerText(state: BoardState, ids: string[], forAi: boolean): string {
  const seen = forAi ? ids.filter((b) => !state.cards[b]?.hiddenFromAi) : ids;
  const unseen = ids.length - seen.length;
  return [...seen, ...(unseen ? [`${unseen} ticket${unseen === 1 ? "" : "s"} hidden from you`] : [])].join(", ");
}

/** The agent that may reclaim waiting work (sent back or claim ended); void once another agent owns it. */
export function waitRight(state: BoardState, card: BoardCard, actor: string): boolean {
  if (card.delegation?.collaborator && !card.collaborators?.includes(actor)) return false;
  return waitsFor(state, card, actor) && (!card.owner || actsFor(state, actor, card.owner) || !isAiActor(state, card.owner) || actsFor(state, actor, card.delegation?.to));
}

/** A ticket another agent owns: who, and who can reassign it. */
export function aiOwnedText(state: BoardState, id: string, owner: string): string {
  const pm = state.projectManager?.actor;
  return `${id} is owned by ${owner}. ${owner} can hand it over (op "handoff"), or the Project Manager${pm && pm !== owner ? ` (${pm})` : ""} or a person can reassign it; meanwhile take another ticket from NEXT UP`;
}

// Whether an agent may start a ticket, whichever op it uses (claim, move, upsert column).
export function aiStartRefusal(state: BoardState, card: BoardCard, actor: string, authorized = false, takingClaim = true): string | null {
  const held = takingClaim && Object.values(state.cards).find((other) => !other.hiddenFromAi && other.id !== card.id && other.claim?.by === actor && claimEndsAt(state, other.claim) > Date.now());
  if (held) return `${actor} already holds ${held.id}; finish or release that claim before starting ${card.id}`;
  const blockers = (card.blockedBy ?? []).filter((id) => state.cards[id] && kindOfColumn(state, state.cards[id].column) !== "done");
  if (blockers.length) return `${card.id} is blocked by ${blockerText(state, blockers, true)}; those have to be done first`;
  if (card.decision) return `${card.id} waits for a person's decision ("${card.decision.ask}"); take other work: their answer reaches you as a comment`;
  if (card.claim && card.claim.by !== actor) return `${card.id} is already being worked on by ${card.claim.by}; take another ticket from your queue or NEXT UP`;
  if (card.queued?.for && !actsFor(state, actor, card.queued.for)) return `${card.id} is queued for ${card.queued.for}; take another ticket from your queue or NEXT UP`;
  const picksUp = waitRight(state, card, actor);
  if (card.owner && !actsFor(state, actor, card.owner) && !picksUp && !card.collaborators?.includes(actor)) {
    const humanOwner = !isAiActor(state, card.owner);
    if (!(humanOwner && card.queued)) {
      return humanOwner
        ? `${card.id} belongs to ${card.owner}, who has not asked an AI to do it; they can queue it for you ("AI, do this now")`
        : aiOwnedText(state, card.id, card.owner);
    }
  }
  if (!authorized && !picksUp && !state.policy.aiAutoPick && !card.queued && !humanAssigned(state, card, actor) && !collaboratorAssigned(state, card, actor)) {
    return `This board only lets the AI start tickets a human queued or assigned to it ("AI, do this now", or People); ${card.id} is neither`;
  }
  return null;
}

// What stops this agent claiming the ticket (null: it may); the claim op and digest claim lists both use it.
export function claimRefusal(state: BoardState, card: BoardCard, actor: string): { invalid?: boolean; message: string } | null {
  const k = kindOfColumn(state, card.column);
  if (k === "done" || k === "canceled") return { invalid: true, message: `${card.id} is already ${k === "done" ? "completed" : "dropped"}` };
  if (stageOfColumn(state, card.column)) return { message: `${card.id} is in ${columnLabel(state, card.column)}; review it (op "review") instead of claiming it` };
  if (state.policy.aiNeedsApproval && !card.aiApproved) return { message: `${card.id} is not approved for AI work yet; a human has to mark it "AI may work on this" before you claim it` };
  const start = aiStartRefusal(state, card, actor);
  if (start) return { message: start };
  const busy = card.workers.filter((w) => w !== actor && isAiActor(state, w));
  if (k === "started" && busy.length) return { message: `${card.id} is already being worked on by ${busy.join(", ")}` };
  const blockers = (card.blockedBy ?? []).filter((b) => state.cards[b] && kindOfColumn(state, state.cards[b].column) !== "done");
  if (blockers.length) return { message: `${card.id} is blocked by ${blockerText(state, blockers, true)}; those have to be done first${blockers.some((b) => state.cards[b].hiddenFromAi) ? " (a human finishes or unblocks the hidden one)" : ""}` };
  if (state.policy.requireDescription && missingSections(card).length) return { message: `Fill the description of ${card.id} before taking it. Missing: ${missingSections(card).map((s) => SECTION_LABELS[s]).join(", ")}` };
  return null;
}

// An AI review that kept a person waiting past the board's limit no longer blocks them.
export function aiReviewOverdue(state: BoardState, card: BoardCard, nowMs = Date.now()): boolean {
  return card.aiReview?.status === "pending" && nowMs - Date.parse(card.handedIn?.at ?? card.movedAt) >= state.policy.aiReviewWaitHours * HOUR_MS;
}

// Declared hours hold through silence; an undeclared claim ends after the silence limit, never past the longest claim.
export function claimEndsAt(state: BoardState, cl: CardClaim): number {
  return cl.declared ? Date.parse(cl.deadline) : Math.min(Date.parse(cl.deadline), Date.parse(cl.heartbeat) + state.policy.claimSilenceHours * HOUR_MS);
}

function spotCheck(id: string, every: number): boolean {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % every === 0;
}

/** Why a ticket cannot complete without a human (null: it can). */
export function autoCompleteBlocker(state: BoardState, card: BoardCard): string | null {
  const p = state.policy, r = card.aiReview;
  if (!p.autoComplete) return "the board completes nothing without a human (People and settings)";
  if (!stageOfColumn(state, card.column)) return "it is not in Review";
  if (r?.status !== "passed") return "no AI review has passed it";
  const fresh = settleBlocker(state, card, "auto");
  if (fresh) return fresh;
  if (r.confidence !== "high" || r.effort !== "glance") return "its reviewer asked for a human read";
  if (!r.by || !p.trustedReviewers.includes(r.by)) return `${r.by ?? "its reviewer"} is not a trusted reviewer on this board`;
  if (r.primed) return "someone who did the work wrote on it before the review";
  if (r.session !== "separate") return r.session === "same" ? "its review came from the chat that did the work: that counts for a person's approval, but completing without a person needs a review from a separate chat" : "the board could not tell which chat its review came from";
  if (card.holdForHuman) return `${card.holdForHuman.by} is holding it for a human review`;
  if ((card.checks ?? []).some((k) => !k.evidence)) return "an acceptance check has no proof";
  if (card.hiddenFromAi) return "it is hidden from the AI";
  if (card.priority === "urgent") return "urgent work always goes to a human";
  if (card.kind === "bug" && p.humanReviewForBugs) return "a bug needs a human review";
  if (!p.autoCompleteKinds.includes(card.kind ?? "task")) return `${card.kind ?? "task"} tickets are not pre-approved on this board`;
  if (typeof card.estimate !== "number" || card.estimate > p.autoCompleteMaxEstimate) return `only work estimated at ${p.autoCompleteMaxEstimate} or less is pre-approved`;
  if (Object.values(state.requests).some((q) => q.card === card.id && q.to === "human" && q.status === "open")) return "a question from the AI on it is open";
  if (Object.values(state.cards).some((c) => c.parent === card.id && c.kind === "bug" && kindOfColumn(state, c.column) !== "done")) return "a bug under it is still open";
  if (p.autoCompleteSampleEvery > 0 && spotCheck(card.id, p.autoCompleteSampleEvery)) return `it was picked for a human spot check (1 in ${p.autoCompleteSampleEvery})`;
  return null;
}

/** Checks nobody saw: unproven, or screen checks proven in words only and not matched by a screen checker. */
export function unseenChecks(card: BoardCard): AcceptanceCheck[] {
  return (card.checks ?? []).filter((k) => ((k.unproven && !k.evidence) || (k.picture && k.evidence && !(k.evidence.images ?? []).length)) && k.look?.result !== "matches");
}

// -- Who is acting -------------------------------------------------------------

export interface Who { actor: string; kind: ActorKind; role: Role | "ai"; }

export function columnLabel(state: BoardState, id: string): string {
  return state.columns.find((c) => c.id === id)?.label ?? id;
}

export function stageOfColumn(state: BoardState, id: string): ReviewStage | undefined {
  const col = state.columns.find((c) => c.id === id);
  return col ? reviewStageOf(col) : undefined;
}

// -- Create / meta ------------------------------------------------------------

export interface BoardInit {
  boardId: string; title: string; subtitle?: string; columns?: BoardColumn[]; staleAfterDays?: number;
  mode?: BoardMode; admin?: string; policy?: Partial<BoardPolicy>; estimateUnit?: EstimateUnit;
  guide?: string; guideBy?: string;
}

// -- Apply --------------------------------------------------------------------

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export interface ApplyOptions {
  actor: string;
  actorKind?: ActorKind;
  token?: string;
  expectedVersion?: number;
  /** The page's per-browser key (humans on shared boards). */
  deviceKey?: string;
  /** Server session an AI write came from; absent over stateless HTTP. */
  session?: string;
  pmPrincipal?: string;
  /** Read basis tokens the caller read, one per ticket (basisOf). */
  basis?: string[];
  /** Tokens last surfaced to this actor; used for a decision-sensitive check when no token names the ticket. */
  lastReadBasis?: string[];
}

/** One line for an agent's read: the target of a pending replacement. */
export function replacementSummary(d: Pick<AskedDecision, "replacement">): string | undefined {
  const r = d.replacement;
  return r ? `Proposed replacement: ${r.replaces.join(", ")} would be replaced ${r.choice ? `if the person chooses "${r.choice}"` : "by the person's written answer"}, only with their consent` : undefined;
}

/** One line for an agent's read: what the explainer is, never its labels or numbers. */
export function explainerSummary(d: Pick<AskedDecision, "explainer" | "showStatusPath">): string | undefined {
  const x = d.explainer;
  const hidden = d.showStatusPath === false;
  if (!x && !hidden) return undefined;
  const parts: string[] = [];
  if (x) {
    const name = x.title ? ` "${x.title}"` : "";
    parts.push(x.kind === "flow"
      ? `Explainer: flow${name} (${x.nodes.length} steps, ${x.edges.length} edges${x.decisionPoint ? ", decision point" : ""}) shown above the person's answer`
      : `Explainer: ${x.kind} chart${name} (${x.labels.length} categories, ${x.series.length} series) shown above the person's answer`);
  }
  if (hidden) parts.push("status path hidden");
  return parts.join("; ");
}
