import {
  escapeHtml,
  addHtmlExportButton,
  registerChart,
  getChartEntry,
  getAppInstance,
  isStandaloneMode,
  sanitizeColor,
} from "../../charts/shared.js";
import { Chart } from "chart.js";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { resolveTheme, applyTheme } from "../../themes.js";
import { quickLook, adviceShort, adviceLong, sessionShort, sessionLong } from "./board-review.js";
import { renderSettings, type SettingsHost } from "./board-settings.js";
import { cardStatus, type CardStatus, type StatusWaiting } from "../board-status.js";
import { alignmentOf, basisOf, cardDecisions, decisionLinks, parseBasis, splitScope, type Alignment } from "../board-basis.js";
import { actorNamed, aiName, type BoardCard as ModelCard, type BoardState as ModelState, type DecisionRecord } from "../board-model.js";
import { askFormHtml, askRef, clipHtml, inboxHtml, pathHtml, reportHtml, requestHtml, type AskHost, type AskStatus, type CardAsk, type ClipLink, type DoneEntry, type Explainer, type InboxItem, type PathStep, type ReplaceView } from "./board-decisions.js";
import { NOTE_IMAGE_COUNT, NOTE_IMAGE_LIMIT, noteVideoLink } from "../board-note-media.js";
import { encodeNoteImages } from "./board-note-fields.js";
import "./board.css";

// Client-side mirror of board-store.ts types. Keep the two in sync.
type ColumnKind = "backlog" | "unstarted" | "started" | "done" | "canceled";
type Priority = "none" | "low" | "medium" | "high" | "urgent";
export type ActorKind = "human" | "ai";
export type Role = "admin" | "editor" | "viewer" | "blocked";
type SectionKey = "problem" | "solution" | "alternatives" | "value";

export type EstimateUnit = "points" | "hours" | "days";
interface Column { id: string; label: string; kind?: ColumnKind; color?: string; wip?: number; review?: "ai" | "human"; }
interface CardProp { key: string; value: string; }
interface Section { text: string; }
interface RoomTurn { n: number; round: number; actor: string; kind: ActorKind; role?: string; model?: string; sessionTag?: string; text: string; at: string; re?: number; stance?: "agree" | "disagree" | "builds"; sealed?: boolean }
interface Room {
  id: string; title: string; question: string; card?: string; openedBy: string; openedAt: string; chair: string;
  status: "open" | "closed"; closeReason?: "synthesis" | "idle" | "person"; closedAt?: string; closedBy?: string;
  limits: { rounds: number; turns: number; words: number; idleHours: number };
  participants: Array<{ actor: string; role: string; model?: string }>; round: number; turns: RoomTurn[];
  synthesis?: { agree: string[]; disagree: string[]; outliers: string[]; text?: string; by: string; at: string; cites: number[] }; v: number;
}
interface ProofImage { file: string; type: string; bytes: number; removed?: string; }
interface FileRef { match: string; name: string; kind: string; line?: number; view?: string; editor?: string; }
interface Check { id: string; revision?: number; text: string; by: string; picture?: boolean; evidence?: { text: string; by: string; at: string; revision?: number; images?: ProofImage[] }; rejected?: { by: string; at: string; reason: string; was: string }; unproven?: { reason: string; by: string; at: string }; before?: ProofImage[]; look?: { result: "matches" | "differs" | "could_not"; note: string; by: string; at: string; images?: ProofImage[] } }
type Confidence = "high" | "medium" | "low";
type Effort = "glance" | "read";
interface Review { by: string; kind: ActorKind; verdict: "pass" | "changes" | "approve"; order?: number; note?: string; summary?: string; at: string; confidence?: Confidence; effort?: Effort; session?: "same" | "separate"; }
interface Comment { id: string; by: string; kind: ActorKind | "board"; text: string; at: string; v: number; }
interface Claim { by: string; attempt: number; order?: number; at: string; v: number; deadline: string; heartbeat: string; declared?: boolean; origin?: "unrecorded"; }
interface EndedClaim { by: string; attempt: number; at: string; reason: string; cause: string; cleared?: boolean; kept?: boolean; }
interface Guide { text: string; by: string; at: string; v: number; }
interface CardChange { at: string; by: string; field: string; from?: string; to?: string; }
interface Card {
  changes?: CardChange[];
  claim?: Claim; attempts?: number; expired?: EndedClaim[];
  decision?: CardAsk; resume?: { from: string; at: string; note?: string };
  /** Held by nobody: sent back or its claim ended (see board-status). */
  waiting?: StatusWaiting;
  /** Decision records naming this ticket, and governing scope still to align (see board-basis). */
  decisions?: string[]; align?: unknown[];
  dropped?: { by: string; at: string; from: string; reason?: string; supersededBy?: string };
  dropAsk?: { by: string; at: string; reason?: string; supersededBy?: string };
  handedIn?: { by: string; at: string; order?: number };
  recap?: { lookedFor: string; found: string; next: string; by: string; at: string; result?: string; marks?: string[] };
  id: string; title: string; column: string; ordinal: number; parent?: string; story?: string;
  kind?: string; priority?: Priority; labels?: string[]; due?: string;
  estimate?: number; blockedBy?: string[]; personBlockers?: string[]; pmDelegatedBlockers?: string[]; props?: CardProp[]; flag?: string;
  owner?: string; collaborators?: string[]; workers: string[]; viewers: string[];
  sections: Record<SectionKey, Section>; notes?: string; checks?: Check[];
  checkArchive?: Array<Check & { ended: { why: string; by: string; at: string; order: number } }>;
  aiApproved?: { by: string; at: string }; hiddenFromAi?: boolean; queued?: { by: string; at: string; now?: boolean; for?: string };
  reviewedBy?: string; reviewedAt?: string;
  aiReview?: { status: "pending" | "passed" | "changes"; by?: string; at?: string; note?: string; summary?: string; marks?: string[]; confidence?: Confidence; effort?: Effort | "skim"; primed?: boolean; session?: "same" | "separate" };
  autoCompleted?: { via: "owner" | "board"; by: string; reviewer: string; at: string; reversed?: boolean };
  holdForHuman?: { by: string; at: string };
  autoAt?: string;
  reviews?: Review[];
  progress?: { note: string; by: string; at: string; order?: number; v?: number; attempt?: number };
  contributors?: string[];
  comments?: Comment[];
  createdAt: string; createdBy: string; updatedAt: string; updatedBy: string;
  movedOrder?: number;
  movedAt: string; movedBy: string; startedAt?: string; completedAt?: string; v: number;
  lastBy?: Record<string, { by: string }>;
}
interface Story {
  id: string; title: string; body?: string; goal?: string; owner?: string; targetDate?: string;
  createdAt: string; createdBy: string; updatedAt: string; updatedBy: string; v: number;
}
interface Lock { actor: string; token: string; expiresAt: string; }
interface Activity { v: number; ts: string; actor: string; op: string; id: string; from?: string; to?: string; title?: string; detail?: string; }
interface Actor { id: string; kind: ActorKind; firstSeen: string; lastSeen: string; lastChat?: string; chatChanges?: number; }
interface Request { id: string; text: string; by: string; at: string; card?: string; to?: "ai" | "human"; status: "open" | "done"; note?: string; resolvedBy?: string; resolvedAt?: string; v: number; }
interface Label { name: string; color?: string; createdBy: string; }
export interface Policy { aiNeedsApproval: boolean; aiCanComplete: boolean; aiCanDelete: boolean; requireDescription: boolean; maxDescriptionWords: number; humanReviewForBugs: boolean; aiPeerReview: boolean; aiAutoPick: boolean; claimSilenceHours: number; claimMaxHours: number;
  autoComplete: boolean; autoCompleteKinds: string[]; autoCompleteMaxEstimate: number; autoCompleteAfterHours: number; autoCompleteSampleEvery: number; trustedReviewers: string[]; aiReviewWaitHours?: number; aiReviewers?: string[]; screenCheckers?: string[]; roomsEnabled?: boolean; }
interface Lifecycle { status: "hot" | "cold" | "archived"; openedAt: string; closedAt?: string; archivedAt?: string; by?: string; }
export interface BoardState {
  boardId: string; title: string; subtitle?: string; version: number; mode: "personal" | "shared"; admin?: string;
  roles: Record<string, Role>; policy: Policy; columns: Column[]; staleAfterDays: number; estimateUnit: EstimateUnit; labels: Record<string, Label>;
  cards: Record<string, Card>; stories: Record<string, Story>; locks: Record<string, Lock>; activity: Activity[];
  actors: Record<string, Actor>; requests: Record<string, Request>; lifecycle: Lifecycle; updatedAt: string;
  guide?: Guide; boundNames?: string[]; passkeyNames?: string[];
  pmOffer?: { actor: string; expiresAt: string; id: string } | null;
  projectManager?: { actor: string; by: string; at: string } | null;
  rooms?: Record<string, Room>;
  /** True while the board has no owner: the first person to join enters the setup command's one-time code. */
  setupRequired?: boolean; setupCommand?: string; setupShell?: string;
  /** Seen receipts: message key -> agent -> when a board reply first carried it. */
  seen?: Record<string, Record<string, string>>;
  /** The decision ledger as far as this reader has received it. */
  decisions?: Record<string, DecisionRecord>;
}
interface Delta {
  version: number; since: number; cards: Card[]; stories: Story[]; removed: string[]; removedStories: string[];
  activity: Activity[]; locks: Record<string, Lock>; actors?: Record<string, Actor>; requests?: Record<string, Request>;
  title?: string; subtitle?: string; columns?: Column[]; staleAfterDays?: number; estimateUnit?: EstimateUnit; labels?: Record<string, Label>;
  policy?: Policy; mode?: "personal" | "shared"; admin?: string; roles?: Record<string, Role>; lifecycle?: Lifecycle;
  pmOffer?: BoardState["pmOffer"]; projectManager?: BoardState["projectManager"];
  guide?: Guide; boundNames?: string[]; passkeyNames?: string[]; seen?: Record<string, Record<string, string>>; rooms?: Room[];
  setupRequired?: boolean; setupCommand?: string; setupShell?: string;
  beats?: Record<string, string>;
  decisions?: Record<string, DecisionRecord>;
  check?: { n: number; h: string };
}
interface BoardPayload {
  type: "board"; boardId: string; boardPath?: string; title?: string; subtitle?: string; token: string; endpoint: string | null;
  interval?: number; state?: BoardState; columns?: Column[]; version?: number;
  theme?: string; palette?: string; typography?: string; effects?: string; offline?: boolean;
}
export type Op =
  | { op: "move"; id: string; column: string; ordinal?: number; overrideReason?: string }
  | { op: "decide"; id: string; act?: "confirm" | "reject" | "withdraw" | "answer"; decision?: string; text?: string; info?: boolean; asked?: string; choice?: string; acceptReplacement?: boolean; noteImages?: string[]; videoUrl?: string; why?: string; scope?: string[]; replaces?: string[]; drop?: Array<{ part: string; why: string }> }
  | { op: "reconcile"; id: string; decision: string; parts: Array<{ part: string; unchanged?: string }> }
  | { op: "upsert"; card: Record<string, unknown> & { id?: string } }
  | { op: "remove"; id: string }
  | { op: "drop"; id: string; reason?: string | null; supersededBy?: string | null; asked?: string } | { op: "restore"; id: string; asked?: string }
  | { op: "upsert_story"; story: Record<string, unknown> & { id: string } }
  | { op: "remove_story"; id: string }
  | { op: "request"; text: string; card?: string | null }
  | { op: "resolve_request"; id: string; note?: string | null }
  | { op: "section"; id: string; key: SectionKey; text?: string | null }
  | { op: "pick"; id: string; now?: boolean; for?: string | null } | { op: "unpick"; id: string }
  | { op: "approve_ai"; id: string } | { op: "revoke_ai"; id: string }
  | { op: "hide_from_ai"; id: string; hidden: boolean }
  | { op: "review"; id: string; verdict?: "pass" | "changes"; note?: string | null }
  | { op: "settings"; estimateUnit?: EstimateUnit; title?: string; subtitle?: string | null }
  | { op: "comment"; id: string; text: string }
  | { op: "release"; id: string; rollback?: boolean; note?: string | null }
  | { op: "guide"; text: string | null }
  | { op: "join"; setupCode?: string } | { op: "claim_admin" } | { op: "release_name"; actor: string }
  | { op: "pair_start" } | { op: "pair_finish"; code: string }
  | { op: "label_add"; name: string; color?: string | null } | { op: "label_remove"; name: string }
  | { op: "role"; actor: string; role: Role | null }
  | { op: "set_mode"; mode: "personal" | "shared" }
  | { op: "set_policy"; policy: Partial<Policy> }
  | { op: "pm_appoint"; offer: string } | { op: "pm_revoke"; actor: string } | { op: "pm_dismiss"; offer: string }
  | { op: "pm_protect"; id: string; blocker: string; protect: boolean }
  | { op: "hold"; id: string; hold: boolean }
  | { op: "evidence"; id: string; check: string; revision?: number; text: string | null; reason?: string | null; unproven?: string }
  | { op: "room_open"; question: string; card?: string; participants: Array<{ actor: string; role: string; model?: string }> }
  | { op: "room_post"; room: string; text: string; re?: number; stance?: string }
  | { op: "room_advance"; room: string }
  | { op: "room_close"; room: string; synthesis?: { agree: string[]; disagree: string[]; outliers: string[]; cites: number[] } }
  | { op: "lifecycle"; status: "hot" | "cold" | "archived" }
  | { op: "lock"; id: string } | { op: "unlock"; id: string };
export interface OpResult { ok: boolean; version: number; error?: string; message?: string; lockedIds?: string[]; delta?: Delta; state?: BoardState; notes?: string[]; bases?: string[]; }

const FILTERS = ["all", "you", "active", "review", "glance", "done", "late", "latedone", "stale", "blocked", "flagged", "queued", "due", "delegated", "todrop"] as const;
type Filter = typeof FILTERS[number];

const DAY_MS = 86_400_000;
const ACTOR_KEY = "mcpdash-board-actor";
const SECTION_KEYS: SectionKey[] = ["problem", "solution", "alternatives", "value"];
const SECTION_LABELS: Record<SectionKey, string> = { problem: "Problem statement", solution: "Solution finalised", alternatives: "Alternatives not used", value: "Value created" };
const SECTION_HINTS: Record<string, Record<SectionKey, string>> = {
  bug: { problem: "What happens, what should happen, how to reproduce", solution: "The fix, concretely", alternatives: "Workarounds considered and rejected", value: "What no longer breaks" },
  default: { problem: "What is wrong or missing, for whom, how you know", solution: "What will be done, concretely", alternatives: "What else was considered, and why not", value: "The outcome someone can check" },
};
const PRIORITIES: Priority[] = ["urgent", "high", "medium", "low", "none"];
// Tabler Icons (MIT), inlined so the page makes no network requests.
const ICON_PATHS: Record<string, string> = {
  sparkles: '<path d="M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm0 -12a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2zm-7 12a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6z"/>',
  clock: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 7v5l3 3"/>',
  bug: '<path d="M9 9v-1a3 3 0 0 1 6 0v1"/><path d="M8 9h8a6 6 0 0 1 1 3v3a5 5 0 0 1 -10 0v-3a6 6 0 0 1 1 -3"/><path d="M3 13l4 0"/><path d="M17 13l4 0"/><path d="M12 20l0 -6"/><path d="M4 19l3.35 -2"/><path d="M20 19l-3.35 -2"/><path d="M4 7l3.75 2.4"/><path d="M20 7l-3.75 2.4"/>',
  bulb: '<path d="M3 12h1m8 -9v1m8 8h1m-15.4 -6.4l.7 .7m12.1 -.7l-.7 .7"/><path d="M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0 -1 3a2 2 0 0 1 -4 0a3.5 3.5 0 0 0 -1 -3"/><path d="M9.7 17l4.6 0"/>',
  tool: '<path d="M7 10h3v-3l-3.5 -3.5a6 6 0 0 1 8 8l6 6a2 2 0 0 1 -3 3l-6 -6a6 6 0 0 1 -8 -8l3.5 3.5"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  urgent: '<path d="M7 11l5 -5l5 5"/><path d="M7 17l5 -5l5 5"/>',
  high: '<path d="M6 15l6 -6l6 6"/>',
  medium: '<path d="M5 10h14"/><path d="M5 14h14"/>',
  low: '<path d="M6 9l6 6l6 -6"/>',
  left: '<path d="M15 6l-6 6l6 6"/>',
  right: '<path d="M9 6l6 6l-6 6"/>',
  none: '<path d="M8.56 3.69a9 9 0 0 0 -2.92 1.95"/><path d="M3.69 8.56a9 9 0 0 0 -.69 3.44"/><path d="M3.69 15.44a9 9 0 0 0 1.95 2.92"/><path d="M8.56 20.31a9 9 0 0 0 3.44 .69"/><path d="M15.44 20.31a9 9 0 0 0 2.92 -1.95"/><path d="M20.31 15.44a9 9 0 0 0 .69 -3.44"/><path d="M20.31 8.56a9 9 0 0 0 -1.95 -2.92"/><path d="M15.44 3.69a9 9 0 0 0 -3.44 -.69"/>',
  flag: '<path d="M5 14h14l-4.5 -4.5l4.5 -4.5h-14v16"/>',
  eye: '<path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6"/>',
  link: '<path d="M9 15l6 -6"/><path d="M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464"/><path d="M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463"/>',
  message: '<path d="M8 9h8"/><path d="M8 13h6"/><path d="M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12z"/>',
  settings: '<path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065"/><path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/>',
  dots: '<path d="M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/>',
  users: '<path d="M5 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M3 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0 -3 -3.85"/>',
  photo: '<path d="M15 8h.01"/><path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z"/><path d="M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5"/><path d="M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3"/>',
};
// Colours come from the theme (see .bd-prio-svg--*), so they follow light and dark.
const PRIORITY_META: Record<Priority, { label: string }> = {
  urgent: { label: "Urgent" }, high: { label: "High" }, medium: { label: "Medium" }, low: { label: "Low" }, none: { label: "No priority" },
};
const PRIORITY_RANK: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 };
const RESULT_META: Record<string, { label: string; tone: string; hint?: string }> = {
  solved: { label: "Solved", tone: "ok" },
  recommends: { label: "Recommendation", tone: "acc", hint: "This is the agent's advice for you to decide: approving it accepts it; send it back to ask for more." },
  answer: { label: "Answer found", tone: "acc" },
  partial: { label: "Partly done", tone: "neu", hint: "Next says what is left." },
  unsolved: { label: "No solution found", tone: "neg" },
};
const KINDS = ["task", "feature", "bug", "chore"] as const;
const KIND_META: Record<string, { icon: string; label: string }> = {
  task: { icon: "check", label: "Task" }, feature: { icon: "bulb", label: "Feature" }, bug: { icon: "bug", label: "Bug" }, chore: { icon: "tool", label: "Maintenance" },
};
function typeIcon(kind: string, size = 13): string {
  const k = KIND_META[kind] ? kind : "task";
  return `<span class="bd-typeicon bd-typeicon--${k}" title="${KIND_META[k].label}">${svg(KIND_META[k].icon, size)}</span>`;
}

function svg(name: string, size = 14, color?: string, extraCls = ""): string {
  return `<svg class="bd-svg ${extraCls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color ?? "currentColor"}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] ?? ""}</svg>`;
}

// Whether a CSS colour (#rgb, #rrggbb or rgb()) is dark: relative luminance under 0.3.
function isDarkColor(css: string): boolean {
  const s = css.trim();
  let rgb: number[] | null = null;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) { const h = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1]; rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }
  else { const m = s.match(/rgba?\(([^)]+)\)/); if (m) rgb = m[1].split(/[ ,/]+/).slice(0, 3).map(Number); }
  if (!rgb || rgb.some((n) => Number.isNaN(n))) return false;
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.3;
}

function columnKind(col: Column): ColumnKind {
  if (col.kind) return col.kind;
  const s = `${col.id} ${col.label}`.toLowerCase();
  if (/cancel|won'?t|dropped/.test(s)) return "canceled";
  if (/backlog|icebox|later|someday/.test(s)) return "backlog";
  if (/not done|undone|to ?do/.test(s)) return "unstarted";
  if (/done|complete|closed|finished|shipped|released/.test(s)) return "done";
  if (/progress|doing|review|active|started|testing|qa|blocked/.test(s)) return "started";
  return "unstarted";
}

// Mirrors board-store.reviewStageOf: which review stage a column is, if any.
function reviewStageOf(col: Column): "ai" | "human" | undefined {
  if (col.review === "ai" || col.review === "human") return col.review;
  if (columnKind(col) !== "started") return undefined;
  const s = `${col.id} ${col.label}`.toLowerCase().replace(/[_-]+/g, " ");
  if (/\b(ai|peer|agent)\s*review/.test(s)) return "ai";
  if (/review|approv|verif|\bqa\b|sign ?off/.test(s)) return "human";
  return undefined;
}

const IDLE_AFTER_MS = 24 * 3_600_000;
const UNIT_META: Record<EstimateUnit, { short: string; long: string; one: string }> = {
  points: { short: "pts", one: "pt", long: "story points" }, hours: { short: "h", one: "h", long: "hours" }, days: { short: "d", one: "d", long: "days" },
};
function fmtEstimate(n: number, unit: EstimateUnit): string {
  const m = UNIT_META[unit] ?? UNIT_META.points;
  return unit === "points" ? `${n} ${n === 1 ? m.one : m.short}` : `${n}${m.short}`;
}
function lastTouched(c: Card): number {
  return Math.max(Date.parse(c.updatedAt) || 0, Date.parse(c.movedAt) || 0, c.progress ? Date.parse(c.progress.at) || 0 : 0);
}

function relTime(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const d = Math.max(0, nowMs - Date.parse(iso));
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < DAY_MS) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / DAY_MS)}d ago`;
}

function fmtDate(ymd: string | undefined): string {
  if (!ymd) return "";
  const d = new Date(`${ymd}T00:00:00`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ymdOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function randomId(): string { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
// FNV-1a plus a final mix, so names one letter apart get far-apart hues.
function hashHue(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) % 360;
}
function initials(id: string): string {
  const parts = id.replace(/[_.\-:@+]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
// Escaped text with http(s) links made clickable and @mentions marked.
function richText(raw: string): string {
  const mentions = (t: string) => escapeHtml(t).replace(/(^|[\s(])@([A-Za-z0-9_.:+-]{1,64})/g, (_m, pre, name) => `${pre}<span class="bd-mention">@${name}</span>`);
  let out = "", last = 0;
  for (const m of raw.matchAll(/\bhttps?:\/\/[^\s<>"']+/g)) {
    let url = m[0];
    const trail = /[.,;:!?)\]]+$/.exec(url)?.[0] ?? "";
    if (trail) url = url.slice(0, -trail.length);
    out += mentions(raw.slice(last, m.index)) + `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`;
    last = (m.index ?? 0) + url.length;
  }
  return out + mentions(raw.slice(last));
}

function urlCount(text: string | undefined): number {
  return text ? (text.match(/\bhttps?:\/\/[^\s<>"']+/g) ?? []).length : 0;
}

function wordCount(s: string | undefined): number { return s ? s.trim().split(/\s+/).filter(Boolean).length : 0; }
function emptySections(): Record<SectionKey, Section> {
  return { problem: { text: "" }, solution: { text: "" }, alternatives: { text: "" }, value: { text: "" } };
}

// -- Transport -------------------------------------------------------------------

/** A ticket's file links, signed clip links by choice id (`question` for the whole question), and the question version the clips belong to. */
interface RefsReply { v: number; refs: FileRef[]; clips: Record<string, string>; question?: string; clipAskRef?: string }

interface Transport {
  read(since?: number): Promise<OpResult>;
  write(ops: Op[], extra?: { expectedVersion?: number; known?: number; basis?: string[] }): Promise<OpResult>;
  passkey(step: string, name: string, extra?: Record<string, unknown>): Promise<{ ok: boolean; message?: string; options?: any }>;
  media(file: string): Promise<string | null>;
  refs(id: string): Promise<RefsReply | null>;
  history(end?: number): Promise<{ entries: Activity[]; start: number; total: number; unreadable: number } | null>;
  fileUrl(href: string): string | null;
}

// A passkey belongs to the site name the board opens under and needs a real browser tab, not a chat's frame.
function canUsePasskeys(): boolean {
  try { return browserSupportsWebAuthn() && (location.hostname === "localhost" || location.hostname.endsWith(".localhost")) && window.top === window; } catch { return false; }
}
function passkeyError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError") return "The passkey was cancelled, timed out, or is not on this device";
  if (name === "InvalidStateError") return "That passkey is already added for this name";
  return (e as Error)?.message || "The passkey did not work";
}

// A random key per browser: on shared boards a name belongs to the browser that first used it.
// Kept in a cookie (per host, not port) so it survives a server restart on another port.
function readCookie(name: string): string {
  try { const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`)); return m ? decodeURIComponent(m[1]) : ""; } catch { return ""; }
}
function writeCookie(name: string, value: string): void {
  try { document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${value ? 157_680_000 : 0}; SameSite=Strict`; } catch { /* blocked */ }
}
function storedName(): string {
  let n = readCookie("mcpdash_board_actor");
  if (!n) { try { n = localStorage.getItem(ACTOR_KEY) || ""; } catch { /* blocked */ } }
  return n;
}
function storeName(name: string): void {
  writeCookie("mcpdash_board_actor", name);
  try { if (name) localStorage.setItem(ACTOR_KEY, name); else localStorage.removeItem(ACTOR_KEY); } catch { /* blocked */ }
}
function deviceKey(): string {
  let k = readCookie("mcpdash_board_key");
  if (!k) { try { k = localStorage.getItem("mcpdash-board-key") || ""; } catch { /* blocked */ } }
  if (!k || k.length < 16) k = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  writeCookie("mcpdash_board_key", k);
  try { localStorage.setItem("mcpdash-board-key", k); } catch { /* blocked */ }
  return k;
}

const READ_ONLY = "This view is read-only: open the board's own link to change it";

function makeTransport(payload: BoardPayload, session: string, getActor: () => string, readOnly: boolean): Transport {
  const key = readOnly ? "" : deviceKey();
  const base = isStandaloneMode() ? window.location.origin : payload.endpoint;
  let httpDead = !base;
  async function viaHttp(path: string, init?: RequestInit): Promise<OpResult> {
    const res = await fetch(`${base}${path}`, { ...init, headers: { "X-Board-Token": payload.token, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const body = await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }));
    return body as OpResult;
  }
  async function viaTool(args: Record<string, unknown>): Promise<OpResult> {
    const app = getAppInstance();
    if (!app) throw new Error("No MCP host connection");
    const result: any = await app.callServerTool({ name: "board_op", arguments: { boardId: payload.boardId, token: payload.token, ...args } });
    if (result?.structuredContent) return result.structuredContent as OpResult;
    const text = result?.content?.find((c: any) => c.type === "text")?.text;
    return text ? JSON.parse(text) : { ok: false, version: -1, error: "empty" };
  }
  return {
    async read(since) {
      if (!httpDead) {
        try { return await viaHttp(`/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/state${since !== undefined ? `?since=${since}` : ""}`); }
        catch (e) { if (isStandaloneMode()) throw e; httpDead = true; }
      }
      return viaTool({ ops: [], ...(since !== undefined ? { known: since } : {}), actor: getActor(), session });
    },
    async write(ops, extra) {
      if (readOnly) return { ok: false, version: -1, error: "read_only", message: READ_ONLY };
      const body = {
        actor: getActor(), session, key, ops,
        ...(extra?.expectedVersion !== undefined ? { expectedVersion: extra.expectedVersion } : {}),
        ...(extra?.known !== undefined ? { known: extra.known } : {}),
        ...(extra?.basis?.length ? { basis: extra.basis } : {}),
      };
      if (!httpDead) {
        try {
          const uploading = ops.some((op) => op.op === "decide" && op.noteImages?.length);
          return await viaHttp(`/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/op`, { method: "POST", body: JSON.stringify(body), ...(uploading ? { headers: { "X-Board-Note-Media": "1" } } : {}) });
        }
        catch (e) { if (isStandaloneMode()) throw e; httpDead = true; }
      }
      return viaTool(body);
    },
    async passkey(step, name, extra) {
      if (readOnly) return { ok: false, message: READ_ONLY };
      if (httpDead || !base) return { ok: false, message: "Open the board in your browser (its link) to use a passkey" };
      try { return await viaHttp(`/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/passkey`, { method: "POST", body: JSON.stringify({ step, actor: name, key, ...(extra ?? {}) }) }) as { ok: boolean; message?: string; options?: any }; }
      catch { return { ok: false, message: "The board server did not answer" }; }
    },
    // Pictures and file links need the board's own server (a chat's embedded frame may not reach it).
    async media(file) {
      if (httpDead || !base) return null;
      try {
        const res = await fetch(`${base}/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/media/${file}`, { headers: { "X-Board-Token": payload.token } });
        return res.ok ? URL.createObjectURL(await res.blob()) : null;
      } catch { return null; }
    },
    async refs(id) {
      if (httpDead || !base) return null;
      try {
        const r = await viaHttp(`/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/refs?card=${encodeURIComponent(id)}`) as unknown as { ok: boolean; v: number; refs: FileRef[]; clips?: Record<string, string>; question?: string; clipAskRef?: string };
        return r.ok ? { v: r.v, refs: r.refs, clips: r.clips ?? {}, ...(r.question ? { question: r.question } : {}), ...(r.clipAskRef ? { clipAskRef: r.clipAskRef } : {}) } : null;
      } catch { return null; }
    },
    // Activity older than the board file keeps lives next to it, so only the board's own server has it.
    async history(end) {
      if (httpDead || !base) return null;
      try {
        const r = await viaHttp(`/board/${encodeURIComponent(payload.boardPath ?? payload.boardId)}/history?limit=200${end !== undefined ? `&end=${end}` : ""}`) as unknown as { ok: boolean; entries: Activity[]; start: number; total: number; unreadable: number };
        return r.ok ? { entries: r.entries, start: r.start, total: r.total, unreadable: r.unreadable } : null;
      } catch { return null; }
    },
    fileUrl(href) { return base && !httpDead ? `${base}${href}` : null; },
  };
}

// -- Menu and popovers ------------------------------------------------------------

interface MenuItem { label: string; hint?: string; separator?: boolean; disabled?: boolean; danger?: boolean; checked?: boolean; icon?: string; onClick?: () => void; submenu?: () => MenuItem[]; }

function createMenu() {
  let el: HTMLElement | null = null;
  let cleanup: (() => void) | null = null;
  const close = () => { if (el) { el.remove(); el = null; } if (cleanup) { cleanup(); cleanup = null; } };
  let opener: HTMLElement | null = null;
  const show = (x: number, y: number, items: MenuItem[]) => {
    const wasOpen = !!el;
    close();
    if (!wasOpen) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = document.createElement("div");
    menu.className = "bd-menu";
    menu.setAttribute("role", "menu");
    for (const it of items) {
      if (it.separator) { const sep = document.createElement("div"); sep.className = "bd-menu__sep"; menu.appendChild(sep); continue; }
      const row = document.createElement("div");
      row.className = "bd-menu__item" + (it.disabled ? " is-disabled" : "") + (it.danger ? " is-danger" : "") + (it.checked ? " is-checked" : "");
      row.setAttribute("role", "menuitem");
      row.tabIndex = -1;
      if (it.disabled) row.setAttribute("aria-disabled", "true");
      if (it.submenu) row.setAttribute("aria-haspopup", "menu");
      if (it.icon) row.insertAdjacentHTML("beforeend", it.icon);
      row.appendChild(document.createTextNode(it.label));
      if (it.submenu) { const arr = document.createElement("span"); arr.className = "bd-menu__hint"; arr.textContent = "▸"; row.appendChild(arr); }
      else if (it.hint) { const hint = document.createElement("span"); hint.className = "bd-menu__hint"; hint.textContent = it.hint; row.appendChild(hint); }
      if (!it.disabled) {
        row.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (it.submenu) { show(x, y, [{ label: "‹ Back", onClick: () => show(x, y, items) }, { separator: true, label: "" }, ...it.submenu()]); return; }
          it.onClick?.();
          close();
        });
      }
      menu.appendChild(row);
    }
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - r.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px`;
    const onDoc = (e: Event) => { if (menu && !menu.contains(e.target as Node)) close(); };
    const rows = () => Array.from(menu.querySelectorAll<HTMLElement>(".bd-menu__item:not(.is-disabled)"));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); opener?.focus(); return; }
      if (e.key === "Tab") { e.preventDefault(); close(); opener?.focus(); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const list = rows(); const i = list.indexOf(document.activeElement as HTMLElement);
        list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && menu.contains(document.activeElement)) { e.preventDefault(); (document.activeElement as HTMLElement).click(); }
    };
    el = menu;
    cleanup = () => { document.removeEventListener("pointerdown", onDoc, true); document.removeEventListener("keydown", onKey, true); };
    setTimeout(() => { document.addEventListener("pointerdown", onDoc, true); document.addEventListener("keydown", onKey, true); rows()[0]?.focus({ preventScroll: true }); }, 0);
  };
  return { show, close, isOpen: () => !!el };
}

// One floating panel at a time (priority picker, people, labels, ask, download).
let onPopoverOpen: ((pop: HTMLElement) => void) | null = null;
function createPopover() {
  let el: HTMLElement | null = null;
  let cleanup: (() => void) | null = null;
  let onClosed: (() => void) | null = null;
  const close = () => {
    if (el) { el.remove(); el = null; }
    if (cleanup) { cleanup(); cleanup = null; }
    const cb = onClosed; onClosed = null; cb?.();
  };
  let opener: HTMLElement | null = null;
  const open = (anchor: HTMLElement | { x: number; y: number }, html: string, wire: (pop: HTMLElement, close: () => void) => void, cls = "", onClose?: () => void) => {
    close();
    onClosed = onClose ?? null;
    opener = anchor instanceof HTMLElement ? anchor : (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const pop = document.createElement("div");
    pop.className = `bd-pop ${cls}`;
    pop.setAttribute("role", "dialog");
    pop.innerHTML = html;
    const title = pop.querySelector(".bd-pop__title");
    if (title) pop.setAttribute("aria-label", title.textContent ?? "");
    document.body.appendChild(pop);
    const pr = pop.getBoundingClientRect();
    const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y, top: anchor.y, right: anchor.x };
    pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - pr.width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - pr.height - 8))}px`;
    const onDoc = (e: Event) => { if (!pop.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); if (opener?.isConnected) opener.focus(); } };
    el = pop;
    cleanup = () => { document.removeEventListener("pointerdown", onDoc, true); document.removeEventListener("keydown", onKey, true); };
    setTimeout(() => { document.addEventListener("pointerdown", onDoc, true); document.addEventListener("keydown", onKey, true); }, 0);
    wire(pop, close);
    onPopoverOpen?.(pop);
    if (!pop.contains(document.activeElement)) pop.querySelector<HTMLElement>("input, textarea, button, select")?.focus({ preventScroll: true });
  };
  return { open, close, isOpen: () => !!el };
}

// -- Derived data -------------------------------------------------------------------

interface Flags { late: boolean; dueSoon: boolean; stale: boolean; blocked: boolean; done: boolean; canceled: boolean; inReview: boolean; daysInColumn: number; sectionsFilled: number; }

function sortCards(a: Card, b: Card): number { return a.ordinal - b.ordinal || a.id.localeCompare(b.id); }

// Keeps what a person typed (and the caret) across a re-render; the page redraws on every change by anyone.
type FieldEl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
interface SavedField { value: string; checked?: boolean; dirty: boolean; focused: boolean; start: number | null; end: number | null; }

function fieldKey(el: FieldEl): string {
  const data = Object.entries(el.dataset).map(([k, v]) => `${k}=${v}`).sort().join("&");
  const value = el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox") ? `#${el.value}` : "";
  return `${el.tagName}|${el.getAttribute("name") ?? ""}|${el.className}|${data}${value}`;
}

function isDirty(el: FieldEl): boolean {
  if (el instanceof HTMLSelectElement) {
    // With no option marked as selected, the browser starts on the first one.
    const options = [...el.options], marked = options.some((o) => o.defaultSelected);
    return options.some((o, i) => o.selected !== (marked ? o.defaultSelected : i === 0));
  }
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) return el.checked !== el.defaultChecked;
  return el.value !== el.defaultValue;
}

function captureFields(root: HTMLElement): Map<string, SavedField> {
  const saved = new Map<string, SavedField>();
  root.querySelectorAll<FieldEl>("input, textarea, select").forEach((el) => {
    const focused = document.activeElement === el;
    const dirty = isDirty(el);
    if (!dirty && !focused) return;
    const text = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    let start: number | null = null, end: number | null = null;
    try { if (text) { start = (el as HTMLInputElement).selectionStart; end = (el as HTMLInputElement).selectionEnd; } } catch { /* type without selection */ }
    saved.set(fieldKey(el), { value: el.value, checked: el instanceof HTMLInputElement ? el.checked : undefined, dirty, focused, start, end });
  });
  return saved;
}

function restoreFields(root: HTMLElement, saved: Map<string, SavedField>): number {
  let kept = 0;
  if (!saved.size) return 0;
  root.querySelectorAll<FieldEl>("input, textarea, select").forEach((el) => {
    const s = saved.get(fieldKey(el));
    if (!s) return;
    // The field kept in place by renderKeepingFocus is already right; touching its selection could disturb IME composition or scroll.
    if (el === document.activeElement && el.value === s.value) { if (s.dirty) kept++; return; }
    if (s.dirty) {
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) el.checked = !!s.checked;
      else el.value = s.value;
      kept++;
    }
    if (s.focused) {
      el.focus({ preventScroll: true });
      try { if (s.start !== null) (el as HTMLInputElement).setSelectionRange(s.start, s.end ?? s.start); } catch { /* ignored */ }
    }
  });
  return kept;
}

// Elements the last redraw kept in place keep their listeners: do not wire a second copy (see fresh()).
const keptNodes = new WeakSet<Node>();
function fresh<T extends Element>(el: T | null | undefined): T | null {
  return el && !keptNodes.has(el) ? el : null;
}

// Redraws root from html but keeps the focused text field and its ancestors in place (text, caret, undo, scroll, IME); plain redraw when the new html has no single twin.
function renderKeepingFocus(root: HTMLElement, html: string): void {
  const f = document.activeElement;
  const field = f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement ? f : null;
  if (!field || field === root || !root.contains(field)) { root.innerHTML = html; return; }
  const next = document.createElement(root.tagName);
  next.innerHTML = html;
  const key = fieldKey(field);
  const twins = [...next.querySelectorAll<FieldEl>("input, textarea")].filter((el) => fieldKey(el) === key);
  const chainOf = (el: Element, top: Element): Element[] => { const out: Element[] = []; for (let n: Element | null = el; n && n !== top; n = n.parentElement) out.unshift(n); return out; };
  const oldChain = chainOf(field, root);
  const newChain = twins.length === 1 ? chainOf(twins[0], next) : [];
  if (!newChain.length || oldChain.length !== newChain.length || oldChain.some((el, i) => el.tagName !== newChain[i].tagName)) { root.innerHTML = html; return; }
  let oldParent: Element = root, newParent: Element = next;
  oldChain.forEach((keep, i) => {
    const twin = newChain[i];
    [...oldParent.childNodes].forEach((n) => { if (n !== keep) n.remove(); });
    let before = true;
    for (const n of [...newParent.childNodes]) {
      if (n === twin) { before = false; continue; }
      if (before) oldParent.insertBefore(n, keep); else oldParent.appendChild(n);
    }
    if (keep !== field) {
      for (const a of [...keep.attributes]) if (!twin.hasAttribute(a.name) && a.name !== "data-a11y") keep.removeAttribute(a.name);
      for (const a of [...twin.attributes]) if (keep.getAttribute(a.name) !== a.value) keep.setAttribute(a.name, a.value);
    }
    keptNodes.add(keep);
    oldParent = keep; newParent = twin;
  });
}

// -- Renderer ---------------------------------------------------------------------

export function renderBoard(container: HTMLElement, payload: BoardPayload): void {
  const containerAny = container as HTMLElement & { __bdTeardown?: () => void };
  if (containerAny.__bdTeardown) {
    try { containerAny.__bdTeardown(); } catch { /* ignored */ }
    containerAny.__bdTeardown = undefined;
  }

  const prefersDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  let themeName = payload.theme ?? (prefersDark ? "gray-copilot" : "corporate");
  const themeOverrides = { palette: payload.palette, typography: payload.typography ?? "system", effects: payload.effects ?? "none" };
  const theme = resolveTheme(themeName, themeOverrides);
  if (theme) applyTheme(container, theme);
  syncThemeExtras();
  // Dark mode without a chosen theme keeps the blue accent (gray-copilot's own is teal).
  // A dark theme also marks the board so avatars recede.
  function syncThemeExtras() {
    if (!payload.theme && themeName === "gray-copilot") { container.style.setProperty("--accent", "#3B82F6"); container.style.setProperty("--accent-muted", "#1E3A5F"); }
    container.classList.toggle("bd-dark", isDarkColor(getComputedStyle(container).getPropertyValue("--bg-card")));
  }

  const defaultPolicy = (): Policy => ({ aiNeedsApproval: false, aiCanComplete: false, aiCanDelete: false, requireDescription: true, maxDescriptionWords: 500, humanReviewForBugs: true, aiPeerReview: true, aiAutoPick: true, claimSilenceHours: 5, claimMaxHours: 24,
    autoComplete: false, autoCompleteKinds: ["task", "chore"], autoCompleteMaxEstimate: 2, autoCompleteAfterHours: 12, autoCompleteSampleEvery: 5, trustedReviewers: [], aiReviewWaitHours: 24, aiReviewers: [], screenCheckers: [] });
  const state: BoardState = payload.state ?? {
    boardId: payload.boardId, title: payload.title ?? payload.boardId, subtitle: payload.subtitle, version: payload.version ?? 0,
    mode: "personal", roles: {}, policy: defaultPolicy(),
    columns: payload.columns ?? [], staleAfterDays: 3, estimateUnit: "points", labels: {}, cards: {}, stories: {}, locks: {}, activity: [], actors: {}, requests: {},
    lifecycle: { status: "hot", openedAt: "" }, updatedAt: "",
  };
  const normalizeState = () => {
    state.cards ??= {}; state.stories ??= {}; state.locks ??= {}; state.activity ??= []; state.actors ??= {}; state.requests ??= {};
    state.labels ??= {}; state.roles ??= {}; state.policy = { ...defaultPolicy(), ...(state.policy ?? {}) };
    state.estimateUnit ??= "points";
    state.lifecycle ??= { status: "hot", openedAt: "" }; state.mode ??= "personal";
    for (const c of Object.values(state.cards)) { c.workers ??= []; c.viewers ??= []; c.sections ??= emptySections(); }
  };
  normalizeState();
  let bootstrapped = !!payload.state;
  const session = randomId();
  // The link can open on a filter (?filter=you), one ticket (?ticket=ID) or read-only (?view=readonly): no name, no writes.
  const params = (() => { try { return new URLSearchParams(isStandaloneMode() ? location.search : ""); } catch { return new URLSearchParams(); } })();
  const readOnly = params.get("view") === "readonly";
  // No default identity: until a person types a name the page is read-only.
  let actor = "";
  actor = readOnly ? "" : storedName();
  const seenKey = `mcpdash-board-seen:${payload.boardId}`;
  let lastSeen = -1;
  if (!readOnly) try { lastSeen = Number(localStorage.getItem(seenKey) ?? "-1"); } catch { /* ignored */ }
  const answerFloor = lastSeen;
  const answersKey = `mcpdash-board-answers:${payload.boardId}`;
  const dismissedAnswers = new Set<string>();
  try { for (const id of JSON.parse(localStorage.getItem(answersKey) ?? "[]") as string[]) dismissedAnswers.add(id); } catch { /* ignored */ }
  const transport = makeTransport(payload, session, () => actor, readOnly);
  // Proof pictures: fetched once with the page token, kept as blob links.
  const shotUrl = new Map<string, string>();
  const shotWait = new Map<string, Promise<string | null>>();
  const loadShot = (file: string): Promise<string | null> => {
    let p = shotWait.get(file);
    if (!p) { p = transport.media(file).then((u) => { if (u) shotUrl.set(file, u); else shotWait.delete(file); return u; }); shotWait.set(file, p); }
    return p;
  };
  const shotHtml = (img: ProofImage, caption: string, size: "lg" | "sm" | "card"): string => {
    if (img.removed) return size === "card" ? "" : `<span class="bd-shot is-gone">Picture removed ${escapeHtml(fmtDate(img.removed.slice(0, 10)))}, 3 days after the work was done</span>`;
    const src = shotUrl.get(img.file);
    return `<button type="button" class="bd-shot bd-shot--${size}" data-shot-file="${escapeHtml(img.file)}" data-caption="${escapeHtml(caption)}" aria-label="${escapeHtml(`Open the picture: ${caption}`)}"><img ${src ? `src="${escapeHtml(src)}"` : `data-shot="${escapeHtml(img.file)}"`} alt="${escapeHtml(caption)}"></button>`;
  };
  let shotEl: HTMLElement | null = null;
  const closeShot = () => { shotEl?.remove(); shotEl = null; };
  const openShot = async (src: string, caption: string, opener: HTMLElement) => {
    closeShot();
    const el = document.createElement("div");
    el.className = "bd-lightbox";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", caption || "Picture");
    el.innerHTML = `<figure class="bd-lightbox__fig"><img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}">${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""}</figure><button type="button" class="bd-side__close bd-lightbox__close" aria-label="Close">×</button>`;
    const close = () => { closeShot(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
    el.addEventListener("pointerdown", (e) => { if (e.target === el || (e.target as HTMLElement).matches?.("figure")) close(); });
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); if (e.key === "Escape") close(); } });
    el.querySelector(".bd-lightbox__close")!.addEventListener("click", close);
    cardEl.appendChild(el);
    shotEl = el;
    el.querySelector<HTMLElement>(".bd-lightbox__close")!.focus();
  };
  const hydrateShots = (root: ParentNode) => {
    root.querySelectorAll<HTMLImageElement>("img[data-shot]").forEach((img) => {
      const file = img.dataset.shot!;
      img.removeAttribute("data-shot");
      void loadShot(file).then((u) => {
        if (u) { img.src = u; return; }
        const shot = img.closest(".bd-shot");
        if (!isStandaloneMode() && shot?.closest(".bd-decision__rec")) {
          const hint = document.createElement("span");
          hint.className = "bd-shot is-gone";
          hint.textContent = payload.endpoint ? "Open the board in your browser to see this picture." : "Picture unavailable while browser previews are off.";
          shot.replaceWith(hint);
        } else shot?.classList.add("is-missing");
      });
    });
    root.querySelectorAll<HTMLButtonElement>("button.bd-shot:not([data-bound])").forEach((b) => {
      b.dataset.bound = "1";
      // A card picture opens itself, not the ticket, and never starts a drag.
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => {
        e.stopPropagation(); e.preventDefault();
        void (b.dataset.src ? Promise.resolve(b.dataset.src) : loadShot(b.dataset.shotFile!)).then((u) => { if (u) void openShot(u, b.dataset.caption ?? "", b); else showToast("This picture could not be loaded", true); });
      });
    });
  };
  // The files a ticket names: asked once per ticket version.
  const refsCache = new Map<string, RefsReply>();
  const refsAsked = new Map<string, number>();
  const linkRefs = (root: HTMLElement, refs: FileRef[]) => {
    const usable = refs.filter((r) => r.view || r.editor).sort((a, b) => b.match.length - a.match.length);
    if (!usable.length) return;
    const re = new RegExp(usable.map((r) => r.match.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    root.querySelectorAll<HTMLElement>(".bd-check__ev, .bd-comment__text, .bd-doc__p, .bd-review__note, .bd-review__detail, .bd-props__row span:last-child").forEach((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest("a")) nodes.push(n as Text);
      for (const node of nodes) {
        const t = node.data;
        const hits = [...t.matchAll(re)];
        if (!hits.length) continue;
        const frag = document.createDocumentFragment();
        let last = 0;
        for (const m of hits) {
          const ref = usable.find((r) => r.match === m[0])!;
          frag.append(t.slice(last, m.index));
          const a = document.createElement("a");
          a.className = "bd-ref";
          a.textContent = m[0];
          const view = ref.view ? transport.fileUrl(ref.view) : null;
          if (view) { a.href = view; a.target = "_blank"; a.rel = "noopener noreferrer"; a.title = `Open ${ref.name} in a new tab`; }
          else { a.href = ref.editor!; a.title = `Open ${ref.name} in your editor`; }
          frag.append(a);
          last = (m.index ?? 0) + m[0].length;
        }
        frag.append(t.slice(last));
        node.replaceWith(frag);
      }
    });
  };
  // Under the result: files to open to check it, pictures first.
  const fillFiles = (root: HTMLElement, refs: FileRef[]) => {
    const box = root.querySelector<HTMLElement>("[data-files]");
    if (!box) return;
    const seenUrl = new Set<string>();
    const open = refs.map((r) => ({ r, url: r.view ? transport.fileUrl(r.view) : null })).filter((x) => x.url && x.r.kind !== "code" && !seenUrl.has(x.r.name) && seenUrl.add(x.r.name));
    // Pictures the agent attached are already shown above: then only the other files.
    const pics = box.dataset.pics && box.dataset.pics !== "0" ? [] : open.filter((x) => x.r.kind === "image").slice(0, 4);
    const files = open.filter((x) => x.r.kind !== "image").slice(0, 6);
    if (!pics.length && !files.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<span class="bd-result__fileslabel">Check it yourself</span>${pics.length ? `<div class="bd-shots">${pics.map((x) => `<button type="button" class="bd-shot bd-shot--sm" data-src="${escapeHtml(x.url!)}" data-caption="${escapeHtml(x.r.name)}" aria-label="${escapeHtml(`Open the picture ${x.r.name}`)}"><img src="${escapeHtml(x.url!)}" alt="${escapeHtml(x.r.name)}" loading="lazy"></button>`).join("")}</div>` : ""}${files.length ? `<div class="bd-files">${files.map((x) => `<a class="bd-file bd-file--${escapeHtml(x.r.kind)}" href="${escapeHtml(x.url!)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(x.r.match)}">${escapeHtml(x.r.name)}</a>`).join("")}</div>` : ""}`;
    hydrateShots(box);
  };
  // Clip links come only from the refs answer for this ticket version and are not fetched until opened.
  const clipFailed = new Set<string>();
  const clipOf = (cardId: string, key: string): ClipLink => {
    const card = state.cards[cardId];
    const hit = refsCache.get(cardId);
    if (card && hit && hit.v === card.v) {
      // Links signed for another version of the question never attach to the choices on screen.
      if (!card.decision || hit.clipAskRef !== (card.decision.ref ?? card.decision.at)) return "gone";
      const href = key ? hit.clips[key] : hit.question;
      const url = href ? transport.fileUrl(href) : null;
      return url ? { href: url } : "gone";
    }
    return !card || clipFailed.has(`${cardId}:${card.v}`) ? "gone" : "loading";
  };
  const patchClips = () => {
    cardEl.querySelectorAll<HTMLElement>(".bd-decide__clip.is-off[data-clip-card]").forEach((el) => {
      const { clipCard = "", clipKey = "", clipLabel = "" } = el.dataset;
      if (clipOf(clipCard, clipKey) !== "loading") el.outerHTML = clipHtml(askHost, clipCard, clipKey, clipLabel);
    });
  };
  const askHost: AskHost = { esc: escapeHtml, rich: richText, shot: (img, caption, size) => shotHtml(img, caption, size), clip: (card, key) => clipOf(card, key), name: (id) => nameOf(id) };
  const askHasClip = (d?: CardAsk): boolean => !!d && (!!d.video || (d.options ?? []).some((o) => !!o.video));
  const applyRefs = (root: HTMLElement | null, card: Card, still: () => boolean) => {
    const hit = refsCache.get(card.id);
    if (hit && root) { linkRefs(root, hit.refs); fillFiles(root, hit.refs); }
    if (hit?.v === card.v || Date.now() - (refsAsked.get(`${card.id}:${card.v}`) ?? 0) < 5000) return;
    refsAsked.set(`${card.id}:${card.v}`, Date.now());
    void transport.refs(card.id).then((r) => {
      if (!r) { clipFailed.add(`${card.id}:${card.v}`); patchClips(); return; }
      refsCache.set(card.id, r);
      if (root && still()) { linkRefs(root, r.refs); fillFiles(root, r.refs); }
      patchClips();
    });
  };
  // The picture shown large under the result: the first proof picture still on the board, else a screen checker's.
  const shotsOf = (k: Check): ProofImage[] => [...(k.evidence?.images ?? []), ...(k.look?.images ?? [])];
  const heroOf = (card: Card): ProofImage | undefined => (card.checks ?? []).flatMap(shotsOf).find((i) => !i.removed);
  // A check the agent could not prove, or a screen check proven without a picture: shows why.
  const notSeenHtml = (k: Check, nowMs: number): string => (k.unproven && !k.evidence
    ? `<div class="bd-check__unp">Not proven: ${richText(k.unproven.reason)} <span class="bd-feed__when">${escapeHtml(nameOf(k.unproven.by))} · ${relTime(k.unproven.at, nowMs)}</span></div>`
    : k.picture && k.evidence && !(k.evidence.images ?? []).length && k.look?.result !== "matches" ? `<div class="bd-check__unp">No picture: the proof does not show the screen</div>` : "");
  const LOOK_LABEL = { matches: "Seen on screen: it matches", differs: "Seen on screen: it does not match", could_not: "Could not look at the screen" } as const;
  // What a screen checker agent saw when it opened the screen itself.
  const lookHtml = (k: Check, nowMs: number): string => (k.look
    ? `<div class="bd-check__look is-${k.look.result}">${LOOK_LABEL[k.look.result]}: ${richText(k.look.note)} <span class="bd-feed__when">${escapeHtml(nameOf(k.look.by))}, screen checker · ${relTime(k.look.at, nowMs)}</span></div>`
    : "");
  // A check's pictures, before and after side by side when there is a before picture.
  const pairHtml = (before: ProofImage[], after: ProofImage[], caption: string, size: "lg" | "sm"): string =>
    `<div class="bd-ba bd-ba--${size}"><figure class="bd-ba__side"><figcaption>Before</figcaption><div class="bd-shots">${before.map((img) => shotHtml(img, `${caption} (before)`, size)).join("")}</div></figure><figure class="bd-ba__side"><figcaption>After</figcaption><div class="bd-shots">${after.length ? after.map((img) => shotHtml(img, caption, size)).join("") : `<span class="bd-shot is-gone">No picture yet</span>`}</div></figure></div>`;
  const checkShots = (k: Check, heroFile: string | undefined): string => {
    const all = shotsOf(k);
    if (heroFile && all.some((i) => i.file === heroFile)) {
      const rest = all.filter((i) => i.file !== heroFile);
      return rest.length ? `<div class="bd-check__shots">${rest.map((img) => shotHtml(img, k.text, "sm")).join("")}</div>` : "";
    }
    if (k.before?.length) return pairHtml(k.before, all, k.text, "sm");
    return all.length ? `<div class="bd-check__shots">${all.map((img) => shotHtml(img, k.text, "sm")).join("")}</div>` : "";
  };
  // A pass never claims more than was proven.
  const passMeans = (card: Card): string => {
    const n = (card.checks ?? []).filter((k) => k.unproven && !k.evidence && k.look?.result !== "matches").length;
    return n ? `it does what could be checked (${n} not proven)` : "it does what the ticket asks";
  };
  // What the work came to: the result first, its picture, how it was checked.
  const resultBlock = (card: Card, nowMs: number, old: boolean): string => {
    const rc = card.recap!;
    const meta = rc.result ? RESULT_META[rc.result] : undefined;
    const checks = card.checks ?? [];
    const proven = checks.filter((k) => k.evidence).length;
    const unp = checks.filter((k) => k.unproven && !k.evidence).length;
    const pics = checks.flatMap((k) => shotsOf(k).map((img) => ({ img, k })));
    const hero = pics.find((p) => p.img.file === heroOf(card)?.file) ?? pics[0];
    const heroBefore = hero ? (hero.k.before ?? []).filter((i) => !i.removed) : [];
    const needPic = checks.some((k) => k.picture && !shotsOf(k).length);
    const looked = checks.filter((k) => k.look);
    const lookCount = (r: keyof typeof LOOK_LABEL) => looked.filter((k) => k.look!.result === r).length;
    const [nm, nd, nc] = [lookCount("matches"), lookCount("differs"), lookCount("could_not")];
    const seenText = nm === looked.length ? `${nm} of ${looked.length} match` : [nm ? `${nm} match${nm === 1 ? "es" : ""}` : "", nd ? `${nd} ${nd === 1 ? "does" : "do"} not match` : "", nc ? `${nc} could not be opened` : ""].filter(Boolean).join(", ");
    // The large picture is a screen checker's own: say whose, and what it saw.
    const heroLook = hero && hero.k.look?.images?.some((i) => i.file === hero.img.file) ? hero.k.look : undefined;
    const ar = card.aiReview;
    const facts = [
      checks.length ? `<li class="${proven === checks.length ? "is-ok" : "is-wait"}">${proven} of ${checks.length} checks proven</li>` : "",
      unp ? `<li class="is-wait">${unp} not proven: the agent says why</li>` : "",
      pics.length ? `<li>${pics.length} picture${pics.length === 1 ? "" : "s"}</li>` : needPic ? `<li class="is-wait">No picture</li>` : "",
      looked.length ? `<li class="${looked.every((k) => k.look!.result === "matches") ? "is-ok" : looked.some((k) => k.look!.result === "differs") ? "is-neg" : "is-wait"}">Screen seen by ${escapeHtml([...new Set(looked.map((k) => nameOf(k.look!.by)))].join(", "))}: ${seenText}</li>` : "",
      rc.marks?.length ? `<li class="is-wait">Written with technical words: ${escapeHtml(rc.marks.join("; "))}</li>` : "",
      ar?.marks?.length ? `<li class="is-wait">The AI review summary has technical words: ${escapeHtml(ar.marks.join("; "))}</li>` : "",
      ar?.status === "passed" ? `<li class="is-ok">Checked by ${escapeHtml(nameOf(ar.by ?? "another AI"))} (${sessionShort(ar.session)})${ar.confidence ? `, ${escapeHtml(ar.confidence)} confidence` : ""}</li>`
        : ar?.status === "pending" ? `<li class="is-wait">No other AI has checked it yet</li>`
        : ar?.status === "changes" ? `<li class="is-neg">Sent back by ${escapeHtml(nameOf(ar.by ?? "an AI"))}</li>` : "",
    ].join("");
    return `<section class="bd-result ${old ? "is-old" : ""}" aria-label="Result">
      <div class="bd-result__head">${meta ? `<span class="bd-outcome bd-outcome--${meta.tone}">${meta.label}</span>` : `<span class="bd-result__label">In plain words</span>`}<span class="bd-feed__when">${escapeHtml(nameOf(rc.by))} · ${relTime(rc.at, nowMs)}${old ? " · before it was sent back" : ""}</span></div>
      <p class="bd-result__found">${richText(rc.found)}</p>
      ${meta?.hint && !old ? `<p class="bd-result__hint">${escapeHtml(meta.hint)}</p>` : ""}
      ${hero ? `<div class="bd-result__shot">${heroBefore.length ? pairHtml(heroBefore.slice(0, 1), [hero.img], hero.k.text, "lg") : shotHtml(hero.img, hero.k.text, "lg")}${heroLook ? `<p class="bd-result__shotby is-${heroLook.result}">Picture taken by ${escapeHtml(nameOf(heroLook.by))}, the screen checker. ${LOOK_LABEL[heroLook.result]}.</p>` : ""}</div>` : ""}
      ${facts ? `<ul class="bd-result__facts">${facts}</ul>` : ""}
      <div class="bd-result__files" data-files data-pics="${pics.length}" hidden></div>
      <dl class="bd-recap__list bd-result__more"><dt>Looked for</dt><dd>${richText(rc.lookedFor)}</dd><dt>Next</dt><dd>${richText(rc.next)}</dd></dl>
    </section>`;
  };
  const teardowns: Array<() => void> = [];
  const menu = createMenu();
  const pop = createPopover();
  onPopoverOpen = (el) => enhanceA11y(el);
  teardowns.push(() => { menu.close(); pop.close(); });

  const ui = {
    view: "board" as "board" | "decisions" | "stories" | "rooms" | "insights" | "access",
    // Decisions: draft question versions, save status per item, items being saved, answers decided here, and the item to focus after a redraw.
    askDraft: new Map<string, string>(),
    askStatus: new Map<string, AskStatus>(),
    askBusy: new Set<string>(),
    dcSaved: [] as DoneEntry[],
    dcFocus: null as null | string,
    roomId: null as string | null,
    lanes: false,
    droppedOpen: false,
    filter: (FILTERS.find((f) => f === params.get("filter")) ?? "all") as Filter,
    search: "",
    feedOpen: false,
    // Activity History: rows shown, and older entries this page dropped or fetched from the history file.
    feedShown: 60,
    older: [] as Activity[],
    olderStart: null as number | null,
    olderLoading: false,
    olderOffline: false,
    olderUnreadable: 0,
    drawer: null as null | { kind: "card" | "story"; id: string },
    lastSyncAt: Date.now(),
    recentlyMoved: new Map<string, number>(),
    expanded: new Set<string>(),
    dragging: null as null | {
      id: string; ghost: HTMLElement; placeholder: HTMLElement | null; sourceEl: HTMLElement; lockTimer: number; startX: number; startY: number;
      pointerId: number; outside: boolean; fromCol: string; prevId: string | null; nextId: string | null; onBlur: () => void;
      sub: boolean; target: HTMLElement | null; targetKind: "card" | "column" | null;
    },
    quickAddCol: null as null | string,
    quickAddLane: null as null | string,
    renaming: null as null | string,
    focusCardAfterRender: null as null | string,
    drawerBase: null as null | Card,
    // Read basis of the open ticket after this page's own last write, and tickets whose earlier decisions are listed.
    basisChain: new Map<string, string>(),
    earlierDecisions: new Set<string>(),
    earlierChecks: new Set<string>(),
    recordOpen: new Set<string>(),
    // The open ticket shows its form (Edit) instead of the read view.
    drawerEdit: false,
    checkDraft: null as null | Array<{ key: string; id?: string; text: string; picture: boolean; revision: number; proven: boolean }>,
    checkRowSeq: 0,
    showTech: false,
    storyBase: null as null | Story,
    deferredMain: false,
    composing: false,
    pendingRender: false,
    nameConflict: null as null | { name: string; message: string },
    // "Just looking": the name banner stays hidden for this tab until asked for.
    nameLater: (() => { try { return sessionStorage.getItem(`mcpdash-name-later:${payload.boardId}`) === "1"; } catch { return false; } })(),
    // The setup code typed into the first-owner banner, and why the last one was refused.
    setupCode: "",
    setupError: "",
    // Disclosures that survive a redraw: key -> open.
    details: {} as Record<string, boolean>,
    // Whether the columns overflowed at the last measure, so the column bar does not flicker.
    colsOverflow: false,
    // The one-by-one review: fixed queue, position and outcomes so far.
    review: null as null | { queue: string[]; i: number; back: boolean; tech: boolean; approved: number; sent: number },
  };

  container.className = `chart-view bd-view${isStandaloneMode() ? " is-standalone" : ""}`;
  syncThemeExtras();
  container.innerHTML = `
    <div class="card chart-card bd-root">
      <div class="chart-card__header bd-header">
        <div class="bd-header__left">
          <div class="chart-card__title" role="heading" aria-level="1">${escapeHtml(state.title)}</div>
          ${state.subtitle ? `<div class="chart-card__subtitle">${escapeHtml(state.subtitle)}</div>` : ""}
        </div>
        <div class="bd-header__right">
          <span class="bd-live" title="Live"><span class="live-dot"></span></span>
          <button type="button" class="bd-actor" title="Your name on this board. Change it in People and settings"><span class="bd-actor__add">Add your name</span><span class="bd-actor__avatar"></span><span class="bd-actor__name"></span><span class="bd-role"></span></button>
          <input class="bd-search" placeholder="Filter" aria-label="Filter tickets">
          <div class="bd-tabs" role="tablist">
            <button class="bd-tab is-active" data-view="board" type="button" role="tab" aria-selected="true">Board</button>
            <button class="bd-tab" data-view="decisions" type="button" role="tab" aria-selected="false" title="Questions, reported decisions and requests waiting for a person">Decisions<span class="bd-tab__n" hidden></span></button>
            <button class="bd-tab" data-view="stories" type="button" role="tab" aria-selected="false">Stories</button>
            <button class="bd-tab" data-view="rooms" type="button" role="tab" aria-selected="false" title="Discussion rooms: agents debate one question" hidden>Rooms</button>
            <button class="bd-tab" data-view="insights" type="button" role="tab" aria-selected="false">Insights</button>
          </div>
          <button class="bd-btn bd-btn--ask" type="button" title="Leave a request for the AI; it reads it next time it looks at the board">Ask AI<span class="bd-badge" hidden></span></button>
          <button class="bd-btn bd-btn--feed" type="button" title="Who changed what, and questions the AI left for you">Activity<span class="bd-badge bd-badge--asks" hidden></span></button>
          <button class="bd-btn bd-btn--icon bd-btn--settings" type="button" title="People and settings" aria-label="People and settings">${svg("settings", 16)}</button>
          <button class="bd-btn bd-btn--icon bd-btn--more" type="button" title="Download, what the icons mean" aria-label="More" aria-haspopup="menu">${svg("dots", 16)}</button>
        </div>
      </div>
      <div class="bd-summary"></div>
      <div class="bd-banner" role="status" hidden></div>
      <div class="bd-notices" hidden></div>
      <div class="chart-card__body chart-card__body--css bd-body">
        <div class="bd-main" role="main"></div>
        <aside class="bd-feed" aria-label="Activity" hidden></aside>
        <aside class="bd-drawer" role="dialog" aria-label="Ticket details" hidden></aside>
      </div>
    </div>`;

  const cardEl = container.querySelector<HTMLElement>(".chart-card")!;
  const mainEl = container.querySelector<HTMLElement>(".bd-main")!;
  const summaryEl = container.querySelector<HTMLElement>(".bd-summary")!;
  const feedEl = container.querySelector<HTMLElement>(".bd-feed")!;
  const drawerEl = container.querySelector<HTMLElement>(".bd-drawer")!;
  // Phones and 200% zoom: the ticket and activity open as a sheet over the board, taking focus with Tab kept inside.
  const sheetMode = () => window.matchMedia?.("(max-width: 720px)").matches ?? false;
  // In sheet mode an open panel covers the board: everything behind it is inert.
  function syncSheet() {
    const open = !drawerEl.hidden ? drawerEl : !feedEl.hidden ? feedEl : null;
    const modal = !!open && sheetMode();
    cardEl.querySelector(".bd-body")?.classList.toggle("has-drawer", !drawerEl.hidden);
    for (const el of [cardEl.querySelector(".bd-header"), cardEl.querySelector(".bd-summary"), cardEl.querySelector(".bd-banner"), cardEl.querySelector(".bd-notices"), mainEl, drawerEl, feedEl]) {
      if (el) el.toggleAttribute("inert", modal && el !== open);
    }
    placeToasts();
    updateColNav();
    for (const panel of [drawerEl, feedEl]) {
      if (modal && panel === open) { panel.setAttribute("aria-modal", "true"); if (panel === feedEl) panel.setAttribute("role", "dialog"); }
      else { panel.removeAttribute("aria-modal"); if (panel === feedEl) panel.removeAttribute("role"); }
    }
  }
  window.matchMedia?.("(max-width: 720px)").addEventListener?.("change", () => syncSheet());
  for (const panel of [drawerEl, feedEl]) panel.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || panel.hidden || !sheetMode()) return;
    const stops = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
    if (!stops.length) return;
    const first = stops[0], last = stops[stops.length - 1];
    if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  });
  // Toasts never cover the typed-in field or the open ticket: beside the ticket on wide screens, at the top when a field is in their place.
  function placeToasts() {
    const stack = cardEl.querySelector<HTMLElement>(".bd-toasts");
    if (!stack) return;
    const vw = window.innerWidth;
    let mid = vw / 2, width = vw - 32;
    if (!drawerEl.hidden && !sheetMode()) {
      const room = drawerEl.getBoundingClientRect().left - 16;
      if (room > 260) { mid = room / 2 + 8; width = room - 16; }
    }
    const a = document.activeElement;
    let top = false;
    if (a instanceof HTMLElement && container.contains(a) && a.matches("input, textarea, select")) {
      const r = a.getBoundingClientRect();
      top = r.bottom > window.innerHeight - 160 && r.right > mid - width / 2 && r.left < mid + width / 2;
    }
    stack.classList.toggle("is-top", top);
    stack.style.left = `${Math.round(mid)}px`;
    stack.style.maxWidth = `${Math.round(width)}px`;
  }
  const onFocusMove = () => setTimeout(placeToasts, 0);
  container.addEventListener("focusin", onFocusMove);
  container.addEventListener("focusout", onFocusMove);
  const onResize = () => { placeToasts(); updateColNav(); };
  window.addEventListener("resize", onResize);
  teardowns.push(() => { container.removeEventListener("focusin", onFocusMove); container.removeEventListener("focusout", onFocusMove); window.removeEventListener("resize", onResize); });
  // The board's own messages: one can carry an action such as Undo; each leaves on its own, waits while pointer or focus is on it, and can be dismissed.
  function showToast(message: string, isError = false, action?: { label: string; run: () => void }) {
    let stack = cardEl.querySelector<HTMLElement>(".bd-toasts");
    if (!stack) { stack = document.createElement("div"); stack.className = "bd-toasts"; cardEl.appendChild(stack); }
    for (const old of [...stack.children] as HTMLElement[]) if (old.dataset.msg === message) old.remove();
    while (stack.children.length >= 3) stack.firstElementChild?.remove();
    const t = document.createElement("div");
    t.className = `bd-toast${isError ? " is-error" : ""}`;
    t.dataset.msg = message;
    t.setAttribute("role", isError ? "alert" : "status");
    const text = document.createElement("span");
    text.className = "bd-toast__text";
    text.textContent = message;
    t.appendChild(text);
    let timer = 0;
    const hide = () => { window.clearTimeout(timer); t.classList.add("is-leaving"); setTimeout(() => t.remove(), 200); };
    if (action) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "bd-toast__action"; b.textContent = action.label;
      b.addEventListener("click", () => { action.run(); hide(); });
      t.appendChild(b);
    }
    const x = document.createElement("button");
    x.type = "button"; x.className = "bd-toast__x"; x.textContent = "×"; x.setAttribute("aria-label", "Dismiss this message");
    x.addEventListener("click", hide);
    t.appendChild(x);
    let left = Math.min(10_000, (isError ? 6000 : 3500) + message.length * 30 + (action ? 3000 : 0));
    let startedAt = Date.now();
    let held = 0;
    const run = () => { startedAt = Date.now(); timer = window.setTimeout(hide, Math.max(1500, left)); };
    const hold = () => { if (held++ === 0) { window.clearTimeout(timer); left -= Date.now() - startedAt; } };
    const release = () => { if (held > 0 && --held === 0) run(); };
    t.addEventListener("pointerenter", hold);
    t.addEventListener("pointerleave", release);
    t.addEventListener("focusin", hold);
    t.addEventListener("focusout", release);
    stack.appendChild(t);
    placeToasts();
    run();
  }

  // -- helpers over state --

  const kinds = () => new Map(state.columns.map((c) => [c.id, columnKind(c)]));
  const isMine = (lock: Lock | undefined) => !!lock && lock.token === `page:${session}`;
  const colLabel = (id?: string) => state.columns.find((c) => c.id === id)?.label ?? id ?? "";
  const doneColumn = () => state.columns.find((c) => columnKind(c) === "done")?.id;
  // Approving moves a ticket to the first done column; the button names it unless its name already says "approved".
  const approveWords = (target?: string) => {
    const label = colLabel(target);
    const said = /^approv/i.test(label.trim());
    const later = state.columns.filter((c) => columnKind(c) === "done" && c.id !== target).map((c) => c.label);
    return {
      button: said ? "Approve" : `Approve, move to ${label}`,
      done: said ? "approved" : `approved and moved to ${label}`,
      title: `Approving puts it in ${label}${later.length ? `. From there you can move it on to ${later.join(" or ")}` : ""}`,
    };
  };
  // Human review stage (mirrors board-store.reviewColumn); undefined when the board's only started column is where the work happens.
  const reviewColumn = () => {
    const human = state.columns.filter((c) => reviewStageOf(c) === "human");
    if (human.length) return human[human.length - 1].id;
    const s = state.columns.filter((c) => columnKind(c) === "started" && reviewStageOf(c) !== "ai");
    return s.length > 1 ? s[s.length - 1].id : undefined;
  };
  const stageOf = (colId: string) => { const c = state.columns.find((x) => x.id === colId); return c ? reviewStageOf(c) : undefined; };
  const isAiWork = (c: Card) => [c.owner, ...c.workers, ...(c.contributors ?? [])].some((id) => !!id && actorKindOf(id) === "ai") || (!!c.handedIn && actorKindOf(c.handedIn.by) === "ai");
  const graded = (c: Card) => c.aiReview?.status === "passed" && !!c.aiReview.confidence;
  // The reviewer advises only a quick look (see board-review.ts).
  const safeToApprove = (c: Card) => graded(c) && quickLook(c.aiReview);
  const peerPending = (c: Card) => state.policy.aiPeerReview && isAiWork(c) && c.aiReview?.status !== "passed";
  const waitHours = () => state.policy.aiReviewWaitHours ?? 24;
  // An AI review that kept the person waiting too long no longer blocks them (the store allows it).
  const reviewOverdue = (c: Card) => c.aiReview?.status === "pending" && Date.now() - Date.parse(c.handedIn?.at ?? c.movedAt) >= waitHours() * 3_600_000;
  const roomsShown = () => !!state.policy.roomsEnabled || Object.keys(state.rooms ?? {}).length > 0 || ui.view === "rooms";
  const myRole = (): Role => {
    if (!actor) return "viewer";
    if (state.roles[actor] === "blocked") return "blocked";
    return state.mode === "personal" ? "admin" : (state.roles[actor] ?? (state.admin === actor ? "admin" : "viewer"));
  };
  const canEdit = () => !!actor && myRole() !== "viewer" && myRole() !== "blocked" && state.lifecycle.status === "hot";
  const canApprove = () => !!actor && (myRole() === "admin" || myRole() === "editor");
  const canAdmin = () => !!actor && myRole() === "admin";
  // Kind comes only from the channel a write arrived through; unknown until someone writes, never guessed from the name.
  const actorKindOf = (id: string): ActorKind | "unknown" => state.actors[id]?.kind ?? (id === actor ? "human" : "unknown");
  // Display only: ops, keys and form values carry the id.
  const nameOf = (id: string): string => actorKindOf(id) === "ai" ? aiName(id) : id;
  function quietWorkers(now = Date.now()): Set<string> {
    const live = new Set(Object.values(state.cards).filter((c) => c.claim && claimEnds(c.claim) > now).map((c) => c.claim!.by));
    return new Set(Object.values(state.actors).filter((a) => {
      const slash = a.id.indexOf("/");
      return a.kind === "ai" && slash > 0 && slash < a.id.length - 1 && state.actors[a.id.slice(0, slash)]?.kind !== "human"
        && !live.has(a.id) && now - Date.parse(a.lastSeen) > 3_600_000;
    }).map((a) => a.id));
  }
  const knownActors = () => {
    const quiet = quietWorkers();
    return [...new Set([actor, ...Object.keys(state.actors), ...Object.values(state.cards).flatMap((c) => [c.owner ?? "", ...(c.collaborators ?? []), ...c.workers, ...c.viewers])])].filter((id) => id && !quiet.has(id)).sort();
  };
  const openRequests = () => Object.values(state.requests).filter((r) => r.status === "open" && r.to !== "human").sort((a, b) => a.at.localeCompare(b.at));
  const aiQuestions = () => Object.values(state.requests).filter((r) => r.status === "open" && r.to === "human").sort((a, b) => a.at.localeCompare(b.at));

  // Rooms: where each stands and who it waits for (same rules as the store).
  const roomsList = () => Object.values(state.rooms ?? {}).sort((a, b) => (a.status === b.status ? b.openedAt.localeCompare(a.openedAt) : a.status === "open" ? -1 : 1));
  const roomPhaseOf = (r: Room) => (r.status === "closed" ? "closed" : r.round > r.limits.rounds || r.turns.filter((t) => t.kind === "ai").length >= r.limits.turns ? "synthesis" : "round");
  const roomWaiting = (r: Room) => {
    if (roomPhaseOf(r) !== "round") return [] as string[];
    const posted = new Set(r.turns.filter((t) => t.kind === "ai" && t.round === r.round).map((t) => t.actor));
    return r.participants.map((p) => p.actor).filter((a) => !posted.has(a));
  };
  const roomStatusText = (r: Room) => {
    const p = roomPhaseOf(r);
    if (p === "closed") return r.closeReason === "idle" ? "closed after going quiet" : r.synthesis ? "concluded" : "closed";
    return p === "synthesis" ? `waiting for ${nameOf(r.chair)}'s conclusion` : `round ${r.round} of ${r.limits.rounds}${r.round === 1 ? " · blind" : ""}`;
  };
  // Seen receipts (keys as the server makes them): the first agent whose reply carried a message.
  const seenOf = (key: string): { by: string; at: string } | null => {
    const first = Object.entries(state.seen?.[key] ?? {}).sort((a, b) => a[1].localeCompare(b[1]))[0];
    return first ? { by: first[0], at: first[1] } : null;
  };
  const seenText = (key: string) => { const s = seenOf(key); return s ? `seen by ${nameOf(s.by)} ${clock(Date.parse(s.at))}` : "not seen by an agent yet"; };
  const aiOn = (c: Card) => [c.owner, ...c.workers, ...(c.contributors ?? [])].some((a) => !!a && actorKindOf(a) === "ai");
  const mentionsAi = (text: string) => [...text.matchAll(/(?:^|[\s(])@([A-Za-z0-9_.:+-]{1,64})/g)].some((m) => actorKindOf(actorNamed(state.actors, m[1].replace(/[.:]+$/, ""))) === "ai");
  // A person's latest message to the agents on a ticket that no agent has answered yet.
  function lastAsk(c: Card): { key: string; at: string; what: string } | null {
    const asks: Array<{ key: string; at: string; what: string }> = [];
    const back = [...(c.reviews ?? [])].reverse().find((r) => r.kind === "human" && r.verdict === "changes");
    if (back) asks.push({ key: `back:${c.id}:${back.at}`, at: back.at, what: "your send-back" });
    for (const k of c.checks ?? []) if (k.rejected && !k.evidence && actorKindOf(k.rejected.by) !== "ai") asks.push({ key: `reject:${c.id}:${k.id}:${k.rejected.at}`, at: k.rejected.at, what: "your rejected proof" });
    if (c.queued && actorKindOf(c.queued.by) !== "ai") asks.push({ key: `queue:${c.id}:${c.queued.at}`, at: c.queued.at, what: "your hand-off" });
    for (const m of c.comments ?? []) if (m.kind === "human" && (aiOn(c) || mentionsAi(m.text))) asks.push({ key: `comment:${c.id}:${m.id}`, at: m.at, what: "your comment" });
    const last = asks.sort((a, b) => a.at.localeCompare(b.at)).pop();
    if (!last) return null;
    const answered = (c.comments ?? []).some((m) => m.kind === "ai" && m.at > last.at) || (!!c.progress && actorKindOf(c.progress.by) === "ai" && c.progress.at > last.at)
      || (actorKindOf(c.updatedBy) === "ai" && c.updatedAt > last.at);
    return answered ? null : last;
  }
  const queueOrder = () => Object.values(state.cards).filter((c) => c.queued).sort((a, b) => (PRIORITY_RANK[b.priority ?? "none"] ?? 0) - (PRIORITY_RANK[a.priority ?? "none"] ?? 0) || (a.queued!.at.localeCompare(b.queued!.at))).map((c) => c.id);
  const childrenOf = (id: string) => Object.values(state.cards).filter((c) => c.parent === id).sort(sortCards);

  // People are flat discs with initials; agents are orbs. Kind comes from the write channel, never the id; only live places (live = true) show what an agent is doing.
  function avatarHtml(id: string | undefined, size = 22, extraTitle = "", live = false): string {
    if (!id) return "";
    const kind = actorKindOf(id);
    const st = live && kind === "ai" ? agentState(id) : null;
    const doing = st && st.state !== "idle" ? st.state : null;
    const title = `${nameOf(id)} (${id === "board" ? "automatic change" : kind === "ai" ? `AI${doing ? `, ${ORB_WORDS[doing]}` : ""}` : kind === "human" ? "human" : "has not written yet"})${extraTitle ? ` · ${extraTitle}` : ""}`;
    const ini = initialsFor(id);
    const font = kind === "ai" && size < 18 ? 0 : Math.round(size * (ini.length > 2 ? 0.34 : 0.4));
    const ring = kind === "ai" ? `;--bd-orb-rw:${size <= 14 ? 2 : size >= 30 ? 3 : 2.5}px` : "";
    return `<span class="bd-avatar bd-avatar--${kind}${doing ? ` is-${doing}` : ""}"${doing === "working" ? ` data-orb-at="${st!.at}"` : ""} role="img" aria-label="${escapeHtml(title)}" style="--bd-av-h:${kind === "ai" ? agentHue(id) : hashHue(id)};width:${size}px;height:${size}px;font-size:${font}px${ring}" title="${escapeHtml(title)}">${escapeHtml(ini)}</span>`;
  }

  // A ticket delegated to an agent while someone else stays responsible.
  const isDelegated = (c: Card) => !!c.queued?.for || (!!c.claim && !!c.owner && c.owner !== c.claim.by);
  const mState = () => state as unknown as ModelState;
  const mCard = (c: Card) => c as unknown as ModelCard;
  // The basis a write is made against: the ticket as this page last showed it; the open ticket keeps the one it opened with, then its own writes' result.
  const basisFor = (id: string): string | undefined => {
    const c = state.cards[id];
    if (!c) return undefined;
    if (ui.drawer?.kind === "card" && ui.drawer.id === id) {
      const kept = ui.basisChain.get(id);
      if (kept) return kept;
      if (ui.drawerBase?.id === id) return basisOf(mCard(ui.drawerBase));
    }
    return basisOf(mCard(c));
  };
  const BASIS_OPS = new Set(["upsert", "section", "evidence", "recap", "review", "move", "decide", "reconcile", "restore"]);
  const basesFor = (ops: Op[]): string[] => {
    const ids = new Set<string>();
    for (const o of ops as Array<{ op: string; id?: string; card?: { id?: string } }>) {
      const id = o.op === "upsert" ? o.card?.id : o.id;
      if (BASIS_OPS.has(o.op) && id && state.cards[id]) ids.add(id);
    }
    return [...ids].flatMap((id) => basisFor(id) ?? []);
  };
  // Requirement writes advance only the requirement basis; they do not validate the proof or result the person read.
  const noteBases = (tokens: string[] | undefined, sent: string[], ops: Op[]) => {
    const used = new Map(sent.flatMap((s) => { const p = parseBasis(s); return p ? [[p.card, p] as const] : []; }));
    for (const t of tokens ?? []) {
      const p = parseBasis(t);
      const prior = p && used.get(p.card);
      if (!p || !prior || ui.drawer?.kind !== "card" || ui.drawer.id !== p.card) continue;
      const reviewed = ops.some((o) => (o.op === "review" && o.id === p.card && o.verdict !== "changes")
        || (o.op === "move" && o.id === p.card && state.columns.some((c) => c.id === o.column && columnKind(c) === "done"))
        || (o.op === "upsert" && o.card.id === p.card && state.columns.some((c) => c.id === o.card.column && columnKind(c) === "done")));
      ui.basisChain.set(p.card, reviewed ? t : `${p.card}~${p.r.toString(36)}.${prior.p.toString(36)}.${prior.h.toString(36)}`);
    }
  };
  const partLabel = (card: Card, part: string): string => {
    if (part === "*") return "the whole ticket";
    const k = (card.checks ?? []).find((x) => x.id === part);
    return k ? `${part} "${k.text.length > 50 ? `${k.text.slice(0, 50)}…` : k.text}"` : part === "title" ? "the title" : SECTION_LABELS[part as SectionKey] ?? part;
  };
  // What is in the way of settling a ticket, in plain words (null: nothing).
  const settleReasons = (card: Card): string[] => {
    const a: Alignment = alignmentOf(mState(), mCard(card));
    const out: string[] = [];
    if (a.pending.length) out.push(`A reported decision (${a.pending.join(", ")}) waits for a person to accept it or keep the current choice.`);
    if (a.open.length) out.push(`It is not aligned with ${[...new Set(a.open.map((o) => o.d))].join(", ")} yet: ${a.open.map((o) => partLabel(card, o.part)).join(", ")}. Update each part, or mark it as staying the same with a reason.`);
    if (a.staleChecks.length) out.push(`The proof for ${a.staleChecks.join(", ")} is older than the current requirements, so it needs new proof.`);
    if (a.staleRecap) out.push("The recap is older than the current requirements, so it needs a new one.");
    if (a.staleReview) out.push("The AI review is older than the current work, so it needs a fresh review before this is completed.");
    return out;
  };
  const settleStop = (id: string): string | null => {
    const c = state.cards[id];
    const why = c ? settleReasons(c) : [];
    return why.length ? `${id} cannot be approved yet. ${why.join(" ")}` : null;
  };
  const statusFor = (card: Card, kindsMap: Map<string, ColumnKind>, nowMs: number): CardStatus => {
    // A reported decision waiting for a person, or governing scope and proof not yet aligned, is its own state.
    const alignment = (c: Card): "pending" | "open" | undefined => {
      const a = alignmentOf(mState(), mCard(c));
      return a.pending.length ? "pending" : a.blocked ? "open" : undefined;
    };
    const env = { nowMs, isHuman: (actor: string) => actorKindOf(actor) === "human", kindOf: (c: string) => kindsMap.get(c) ?? "unstarted", stageOf, claimEnds, alignment };
    return cardStatus(card, env);
  };
  const claimEnds = (cl: Claim) => (cl.declared ? Date.parse(cl.deadline) : Math.min(Date.parse(cl.deadline), Date.parse(cl.heartbeat) + state.policy.claimSilenceHours * 3_600_000));
  // Agent state: working (live claim or a write in the last 5 minutes), waiting on a person (asked or handed in),
  // ended (claim ran out today or quiet for the stale period), else idle. Recomputed per board version and every 30 s.
  type OrbState = "working" | "waiting" | "ended" | "idle";
  const ORB_WORDS: Record<Exclude<OrbState, "idle">, string> = { working: "working now", waiting: "waiting for a person", ended: "not active lately" };
  let orbCache: { key: string; map: Map<string, { state: OrbState; at: number }> } | null = null;
  function agentState(id: string): { state: OrbState; at: number } {
    const nowMs = Date.now();
    const key = `${state.boardId}:${state.version}:${Math.floor(nowMs / 30_000)}`;
    if (orbCache?.key !== key) {
      const cards = Object.values(state.cards);
      const asking = new Set(aiQuestions().map((r) => r.by));
      const map = new Map<string, { state: OrbState; at: number }>();
      for (const a of Object.values(state.actors)) {
        if (a.kind !== "ai") continue;
        const seen = Date.parse(a.lastSeen);
        const s: OrbState = cards.some((c) => c.claim?.by === a.id && !c.handedIn && claimEnds(c.claim) > nowMs) || nowMs - seen < 5 * 60_000 ? "working"
          : asking.has(a.id) || cards.some((c) => c.handedIn?.by === a.id) ? "waiting"
          : cards.some((c) => (c.expired ?? []).some((e) => e.by === a.id && nowMs - Date.parse(e.at) < DAY_MS)) || nowMs - seen > state.staleAfterDays * DAY_MS ? "ended"
          : "idle";
        map.set(a.id, { state: s, at: seen });
      }
      orbCache = { key, map };
    }
    return orbCache.map.get(id) ?? { state: "idle", at: 0 };
  }
  // An orb spans 40 degrees: an agent keeps its hue unless an earlier agent is within 45, else it moves by 60 (or to the farthest).
  // Earlier agents never change colour.
  let hueCache: { key: string; map: Map<string, number> } | null = null;
  function agentHue(id: string): number {
    const ais = Object.values(state.actors).filter((a) => a.kind === "ai").sort((a, b) => a.firstSeen.localeCompare(b.firstSeen) || a.id.localeCompare(b.id));
    const key = ais.map((a) => a.id).join();
    if (hueCache?.key !== key) {
      const map = new Map<string, number>();
      const gap = (h: number) => Math.min(360, ...[...map.values()].map((u) => Math.min(Math.abs(u - h), 360 - Math.abs(u - h))));
      for (const a of ais) {
        let best = hashHue(a.id);
        for (let n = 0, h = best; n < 6; n++, h = (h + 60) % 360) {
          if (gap(h) >= 45) { best = h; break; }
          if (gap(h) > gap(best)) best = h;
        }
        map.set(a.id, best);
      }
      hueCache = { key, map };
    }
    return hueCache.map.get(id) ?? hashHue(id);
  }
  const orbSignature = () => `${Object.keys(state.actors).map((id) => agentState(id).state).join()}|${JSON.stringify([...quietWorkers()])}`;
  let renderedOrbs = "";

  const clock = (ms: number) => {
    const d = new Date(ms);
    const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString() ? `at ${time}` : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
  };
  const leftShort = (ms: number) => {
    if (ms <= 60_000) return "ending";
    const m = Math.round(ms / 60_000);
    return m < 60 ? `${m} min left` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""} left`;
  };

  // Initials unique across the board: a first word shared by several ids (a team prefix) is skipped; a clash takes the next candidate.
  let initialsMemo = { key: "", map: new Map<string, string>() };
  function initialsFor(id: string): string {
    const ids = [...new Set([...knownActors(), id])].sort();
    const key = ids.join("|");
    if (initialsMemo.key !== key) {
      const words = (x: string) => x.replace(/[_.\-:@+]+/g, " ").trim().split(/\s+/).filter(Boolean);
      const firsts = new Map<string, number>();
      for (const x of ids) { const w = words(x); if (w.length > 1) firsts.set(w[0].toLowerCase(), (firsts.get(w[0].toLowerCase()) ?? 0) + 1); }
      const map = new Map<string, string>(), used = new Set<string>();
      for (const x of ids) {
        let w = words(x);
        if (w.length > 1 && (firsts.get(w[0].toLowerCase()) ?? 0) > 1) w = w.slice(1);
        if (!w.length) w = [x];
        const first = w[0], last = w[w.length - 1];
        const cands = (w.length > 1 ? [first[0] + last[0], first[0] + last.slice(0, 2), first.slice(0, 2) + last[0]] : [first.slice(0, 2), first.slice(0, 3)])
          .concat([w.join("").slice(0, 3), x.replace(/[^A-Za-z0-9]/g, "").slice(0, 3)]).map((c) => c.toUpperCase());
        const pick = cands.find((c) => c && !used.has(c)) ?? cands[0];
        used.add(pick); map.set(x, pick);
      }
      initialsMemo = { key, map };
    }
    return initialsMemo.map.get(id) ?? initials(id);
  }

  function prioLabel(p: string | undefined): string {
    return (PRIORITY_META[(p ?? "none") as Priority] ?? PRIORITY_META.none).label;
  }

  function priorityIcon(p: Priority | undefined, size = 14): string {
    const pr = p && PRIORITY_META[p] ? p : "none";
    return svg(pr, size, undefined, `bd-prio-svg bd-prio-svg--${pr}`);
  }

  function computeAll() {
    const nowMs = Date.now();
    const today = todayYmd();
    const weekOut = new Date(nowMs + 7 * DAY_MS).toISOString().slice(0, 10);
    const k = kinds();
    const review = reviewColumn();
    const flags = new Map<string, Flags>();
    for (const c of Object.values(state.cards)) {
      const kind = k.get(c.column) ?? "unstarted";
      const done = kind === "done", canceled = kind === "canceled", open = !done && !canceled;
      const secs = SECTION_KEYS.map((s) => c.sections?.[s]);
      flags.set(c.id, {
        done, canceled,
        late: open && !!c.due && c.due < today,
        dueSoon: open && !!c.due && c.due >= today && c.due <= weekOut,
        stale: open && kind !== "backlog" && nowMs - Date.parse(c.movedAt) > state.staleAfterDays * DAY_MS,
        blocked: open && !!c.blockedBy?.some((b) => { const o = state.cards[b]; return !!o && k.get(o.column) !== "done"; }),
        inReview: (!!review && c.column === review) || (!!c.handedIn && !done),
        daysInColumn: Math.floor(Math.max(0, nowMs - Date.parse(c.movedAt)) / DAY_MS),
        sectionsFilled: secs.filter((s) => s && s.text.trim()).length,
      });
    }
    return { nowMs, kinds: k, flags };
  }

  // What waits on this human: approvals the AI review already passed, and the AI's questions.
  // With no name (read-only link or none typed) it is what waits on any approver.
  const personal = () => !!actor && !readOnly;
  function needsMe(card: Card, f: Flags): boolean {
    const viewer = !personal();
    const may = viewer ? state.lifecycle.status === "hot" : canEdit();
    if (card.decision && !f.done && may) return true;
    if (f.inReview && !f.done && (!peerPending(card) || reviewOverdue(card)) && may) return true;
    if (aiQuestions().some((r) => r.card === card.id)) return true;
    return state.policy.aiNeedsApproval && (viewer || canApprove()) && !card.aiApproved && !card.hiddenFromAi && !f.done && !!card.queued;
  }

  function matchesFilter(card: Card, f: Flags): boolean {
    switch (ui.filter) {
      case "active": if (kinds().get(card.column) !== "started" || stageOf(card.column) || card.handedIn) return false; break;
      case "review": if (!stageOf(card.column) && !(card.handedIn && !f.done)) return false; break;
      case "glance": if (!(f.inReview && !f.done && safeToApprove(card))) return false; break;
      case "you": if (!needsMe(card, f)) return false; break;
      case "done": if (!f.done) return false; break;
      case "late": if (!f.late) return false; break;
      case "latedone": if (!(f.done && card.due && card.completedAt && ymdOf(card.completedAt) > card.due)) return false; break;
      case "stale": if (!f.stale) return false; break;
      case "blocked": if (!f.blocked) return false; break;
      case "flagged": if (!card.flag) return false; break;
      case "queued": if (!card.queued) return false; break;
      case "delegated": if (!isDelegated(card)) return false; break;
      case "due": if (!f.dueSoon) return false; break;
      case "todrop": if (!card.dropAsk) return false; break;
    }
    if (ui.search) {
      const q = ui.search.toLowerCase();
      const hay = `${card.id} ${card.title} ${(card.labels ?? []).join(" ")} ${[card.owner, ...(card.collaborators ?? []), ...card.workers, card.queued?.for, card.claim?.by].map((id) => id ? nameOf(id) : "").join(" ")} ${card.story ?? ""} ${card.flag ?? ""} ${SECTION_KEYS.map((k) => card.sections[k]?.text ?? "").join(" ")} ${card.notes ?? ""} ${(card.comments ?? []).map((c) => c.text).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  // -- apply server deltas --

  function applyDelta(d: Delta): boolean {
    let changed = false;
    const setIf = <K extends keyof BoardState>(key: K, val: BoardState[K] | undefined) => {
      if (val !== undefined && JSON.stringify(val) !== JSON.stringify(state[key])) { state[key] = val; changed = true; }
    };
    setIf("title", d.title); setIf("subtitle", d.subtitle); setIf("staleAfterDays", d.staleAfterDays); setIf("columns", d.columns); setIf("estimateUnit", d.estimateUnit);
    setIf("actors", d.actors); setIf("requests", d.requests); setIf("labels", d.labels); setIf("policy", d.policy);
    setIf("pmOffer", d.pmOffer); setIf("projectManager", d.projectManager);
    setIf("mode", d.mode); setIf("admin", d.admin); setIf("roles", d.roles); setIf("lifecycle", d.lifecycle);
    setIf("guide", d.guide); setIf("boundNames", d.boundNames); setIf("passkeyNames", d.passkeyNames); setIf("seen", d.seen);
    setIf("decisions", d.decisions);
    setIf("setupRequired", d.setupRequired); setIf("setupCommand", d.setupCommand); setIf("setupShell", d.setupShell);
    for (const r of d.rooms ?? []) { if ((state.rooms?.[r.id]?.v ?? -1) >= r.v) continue; (state.rooms ??= {})[r.id] = r; changed = true; }
    if (d.guide === undefined && state.guide) { delete state.guide; changed = true; }
    const cutoff = Date.now() - 8000;
    for (const [id, t] of ui.recentlyMoved) if (t < cutoff) ui.recentlyMoved.delete(id);
    for (const id of d.removed ?? []) if (state.cards[id]) { delete state.cards[id]; changed = true; }
    for (const id of d.removedStories ?? []) if (state.stories[id]) { delete state.stories[id]; changed = true; }
    for (const c of d.cards ?? []) {
      const prev = state.cards[c.id];
      if (prev && prev.v > c.v) continue;
      c.workers ??= []; c.viewers ??= []; c.sections ??= emptySections();
      state.cards[c.id] = c;
      if (!prev || prev.v !== c.v) {
        changed = true;
        if (prev && prev.column !== c.column && c.movedBy !== actor) ui.recentlyMoved.set(c.id, Date.now());
      }
    }
    for (const s of d.stories ?? []) { state.stories[s.id] = s; changed = true; }
    // Heartbeats move no version, so they come with every poll.
    for (const [id, at] of Object.entries(d.beats ?? {})) {
      const cl = state.cards[id]?.claim;
      if (cl && Date.parse(at) > Date.parse(cl.heartbeat)) { cl.heartbeat = at; changed = true; }
    }
    const seen = new Set(state.activity.map((a) => `${a.v}|${a.id}|${a.op}|${a.ts}`));
    for (const a of d.activity ?? []) {
      const key = `${a.v}|${a.id}|${a.op}|${a.ts}`;
      if (!seen.has(key)) { state.activity.push(a); seen.add(key); changed = true; }
    }
    if (state.activity.length > 1000) ui.older.unshift(...state.activity.splice(0, state.activity.length - 1000).reverse());
    const lockKeys = (o: Record<string, Lock>) => Object.entries(o).map(([k, v]) => `${k}:${v.actor}`).sort().join(",");
    if (d.locks && lockKeys(d.locks) !== lockKeys(state.locks)) { state.locks = d.locks; changed = true; }
    if (typeof d.version === "number" && d.version > state.version) { state.version = d.version; changed = true; }
    return changed;
  }

  function describe(a: Activity, rich: boolean): string {
    const b = (s: string) => rich ? `<b>${escapeHtml(s)}</b>` : s;
    const t = (s?: string) => escapeHtml(s ?? "");
    switch (a.op) {
      case "move": return `moved ${b(a.id)} ${t(colLabel(a.from))} → ${t(colLabel(a.to))}`;
      case "add": return `added ${b(a.id)} ${t(a.title)} in ${t(colLabel(a.to))}`;
      case "update": return `updated ${b(a.id)}${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "comment": return `commented on ${b(a.id)}${a.title ? `: “${t(a.title)}”` : ""}`;
      case "handoff": return `handed ${b(a.id)} from ${t(nameOf(a.from || "nobody"))} to ${t(nameOf(a.to ?? ""))}${a.title ? `: “${t(a.title)}”` : ""}`;
      case "guide": return `changed the board guide`;
      case "release_name": return `released the name ${b(nameOf(a.id))}`;
      case "mode": return `made the board ${t(a.title)}`;
      case "remove": return `removed ${b(a.id)}`;
      case "drop": return `dropped ${b(a.id)}${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "pm_offer": return "requested appointment as AI Project Manager";
      case "pm_appoint": return `appointed ${t(nameOf(a.detail ?? "an AI"))} as Project Manager`;
      case "pm_revoke": return `revoked ${t(nameOf(a.detail ?? "the AI"))}'s Project Manager appointment`;
      case "pm_dismiss": return `dismissed ${t(nameOf(a.detail ?? "an AI"))}'s Project Manager request`;
      case "pm_drop": return `dropped ${b(a.id)} as Project Manager${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "pm_triage": return `triaged ${b(a.id)}: ${t(a.detail ?? "")}`;
      case "pm_reorder": return `reordered ${t(a.detail ?? "To Do tickets")} on the board`;
      case "pm_review": return `requested an independent review of ${b(a.id)}: ${t((a.detail ?? "").replace(/^[^:]+(?=: )/, nameOf))}`;
      case "pm_protect": return `${t(a.detail ?? "updated dependency")} ${t(a.to ?? "")} on ${b(a.id)}`;
      case "drop_ask": return `asked a person to drop ${b(a.id)}${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "drop_kept": return `kept ${b(a.id)} (not dropped)`;
      case "restore": return `brought ${b(a.id)} back to ${t(colLabel(a.to))}`;
      case "decision": return `asked a person to decide on ${b(a.id)}: ${t(a.title)}`;
      case "decided": return `answered the question on ${b(a.id)}`;
      case "flag": return `flagged ${b(a.id)}: ${t(a.title)}`;
      case "unflag": return `cleared the flag on ${b(a.id)}`;
      case "request": return `${actorKindOf(a.actor) === "ai" ? "asked the humans" : "asked the AI"}${a.to ? ` about ${b(a.to)}` : ""}: “${t(a.title)}”`;
      case "resolve_request": return `resolved ${b(a.id)}${a.title ? `: ${t(a.title)}` : ""}`;
      case "section_done": return `ticked “${t(a.title)}” on ${b(a.id)}`;
      case "section_dropped": return `dropped “${t(a.title)}” on ${b(a.id)}`;
      case "section_reopened": return `reopened “${t(a.title)}” on ${b(a.id)}`;
      case "section_edit": return `edited “${t(a.title)}” on ${b(a.id)}`;
      case "pick": return `queued ${b(a.id)} ${a.detail ? t(a.detail.replace(/^(for )(.+)$/, (_m, pre, id) => pre + nameOf(id))) : "for the AI"}`;
      case "unpick": return `took ${b(a.id)} off the AI queue`;
      case "approve_ai": return `approved ${b(a.id)} for AI work`;
      case "revoke_ai": return `revoked AI approval on ${b(a.id)}`;
      case "hide_from_ai": return `hid ${b(a.id)} from the AI${a.detail ? ` ${t(a.detail)}` : ""}`;
      case "show_to_ai": return `made ${b(a.id)} visible to the AI`;
      case "review": return `reviewed ${b(a.id)}`;
      case "review_changes": return `sent ${b(a.id)} back: “${t(a.title)}”`;
      case "evidence": return `proved ${b(a.id)} ${t(a.to)}`;
      case "recap": return `summed up ${b(a.id)}: “${t(a.title)}”`;
      case "evidence_rejected": return `rejected the proof for ${b(a.id)} ${t(a.to)}: “${t(a.title)}”`;
      case "unproven": return `could not prove ${b(a.id)} ${t(a.to)}: “${t(a.title)}”`;
      case "look": return `looked at the screen for ${b(a.id)} ${t(a.to)}: “${t(a.title)}”`;
      case "before_picture": return `added a picture from before the work to ${b(a.id)} ${t(a.to)}`;
      case "passkey_added": return "added a passkey for their name";
      case "room_open": return `opened room ${b(a.id)}: “${t(a.title)}”`;
      case "room_post": return `spoke in ${b(a.id)} (${t(a.detail)})`;
      case "room_advance": return `ended a round in ${b(a.id)}${a.detail ? ` ${t(a.detail)}` : ""}`;
      case "room_close": return `closed room ${b(a.id)}${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "passkey_signin": return "used a passkey to take their name in a new browser";
      case "ai_review_pass": return `passed the AI review of ${b(a.id)}${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "auto_complete": return `completed ${b(a.id)} under the pre-approved rule${a.detail ? ` (${t(a.detail.replace(/^(reviewed by )(.+)$/, (_m, pre, id) => pre + nameOf(id)))})` : ""}`;
      case "hold": return `held ${b(a.id)} for a human review`;
      case "unhold": return `let ${b(a.id)} complete under the pre-approved rule again`;
      case "untrust": return `reopened ${b(a.id)}, so ${t(nameOf(a.from ?? ""))} is no longer a trusted reviewer`;
      case "ai_review_changes": return `sent ${b(a.id)} back from AI review: “${t(a.title)}”`;
      case "claim": return `took ${b(a.id)} and started it`;
      case "handin": return `handed in ${b(a.id)} for review`;
      case "claim_expired": return `ended ${t(nameOf(a.from ?? ""))}'s claim on ${b(a.id)}: ${t(a.detail)}`;
      case "rollback": return `rolled back ${t(nameOf(a.from ?? ""))}'s claim on ${b(a.id)}: ${t(a.detail)}`;
      case "release": return `released ${t(nameOf(a.from ?? ""))}'s claim on ${b(a.id)}${a.detail ? `: “${t(a.detail)}”` : ""}`;
      case "extend": return `asked for more time on ${b(a.id)} ${t(a.detail)}`;
      case "progress": return `on ${b(a.id)}: “${t(a.title)}”`;
      case "settings": return `changed board settings (${t(a.title)})`;
      case "label_add": return `added label ${b(a.id)}`;
      case "label_remove": return `removed label ${b(a.id)}`;
      case "role": return `set ${b(nameOf(a.id))} to ${t(a.title)}`;
      case "policy": return `changed the board policy${a.detail ? ` (${t(a.detail)})` : ""}`;
      case "lifecycle": return `set the board to ${t(a.title)}`;
      case "add_story": return `added story ${b(a.id)}`;
      case "update_story": return `updated story ${b(a.id)}`;
      case "remove_story": return `removed story ${b(a.id)}`;
      case "meta": return a.detail ? t(a.detail) : `changed the board title, columns or settings`;
      default: return `${t(a.op)} ${b(a.id)}`;
    }
  }

  // One toast per poll, not per change.
  function announce(acts: Activity[]) {
    const others = acts.filter((x) => x.actor !== actor && x.op !== "progress" && !(x.op === "resolve_request" && state.requests[x.id]?.by === actor));
    if (!others.length) return;
    const last = others.slice(-2).map((a) => `${nameOf(a.actor)} ${describe(a, false)}`).join("; ");
    showToast(others.length > 2 ? `${last} (+${others.length - 2} more in Activity)` : last);
  }

  async function sync(): Promise<void> {
    if (ui.dragging) return;
    try {
      const res = await transport.read(bootstrapped ? state.version : undefined);
      if (ui.dragging) return;
      if (!res.ok) {
        setLiveError(res.error === "unknown_board"
          ? "This board is not registered with the running server (it was probably restarted). Ask the AI to render the board again for a fresh link."
          : `Board sync failed: ${res.message ?? res.error ?? "unknown error"}`);
        return;
      }
      if (res.state) {
        Object.assign(state, res.state);
        normalizeState();
        bootstrapped = true;
        ui.lastSyncAt = Date.now();
        setLiveError(null);
        renderAll();
        return;
      }
      const delta: Delta = res.delta ?? (res as unknown as Delta);
      if (typeof delta.version === "number" && delta.version < state.version) { await reloadWhole(`The board went back to v${delta.version} (restored or replaced); this is how it looks now`); return; }
      const acts = delta.activity ?? [];
      const changedNow = applyDelta(delta);
      if (delta.check) {
        const mine = pageCheck();
        if (mine.n !== delta.check.n || mine.h !== delta.check.h) { await reloadWhole("The board changed underneath (restored or replaced); this is how it looks now"); return; }
      }
      if (changedNow) { renderAll(); announce(acts); }
      ui.lastSyncAt = Date.now();
      setLiveError(null);
    } catch (e: any) {
      setLiveError(`Cannot reach the board server: ${e?.message ?? e}`);
    }
  }

  // Same count and hash as board-store viewCheck, over this page's copy of the cards.
  function pageCheck(): { n: number; h: string } {
    const pairs = Object.values(state.cards).map((c) => `${c.id}:${c.v}:${c.createdAt}`).sort();
    let h = 2166136261;
    for (const p of pairs) for (let i = 0; i < p.length; i++) { h ^= p.charCodeAt(i); h = Math.imul(h, 16777619); }
    return { n: pairs.length, h: (h >>> 0).toString(36) };
  }

  async function reloadWhole(message: string) {
    let res: OpResult;
    try { res = await transport.read(undefined); } catch { return; }
    if (!res.ok || !res.state) return;
    for (const k of ["subtitle", "admin", "guide", "boundNames", "setupRequired", "setupCommand", "setupShell"] as const) delete (state as Partial<BoardState>)[k];
    Object.assign(state, res.state);
    normalizeState();
    if (ui.drawer?.kind === "card") ui.drawerBase = state.cards[ui.drawer.id] ? structuredClone(state.cards[ui.drawer.id]) : null;
    ui.basisChain.clear();
    if (ui.drawer?.kind === "story") ui.storyBase = state.stories[ui.drawer.id] ? structuredClone(state.stories[ui.drawer.id]) : null;
    ui.lastSyncAt = Date.now();
    renderAll();
    showToast(message, true);
  }

  function setLiveError(msg: string | null) {
    const live = container.querySelector<HTMLElement>(".bd-live")!;
    live.classList.toggle("bd-live--error", !!msg);
    live.title = msg ?? "Polling the board state";
    renderBanner(msg);
  }

  // A passkey for the name this browser holds: with it, any browser gets the name back.
  const passkeyLaterKey = () => `mcpdash-passkey-later:${state.boardId}:${actor}`;
  const passkeyLater = () => { try { return Date.now() - Number(localStorage.getItem(passkeyLaterKey()) ?? 0) < 30 * 86_400_000; } catch { return false; } };
  async function savePasskey(): Promise<void> {
    const opt = await transport.passkey("add-options", actor);
    if (!opt.ok) { showToast(opt.message ?? "Could not start adding a passkey", true); return; }
    let response: unknown;
    try { response = await startRegistration({ optionsJSON: opt.options }); } catch (e) { showToast(passkeyError(e), true); return; }
    const r = await transport.passkey("add", actor, { response });
    if (!r.ok) { showToast(r.message ?? "The passkey could not be added", true); return; }
    showToast("Passkey saved. In any other browser, type your name and choose \"It's me: use my passkey\"");
    void sync();
  }

  let liveErrorMsg: string | null = null;
  // Called on every poll: touches the DOM only when what it shows changes, so the name field keeps text and focus.
  function renderBanner(err?: string | null) {
    if (err !== undefined) liveErrorMsg = err;
    cardEl.classList.toggle("is-anon", !actor);
    cardEl.classList.toggle("is-readonly", readOnly);
    const banner = container.querySelector<HTMLElement>(".bd-banner");
    if (!banner) return;
    const lc = state.lifecycle;
    const show = (mode: string, cls: string, html: string, wire?: () => void) => {
      const key = `${mode}|${html}`;
      banner.hidden = false;
      if (banner.dataset.key === key) return;
      // Text typed into the banner survives a new message in it.
      const typed = new Map([...banner.querySelectorAll<HTMLInputElement>("input")].map((i) => [i.className, i.value] as const));
      const focused = document.activeElement instanceof HTMLInputElement && banner.contains(document.activeElement) ? document.activeElement.className : "";
      banner.dataset.key = key;
      banner.className = `bd-banner ${cls}`;
      banner.setAttribute("role", cls === "is-error" ? "alert" : "status");
      banner.innerHTML = html;
      banner.querySelectorAll<HTMLInputElement>("input").forEach((i) => { const v = typed.get(i.className); if (v) i.value = v; });
      if (focused) banner.querySelector<HTMLInputElement>(`input[class="${CSS.escape(focused)}"]`)?.focus();
      wire?.();
    };
    if (liveErrorMsg) { show("error", "is-error", escapeHtml(liveErrorMsg)); return; }
    if (readOnly) { show("readonly", "is-cold", "Read-only view: it shows the board as it is and changes nothing."); return; }
    if (!actor && ui.nameConflict) {
      const nc = ui.nameConflict;
      const canPair = /already used/.test(nc.message);
      const withPasskey = canPair && canUsePasskeys() && (state.passkeyNames ?? []).includes(nc.name);
      const conflictText = withPasskey
        ? `The name "${nc.name}" belongs to another browser. If it is you, use your passkey, or pair this browser with a code from that one.`
        : nc.message;
      show(`conflict:${nc.name}:${withPasskey}`, "is-name", `${escapeHtml(conflictText)}${withPasskey ? ` <button type="button" class="bd-btn bd-btn--small bd-btn--primary bd-banner__passkey">It's me: use my passkey</button>` : ""}${canPair ? ` <input class="bd-banner__code" placeholder="Pairing code" maxlength="12" spellcheck="false" aria-label="Pairing code"> <button type="button" class="bd-btn bd-btn--small ${withPasskey ? "" : "bd-btn--primary"} bd-banner__pair">Pair this browser</button>` : ""} <button type="button" class="bd-btn bd-btn--small bd-banner__other">Use another name</button>${canPair && !withPasskey ? ` <button type="button" class="bd-banner__lost">Lost that browser?</button>` : ""}`, () => {
        // The last way back sits one click deeper: a command for the person's own terminal.
        banner.querySelector(".bd-banner__lost")?.addEventListener("click", (e) => {
          pop.open(e.currentTarget as HTMLElement, `<div class="bd-pop__title">Get the name back without that browser</div>
            <div>Run this in your own terminal (an AI cannot do it for you), then enter the code it prints in the Pairing code box:</div>
            <pre>npx mcp-dashboards board-recover --name ${escapeHtml(nc.name)} --state &lt;the board's state file&gt;</pre>
            <div class="bd-pop__actions"><span class="bd-pop__hint">Your AI can tell you where the board's state file is.</span></div>`, () => undefined);
        });
        banner.querySelector(".bd-banner__passkey")?.addEventListener("click", async () => {
          const opt = await transport.passkey("use-options", nc.name);
          if (!opt.ok) { showToast(opt.message ?? "Could not start the passkey", true); return; }
          let response: unknown;
          try { response = await startAuthentication({ optionsJSON: opt.options }); } catch (e) { showToast(passkeyError(e), true); return; }
          const r = await transport.passkey("use", nc.name, { response });
          if (!r.ok) { showToast(r.message ?? "That passkey did not work", true); return; }
          actor = nc.name;
          let res: OpResult;
          try { res = await transport.write([{ op: "join" }], { known: state.version }); } catch { res = { ok: false, version: state.version, error: "network" }; }
          ui.nameConflict = null;
          storeName(actor);
          if (res.delta) applyDelta(res.delta);
          renderAll();
          showToast(`Welcome back: this browser is ${actor} on this board again`);
        });
        banner.querySelector(".bd-banner__other")?.addEventListener("click", () => { ui.nameConflict = null; renderBanner(); banner.querySelector<HTMLInputElement>(".bd-banner__name")?.focus(); });
        const code = banner.querySelector<HTMLInputElement>(".bd-banner__code");
        const pair = async () => {
          const c = code?.value.trim();
          if (!c) { code?.focus(); return; }
          actor = nc.name;
          let res: OpResult;
          try { res = await transport.write([{ op: "pair_finish", code: c }, { op: "join" }], { known: state.version }); } catch { res = { ok: false, version: state.version, error: "network" }; }
          if (!res.ok) { actor = ""; showToast(res.message ?? "Pairing failed", true); code?.focus(); return; }
          ui.nameConflict = null;
          storeName(actor);
          if (res.delta) applyDelta(res.delta);
          renderAll();
          showToast(`This browser is now ${actor} on this board`);
        };
        banner.querySelector(".bd-banner__pair")?.addEventListener("click", () => { void pair(); });
        code?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); void pair(); } });
      });
      return;
    }
    if (!actor && ui.nameLater) { hideBanner(); return; }
    if (!actor && state.setupRequired) {
      const err = ui.setupError;
      show(`setup:${err}`, "is-name is-setup", `<span class="bd-banner__lead"><b>This board has no owner yet.</b> The first person to join owns it, with a one-time setup code from this computer.</span>
        <span class="bd-banner__fields"><input class="bd-banner__name" placeholder="Your name" maxlength="40" spellcheck="false" autocomplete="name" aria-label="Your name"> <input class="bd-banner__setup" placeholder="Setup code" maxlength="32" spellcheck="false" autocomplete="one-time-code" autocapitalize="characters" aria-label="Setup code"${err ? ` aria-invalid="true" aria-describedby="bd-setup-err"` : ""}> <button type="button" class="bd-btn bd-btn--small bd-btn--primary bd-banner__start">Start the board</button></span>
        <button type="button" class="bd-banner__lost bd-banner__how" aria-haspopup="dialog">Where do I get the code?</button>
        <button type="button" class="bd-btn bd-btn--small bd-banner__later">Just looking</button>
        ${err ? `<span class="bd-banner__err" id="bd-setup-err">${escapeHtml(err)}</span>` : ""}`, () => {
        const name = banner.querySelector<HTMLInputElement>(".bd-banner__name")!;
        const code = banner.querySelector<HTMLInputElement>(".bd-banner__setup")!;
        const commit = () => {
          const v = name.value.trim(), c = code.value.trim();
          if (!v) { name.focus(); return; }
          if (!c) { code.focus(); return; }
          ui.setupCode = c;
          setActor(v);
        };
        banner.querySelector(".bd-banner__start")!.addEventListener("click", commit);
        for (const i of [name, code]) i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
        banner.querySelector(".bd-banner__how")!.addEventListener("click", (e) => setupHelp(e.currentTarget as HTMLElement));
        banner.querySelector(".bd-banner__later")!.addEventListener("click", () => setNameLater(true));
      });
      return;
    }
    if (!actor) {
      show("name", "is-name", `<span class="bd-banner__lead">Add your name to make changes here; what you do then carries it.</span> <input class="bd-banner__name" placeholder="Your name" maxlength="40" spellcheck="false" autocomplete="name" aria-label="Your name"> <button type="button" class="bd-btn bd-btn--small bd-btn--primary bd-banner__setname">Join the board</button> <button type="button" class="bd-btn bd-btn--small bd-banner__later" title="Look around without a name. Add it later with Add your name at the top">Just looking</button>`, () => {
        const input = banner.querySelector<HTMLInputElement>(".bd-banner__name")!;
        const commit = () => { const v = input.value.trim(); if (!v) { input.focus(); return; } setActor(v); };
        banner.querySelector(".bd-banner__setname")!.addEventListener("click", commit);
        input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
        banner.querySelector(".bd-banner__later")!.addEventListener("click", () => setNameLater(true));
      });
      return;
    }
    if (myRole() === "blocked") { show("blocked", "is-error", escapeHtml(`You (${actor}) are blocked on this board by the admin${state.admin ? ` (${state.admin})` : ""}.`)); return; }
    if (state.mode === "shared" && !state.admin) {
      show("claim", "is-name", `This shared board has no admin yet. The admin gives people their rights and decides what the AI may do. <button type="button" class="bd-btn bd-btn--small bd-btn--primary bd-banner__claim">Become the admin</button>`, () => {
        banner.querySelector(".bd-banner__claim")?.addEventListener("click", async () => { const r = await send([{ op: "claim_admin" }]); if (r.ok) showToast(`You are the admin of this board`); });
      });
      return;
    }
    if (lc.status !== "hot") {
      show("cold", "is-cold", `This board is <b>${lc.status === "cold" ? "closed" : "archived"}</b>${lc.by ? ` by ${escapeHtml(nameOf(lc.by))}` : ""}${lc.status === "archived" ? "; it stays read-only until someone reopens it" : ""}. Nothing can change until it is reopened.${canAdmin() ? ` <button type="button" class="bd-btn bd-btn--small bd-banner__reopen">Reopen</button>` : ""}`, () => {
        banner.querySelector(".bd-banner__reopen")?.addEventListener("click", () => { void send([{ op: "lifecycle", status: "hot" }]); });
      });
      return;
    }
    if (canUsePasskeys() && (state.boundNames ?? []).includes(actor) && !(state.passkeyNames ?? []).includes(actor) && !passkeyLater()) {
      show(`passkey:${actor}`, "is-quiet", `<span class="bd-banner__lead">Save a passkey so the name <b>${escapeHtml(actor)}</b> stays yours in your other browsers.</span> <button type="button" class="bd-btn bd-btn--small bd-banner__savepk" title="Your browser or password manager keeps it; with it, any browser of yours gets the name back">Save a passkey</button> <button type="button" class="bd-btn bd-btn--small bd-banner__later" title="Asks again in 30 days. People and settings has it any time">Not now</button>`, () => {
        banner.querySelector(".bd-banner__savepk")?.addEventListener("click", () => { void savePasskey(); });
        banner.querySelector(".bd-banner__later")?.addEventListener("click", () => {
          try { localStorage.setItem(passkeyLaterKey(), String(Date.now())); } catch { /* blocked: it asks again next time */ }
          renderBanner();
        });
      });
      return;
    }
    hideBanner();
  }
  function hideBanner() {
    const banner = container.querySelector<HTMLElement>(".bd-banner");
    if (banner && (!banner.hidden || banner.dataset.key)) { banner.hidden = true; banner.textContent = ""; delete banner.dataset.key; }
  }
  // "Just looking" hides the name banner for this tab; Add your name brings it back.
  function setNameLater(later: boolean) {
    ui.nameLater = later;
    try { if (later) sessionStorage.setItem(`mcpdash-name-later:${state.boardId}`, "1"); else sessionStorage.removeItem(`mcpdash-name-later:${state.boardId}`); } catch { /* blocked: it lasts until reload */ }
    renderBanner();
    renderSummary();
    if (later) container.querySelector<HTMLElement>(".bd-actor")?.focus();
  }
  // Brings the name box back and puts the cursor in it.
  function askForName() {
    if (readOnly) return;
    if (ui.nameLater) setNameLater(false); else renderBanner();
    container.querySelector<HTMLInputElement>(".bd-banner__name")?.focus();
  }
  function setupHelp(anchor: HTMLElement) {
    const cmd = state.setupCommand || "npx mcp-dashboards board-recover --setup --state <the board's state file>";
    pop.open(anchor, `<div class="bd-pop__title">Get a setup code</div>
      <div>Run this in ${state.setupShell === "PowerShell" ? "PowerShell" : "a terminal"} on this computer. It prints a code that works once, for 10 minutes.</div>
      <pre class="bd-setup__cmd">${escapeHtml(cmd)}</pre>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--small bd-setup__copy">Copy the command</button>${state.setupCommand ? "" : `<span class="bd-pop__hint">Your AI can tell you where the board's state file is.</span>`}</div>`, (p) => {
      p.querySelector(".bd-setup__copy")?.addEventListener("click", async (e) => {
        const b = e.currentTarget as HTMLButtonElement;
        try { await navigator.clipboard.writeText(cmd); b.textContent = "Copied"; } catch { b.textContent = "Select the command and copy it"; }
      });
    }, "bd-pop--setup");
  }

  function renderHeader() {
    const t = container.querySelector<HTMLElement>(".bd-header__left .chart-card__title");
    if (t && t.textContent !== state.title) t.textContent = state.title;
    if (isStandaloneMode() && document.title !== `${state.title} - MCP Dashboards`) document.title = `${state.title} - MCP Dashboards`;
    let s = container.querySelector<HTMLElement>(".bd-header__left .chart-card__subtitle");
    if (state.subtitle) {
      if (!s) { s = document.createElement("div"); s.className = "chart-card__subtitle"; t?.insertAdjacentElement("afterend", s); }
      if (s.textContent !== state.subtitle) s.textContent = state.subtitle;
    } else if (s) s.remove();
    const nameEl = container.querySelector<HTMLElement>(".bd-actor__name");
    if (nameEl && nameEl.textContent !== actor) nameEl.textContent = actor;
    const actorBtn = container.querySelector<HTMLElement>(".bd-actor");
    if (actorBtn) actorBtn.title = actor ? "Your name on this board. Change it in People and settings" : state.setupRequired ? "Start the board: add your name and the setup code" : "Add your name to make changes";
    const addEl = container.querySelector<HTMLElement>(".bd-actor__add");
    const addText = state.setupRequired ? "Start the board" : "Add your name";
    if (addEl && addEl.textContent !== addText) addEl.textContent = addText;
    // Discussion rooms stay out of the main tabs unless the board turned them on or already has one.
    const roomsTab = container.querySelector<HTMLElement>('.bd-tab[data-view="rooms"]');
    if (roomsTab) roomsTab.hidden = !roomsShown();
    const av = container.querySelector<HTMLElement>(".bd-actor__avatar");
    if (av) av.innerHTML = actor ? avatarHtml(actor, 22) : "";
    const role = container.querySelector<HTMLElement>(".bd-role");
    if (role) { const r = myRole(); const show = !!actor && (state.mode === "shared" || r === "blocked"); role.textContent = show ? r : ""; role.hidden = !show; role.title = show ? `${state.mode === "shared" ? "Shared board · " : ""}you are ${r}${state.admin ? ` · admin: ${state.admin}` : ""}` : ""; }
    const badge = container.querySelector<HTMLElement>(".bd-btn--ask .bd-badge");
    const n = openRequests().length;
    if (badge) { badge.hidden = n === 0; badge.textContent = String(n); }
    const asksBadge = container.querySelector<HTMLElement>(".bd-badge--asks");
    const na = aiQuestions().length;
    if (asksBadge) { asksBadge.hidden = na === 0; asksBadge.textContent = String(na); asksBadge.title = `${na} question(s) from the AI waiting for you`; }
    // Decisions counts what this person could act on now; someone who has not added a name yet still sees what waits.
    const dcBadge = container.querySelector<HTMLElement>('.bd-tab[data-view="decisions"] .bd-tab__n');
    if (dcBadge) {
      const nd = readOnly || (actor ? !canEdit() : state.lifecycle.status !== "hot") ? 0 : decisionCount();
      const text = String(nd);
      dcBadge.hidden = nd === 0;
      if (dcBadge.textContent !== text) dcBadge.textContent = text;
      dcBadge.parentElement?.setAttribute("aria-label", nd ? `Decisions, ${nd} waiting` : "Decisions");
    }
    renderBanner();
    renderNotices();
  }

  function myAnswers(): Request[] {
    if (!actor) return [];
    return Object.values(state.requests)
      .filter((r) => r.status === "done" && r.by === actor && !!r.resolvedBy && r.resolvedBy !== actor && r.note !== "withdrawn" && r.v > answerFloor && !dismissedAnswers.has(r.id))
      .sort((a, b) => (a.resolvedAt ?? "").localeCompare(b.resolvedAt ?? ""));
  }

  function dismissAnswers(ids: string[]) {
    for (const id of ids) dismissedAnswers.add(id);
    try { localStorage.setItem(answersKey, JSON.stringify([...dismissedAnswers].slice(-200))); } catch { /* ignored */ }
    renderNotices();
  }

  // One refresh at the pending Project Manager request's deadline, so its notice, settings dot and Access view lapse on time; the server still decides validity.
  let pmExpiryTimer = 0;
  let pmExpiryKey = "";
  let pmExpiryDisposed = false;
  teardowns.push(() => { pmExpiryDisposed = true; window.clearTimeout(pmExpiryTimer); });
  function schedulePmExpiry() {
    if (pmExpiryDisposed) return;
    const o = state.pmOffer;
    const at = o ? Date.parse(o.expiresAt) : NaN;
    const key = o && Number.isFinite(at) ? `${o.id}@${at}` : "";
    if (key === pmExpiryKey) return;
    window.clearTimeout(pmExpiryTimer);
    pmExpiryKey = key;
    if (!key || at <= Date.now()) return;
    pmExpiryTimer = window.setTimeout(() => {
      pmExpiryKey = "";
      if (ui.dragging) renderHeader(); else renderAll();
    }, Math.min(at - Date.now() + 50, 2_000_000_000));
  }

  // Answers to the requests this person left stay on screen until dismissed.
  function renderNotices() {
    schedulePmExpiry();
    const el = container.querySelector<HTMLElement>(".bd-notices");
    const list = myAnswers();
    const ask = container.querySelector<HTMLElement>(".bd-btn--ask");
    if (ask) { ask.classList.toggle("has-answer", list.length > 0); ask.title = list.length ? `${list.length} answer(s) to your requests. Leave a request for the AI` : "Leave a request for the AI; it reads it next time it looks at the board"; }
    const pmAsk = canAdmin() && state.pmOffer && Date.parse(state.pmOffer.expiresAt) > Date.now() ? state.pmOffer : null;
    const settingsBtn = container.querySelector<HTMLElement>(".bd-btn--settings");
    if (settingsBtn) {
      settingsBtn.classList.toggle("has-ask", !!pmAsk);
      settingsBtn.title = pmAsk ? `${nameOf(pmAsk.actor)} asks to be the AI Project Manager. People and settings` : "People and settings";
    }
    if (!el) return;
    const key = (pmAsk ? `pm:${pmAsk.id},` : "") + list.map((r) => `${r.id}:${r.v}`).join(",");
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.hidden = !list.length && !pmAsk;
    el.innerHTML = (pmAsk ? `<div class="bd-notice bd-notice--pm" role="status">${avatarHtml(pmAsk.actor, 14)}<span><b>${escapeHtml(nameOf(pmAsk.actor))}</b> asks to be the AI Project Manager. Compare reference <b>${escapeHtml(pmAsk.id.slice(0, 8))}</b> with the one in its chat; the request lapses at ${escapeHtml(new Date(pmAsk.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}.</span><button type="button" class="bd-btn bd-btn--small bd-notice__pm">Review request</button></div>` : "")
      + list.slice(-3).map((r) => `<div class="bd-notice" role="status">${avatarHtml(r.resolvedBy, 14)}<span><b>${escapeHtml(nameOf(r.resolvedBy ?? ""))}</b> answered your request${r.card ? ` on <span class="bd-req__card" data-card-open="${escapeHtml(r.card)}">${escapeHtml(r.card)}</span>` : ""}: ${richText(r.note ?? "done")}<span class="bd-notice__asked">You asked: ${escapeHtml(r.text.slice(0, 120))}${r.text.length > 120 ? "..." : ""}</span></span><button type="button" class="bd-notice__x" data-dismiss="${escapeHtml(r.id)}" aria-label="Dismiss this answer">×</button></div>`).join("")
      + (list.length > 1 ? `<div class="bd-notice bd-notice--more">${list.length > 3 ? `${list.length - 3} more answer(s) in Ask AI. ` : ""}<button type="button" class="bd-btn bd-btn--small bd-notice__all">Dismiss all</button></div>` : "");
    el.querySelectorAll<HTMLButtonElement>("[data-dismiss]").forEach((b) => b.addEventListener("click", () => dismissAnswers([b.dataset.dismiss!])));
    el.querySelector(".bd-notice__all")?.addEventListener("click", () => dismissAnswers(list.map((r) => r.id)));
    el.querySelector(".bd-notice__pm")?.addEventListener("click", () => {
      setView("access"); renderAll();
      mainEl.querySelector<HTMLElement>(".bd-pm-sec")?.scrollIntoView({ block: "start" });
      mainEl.querySelector<HTMLElement>(".bd-pm-title")?.focus({ preventScroll: true });
    });
    el.querySelectorAll<HTMLElement>("[data-card-open]").forEach((c) => c.addEventListener("click", () => openDrawer("card", c.dataset.cardOpen!)));
  }

  async function send(ops: Op[], opts?: { silent?: boolean }): Promise<OpResult> {
    if (readOnly) {
      if (!opts?.silent) showToast(READ_ONLY, true);
      return { ok: false, version: state.version, error: "read_only", message: READ_ONLY };
    }
    if (!actor && !ops.every((o) => o.op === "unlock")) {
      if (!opts?.silent) showToast("Add your name first (top of the page)", true);
      askForName();
      return { ok: false, version: state.version, error: "no_actor" };
    }
    try {
      const bases = basesFor(ops);
      const res = await transport.write(ops, { known: state.version, ...(bases.length ? { basis: bases } : {}) });
      if (res.delta) applyDelta(res.delta);
      const staleBasis = !res.ok && (res.error === "stale_version" || /read basis/i.test(res.message ?? "")) && ui.drawer?.kind === "card" && bases.some((b) => parseBasis(b)?.card === ui.drawer!.id);
      if (res.ok) noteBases(res.bases, bases, ops);
      else if (staleBasis && ui.drawer?.kind === "card") {
        // What was reviewed is out of date: show the ticket as it is and drop the half-made edit.
        ui.basisChain.delete(ui.drawer.id);
        if (state.cards[ui.drawer.id]) ui.drawerBase = structuredClone(state.cards[ui.drawer.id]);
        ui.drawerEdit = false;
        showToast("The requirements or proof of this ticket changed since you opened it. It is shown again as it is now; check it, then repeat your action.", true);
      }
      if (!res.ok && !opts?.silent && !staleBasis) showToast(res.message ?? `Refused: ${res.error}`, true);
      else if (res.ok && res.notes?.length && !opts?.silent) for (const n of res.notes) showToast(n);
      renderAll();
      return res;
    } catch (e: any) {
      if (!opts?.silent) showToast(`Could not reach the board: ${e?.message ?? e}`, true);
      return { ok: false, version: state.version, error: "network" };
    }
  }

  // -- rendering --

  let drawerSeenV = -1;
  // The view drawn last: a redraw of the same view keeps scroll, a new view starts at the top.
  let mainShown: string | null = null;
  const viewScrollers = () => [mainEl, ...mainEl.querySelectorAll<HTMLElement>(".bd-access, .bd-stories, .bd-lanes, .bd-insights, .bd-dc")];

  function focusKeyOf(el: Element | null): null | { inDrawer: boolean; card: string; sig: string } {
    if (!(el instanceof HTMLElement) || !(mainEl.contains(el) || drawerEl.contains(el))) return null;
    if (el.matches("input, textarea, select")) return null;
    const card = el.closest<HTMLElement>("[data-id]")?.dataset.id ?? "";
    const sig = `${el.tagName}|${[...el.classList].filter((c) => !c.startsWith("is-")).sort().join(".")}|${Object.entries(el.dataset).filter(([k]) => k !== "dragged").map(([k, v]) => `${k}=${v}`).sort().join("&")}`;
    return { inDrawer: drawerEl.contains(el), card, sig };
  }
  function restoreFocus(k: ReturnType<typeof focusKeyOf>) {
    if (ui.focusCardAfterRender) {
      const el = mainEl.querySelector<HTMLElement>(`.bd-card[data-id="${CSS.escape(ui.focusCardAfterRender)}"]`);
      ui.focusCardAfterRender = null;
      const a = document.activeElement;
      if (el && (!a || a === document.body || !a.isConnected)) { el.focus({ preventScroll: true }); return; }
    }
    if (!k || (document.activeElement && document.activeElement !== document.body)) return;
    const root = k.inDrawer ? drawerEl : mainEl;
    const match = [...root.querySelectorAll<HTMLElement>("button, [tabindex], a")].find((el) => { const kk = focusKeyOf(el); return !!kk && kk.sig === k.sig && kk.card === k.card; });
    match?.focus({ preventScroll: true });
  }

  // Names, roles and focusability for plain elements the templates render; runs after every redraw.
  function enhanceA11y(root: ParentNode) {
    root.querySelectorAll<HTMLElement>("[data-card-open], [data-story-open], .bd-sub").forEach((el) => {
      if (el.dataset.a11y) return;
      el.dataset.a11y = "1";
      el.tabIndex = 0;
      el.setAttribute("role", "button");
      el.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); el.click(); } });
    });
    root.querySelectorAll<HTMLElement>(".bd-label--pick").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains("is-on"))));
    root.querySelectorAll<HTMLElement>("select[data-role]").forEach((sel) => sel.setAttribute("aria-label", `Role for ${sel.dataset.role}`));
    root.querySelectorAll<HTMLElement>(".bd-drawer__more").forEach((b) => b.setAttribute("aria-label", "More actions for this ticket"));
    root.querySelectorAll<HTMLElement>(".bd-side__close").forEach((b) => b.setAttribute("aria-label", "Close"));
    root.querySelectorAll<HTMLElement>(".bd-form__title").forEach((i) => i.setAttribute("aria-label", "Title"));
    root.querySelectorAll<HTMLElement>(".bd-people__row").forEach((row) => {
      const who = row.querySelector(".bd-people__name")?.textContent ?? "";
      row.querySelectorAll<HTMLInputElement>("input").forEach((i) => i.setAttribute("aria-label", `${who} ${i.name === "worker" ? "working" : i.name}`));
    });
  }

  function renderAll() {
    if (ui.composing) { ui.pendingRender = true; return; }
    const focusKey = focusKeyOf(document.activeElement);
    noteTakenAsks();
    renderHeader();
    renderSummary();
    const mainSaved = captureFields(mainEl);
    if (ui.view !== "insights") destroyCharts();
    // Access and Stories forms wait while someone types: replacing a focused input fires change half typed.
    const active = document.activeElement;
    const typingInForm = ui.view !== "board" && ui.view !== "rooms" && ui.view !== "decisions" && !!active && mainEl.contains(active) && active.matches("input:not([type=checkbox]):not([type=radio]), textarea, select");
    const tops = new Map<string, number>();
    if (mainShown === ui.view && ui.view !== "board") for (const el of viewScrollers()) tops.set(el.className, el.scrollTop);
    if (typingInForm) {
      if (!ui.deferredMain) {
        ui.deferredMain = true;
        mainEl.addEventListener("focusout", () => {
          ui.deferredMain = false;
          window.setTimeout(() => {
            if (mainEl.isConnected && (ui.view === "access" || !mainEl.contains(document.activeElement))) renderAll();
          }, 0);
        }, { once: true });
      }
    } else if (ui.view === "board") { if (!ui.renaming) renderBoardView(); }
    else if (ui.view === "decisions") renderDecisionsView();
    else if (ui.view === "stories") renderStoriesView();
    else if (ui.view === "rooms") renderRoomsView();
    else if (ui.view === "insights") renderInsightsView();
    else renderAccessView();
    if (!typingInForm) {
      restoreFields(mainEl, mainSaved);
      for (const el of viewScrollers()) { const top = tops.get(el.className); if (top) el.scrollTop = top; }
      mainShown = ui.view;
    }
    renderFeed();
    const drawerKey = ui.drawer ? `${ui.drawer.kind}:${ui.drawer.id}` : "";
    const sameDrawer = drawerEl.dataset.key === drawerKey;
    const drawerSaved = sameDrawer ? captureFields(drawerEl) : new Map<string, SavedField>();
    const recordOptionsOpen = sameDrawer && drawerEl.querySelector<HTMLDetailsElement>(".bd-record__more")?.open;
    renderDrawer();
    drawerEl.dataset.key = drawerKey;
    const recordOptions = drawerEl.querySelector<HTMLDetailsElement>(".bd-record__more");
    if (recordOptions && recordOptionsOpen) recordOptions.open = true;
    const kept = restoreFields(drawerEl, drawerSaved);
    const open = ui.drawer?.kind === "card" ? state.cards[ui.drawer.id] : ui.drawer?.kind === "story" ? state.stories[ui.drawer.id] : undefined;
    if (open && kept && drawerSeenV >= 0 && open.v !== drawerSeenV && open.updatedBy !== actor) {
      showToast(`${nameOf(open.updatedBy)} changed ${open.id} while you were editing. Your unsaved edits are kept; Save asks before it overwrites their change`);
    }
    drawerSeenV = open ? open.v : -1;
    mountExplainers();
    enhanceA11y(container);
    restoreFocus(focusKey);
    renderedOrbs = orbSignature();
  }

  // -- Access: everyone on the board, their role, and what the AI may do. -----------

  function renderAccessView() { renderSettings(mainEl, settingsHost()); }

  function settingsHost(): SettingsHost {
    return {
      state,
      me: actor,
      readOnly,
      admin: canAdmin(),
      role: myRole(),
      passkeys: canUsePasskeys(),
      details: ui.details,
      kinds: KINDS.map((k) => ({ id: k, label: KIND_META[k].label })),
      pastWorkerCount: quietWorkers().size,
      people: () => {
        const cards = Object.values(state.cards);
        return knownActors().map((id) => ({
          id,
          kind: actorKindOf(id),
          owns: cards.filter((c) => c.owner === id).length,
          working: cards.filter((c) => c.workers.includes(id) && kinds().get(c.column) === "started" && !stageOf(c.column)).length,
        }));
      },
      avatar: (id, size, live = false) => avatarHtml(id, size, "", live),
      name: nameOf,
      ago: relTime,
      unitName: (u) => UNIT_META[u]?.long ?? "points",
      send: (ops, opts) => send(ops, opts),
      toast: (message, isError) => showToast(message, isError),
      confirm: (anchor, message, okLabel, danger) => askConfirm(anchor, message, okLabel, danger),
      popover: (anchor, html, cls) => pop.open(anchor, html, () => undefined, cls),
      savePasskey: () => { void savePasskey(); },
      wireNameInput: (input) => wireNameInput(input),
    };
  }

  function setActor(name: string) {
    const next = name.trim();
    if (next === actor) return;
    if (readOnly) { showToast(READ_ONLY, true); resetNameInputs(); return; }
    const prev = actor;
    actor = next;
    storeName(actor);
    resetNameInputs();
    renderAll();
    if (actor) void join(true, prev);
  }

  function resetNameInputs() {
    container.querySelectorAll<HTMLInputElement>(".bd-access__name-input").forEach((i) => { if (document.activeElement !== i || i.value.trim() === actor) { i.value = actor; i.defaultValue = actor; } });
  }

  let namePending = false;
  // A name changes only on Enter, and asks first when it gives up rights.
  async function commitName(raw: string, anchor: HTMLElement | null) {
    const next = raw.trim();
    if (!next || next === actor) { if (anchor instanceof HTMLInputElement) anchor.value = actor; return; }
    if (actor) {
      const role = myRole();
      const losing = role === "admin" || role === "editor";
      namePending = true;
      const ok = await askConfirm(anchor, `Change your name from "${actor}" to "${next}"? What you do next is recorded as "${next}"${losing ? `. "${next}" does not get the ${role} rights of "${actor}"; it has only what the admin gave that name` : ""}.`, "Change name");
      namePending = false;
      if (!ok) { resetNameInputs(); return; }
    }
    setActor(next);
  }

  function wireNameInput(input: HTMLInputElement) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); void commitName(input.value, input); }
      else if (e.key === "Escape") { e.preventDefault(); input.value = actor; input.blur(); }
    });
    input.addEventListener("blur", () => {
      if (namePending || input.value.trim() === actor) return;
      if (actor) { input.value = actor; showToast("Your name did not change: press Enter in the name box to change it"); }
      else if (input.value.trim()) showToast("Press Enter to use this name");
    });
  }

  // Say hello so Access lists everyone who opened the board (and, on shared boards, this browser owns the name).
  async function join(announce = false, prev = "") {
    if (!actor) return;
    const setupJoin = !!state.setupRequired && !!ui.setupCode;
    let res: OpResult;
    try { res = await transport.write([{ op: "join", ...(setupJoin ? { setupCode: ui.setupCode } : {}) }], { known: state.version }); } catch { return; }
    if (res.delta) { applyDelta(res.delta); renderAll(); }
    if (!res.ok && (res.error === "setup_required" || res.error === "setup_invalid")) {
      const invalid = res.error === "setup_invalid";
      const tried = actor;
      actor = "";
      storeName("");
      ui.setupCode = "";
      ui.setupError = invalid
        ? "That setup code did not work or has expired (a code lasts 10 minutes). Run the command again for a new one."
        : "Enter the setup code to start the board.";
      resetNameInputs();
      renderAll();
      const nameBox = container.querySelector<HTMLInputElement>(".bd-banner__name");
      if (nameBox && !nameBox.value) nameBox.value = tried;
      container.querySelector<HTMLInputElement>(".bd-banner__setup")?.focus();
      return;
    }
    if (setupJoin || state.setupRequired === false) { ui.setupCode = ""; ui.setupError = ""; }
    if (setupJoin && res.ok) {
      state.setupRequired = false;
      renderAll();
      showToast(`You are "${actor}", the owner of this board`);
      return;
    }
    if (!res.ok && res.error === "forbidden" && prev) {
      const refused = actor;
      actor = prev;
      storeName(prev);
      resetNameInputs();
      renderAll();
      showToast(`${res.message ?? `"${refused}" cannot be used here`}. You are still "${prev}"`, true);
      return;
    }
    if (!res.ok && res.error === "forbidden") {
      ui.nameConflict = { name: actor, message: res.message ?? "That name cannot be used here" };
      actor = "";
      storeName("");
      renderAll();
      return;
    }
    ui.nameConflict = null;
    if (announce && res.ok) showToast(`You are "${actor}" on this board`);
  }

  // What needs attention stays in view; every other filter sits one click deeper.
  function renderSummary() {
    const { flags, kinds: k } = computeAll();
    const cards = Object.values(state.cards);
    const count = (fn: (c: Card, f: Flags) => boolean) => cards.filter((c) => fn(c, flags.get(c.id)!)).length;
    const chips: Array<{ key: typeof ui.filter; label: string; n: number; cls: string; main?: boolean }> = [
      { key: "you", label: personal() ? "Needs you" : "Waiting for a person", n: count((c, f) => needsMe(c, f)), cls: "bd-sum--accent", main: true },
      { key: "late", label: "Late", n: count((_, f) => f.late), cls: "bd-sum--negative", main: true },
      { key: "blocked", label: "Blocked", n: count((_, f) => f.blocked), cls: "bd-sum--negative", main: true },
      { key: "flagged", label: "Flagged", n: count((c) => !!c.flag), cls: "bd-sum--neutral", main: true },
      { key: "glance", label: "Quick look advised", n: count((c, f) => f.inReview && !f.done && safeToApprove(c)), cls: "bd-sum--positive" },
      { key: "active", label: "In progress", n: count((c, f) => k.get(c.column) === "started" && !stageOf(c.column) && !c.handedIn && !f.done), cls: "bd-sum--accent" },
      { key: "review", label: "Review", n: count((c, f) => !!stageOf(c.column) || (!!c.handedIn && !f.done)), cls: "" },
      { key: "done", label: "Done", n: count((_, f) => f.done), cls: "bd-sum--positive" },
      { key: "latedone", label: "Finished late (14 days)", n: count((c, f) => f.done && !!c.due && !!c.completedAt && ymdOf(c.completedAt) > c.due && Date.now() - Date.parse(c.completedAt) < 14 * DAY_MS), cls: "bd-sum--neutral" },
      { key: "stale", label: "Stale", n: count((_, f) => f.stale), cls: "bd-sum--neutral" },
      { key: "queued", label: "Given to the AI", n: count((c) => !!c.queued), cls: "bd-sum--accent" },
      { key: "delegated", label: "Yours, done by the AI", n: count((c) => isDelegated(c)), cls: "bd-sum--accent" },
      { key: "due", label: "Due within 7 days", n: count((_, f) => f.dueSoon), cls: "bd-sum--neutral" },
    ];
    const newSince = lastSeen >= 0 ? cards.filter((c) => c.v > lastSeen && c.updatedBy !== actor).length : 0;
    const reviewable = canEdit() ? reviewQueue().length : 0;
    const live = container.querySelector<HTMLElement>(".bd-live");
    if (live && !live.classList.contains("bd-live--error")) live.title = `Live${state.mode === "shared" ? ", shared board" : ""} · v${state.version} · synced ${relTime(new Date(ui.lastSyncAt).toISOString())} · stale after ${state.staleAfterDays} days`;
    summaryEl.hidden = !cards.length;
    if (!cards.length) { summaryEl.innerHTML = ""; return; }
    const shown = chips.filter((c) => (c.main && (c.n > 0 || (c.key === "you" && personal()))) || ui.filter === c.key);
    const chipTitle: Partial<Record<typeof ui.filter, string>> = {
      you: personal() ? "Tickets waiting on you: approvals, questions and your own work" : "Tickets waiting on a person, such as an approval or an answer",
      glance: "Tickets the AI reviewer advises only a quick look at before approving",
      done: `Tickets in ${state.columns.filter((c) => columnKind(c) === "done").map((c) => c.label).join(" or ") || "a done column"}`,
    };
    const others = chips.filter((c) => !c.main);
    const hasStories = Object.keys(state.stories).length > 0;
    const chipHtml = (c: typeof chips[number], title = "") => `
      <button type="button" class="bd-sum ${c.cls} ${ui.filter === c.key ? "is-active" : ""} ${c.n === 0 ? "is-empty" : ""}" data-filter="${c.key}" aria-pressed="${ui.filter === c.key}"${title ? ` title="${escapeHtml(title)}"` : ""}>
        <span class="bd-sum__n">${c.n}</span><span class="bd-sum__l">${c.label}</span>
      </button>`;
    // Drop questions sit beside the review queue: both are a person's call on finished or unwanted work.
    const toDrop = { key: "todrop" as const, label: "To drop", n: cards.filter((c) => !!c.dropAsk).length, cls: "bd-sum--neutral" };
    summaryEl.innerHTML = shown.map((c) => chipHtml(c, chipTitle[c.key])).join("") +
      (reviewable ? `<button type="button" class="bd-sum bd-sum--review" title="Go through the tickets waiting for your approval one at a time">Review ${reviewable} one by one</button>` : "") +
      (toDrop.n || ui.filter === "todrop" ? chipHtml(toDrop, "Tickets an agent asked to drop. Open one to drop it or keep it") : "") +
      `<button type="button" class="bd-sum bd-sum--more" aria-haspopup="menu">More filters</button>` +
      (ui.filter !== "all" ? `<button type="button" class="bd-sum bd-sum--clear" title="Show every ticket">Clear filter</button>` : "") +
      (newSince ? `<button type="button" class="bd-sum bd-sum--new" title="Highlighted on the board. Click to mark seen"><span class="bd-sum__n">${newSince}</span><span class="bd-sum__l">changed since your last visit</span></button>` : "") +
      (ui.view === "board" && (hasStories || ui.lanes) ? `<span class="bd-summary__spacer"></span><div class="bd-viewtoggle" role="group" aria-label="Board layout"><button type="button" data-layout="columns" aria-pressed="${!ui.lanes}">Columns</button><button type="button" data-layout="lanes" aria-pressed="${ui.lanes}">By story</button></div>` : "");
    const pickFilter = (key: typeof ui.filter) => {
      ui.filter = ui.filter === key ? "all" : key;
      if (ui.view !== "board") setView("board");
      renderAll();
    };
    summaryEl.querySelectorAll<HTMLButtonElement>(".bd-sum[data-filter]").forEach((b) => b.addEventListener("click", () => pickFilter(b.dataset.filter as typeof ui.filter)));
    summaryEl.querySelector(".bd-sum--more")?.addEventListener("click", (e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      menu.show(r.left, r.bottom + 4, others.map((c) => ({ label: c.label, hint: String(c.n), checked: ui.filter === c.key, onClick: () => pickFilter(c.key) })));
    });
    summaryEl.querySelector(".bd-sum--clear")?.addEventListener("click", () => { ui.filter = "all"; renderAll(); });
    summaryEl.querySelector(".bd-sum--review")?.addEventListener("click", () => openReview());
    summaryEl.querySelector(".bd-sum--new")?.addEventListener("click", () => { markSeen(); renderAll(); });
    summaryEl.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((b) => b.addEventListener("click", () => {
      const lanes = b.dataset.layout === "lanes";
      if (lanes === ui.lanes) return;
      ui.lanes = lanes; ui.quickAddCol = null;
      renderAll();
    }));
  }
  function markSeen() {
    if (readOnly) return;
    lastSeen = state.version;
    try { localStorage.setItem(seenKey, String(lastSeen)); } catch { /* ignored */ }
  }

  function ownerHtml(card: Card): string {
    if (card.owner) return `<span class="bd-owner" role="button" tabindex="0" aria-label="People on ${escapeHtml(card.id)}: owner ${escapeHtml(nameOf(card.owner))}" data-people="${escapeHtml(card.id)}" title="Owner: ${escapeHtml(nameOf(card.owner))}${card.collaborators?.length ? ` · collaborators: ${escapeHtml(card.collaborators.map(nameOf).join(", "))}` : ""}${card.workers.length ? ` · working: ${escapeHtml(card.workers.map(nameOf).join(", "))}` : ""}${card.viewers.length ? ` · viewers: ${escapeHtml(card.viewers.map(nameOf).join(", "))}` : ""}">${avatarHtml(card.owner, 22, "", true)}${card.workers.filter((w) => w !== card.owner).length ? `<span class="bd-owner__more">+${card.workers.filter((w) => w !== card.owner).length}</span>` : ""}</span>`;
    if (card.workers.length) return `<span class="bd-owner" role="button" tabindex="0" aria-label="People on ${escapeHtml(card.id)}: no owner, ${escapeHtml(card.workers.map(nameOf).join(", "))} working" data-people="${escapeHtml(card.id)}" title="No owner; working: ${escapeHtml(card.workers.map(nameOf).join(", "))}">${avatarHtml(card.workers[0], 22, "", true)}${card.workers.length > 1 ? `<span class="bd-owner__more">+${card.workers.length - 1}</span>` : ""}</span>`;
    // Nobody owns it: the slot hands it out (to the AI, to you, to someone).
    if (card.queued) {
      const who = nameOf(card.queued.for ?? "the AI");
      return `<button type="button" class="bd-owner bd-owner--given" data-assign="${escapeHtml(card.id)}" aria-label="${escapeHtml(`${card.id} is given to ${who}. Change`)}" title="${escapeHtml(`Given to ${who} by ${nameOf(card.queued.by)}; it starts the next time it reads the board. Click to change`)}">${card.queued.for ? avatarHtml(card.queued.for, 22, "", true) : `<span class="bd-avatar bd-avatar--ai bd-avatar--any" aria-hidden="true">✦</span>`}</button>`;
    }
    return `<button type="button" class="bd-owner bd-owner--none" data-assign="${escapeHtml(card.id)}" aria-label="${escapeHtml(`Nobody does ${card.id} yet: give it to the AI, take it, or assign it`)}" title="Nobody does this yet. Give it to the AI, take it, or assign it"></button>`;
  }

  function subRowHtml(sub: Card, ctx: ReturnType<typeof computeAll>): string {
    const f = ctx.flags.get(sub.id)!;
    return `
      <div class="bd-sub ${f.done ? "is-done" : ""} ${sub.flag ? "is-flagged" : ""}" data-id="${escapeHtml(sub.id)}" data-parent="${escapeHtml(sub.parent ?? "")}" title="Drag onto another card to move it there, or onto a column to make it a card of its own">
        ${sub.kind && sub.kind !== "task" && KIND_META[sub.kind] ? typeIcon(sub.kind, 12) : ""}
        ${sub.priority && sub.priority !== "none" ? priorityIcon(sub.priority, 12) : ""}
        <span class="bd-sub__title">${escapeHtml(sub.title)}</span>
        <span class="bd-chip bd-chip--col">${escapeHtml(colLabel(sub.column))}</span>
        <span class="bd-sub__key">${escapeHtml(sub.id)}</span>
        ${avatarHtml(sub.owner, 14)}
      </div>`;
  }

  // Card layout follows Jira: title and owner avatar, label pills, state chips, subtasks, footer.
  function decisionSource(r: DecisionRecord): string {
    const confirmed = r.log?.find((e) => e.to === "confirmed");
    if (confirmed) return `${r.kind === "ai" ? "Recorded by" : "Chosen by"} ${r.kind === "ai" ? aiName(r.by) : r.by}, confirmed by ${confirmed.by}`;
    if (r.source === "human") return `Chosen by ${r.by} (human)`;
    if (r.source === "reported") return `Reported by ${aiName(r.by)}${r.maker ? `, who says ${r.maker} decided` : ""}; no person has confirmed it`;
    return `Chosen by ${aiName(r.by)} within its delegated work`;
  }

  // The ticket's decisions and what they leave to align, shown above its technical history.
  function decisionHtml(card: Card, done: boolean, editable: boolean, nowMs: number): string {
    const canRecord = editable;
    if (!canRecord && !card.decisions?.length && !card.align?.length && !(card.checks ?? []).some((k) => (k.revision ?? 1) > 1)) return "";
    const { current, earlier } = cardDecisions(mState(), mCard(card), false);
    const recs = current.filter((r): r is DecisionRecord => "text" in r);
    const source = (r: DecisionRecord) => escapeHtml(decisionSource(r));
    const scopeText = (r: DecisionRecord) => r.scope.map((s) => escapeHtml(s.replace(/^(.*?):/, "$1 · "))).join(", ");
    const statusText = (r: DecisionRecord) => r.status === "pending" ? (editable ? "Waiting for your decision" : "Reported, not yet confirmed")
      : r.status === "governing" ? (r.info ? "Noted" : "In force") : r.status === "rejected" ? "Not accepted" : r.status === "withdrawn" ? "Withdrawn" : `Replaced${r.replacedBy ? ` by ${escapeHtml(r.replacedBy)}` : ""}`;
    const recHtml = (r: DecisionRecord, compact: boolean): string => {
      const links = decisionLinks(mState(), r.id);
      const reference = noteVideoLink(r.answers?.videoUrl);
      const actions = r.status === "pending" && editable
        ? `<div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small" data-decision-act="confirm" data-decision-id="${escapeHtml(r.id)}">Confirm</button><button type="button" class="bd-btn bd-btn--small" data-decision-act="reject" data-decision-id="${escapeHtml(r.id)}">Reject report</button><span class="bd-pop__hint">${r.replaces?.length ? `${escapeHtml(r.replaces.join(", "))} stays in force until you confirm. ` : ""}Neither approves the work.</span></div>` : "";
      return `<div class="bd-decision__rec${compact ? " is-earlier" : ""}" data-decision="${escapeHtml(r.id)}">
        <div class="bd-decision__meta"><b>${escapeHtml(r.id)}</b> <span class="bd-chip ${r.status === "pending" ? "bd-chip--you" : "bd-chip--muted"}">${statusText(r)}</span> <span>${source(r)}</span> <span class="bd-feed__when">${relTime(r.at, nowMs)}</span></div>
        <div class="bd-decide__ask">${richText(r.text)}</div>
        ${r.images?.length ? `<div class="bd-check__shots">${r.images.map((img) => shotHtml(img, `${r.id}: ${r.text}`, "sm")).join("")}</div>` : ""}
        ${reference ? `<a class="bd-decide__clip" href="${escapeHtml(reference)}" target="_blank" rel="noopener noreferrer">Open video reference</a>` : ""}
        <div class="bd-pop__hint">Applies to ${scopeText(r)}${links?.previous.length ? `. Replaces ${escapeHtml(links.previous.join(", "))}` : ""}${(r.dropped ?? []).length ? `. No longer covers ${(r.dropped ?? []).map((d) => `${escapeHtml(d.part)} (${escapeHtml(d.why)})`).join(", ")}` : ""}${r.answers ? `. Answered "${escapeHtml(r.answers.ask)}"` : ""}</div>
        ${actions}
      </div>`;
    };
    const shown = ui.earlierDecisions.has(card.id);
    const earlierRecs = earlier.map((id) => mState().decisions?.[id]).filter((r): r is DecisionRecord => !!r);
    const dec = recs.length || earlier.length ? `<section class="bd-decide bd-decision" aria-label="Current decision">
        <div class="bd-decide__h">${svg("check", 12)} Current decision</div>
        ${recs.length ? recs.map((r) => recHtml(r, false)).join("") : `<div class="bd-pop__hint">No decision is in force on this ticket.</div>`}
        ${earlier.length ? `<button type="button" class="bd-btn bd-btn--small" data-earlier-decisions aria-expanded="${shown}">${shown ? "Hide earlier decisions" : `Show earlier decisions (${earlier.length})`}</button>` : ""}
        ${shown ? `<div class="bd-decision__earlier">${earlierRecs.map((r) => recHtml(r, true)).join("")}${earlierRecs.length < earlier.length ? `<div class="bd-pop__hint">${escapeHtml(earlier.filter((id) => !mState().decisions?.[id]).join(", "))} ${earlier.length - earlierRecs.length === 1 ? "is" : "are"} not loaded on this page.</div>` : ""}</div>` : ""}
      </section>` : "";
    const why = settleReasons(card);
    const a = alignmentOf(mState(), mCard(card));
    const rows = a ? a.open.map((o) => `<div class="bd-align__row"><span class="bd-align__part"><b>${escapeHtml(o.d)}</b> · ${escapeHtml(partLabel(card, o.part))}</span>${editable ? `<button type="button" class="bd-btn bd-btn--small" data-align-updated data-d="${escapeHtml(o.d)}" data-part="${escapeHtml(o.part)}" title="Use this after you changed this part following the decision">Updated</button><input class="bd-align__why" maxlength="300" placeholder="Why it stays as it is" aria-label="${escapeHtml(`Why ${o.d} does not change ${partLabel(card, o.part)}`)}"><button type="button" class="bd-btn bd-btn--small" data-align-same data-d="${escapeHtml(o.d)}" data-part="${escapeHtml(o.part)}">Keep as it is</button>` : ""}</div>`).join("") : "";
    const align = why.length ? `<section class="bd-decide bd-align" aria-label="Needs alignment">
        <div class="bd-decide__h">${svg("sparkles", 12)} Needs alignment <span class="bd-feed__when">${done ? "finished work stays finished" : "approval waits"}</span></div>
        <ul class="bd-align__list">${why.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
        ${rows}
      </section>` : "";
    const replaceable = recs.filter((r) => r.status === "governing");
    const record = canRecord ? `<details class="bd-record"${ui.recordOpen.has(card.id) ? " open" : ""}>
        <summary class="bd-record__sum">Record a decision</summary>
        <div class="bd-record__body">
          <textarea class="bd-decide__answer bd-record__text" rows="3" maxlength="4000" placeholder="What was decided" aria-label="What was decided"></textarea>
          <details class="bd-record__more"><summary>More options</summary>
            <label class="bd-record__field">Applies to<select class="bd-align__why bd-record__part" aria-label="Part of this ticket"><option value="*">This whole ticket</option>${["title", ...SECTION_KEYS, ...(card.checks ?? []).map((k) => k.id)].map((part) => `<option value="${escapeHtml(part)}">${escapeHtml(partLabel(card, part))}</option>`).join("")}</select></label>
            <label class="bd-record__field">Also applies to<input class="bd-align__why bd-record__scope" maxlength="300" placeholder="Other tickets, e.g. T-5, or a part, e.g. T-5:solution" aria-label="Also applies to"></label>
            ${replaceable.length ? `<fieldset class="bd-record__replaces"><legend>Replaces</legend>${replaceable.map((r) => `<label class="bd-decide__changes"><input type="checkbox" class="bd-record__rep" value="${escapeHtml(r.id)}"> ${escapeHtml(r.id)}: ${escapeHtml(r.text.length > 70 ? `${r.text.slice(0, 70)}…` : r.text)}</label>`).join("")}</fieldset>` : ""}
            <div class="bd-record__drops" hidden></div>
            <label class="bd-decide__changes"><input type="checkbox" class="bd-record__info"> Information only: nothing needs redoing</label>
          </details>
          <div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small bd-record__go">Record decision</button><span class="bd-pop__hint">It applies to this ticket and stays in its history. A change to an earlier choice is a new record that replaces it.</span></div>
        </div>
      </details>` : "";
    return dec + record + align;
  }

  function cardShot(card: Card): string {
    const k = (card.checks ?? []).find((x) => (x.evidence?.images ?? []).some((i) => !i.removed));
    const img = k?.evidence?.images?.find((i) => !i.removed);
    return k && img ? `<div class="bd-card__shot">${shotHtml(img, k.text, "card")}</div>` : "";
  }

  function cardHtml(card: Card, ctx: ReturnType<typeof computeAll>): string {
    const f = ctx.flags.get(card.id)!;
    const lock = state.locks[card.id];
    const kids = childrenOf(card.id);
    const kidsDone = kids.filter((c) => ctx.flags.get(c.id)?.done).length;
    const openBugs = kids.filter((c) => c.kind === "bug" && !ctx.flags.get(c.id)?.done && !ctx.flags.get(c.id)?.canceled);
    const kind = card.kind && KIND_META[card.kind] ? card.kind : "task";
    const asked = Object.values(state.requests).some((r) => r.status === "open" && r.card === card.id && r.to !== "human");
    const evidence = (card.props ?? []).reduce((n, pr) => n + urlCount(pr.value), 0) + urlCount(card.notes);
    const q = queueOrder();
    const cls = ["bd-card"];
    if (f.late) cls.push("bd-card--late");
    if (f.stale) cls.push("bd-card--stale");
    if (f.blocked) cls.push("bd-card--blocked");
    if (f.done) cls.push("bd-card--done");
    if (f.done && openBugs.length) cls.push("bd-card--late");
    if (card.flag) cls.push("bd-card--flagged");
    if (card.hiddenFromAi) cls.push("bd-card--hidden");
    if (lock && !isMine(lock)) cls.push("bd-card--locked");
    if (ui.recentlyMoved.has(card.id) && Date.now() - ui.recentlyMoved.get(card.id)! < 8000) cls.push("bd-card--moved");
    if (lastSeen >= 0 && card.v > lastSeen && card.updatedBy !== actor) cls.push("bd-card--new");
    const needsApproval = state.policy.aiNeedsApproval;
    const stage = stageOf(card.column);
    const working = !f.done && !f.canceled && ctx.kinds.get(card.column) === "started" && !stage;
    const idleMs = ctx.nowMs - lastTouched(card);
    const st = statusFor(card, ctx.kinds, ctx.nowMs);
    const ar = card.aiReview;
    const waitingPeer = f.inReview && !f.done && peerPending(card);
    const openAsk = aiQuestions().some((r) => r.card === card.id);
    const aiReviewChip = ar?.status === "pending" ? (reviewOverdue(card) && f.inReview && !f.done
      ? `<span class="bd-chip bd-chip--aireview is-soon" title="${escapeHtml(`No AI review came within ${waitHours()} h of the hand-in. Read it, then approve it or send it back without one.`)}">no AI review after ${waitHours()} h</span>`
      : `<span class="bd-chip bd-chip--aireview" title="Waiting for an AI that did not work on it to pass it or send it back">${svg("sparkles", 11)} waiting for AI review</span>`)
      : graded(card) && !f.done ? `<span class="bd-chip bd-chip--conf bd-chip--conf-${ar!.confidence}" title="${escapeHtml(`Reviewed by ${nameOf(ar!.by ?? "an AI")}: ${ar!.confidence} confidence ${passMeans(card)}. ${adviceLong(ar)} ${sessionLong(ar!.session)}${(ar!.summary ?? ar!.note) ? ` ${ar!.summary ?? ar!.note}` : ""}`)}">${svg("check", 11)} AI reviewed · ${adviceShort(ar)}</span>`
      : ar?.status === "passed" && !f.done ? `<span class="bd-chip bd-chip--ok" title="${escapeHtml(`AI review passed by ${nameOf(ar.by ?? "an AI")}${(ar.summary ?? ar.note) ? `: ${ar.summary ?? ar.note}` : ""}`)}">${svg("check", 11)} AI reviewed</span>`
      : ar?.status === "changes" && !st.waiting ? `<span class="bd-chip bd-chip--changes" title="${escapeHtml(`${stage ? "The AI review found problems" : "Sent back"} (${nameOf(ar.by ?? "an AI")}): ${ar.summary ?? ar.note ?? ""}`)}">${stage ? "AI found problems" : "changes asked for"}</span>` : "";
    const lastReview = card.reviews?.[card.reviews.length - 1];
    const humanChanges = working && !st.waiting && lastReview?.kind === "human" && lastReview.verdict === "changes"
      ? `<span class="bd-chip bd-chip--changes" title="${escapeHtml(`Sent back by ${nameOf(lastReview.by)}: ${lastReview.note ?? ""}`)}">changes requested</span>` : "";
    const chips = [
      card.flag ? `<span class="bd-chip bd-chip--flag" title="${escapeHtml(card.flag)}">${svg("flag", 11)} ${escapeHtml(card.flag.length > 40 ? card.flag.slice(0, 40) + "…" : card.flag)}</span>` : "",
      card.decision && !f.done ? `<span class="bd-chip bd-chip--you" title="${escapeHtml(`${nameOf(card.decision.by)} asks: ${card.decision.ask}. No agent starts it until you answer: open it and answer, or give it to the AI.`)}">your call: ${escapeHtml(card.decision.ask.length > 44 ? card.decision.ask.slice(0, 44) + "…" : card.decision.ask)}</span>` : "",
      !f.done ? (() => {
        const why = settleReasons(card);
        if (!why.length) return "";
        const pending = alignmentOf(mState(), mCard(card)).pending.length > 0;
        return `<span class="bd-chip ${pending ? "bd-chip--you" : "bd-chip--changes"}" title="${escapeHtml(why.join(" "))}">${pending ? (canEdit() ? "decision to confirm" : "decision reported") : "needs alignment"}</span>`;
      })() : "",
      card.resume && !f.done ? `<span class="bd-chip bd-chip--muted" title="${escapeHtml(`${nameOf(card.resume.from)}'s claim ran out ${relTime(card.resume.at, ctx.nowMs)}. Its work stays on the ticket, and the next agent continues it and keeps its approach.${card.resume.note ? ` Its last note: ${card.resume.note}` : ""}`)}">continues ${escapeHtml(nameOf(card.resume.from))}'s work</span>` : "",
      f.blocked ? `<span class="bd-chip bd-chip--blocked" title="Blocked by ${escapeHtml((card.blockedBy ?? []).join(", "))}">blocked</span>` : "",
      card.queued && (card.owner || ctx.nowMs - Date.parse(card.queued.at) > 3_600_000) ? (() => {
        const queued = card.queued!;
        const waited = ctx.nowMs - Date.parse(queued.at);
        const stuck = waited > 3_600_000;
        return `<span class="bd-chip bd-chip--queued ${stuck ? "is-soon" : ""}" title="Given ${queued.for ? `to ${escapeHtml(nameOf(queued.for))}` : "to the AI"} by ${escapeHtml(nameOf(queued.by))} ${relTime(queued.at, ctx.nowMs)}${stuck ? "; not started yet" : ""}${queued.for && card.owner && card.owner !== queued.for ? `; ${escapeHtml(nameOf(card.owner))} stays the owner` : ""}">${svg("sparkles", 11)} ${queued.now ? `given to ${escapeHtml(nameOf(queued.for ?? "the AI"))}` : `next for the AI (#${q.indexOf(card.id) + 1})`}${stuck ? ` · not started after ${Math.floor(waited / 3_600_000)} h` : ""}</span>`;
      })() : "",
      asked ? `<span class="bd-chip bd-chip--ask" title="Has an open request for the AI">${svg("sparkles", 11)} asked the AI</span>` : "",
      aiReviewChip, humanChanges,
      (() => {
        const ask = f.done || f.canceled ? null : lastAsk(card);
        if (!ask) return "";
        const s = seenOf(ask.key);
        return s ? `<span class="bd-chip bd-chip--muted bd-chip--seen" title="${escapeHtml(`${nameOf(s.by)}'s board reply carried ${ask.what} at ${clock(Date.parse(s.at))}`)}">✓ seen ${clock(Date.parse(s.at))}</span>`
          : `<span class="bd-chip bd-chip--idle bd-chip--unseen" title="No agent has read the board since you left this. It reaches an agent the next time that agent reads the board; a chat with the board watcher on is woken to read it.">not seen yet</span>`;
      })(),
      card.autoAt && !f.done ? `<span class="bd-chip bd-chip--auto" title="${escapeHtml(`A trusted reviewer passed it with high confidence and advised only a quick look. Its owner may complete it now; otherwise the board completes it at ${clock(Date.parse(card.autoAt))}. Hold keeps it for your review.`)}">completes itself ${clock(Date.parse(card.autoAt))}</span>${canEdit() ? `<button type="button" class="bd-chip bd-chip--hold" data-hold="${escapeHtml(card.id)}" data-hold-on="1" title="Keep it for a human review">Hold</button>` : ""}` : "",
      card.holdForHuman && !f.done && stage ? `<span class="bd-chip bd-chip--muted" title="${escapeHtml(`${nameOf(card.holdForHuman.by)} holds it for a human review`)}">held for review</span>${canEdit() ? `<button type="button" class="bd-chip bd-chip--hold" data-hold="${escapeHtml(card.id)}" data-hold-on="0" title="Let it complete under the pre-approved rule again">Release</button>` : ""}` : "",
      f.done && card.autoCompleted ? `<span class="bd-chip bd-chip--muted" title="${escapeHtml(`Completed without a human review by ${card.autoCompleted.via === "board" ? "the board" : card.autoCompleted.by}, after ${nameOf(card.autoCompleted.reviewer)}'s review${card.autoCompleted.reversed ? "; reopened since, so that reviewer is no longer trusted" : ""}`)}">auto</span>` : "",
      st.waiting ? (() => {
        const w = st.waiting;
        const who = w.to ? ` ${escapeHtml(nameOf(w.to))} claims it again to continue.` : " A person continues it.";
        return w.kind === "returned"
          ? `<span class="bd-chip bd-chip--changes" title="${escapeHtml(`${nameOf(w.by)} sent it back ${relTime(w.at, ctx.nowMs)}: ${w.reason}.`)}${who}">changes requested - waiting for pickup</span>`
          : `<span class="bd-chip bd-chip--ended" title="${escapeHtml(`${nameOf(w.from ?? w.to ?? "The holder")}'s claim ended ${relTime(w.at, ctx.nowMs)}: ${w.reason}. Its work stays on the ticket, in its column.`)}${who}">claim ended - work kept</span>`;
      })() : "",
      card.claim && working && !st.waiting ? (() => {
        const cl = card.claim;
        const ends = claimEnds(cl);
        const left = ends - ctx.nowMs;
        return `<span class="bd-chip bd-chip--claim ${left < 3_600_000 ? "is-soon" : ""}" title="${escapeHtml(`${nameOf(cl.by)} claimed it ${relTime(cl.at, ctx.nowMs)} (attempt ${cl.attempt}). The claim ends ${clock(ends)}: ${cl.declared ? `at the time it declared (${clock(Date.parse(cl.deadline))})` : `${state.policy.claimSilenceHours} h after its last write (${relTime(cl.heartbeat, ctx.nowMs)})`}. If it runs out, the claim ends and the ticket stays where it is with ${nameOf(cl.by)}'s work on it, waiting to be claimed again.`)}">${svg("clock", 11)} ${escapeHtml(nameOf(cl.by))} · ${leftShort(left)}</span>`;
      })() : "",
      (() => {
        const e = card.expired?.[card.expired.length - 1];
        if (!e || card.claim || card.resume || st.waiting || ctx.nowMs - Date.parse(e.at) > DAY_MS) return "";
        return `<span class="bd-chip bd-chip--ended" title="${escapeHtml(`${nameOf(e.by)}'s claim ended ${relTime(e.at, ctx.nowMs)}: ${e.reason}. ${e.kept ? "Its work stays on the ticket." : "What it changed was rolled back; see History."} See the board's comment.`)}">${escapeHtml(nameOf(e.by))}'s claim ended${e.kept ? "" : ", rolled back"}</span>`;
      })(),
      working && !card.claim && !st.waiting && idleMs > IDLE_AFTER_MS ? `<span class="bd-chip bd-chip--idle" title="In progress, but nobody has touched it for ${Math.floor(idleMs / DAY_MS)} day(s)">idle ${Math.floor(idleMs / DAY_MS)}d</span>` : "",
      // Where the AI needs a go-ahead, the go-ahead is the exception worth showing.
      needsApproval && card.aiApproved ? `<span class="bd-chip bd-chip--ok" title="${escapeHtml(`${nameOf(card.aiApproved.by)} said the AI may work on this`)}">AI may work on it</span>` : "",
      card.hiddenFromAi ? `<span class="bd-chip bd-chip--muted" title="Hidden from the AI">${svg("eye", 11)} hidden from AI</span>` : "",
      f.inReview && !f.done && canEdit() && !waitingPeer && !openAsk && safeToApprove(card) ? `<button type="button" class="bd-chip bd-chip--approve" data-approve="${escapeHtml(card.id)}" title="${escapeHtml(`The AI reviewer advises a quick look (${sessionShort(ar?.session)}). ${approveWords(doneColumn()).title}`)}">Approve ✓</button>` : "",
      card.due ? (() => {
        const lateDone = f.done && !!card.completedAt && ymdOf(card.completedAt) > card.due;
        const cls = f.late || lateDone ? "is-late" : f.dueSoon ? "is-soon" : f.done ? "is-ok" : "";
        const label = f.done ? `${fmtDate(card.due)} · ${lateDone ? "finished late" : "on time"}` : `${f.late ? "late · " : ""}${fmtDate(card.due)}`;
        return `<span class="bd-chip bd-chip--due ${cls}" title="Due ${card.due}${card.completedAt ? `, done ${ymdOf(card.completedAt)}` : ""}">${label}</span>`;
      })() : "",
      openBugs.length ? `<span class="bd-chip bd-chip--blocked" title="Open bug(s): ${escapeHtml(openBugs.map((b) => b.id).join(", "))}">${svg("bug", 11)} ${openBugs.length} open bug${openBugs.length === 1 ? "" : "s"}</span>` : "",
      // Proof shows only when it says something: some proven, a proof rejected, or work in Review not fully proven.
      !f.done && card.checks?.length ? (() => { const n = card.checks.filter((k) => k.evidence).length; const rej = card.checks.filter((k) => k.rejected && !k.evidence).length; if (!rej && (n === card.checks.length || (n === 0 && !f.inReview))) return ""; return `<span class="bd-chip ${rej ? "bd-chip--changes" : "bd-chip--muted"}" title="${n} of ${card.checks.length} acceptance checks proven with evidence${rej ? `; ${rej} proof${rej === 1 ? "" : "s"} rejected` : ""}">${rej ? "proof rejected" : `${n} of ${card.checks.length} proven`}</span>`; })() : "",
      evidence ? `<span class="bd-chip bd-chip--comments" title="${evidence} link(s) to evidence (props or notes)">${svg("link", 11)} ${evidence}</span>` : "",
      ...Object.values(state.rooms ?? {}).filter((rm) => rm.card === card.id).slice(0, 2).map((rm) => `<button type="button" class="bd-chip bd-chip--muted" data-room-open="${escapeHtml(rm.id)}" title="${escapeHtml(`${rm.id}: ${rm.title}`)}">room ${escapeHtml(rm.id)}</button>`),
      card.comments?.length ? `<span class="bd-chip bd-chip--comments" title="${card.comments.length} comment(s), last by ${escapeHtml(nameOf(card.comments[card.comments.length - 1].by))}">${svg("message", 11)} ${card.comments.length}</span>` : "",
      aiQuestions().some((r) => r.card === card.id) ? `<span class="bd-chip bd-chip--ask" title="The AI is waiting for your answer">${svg("sparkles", 11)} asks you</span>` : "",
    ].filter(Boolean).join("");
    const movedTitle = `${f.done ? "done" : "moved"} ${relTime(card.movedAt, ctx.nowMs)} by ${nameOf(card.movedBy)}`;
    const dots = !f.done && !f.canceled && f.daysInColumn >= Math.max(2, Math.ceil(state.staleAfterDays / 2))
      ? `<span class="bd-dots ${f.daysInColumn > 4 ? "bd-dots--n" : ""} ${f.stale ? "bd-dots--stale" : ""}" title="${f.daysInColumn} day(s) in ${escapeHtml(colLabel(card.column))}">${f.daysInColumn <= 4 ? "●".repeat(f.daysInColumn) : `${f.daysInColumn}d`}</span>`
      : "";
    const expanded = ui.expanded.has(card.id);
    const subs = kids.length ? `
        <button type="button" class="bd-subs__toggle" data-expand="${escapeHtml(card.id)}">${expanded ? "▾" : "▸"} ${kids.length} subtask${kids.length === 1 ? "" : "s"} · ${kidsDone} done</button>
        <div class="bd-subs" ${expanded ? "" : "hidden"}>${kids.map((k) => subRowHtml(k, ctx)).join("")}</div>` : "";
    return `
      <div class="${cls.join(" ")}" data-id="${escapeHtml(card.id)}" data-col="${escapeHtml(card.column)}" tabindex="0" aria-label="${escapeHtml(`${card.id}: ${card.title}. ${KIND_META[kind].label} in ${colLabel(card.column)}${card.priority && card.priority !== "none" ? `, ${prioLabel(card.priority)} priority` : ""}${card.owner ? `, owner ${nameOf(card.owner)}` : ""}${typeof card.estimate === "number" ? `, estimate ${fmtEstimate(card.estimate, state.estimateUnit)}` : ""}${card.due ? `, due ${card.due}` : ""}${f.late ? ", late" : ""}${f.blocked ? ", blocked" : ""}${card.flag ? ", flagged" : ""}${card.queued ? `, queued for ${nameOf(card.queued.for ?? "the AI")}` : ""}${ar?.status === "pending" ? ", waiting for AI review" : ""}. Enter opens it, Shift F10 for actions, Alt and arrow keys move it`)}">
        ${card.parent && state.cards[card.parent] ? `<div class="bd-card__parent" title="Subtask of ${escapeHtml(state.cards[card.parent].title)}">sub of ${escapeHtml(card.parent)}</div>` : ""}
        ${lock && !isMine(lock) ? `<span class="bd-lock" title="Being moved by ${escapeHtml(nameOf(lock.actor))}">${escapeHtml(nameOf(lock.actor))} is moving it</span>` : ""}
        <div class="bd-card__head">
          <div class="bd-card__title" title="Double-click to rename">${escapeHtml(card.title)}</div>
          ${ownerHtml(card)}
        </div>
        ${card.labels?.length ? `<div class="bd-card__labels">${card.labels.map((l) => `<span class="bd-label" style="${labelStyle(l)}">${escapeHtml(l)}</span>`).join("")}</div>` : ""}
        ${st.now ? `<div class="bd-card__progress" title="${escapeHtml(`${nameOf(st.now.by)}, ${relTime(st.now.at, ctx.nowMs)}`)}">${avatarHtml(st.now.by, 14, "", true)}<b class="bd-card__progress-who">${escapeHtml(nameOf(st.now.by))}</b><span>${escapeHtml(st.now.note)}</span><span class="bd-card__progress-when">${relTime(st.now.at, ctx.nowMs)}</span></div>` : working && st.earlier && !st.waiting ? `<div class="bd-card__progress bd-card__progress--earlier" title="${escapeHtml(`Written before the latest claim, return or review: ${nameOf(st.earlier.by)}, ${relTime(st.earlier.at, ctx.nowMs)}`)}"><b class="bd-card__progress-who">Earlier</b><span>${escapeHtml(st.earlier.note)}</span><span class="bd-card__progress-when">${escapeHtml(nameOf(st.earlier.by))} · ${relTime(st.earlier.at, ctx.nowMs)}</span></div>` : ""}
        ${(f.inReview || f.done) && card.recap && !(card.reviews ?? []).some((r) => r.verdict === "changes" && r.at >= card.recap!.at) ? `<p class="bd-card__recap" title="${escapeHtml(`${nameOf(card.recap.by)}: ${card.recap.found}`)}">${card.recap.result && RESULT_META[card.recap.result] ? `<span class="bd-outcome bd-outcome--sm bd-outcome--${RESULT_META[card.recap.result].tone}">${RESULT_META[card.recap.result].label}</span> ` : ""}${escapeHtml(card.recap.found)}</p>${f.inReview && !f.done ? cardShot(card) : ""}` : ""}
        ${chips ? `<div class="bd-card__meta">${chips}</div>` : ""}
        ${subs}
        <div class="bd-card__foot">
          ${kind !== "task" ? typeIcon(kind) : ""}
          <button type="button" class="bd-prio ${card.priority && card.priority !== "none" ? "" : "bd-prio--unset"}" data-prio="${escapeHtml(card.id)}" title="Priority: ${prioLabel(card.priority)}. Click to change" aria-label="Priority: ${prioLabel(card.priority)}">${priorityIcon(card.priority)}</button>
          ${typeof card.estimate === "number" ? `<span class="bd-est" title="Estimate: ${card.estimate} ${UNIT_META[state.estimateUnit]?.long ?? "story points"}">${fmtEstimate(card.estimate, state.estimateUnit)}</span>` : ""}
          ${dots}
          <span class="bd-card__spacer"></span>
          <button class="bd-card__more" type="button" title="Actions" aria-label="Actions for ${escapeHtml(card.id)}">⋯</button>
          <span class="bd-card__key" title="${escapeHtml(movedTitle)}">${escapeHtml(card.id)}</span>
        </div>
      </div>`;
  }

  function labelStyle(name: string): string {
    const c = sanitizeColor(state.labels[name]?.color, "");
    return c ? `background:color-mix(in srgb, ${c} 18%, var(--bg-card));color:color-mix(in srgb, ${c} 70%, var(--text-primary));` : "";
  }

  // A subtask lives inside its parent's card, except in a review column, where it is its own card.
  const finishedKind = (colId: string) => { const k = kinds().get(colId); return k === "done" || k === "canceled"; };
  const shownAsCard = (c: Card) => {
    const parent = c.parent ? state.cards[c.parent] : undefined;
    return !parent || parent.column !== c.column;
  };

  function columnCards(colId: string, storyId: string | null, ctx: ReturnType<typeof computeAll>): Card[] {
    return Object.values(state.cards)
      .filter((c) => c.column === colId && shownAsCard(c))
      .filter((c) => storyId === null || (c.story ?? "") === storyId)
      .filter((c) => {
        if (matchesFilter(c, ctx.flags.get(c.id)!)) return true;
        // A match inside the card (a subtask in the same column) shows the card, opened.
        const hit = ui.search && childrenOf(c.id).some((k) => k.column === c.column && matchesFilter(k, ctx.flags.get(k.id)!));
        if (hit) ui.expanded.add(c.id);
        return !!hit;
      })
      .sort((a, b) => (ui.filter === "you" ? Number(!!b.decision) - Number(!!a.decision) : 0) || sortCards(a, b));
  }

  function columnHtml(col: Column, storyId: string | null, ctx: ReturnType<typeof computeAll>, showHead: boolean): string {
    const cards = columnCards(col.id, storyId, ctx);
    const inCol = Object.values(state.cards).filter((c) => c.column === col.id);
    const total = inCol.length;
    const estSum = inCol.reduce((n, c) => n + (typeof c.estimate === "number" ? c.estimate : 0), 0);
    const estimated = inCol.some((c) => typeof c.estimate === "number");
    const over = col.wip !== undefined && total > col.wip;
    const color = sanitizeColor(col.color, "");
    const head = showHead ? `
      <div class="bd-column__head">
        <span class="bd-column__dot bd-column__dot--${columnKind(col)}" ${color ? `style="background:${color}"` : ""}></span>
        <span class="bd-column__label">${escapeHtml(col.label)}</span>
        <span class="bd-column__count ${over ? "is-over" : ""}" title="${col.wip ? `WIP limit ${col.wip}` : "Tickets in column"}">${total}${col.wip ? `/${col.wip}` : ""}</span>
        ${estimated ? `<span class="bd-column__sep" aria-hidden="true">·</span><span class="bd-column__est" title="Estimate total of the tickets in ${escapeHtml(col.label)} (${escapeHtml(UNIT_META[state.estimateUnit]?.long ?? "story points")})">${fmtEstimate(Math.round(estSum * 10) / 10, state.estimateUnit)}</span>` : ""}
        ${canEdit() ? `<button class="bd-column__add" type="button" title="Add a ticket here" aria-label="Add a ticket to ${escapeHtml(col.label)}" data-col="${escapeHtml(col.id)}">+</button>` : ""}
      </div>` : "";
    const inLane = storyId !== null && storyId !== "__head__";
    const quickHere = ui.quickAddCol === col.id && (inLane ? ui.lanes && ui.quickAddLane === storyId : storyId === null && !ui.lanes);
    const quick = quickHere ? `
      <div class="bd-quickadd"><input class="bd-quickadd__input" placeholder="Ticket title, Enter to add" maxlength="300"></div>` : "";
    const laneAdd = inLane && canEdit() && !quickHere ? `<button type="button" class="bd-lane__add" data-col="${escapeHtml(col.id)}" data-lane="${escapeHtml(storyId!)}" aria-label="Add a ticket to ${escapeHtml(col.label)} in ${escapeHtml(storyId ? state.stories[storyId]?.title ?? storyId : "No story")}">+</button>` : "";
    // A new board says how tickets arrive.
    const firstRun = !Object.keys(state.cards).length && storyId === null && col.id === state.columns[0]?.id && !quickHere
      ? `<div class="bd-firstrun"><span>No tickets yet. ${canEdit() ? "Press + to add one, or ask your AI to plan this board." : actor ? "Ask your AI to plan this board." : readOnly ? "Ask your AI to plan this board." : "Ask your AI to plan this board, or add your name at the top to add tickets yourself."}</span>${canEdit() ? `<button type="button" class="bd-btn bd-btn--small bd-firstrun__add" data-col="${escapeHtml(col.id)}">+ Add a ticket</button>` : ""}</div>` : "";
    return `
      <div class="bd-column" data-col="${escapeHtml(col.id)}" ${storyId !== null ? `data-story="${escapeHtml(storyId)}"` : ""}>
        ${head}
        <div class="bd-column__cards">${cards.map((c) => cardHtml(c, ctx)).join("")}${quick}${laneAdd}${firstRun}</div>
      </div>`;
  }

  function renderBoardView() {
    const ctx = computeAll();
    const before = captureRects();
    const scrolls = new Map<string, number>();
    mainEl.querySelectorAll<HTMLElement>(".bd-column__cards").forEach((el) => { const col = el.closest<HTMLElement>(".bd-column"); if (col) scrolls.set(`${col.dataset.col}|${col.dataset.story ?? ""}`, el.scrollTop); });
    const hScroll = mainEl.querySelector<HTMLElement>(".bd-columns, .bd-lanes")?.scrollLeft ?? 0;
    const vScroll = mainEl.scrollTop;
    const cols = state.columns.filter((c) => columnKind(c) !== "canceled");
    const dropped = droppedHtml(ctx);
    const nav = colNavHtml(cols);
    if (!ui.lanes) {
      renderKeepingFocus(mainEl, `<div class="bd-boardcol">${nav}<div class="bd-columns">${cols.map((col) => columnHtml(col, null, ctx, true)).join("")}</div>${dropped}</div>`);
    } else {
      const stories = Object.values(state.stories).sort((a, b) => a.id.localeCompare(b.id));
      const laneIds: Array<{ id: string; label: string }> = [...stories.map((s) => ({ id: s.id, label: s.title })), { id: "", label: "No story" }];
      const headRow = `<div class="bd-lane bd-lane--head"><div class="bd-lane__label"></div><div class="bd-lane__cols">${cols.map((col) => columnHtml(col, "__head__", ctx, true).replace(/<div class="bd-column__cards">[\s\S]*<\/div>\s*<\/div>$/, "</div>")).join("")}</div></div>`;
      const rows = laneIds.map((lane) => {
        const linked = Object.values(state.cards).filter((c) => (c.story ?? "") === lane.id);
        const done = linked.filter((c) => ctx.flags.get(c.id)?.done).length;
        return `
          <div class="bd-lane" data-story="${escapeHtml(lane.id)}">
            <div class="bd-lane__label" ${lane.id ? `data-story-open="${escapeHtml(lane.id)}"` : ""}>
              <div class="bd-lane__title">${escapeHtml(lane.label)}</div>
              <div class="bd-lane__sub">${done} of ${linked.length} done</div>
              <div class="bd-progress"><span style="width:${linked.length ? Math.round(done / linked.length * 100) : 0}%"></span></div>
            </div>
            <div class="bd-lane__cols">${cols.map((col) => columnHtml(col, lane.id, ctx, false)).join("")}</div>
          </div>`;
      }).join("");
      renderKeepingFocus(mainEl, `<div class="bd-boardcol">${nav}<div class="bd-lanes">${headRow}${rows}</div>${dropped}</div>`);
    }
    mainEl.querySelectorAll<HTMLElement>(".bd-column__cards").forEach((el) => { const col = el.closest<HTMLElement>(".bd-column"); const top = col ? scrolls.get(`${col.dataset.col}|${col.dataset.story ?? ""}`) : undefined; if (top) el.scrollTop = top; });
    const hs = mainEl.querySelector<HTMLElement>(".bd-columns, .bd-lanes");
    if (hs && hScroll) hs.scrollLeft = hScroll;
    if (vScroll) mainEl.scrollTop = vScroll;
    if ((ui.search || ui.filter !== "all") && !mainEl.querySelector(".bd-card")) {
      // One line above the columns, so every column keeps its place.
      (mainEl.querySelector(".bd-boardcol") ?? mainEl).insertAdjacentHTML("afterbegin", `<div class="bd-nomatch">No tickets match${ui.search ? ` "${escapeHtml(ui.search)}"` : ""}${ui.filter !== "all" ? ` the ${escapeHtml(ui.filter)} filter` : ""}. <button type="button" class="bd-btn bd-btn--small bd-nomatch__clear">Show all tickets</button></div>`);
      mainEl.querySelector(".bd-nomatch__clear")?.addEventListener("click", () => {
        ui.filter = "all"; ui.search = "";
        const si = container.querySelector<HTMLInputElement>(".bd-search"); if (si) si.value = "";
        renderAll();
      });
    }
    wireBoardInteractions();
    wireDropped();
    wireColNav();
    hydrateShots(mainEl);
    enhanceA11y(mainEl);
    playFlip(before);
  }

  // Columns wider than the screen get a name row above: each scrolls to its column, arrows step one screen.
  function colNavHtml(cols: Column[]): string {
    const n = (id: string) => Object.values(state.cards).filter((c) => c.column === id).length;
    return `<nav class="bd-colnav" aria-label="Columns"${ui.colsOverflow ? "" : " hidden"}>
      <button type="button" class="bd-colnav__step" data-colstep="-1" aria-label="Scroll to earlier columns" title="Earlier columns">${svg("left", 16)}</button>
      <div class="bd-colnav__list">${cols.map((col) => `<button type="button" class="bd-colnav__col" data-colnav="${escapeHtml(col.id)}" title="Show ${escapeHtml(col.label)}"><span class="bd-colnav__label">${escapeHtml(col.label)}</span><span class="bd-colnav__n">${n(col.id)}</span></button>`).join("")}</div>
      <button type="button" class="bd-colnav__step" data-colstep="1" aria-label="Scroll to later columns" title="Later columns">${svg("right", 16)}</button>
    </nav>`;
  }

  function colScroller() { return mainEl.querySelector<HTMLElement>(".bd-boardcol > .bd-columns, .bd-boardcol > .bd-lanes"); }
  function colEls(sc: HTMLElement) { return [...sc.querySelectorAll<HTMLElement>(ui.lanes ? ".bd-lane--head .bd-column" : ":scope > .bd-column")]; }
  // The part of the scroller the person can see: past the story labels, and left of an open ticket.
  function colWindow(sc: HTMLElement): { left: number; right: number } {
    const box = sc.getBoundingClientRect();
    const label = ui.lanes ? sc.querySelector<HTMLElement>(".bd-lane--head .bd-lane__label")?.offsetWidth ?? 0 : 0;
    const drawer = container.querySelector<HTMLElement>(".bd-drawer:not([hidden])");
    const dr = drawer && innerWidth > 720 ? drawer.getBoundingClientRect() : null;
    return { left: box.left + label, right: dr && dr.left < box.right ? Math.max(box.left + label + 120, dr.left - 8) : box.right };
  }

  function updateColNav() {
    const sc = colScroller();
    const nav = mainEl.querySelector<HTMLElement>(".bd-colnav");
    if (!sc || !nav) return;
    const over = sc.scrollWidth > sc.clientWidth + 2;
    ui.colsOverflow = over;
    nav.hidden = !over;
    const atStart = sc.scrollLeft <= 2;
    const atEnd = sc.scrollLeft + sc.clientWidth >= sc.scrollWidth - 2;
    const wrap = sc.closest<HTMLElement>(".bd-boardcol");
    wrap?.classList.toggle("has-left", over && !atStart);
    wrap?.classList.toggle("has-right", over && !atEnd);
    if (!over) return;
    const win = colWindow(sc);
    colEls(sc).forEach((el) => {
      const r = el.getBoundingClientRect();
      const seen = Math.min(r.right, win.right) - Math.max(r.left, win.left);
      const btn = nav.querySelector<HTMLElement>(`[data-colnav="${CSS.escape(el.dataset.col ?? "")}"]`);
      if (!btn) return;
      const on = seen >= Math.min(r.width, win.right - win.left) * 0.5;
      btn.classList.toggle("is-visible", on);
      btn.setAttribute("aria-current", on ? "true" : "false");
    });
    nav.querySelector<HTMLButtonElement>('[data-colstep="-1"]')!.disabled = atStart;
    nav.querySelector<HTMLButtonElement>('[data-colstep="1"]')!.disabled = atEnd;
    const first = nav.querySelector<HTMLElement>(".bd-colnav__col.is-visible");
    const list = nav.querySelector<HTMLElement>(".bd-colnav__list");
    if (first && list && list.scrollWidth > list.clientWidth) {
      const fr = first.getBoundingClientRect(), lr = list.getBoundingClientRect();
      if (fr.left < lr.left || fr.right > lr.right) list.scrollLeft += fr.left - lr.left - 8;
    }
  }

  function smooth(): ScrollBehavior { return matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"; }
  let colNavFrame = 0;
  function wireColNav() {
    const sc = colScroller();
    const nav = mainEl.querySelector<HTMLElement>(".bd-colnav");
    if (!sc || !nav) return;
    sc.addEventListener("scroll", () => { cancelAnimationFrame(colNavFrame); colNavFrame = requestAnimationFrame(updateColNav); }, { passive: true });
    nav.querySelectorAll<HTMLButtonElement>("[data-colnav]").forEach((b) => b.addEventListener("click", () => {
      const el = colEls(sc).find((c) => c.dataset.col === b.dataset.colnav);
      if (!el) return;
      const win = colWindow(sc);
      const left = el.getBoundingClientRect().left - win.left + sc.scrollLeft - 8;
      sc.scrollTo({ left: Math.max(0, left), behavior: smooth() });
    }));
    nav.querySelectorAll<HTMLButtonElement>("[data-colstep]").forEach((b) => b.addEventListener("click", () => {
      const win = colWindow(sc);
      sc.scrollBy({ left: Number(b.dataset.colstep) * Math.max(200, (win.right - win.left) * 0.8), behavior: smooth() });
    }));
    updateColNav();
  }

  // Tickets in a canceled column: who dropped each, why, and what replaces it.
  function droppedHtml(ctx: ReturnType<typeof computeAll>): string {
    if (ui.filter !== "all") return "";
    const gone = Object.values(state.cards)
      .filter((c) => ctx.flags.get(c.id)?.canceled && matchesFilter(c, ctx.flags.get(c.id)!))
      .sort((a, b) => (b.dropped?.at ?? b.movedAt).localeCompare(a.dropped?.at ?? a.movedAt));
    if (!gone.length) return "";
    const rows = gone.map((c) => {
      const d = c.dropped;
      const sup = d?.supersededBy;
      const why = [
        sup ? `superseded by ${state.cards[sup] ? `<span class="bd-req__card" data-card-open="${escapeHtml(sup)}">${escapeHtml(sup)}</span>` : escapeHtml(sup)}` : "",
        d?.reason ? escapeHtml(d.reason) : "",
      ].filter(Boolean).join(": ");
      return `<div class="bd-dropped__row" data-id="${escapeHtml(c.id)}">
        <span class="bd-card__key" data-card-open="${escapeHtml(c.id)}">${escapeHtml(c.id)}</span>
        <span class="bd-dropped__title" data-card-open="${escapeHtml(c.id)}">${escapeHtml(c.title)}</span>
        <span class="bd-dropped__why">${why || `in ${escapeHtml(colLabel(c.column))}`}</span>
        <span class="bd-feed__when">${escapeHtml(nameOf(d?.by ?? c.movedBy))} · ${relTime(d?.at ?? c.movedAt, ctx.nowMs)}</span>
        ${canEdit() ? `<button type="button" class="bd-btn bd-btn--small" data-bring-back="${escapeHtml(c.id)}">Bring back</button>` : ""}
      </div>`;
    }).join("");
    return `<details class="bd-dropped" ${ui.droppedOpen || ui.search ? "open" : ""}>
      <summary class="bd-dropped__sum">Dropped and superseded <span class="bd-column__count">${gone.length}</span></summary>
      <div class="bd-dropped__list">${rows}</div>
    </details>`;
  }

  function wireDropped() {
    const box = mainEl.querySelector<HTMLDetailsElement>(".bd-dropped");
    if (!box) return;
    box.addEventListener("toggle", () => { if (!ui.search) ui.droppedOpen = box.open; });
    box.querySelectorAll<HTMLElement>("[data-card-open]").forEach((el) => el.addEventListener("click", () => openDrawer("card", el.dataset.cardOpen!)));
    box.querySelectorAll<HTMLButtonElement>("[data-bring-back]").forEach((b) => b.addEventListener("click", () => { void bringBack(b.dataset.bringBack!); }));
  }

  // Where op restore puts a dropped ticket (mirrors board-store).
  function restoreTarget(card: Card): string | undefined {
    const from = card.dropped?.from;
    const k = from ? kinds().get(from) : undefined;
    if (from && (k === "backlog" || k === "unstarted" || k === "done")) return from;
    return (state.columns.find((c) => columnKind(c) === "unstarted") ?? state.columns[0])?.id;
  }

  async function bringBack(id: string) {
    const r = await send([{ op: "restore", id }]);
    if (r.ok) showToast(`${id} is back in ${colLabel(state.cards[id]?.column)}`);
  }

  function dropPop(card: Card, anchor: HTMLElement) {
    const others = Object.values(state.cards)
      .filter((c) => c.id !== card.id && !finishedKind(c.column))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    pop.open(anchor, `
      <div class="bd-pop__title">Drop <b>${escapeHtml(card.id)}</b></div>
      <textarea class="bd-sendback__text bd-drop__reason" rows="2" maxlength="300" placeholder="Why is it no longer needed?" aria-label="Why it is dropped"></textarea>
      <label class="bd-drop__sup">Replaced by<select class="bd-drop__select"><option value="">No ticket</option>${others.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(`${c.id} ${c.title.length > 48 ? `${c.title.slice(0, 47)}...` : c.title}`)}</option>`).join("")}</select></label>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--danger bd-drop__go">Drop</button><span class="bd-pop__hint">It leaves the board for the Dropped list and no agent works on it. You can bring it back.</span></div>`,
      (p, close) => {
        const ta = p.querySelector<HTMLTextAreaElement>(".bd-drop__reason")!;
        const sel = p.querySelector<HTMLSelectElement>(".bd-drop__select")!;
        ta.focus();
        const go = async () => {
          const reason = ta.value.trim(), sup = sel.value;
          if (!reason && !sup) { ta.placeholder = "Say why, or pick the ticket that replaces it"; ta.focus(); return; }
          const r = await send([{ op: "drop", id: card.id, ...(reason ? { reason } : {}), ...(sup ? { supersededBy: sup } : {}) }]);
          if (r.ok) { close(); showToast(`${card.id} dropped${sup ? `; ${sup} replaces it` : ""}`); }
        };
        p.querySelector(".bd-drop__go")!.addEventListener("click", () => { void go(); });
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
      }, "bd-pop--sendback");
  }

  function captureRects(): Map<string, DOMRect> {
    const m = new Map<string, DOMRect>();
    mainEl.querySelectorAll<HTMLElement>(".bd-card[data-id]").forEach((el) => m.set(el.dataset.id!, el.getBoundingClientRect()));
    return m;
  }

  function playFlip(before: Map<string, DOMRect>) {
    if (!before.size) return;
    mainEl.querySelectorAll<HTMLElement>(".bd-card[data-id]").forEach((el) => {
      const prev = before.get(el.dataset.id!);
      if (!prev) return;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left, dy = prev.top - next.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.style.transition = "none";
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = "transform 320ms cubic-bezier(.2,.8,.2,1)";
        el.style.transform = "";
        el.addEventListener("transitionend", () => { el.style.transition = ""; }, { once: true });
      });
    });
  }

  // -- Rooms: agents with distinct roles debate one question ------------------------------
  const STANCE_WORDS = { agree: "agrees with", disagree: "disagrees with", builds: "builds on" } as const;

  function turnHtml(r: Room, t: RoomTurn): string {
    return `<div class="bd-turn ${t.kind === "human" ? "is-human" : ""}" id="${escapeHtml(`${r.id}-t${t.n}`)}" data-turn="${t.n}">
      <div class="bd-turn__head"><span class="bd-card__key">#${t.n}</span>${avatarHtml(t.actor, 14)}<b>${escapeHtml(nameOf(t.actor))}</b>${t.role ? `<span class="bd-turn__role">${escapeHtml(t.role)}</span>` : t.kind === "human" ? `<span class="bd-turn__role">person</span>` : ""}${t.re ? `<a href="#" class="bd-turn__re ${t.stance ? `is-${t.stance}` : ""}" data-turn-go="${t.re}">${t.stance ? STANCE_WORDS[t.stance] : "answers"} #${t.re}</a>` : ""}<span class="bd-feed__when">${relTime(t.at)}</span></div>
      <div class="bd-turn__text">${richText(t.text)}</div>
    </div>`;
  }

  function roomHtml(r: Room): string {
    const phase = roomPhaseOf(r);
    const aiTurns = r.turns.filter((t) => t.kind === "ai").length;
    const models = r.participants.map((p) => p.model).filter(Boolean);
    const sameModel = models.length === r.participants.length && new Set(models).size === 1;
    const bySession = new Map<string, Set<string>>();
    for (const t of r.turns) if (t.sessionTag && t.kind === "ai") bySession.set(t.sessionTag, (bySession.get(t.sessionTag) ?? new Set<string>()).add(t.actor));
    const shared = [...bySession.values()].filter((s) => s.size > 1).map((s) => [...s].map(aiName).join(", "));
    const waiting = roomWaiting(r).map(aiName);
    const lastRound = Math.max(0, ...r.turns.map((t) => t.round));
    const rounds = Array.from({ length: lastRound }, (_, i) => i + 1).map((round) =>
      `<div class="bd-room__round">Round ${round}${round === 1 ? " · answered blind" : ""}</div>${r.turns.filter((t) => t.round === round).map((t) => turnHtml(r, t)).join("")}`).join("");
    const s = r.synthesis;
    const list = (label: string, items: string[]) => (items.length ? `<div class="bd-room__syn-h">${label}</div><ul>${items.map((x) => `<li>${richText(x)}</li>`).join("")}</ul>` : "");
    const canPost = !!actor && myRole() !== "blocked" && state.lifecycle.status === "hot" && phase !== "closed";
    // What weakens the agreement: one model everywhere, or one agent playing several roles.
    const noteHtml = sameModel || shared.length ? `<div class="bd-room__note">${sameModel ? `Every participant reports the same model (${escapeHtml(String(models[0]))}), so their agreement proves less. ` : ""}${shared.map((g) => `${escapeHtml(g)} spoke from one session: one agent playing several roles.`).join(" ")}</div>` : "";
    return `
      <div class="bd-room">
        <button type="button" class="bd-btn bd-btn--small bd-room__back" data-room-back>‹ All rooms</button>
        <h2 class="bd-room__title">${escapeHtml(r.title)}</h2>
        ${r.title !== r.question ? `<p class="bd-room__q">${richText(r.question)}</p>` : ""}
        <div class="bd-room__status"><span class="bd-roomrow__status bd-roomrow__status--${phase}">${escapeHtml(roomStatusText(r))}</span><span title="${escapeHtml(`At most ${r.limits.turns} agent turns`)}">${aiTurns} turn${aiTurns === 1 ? "" : "s"}</span><span>chair ${escapeHtml(nameOf(r.chair))}</span>${r.card && state.cards[r.card] ? `<button type="button" class="bd-chip bd-chip--muted" data-card-open="${escapeHtml(r.card)}">${escapeHtml(r.card)}</button>` : ""}${waiting.length ? `<span>waiting for ${escapeHtml(waiting.join(", "))}</span>` : ""}</div>
        <div class="bd-room__people">${r.participants.map((p) => `<span class="bd-room__person">${avatarHtml(p.actor, 18, "", true)}<b>${escapeHtml(aiName(p.actor))}</b><span>${escapeHtml(p.role)}</span>${p.model ? `<span class="bd-feed__when" title="Reported by the agent itself">${escapeHtml(p.model)}</span>` : ""}</span>`).join("")}</div>
        ${!s ? noteHtml : ""}
        ${s ? `<div class="bd-room__syn"><div class="bd-side__section">Conclusion</div>${list("Agreed", s.agree)}${list("Still disagree", s.disagree)}${list("Outlier ideas", s.outliers)}${s.text ? `<p>${richText(s.text)}</p>` : ""}${noteHtml}<div class="bd-feed__when">${escapeHtml(nameOf(s.by))} · ${relTime(s.at)}${s.cites.length ? ` · rests on ${s.cites.map((n) => `<a href="#" data-turn-go="${n}">#${n}</a>`).join(", ")}` : ""}</div></div>` : ""}
        <div class="bd-room__turns">${rounds || `<div class="bd-empty">No turns yet. Each agent first answers on its own.</div>`}</div>
        ${canPost ? `<div class="bd-room__compose">
          <textarea class="bd-comment__new bd-room__text" rows="2" maxlength="4000" placeholder="Steer the room: add a fact, ask a question, correct a turn. Ctrl+Enter posts" aria-label="Post in this room"></textarea>
          <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--small bd-btn--primary bd-room__post">Post</button>${canEdit() && phase === "round" ? `<button type="button" class="bd-btn bd-btn--small bd-room__advance" title="End round ${r.round} without the agents who have not spoken">End this round</button>` : ""}${canEdit() ? `<button type="button" class="bd-btn bd-btn--small bd-room__close">Close…</button>` : ""}</div>
        </div>` : !actor && phase !== "closed" ? `<p class="bd-empty">Type your name at the top of the page to post in this room.</p>` : ""}
      </div>`;
  }

  function renderRoomsView() {
    const rooms = roomsList();
    if (ui.roomId && !state.rooms?.[ui.roomId]) ui.roomId = null;
    const sel = ui.roomId ? state.rooms![ui.roomId] : rooms[0];
    // Keeps a half-typed turn in place while other turns arrive.
    if (!rooms.length) {
      mainEl.innerHTML = `
        <div class="bd-rooms bd-rooms--empty">
          <h3>Rooms</h3>
          <p>A room lets several agents, each with its own role, debate one question in rounds and end with a joint conclusion. You can post in it to steer them.</p>
          ${!state.policy.roomsEnabled ? `<p>Discussion rooms are off on this board. ${canAdmin() ? "Turn them on under People and settings." : "The board admin can turn them on."}</p>` : canEdit() ? `<button type="button" class="bd-btn bd-btn--primary bd-rooms__new">Open a room</button>` : ""}
        </div>`;
      mainEl.querySelector(".bd-rooms__new")?.addEventListener("click", (e) => openRoomPop(null, e.currentTarget as HTMLElement));
      return;
    }
    renderKeepingFocus(mainEl, `
      <div class="bd-rooms ${ui.roomId ? "has-room" : ""}">
        <div class="bd-rooms__list">
          ${rooms.map((r) => `
            <button type="button" class="bd-roomrow ${sel?.id === r.id ? "is-active" : ""}" data-room-open="${escapeHtml(r.id)}">
              <span class="bd-roomrow__top"><span class="bd-card__key">${escapeHtml(r.id)}</span><span class="bd-roomrow__status bd-roomrow__status--${roomPhaseOf(r)}">${escapeHtml(roomStatusText(r))}</span></span>
              <span class="bd-roomrow__title">${escapeHtml(r.title)}</span>
              <span class="bd-roomrow__people">${r.participants.map((p) => avatarHtml(p.actor, 14)).join("")}<span class="bd-feed__when">${r.turns.length} turn${r.turns.length === 1 ? "" : "s"}</span></span>
            </button>`).join("") || `<div class="bd-empty">No rooms yet.</div>`}
          ${canEdit() && state.policy.roomsEnabled ? `<button type="button" class="bd-btn bd-btn--small bd-rooms__new">Open a room</button>` : ""}
        </div>
        <div class="bd-rooms__detail">${sel ? roomHtml(sel) : `<div class="bd-empty">A room lets several agents, each with its own role, debate one question in rounds and end with a joint conclusion.</div>`}</div>
      </div>`);
    mainEl.querySelectorAll<HTMLElement>("[data-room-open]").forEach((b) => b.addEventListener("click", () => { ui.roomId = b.dataset.roomOpen!; renderRoomsView(); }));
    mainEl.querySelector("[data-room-back]")?.addEventListener("click", () => { ui.roomId = null; renderRoomsView(); });
    mainEl.querySelectorAll<HTMLElement>("[data-card-open]").forEach((el) => el.addEventListener("click", () => openDrawer("card", el.dataset.cardOpen!)));
    mainEl.querySelectorAll<HTMLElement>("[data-turn-go]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const el = sel ? document.getElementById(`${sel.id}-t${a.dataset.turnGo}`) : null;
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.classList.add("is-flash");
      setTimeout(() => el?.classList.remove("is-flash"), 1200);
    }));
    mainEl.querySelector(".bd-rooms__new")?.addEventListener("click", (e) => openRoomPop(null, e.currentTarget as HTMLElement));
    if (!sel) return;
    const postTurn = async () => {
      const ta = mainEl.querySelector<HTMLTextAreaElement>(".bd-room__text");
      const text = ta?.value.trim();
      if (!ta || !text) { ta?.focus(); return; }
      ta.value = "";
      const res = await send([{ op: "room_post", room: sel.id, text }], { silent: true });
      if (!res.ok) { showToast(res.message ?? "Could not post in the room", true); const again = mainEl.querySelector<HTMLTextAreaElement>(".bd-room__text"); if (again) again.value = text; }
    };
    mainEl.querySelector(".bd-room__post")?.addEventListener("click", () => { void postTurn(); });
    fresh(mainEl.querySelector<HTMLTextAreaElement>(".bd-room__text"))?.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void postTurn(); } });
    mainEl.querySelector(".bd-room__advance")?.addEventListener("click", async (e) => {
      const waiting = roomWaiting(sel);
      if (waiting.length && !(await askConfirm(e.currentTarget as HTMLElement, `End round ${sel.round} without ${waiting.map(aiName).join(", ")}?`, "End round"))) return;
      void send([{ op: "room_advance", room: sel.id }]);
    });
    mainEl.querySelector(".bd-room__close")?.addEventListener("click", (e) => closeRoomPop(sel, e.currentTarget as HTMLElement));
  }

  function openRoomPop(cardId: string | null, anchor: HTMLElement) {
    const card = cardId ? state.cards[cardId] : null;
    const agents = Object.values(state.actors ?? {}).filter((a) => a.kind === "ai" && a.id !== "board").sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)).slice(0, 8);
    pop.open(anchor, `
      <div class="bd-pop__title">Open a room${card ? ` on <b>${escapeHtml(card.id)}</b>` : ""}</div>
      <textarea class="bd-proof__text bd-roomform__q" rows="2" maxlength="1000" placeholder="The one question the room answers" aria-label="Question">${card ? escapeHtml(card.title) : ""}</textarea>
      <textarea class="bd-proof__text bd-roomform__p" rows="4" placeholder="One agent per line: actor id, role, model&#10;e.g. claude-a, systems thinker, claude-opus&#10;gpt-b, contrarian, gpt-5" aria-label="Participants, one per line: actor id, role, model"></textarea>
      ${agents.length ? `<div class="bd-roomform__agents"><span class="bd-pop__hint">Agents on this board:</span>${agents.map((a) => `<button type="button" class="bd-chip bd-chip--muted" data-agent="${escapeHtml(a.id)}">${escapeHtml(nameOf(a.id))}</button>`).join("")}</div>` : ""}
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-roomform__go">Open room</button><span class="bd-pop__hint">2 to 5 agents with different roles; 3 rounds, the first one blind; you write the conclusion.</span></div>`,
      (p, close) => {
        const q = p.querySelector<HTMLTextAreaElement>(".bd-roomform__q")!;
        const who = p.querySelector<HTMLTextAreaElement>(".bd-roomform__p")!;
        q.focus();
        p.querySelectorAll<HTMLElement>("[data-agent]").forEach((b) => b.addEventListener("click", () => {
          who.value = `${who.value.replace(/\s+$/, "")}${who.value.trim() ? "\n" : ""}${b.dataset.agent}, `;
          who.focus(); who.setSelectionRange(who.value.length, who.value.length);
        }));
        p.querySelector(".bd-roomform__go")!.addEventListener("click", async () => {
          const question = q.value.trim();
          if (!question) { q.focus(); return; }
          const participants = who.value.split("\n").map((l) => l.split(",").map((x) => x.trim())).filter((x) => x[0]).map(([id, role, model]) => ({ actor: actorNamed(state.actors, id), role: role ?? "", ...(model ? { model } : {}) }));
          const res = await send([{ op: "room_open", question, ...(cardId ? { card: cardId } : {}), participants }]);
          if (!res.ok) return;
          close();
          const id = res.notes?.find((n) => /^RM-\d+ is open/.test(n))?.split(" ")[0];
          if (id) { ui.roomId = id; setView("rooms"); renderAll(); }
        });
      });
  }

  function closeRoomPop(r: Room, anchor: HTMLElement) {
    pop.open(anchor, `
      <div class="bd-pop__title">Close <b>${escapeHtml(r.id)}</b></div>
      <textarea class="bd-proof__text bd-closeform__agree" rows="2" placeholder="Agreed, one point per line" aria-label="Agreed, one point per line"></textarea>
      <textarea class="bd-proof__text bd-closeform__disagree" rows="2" placeholder="Still disagree, one point per line" aria-label="Still disagree, one point per line"></textarea>
      <textarea class="bd-proof__text bd-closeform__outliers" rows="2" placeholder="Outlier ideas worth keeping, one per line" aria-label="Outlier ideas, one per line"></textarea>
      <input class="bd-proof__text bd-closeform__cites" placeholder="Turns it rests on, e.g. 1, 4, 8" aria-label="Turns it rests on">
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-closeform__go">Close with this conclusion</button><button type="button" class="bd-btn bd-closeform__bare">Close without</button></div>`,
      (p, close) => {
        const lines = (sel: string) => p.querySelector<HTMLTextAreaElement>(sel)!.value.split("\n").map((x) => x.trim()).filter(Boolean);
        p.querySelector<HTMLTextAreaElement>(".bd-closeform__agree")!.focus();
        p.querySelector(".bd-closeform__go")!.addEventListener("click", async () => {
          const cites = p.querySelector<HTMLInputElement>(".bd-closeform__cites")!.value.split(/[\s,#]+/).map(Number).filter((n) => n > 0);
          const res = await send([{ op: "room_close", room: r.id, synthesis: { agree: lines(".bd-closeform__agree"), disagree: lines(".bd-closeform__disagree"), outliers: lines(".bd-closeform__outliers"), cites } }]);
          if (res.ok) close();
        });
        p.querySelector(".bd-closeform__bare")!.addEventListener("click", async () => { const res = await send([{ op: "room_close", room: r.id }]); if (res.ok) close(); });
      });
  }

  function renderStoriesView() {
    const ctx = computeAll();
    const q = ui.search.toLowerCase();
    const stories = Object.values(state.stories).sort((a, b) => a.id.localeCompare(b.id))
      .filter((s) => !q || `${s.id} ${s.title} ${s.goal ?? ""} ${s.body ?? ""} ${s.owner ?? ""}`.toLowerCase().includes(q));
    const rows = stories.map((s) => {
      const linked = Object.values(state.cards).filter((c) => c.story === s.id);
      const done = linked.filter((c) => ctx.flags.get(c.id)?.done).length;
      const late = linked.filter((c) => ctx.flags.get(c.id)?.late).length;
      const pct = linked.length ? Math.round(done / linked.length * 100) : 0;
      const target = s.targetDate ? `<span class="bd-chip bd-chip--due ${s.targetDate < todayYmd() && pct < 100 ? "is-late" : ""}">target ${fmtDate(s.targetDate)}</span>` : "";
      return `
        <div class="bd-story ${ui.drawer?.kind === "story" && ui.drawer.id === s.id ? "is-active" : ""}" data-story-open="${escapeHtml(s.id)}">
          <div class="bd-story__head">
            <span class="bd-card__key">${escapeHtml(s.id)}</span>
            <span class="bd-story__title">${escapeHtml(s.title)}</span>
            <span class="bd-card__spacer"></span>
            ${target}
            ${late ? `<span class="bd-chip bd-chip--due is-late">${late} late</span>` : ""}
            <span class="bd-story__pct">${done} of ${linked.length} done</span>
            ${avatarHtml(s.owner, 22, "owner")}
          </div>
          ${s.goal ? `<div class="bd-story__goal">${escapeHtml(s.goal)}</div>` : ""}
          <div class="bd-progress"><span style="width:${pct}%"></span></div>
          ${s.body ? `<div class="bd-story__excerpt">${escapeHtml(s.body.slice(0, 220))}${s.body.length > 220 ? "…" : ""}</div>` : `<div class="bd-story__excerpt is-empty">No narrative yet. Open to write one.</div>`}
        </div>`;
    }).join("");
    mainEl.innerHTML = `
      <div class="bd-stories">
        <div class="bd-stories__bar">
          <span class="bd-stories__hint">A story is the narrative behind a set of tickets: who it is for, why, what done looks like. Either side can write it.</span>
          ${canEdit() ? `<button class="bd-btn bd-btn--newstory" type="button">+ Story</button>` : ""}
        </div>
        ${rows || `<div class="bd-empty">${q && Object.keys(state.stories).length ? `No stories match "${escapeHtml(ui.search)}".` : "No stories yet."}</div>`}
        <div class="bd-newstory" hidden><input class="bd-newstory__input" placeholder="Story title, Enter to create" maxlength="300"></div>
      </div>`;
    mainEl.querySelectorAll<HTMLElement>("[data-story-open]").forEach((el) => el.addEventListener("click", () => openDrawer("story", el.dataset.storyOpen!)));
    enhanceA11y(mainEl);
    const newBox = mainEl.querySelector<HTMLElement>(".bd-newstory")!;
    const newInput = mainEl.querySelector<HTMLInputElement>(".bd-newstory__input")!;
    mainEl.querySelector<HTMLButtonElement>(".bd-btn--newstory")?.addEventListener("click", () => { newBox.hidden = false; newInput.focus(); });
    newInput.addEventListener("keydown", async (e) => {
      if (e.key === "Escape") { newBox.hidden = true; return; }
      if (e.key !== "Enter") return;
      const title = newInput.value.trim();
      if (!title) return;
      let n = Object.keys(state.stories).length + 1;
      while (state.stories[`STORY-${n}`]) n++;
      const id = `STORY-${n}`;
      const res = await send([{ op: "upsert_story", story: { id, title } }]);
      if (res.ok) openDrawer("story", id);
    });
  }

  // -- Insights: Plane-style numbers drawn by the bundled pie/bar/line renderers -----------------

  let insightsKey = "";
  function destroyCharts() {
    // Decision charts outlive a redraw; mountExplainers tears them down.
    mainEl.querySelectorAll("canvas").forEach((c) => { if (!c.closest(".bd-explain__mount")) Chart.getChart(c)?.destroy(); });
    insightsKey = "";
  }
  function renderInsightsView() {
    // Only redraw when what Insights counts changed; destroy the old Chart.js instances first or each redraw leaks three.
    const key = JSON.stringify([state.columns, state.estimateUnit, Object.values(state.cards).map((c) => [c.column, c.owner, c.createdAt, c.completedAt, c.startedAt, !!c.flag, !!c.queued, c.estimate]), openRequests().length, new Date().toDateString()]);
    if (key === insightsKey && mainEl.querySelector(".bd-insights")) return;
    destroyCharts();
    insightsKey = key;
    const ctx = computeAll();
    const cards = Object.values(state.cards);
    const nowMs = ctx.nowMs;
    const doneCards = cards.filter((c) => ctx.flags.get(c.id)?.done && c.completedAt);
    const done7 = doneCards.filter((c) => nowMs - Date.parse(c.completedAt!) <= 7 * DAY_MS).length;
    const cycle = doneCards.filter((c) => c.startedAt).map((c) => (Date.parse(c.completedAt!) - Date.parse(c.startedAt!)) / DAY_MS);
    const lead = doneCards.map((c) => (Date.parse(c.completedAt!) - Date.parse(c.createdAt)) / DAY_MS);
    const avg = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const fmtDays = (d: number | null) => d === null ? "n/a" : d < 1 ? `${Math.max(1, Math.round(d * 24))}h` : `${d.toFixed(1)}d`;
    const open = openRequests().length;
    const tiles: Array<{ n: string; l: string; cls?: string }> = [
      { n: String(done7), l: "Completed, last 7 days" },
      { n: String(cards.filter((c) => statusFor(c, ctx.kinds, ctx.nowMs).active).length), l: "Being worked on now" },
      { n: String(cards.filter((c) => statusFor(c, ctx.kinds, ctx.nowMs).phase === "waiting").length), l: "Waiting for pickup (still in progress)" },
      { n: String(cards.filter((c) => !!stageOf(c.column) || (!!c.handedIn && !ctx.flags.get(c.id)?.done)).length), l: "Waiting for review" },
      (() => {
        const openCards = cards.filter((c) => { const f = ctx.flags.get(c.id)!; return !f.done && !f.canceled; });
        const sum = openCards.reduce((n, c) => n + (typeof c.estimate === "number" ? c.estimate : 0), 0);
        const without = openCards.filter((c) => typeof c.estimate !== "number").length;
        return { n: fmtEstimate(Math.round(sum * 10) / 10, state.estimateUnit), l: `Estimated work still open${without ? ` (${without} open ticket${without === 1 ? "" : "s"} not estimated)` : ""}` };
      })(),
      { n: fmtEstimate(Math.round(doneCards.filter((c) => nowMs - Date.parse(c.completedAt!) <= 7 * DAY_MS).reduce((n, c) => n + (typeof c.estimate === "number" ? c.estimate : 0), 0) * 10) / 10, state.estimateUnit), l: "Estimated work completed, last 7 days" },
      { n: fmtDays(avg(cycle)), l: "Avg cycle time (started to done)" },
      { n: fmtDays(avg(lead)), l: "Avg lead time (created to done)" },
      (() => {
        const withDue = doneCards.filter((c) => c.due && nowMs - Date.parse(c.completedAt!) <= 30 * DAY_MS);
        const onTime = withDue.filter((c) => ymdOf(c.completedAt!) <= c.due!).length;
        return { n: withDue.length ? `${Math.round((onTime / withDue.length) * 100)}%` : "n/a", l: `On time, last 30 days (${onTime} of ${withDue.length} with a due date)`, cls: withDue.length && onTime < withDue.length ? "is-neutral" : "" };
      })(),
      { n: String(cards.filter((c) => c.flag).length), l: "Flagged", cls: cards.some((c) => c.flag) ? "is-neutral" : "" },
      { n: String(queueOrder().length), l: "Queued for the AI", cls: queueOrder().length ? "is-accent" : "" },
      { n: String(open), l: "Open requests", cls: open ? "is-accent" : "" },
    ];
    // A number that does not exist yet is left out, with one line saying when it appears.
    const shownTiles = tiles.filter((t) => t.n !== "n/a");
    mainEl.innerHTML = `
      <div class="bd-insights">
        <div class="bd-insights__tiles">${shownTiles.map((t) => `<div class="bd-tile ${t.cls ?? ""}"><div class="bd-tile__n">${escapeHtml(t.n)}</div><div class="bd-tile__l">${escapeHtml(t.l)}</div></div>`).join("")}</div>
        ${shownTiles.length < tiles.length ? `<p class="bd-insights__note">Cycle time, lead time and on-time share appear once tickets are done.</p>` : ""}
        <div class="bd-insights__grid">
          <div class="bd-insight" data-chart="columns"></div>
          <div class="bd-insight" data-chart="assignees"></div>
          <div class="bd-insight bd-insight--wide" data-chart="burnup"></div>
        </div>
      </div>`;
    const themed = { theme: themeName, ...themeOverrides };
    const render = (slot: string, type: string, data: Record<string, unknown>) => {
      const el = mainEl.querySelector<HTMLElement>(`.bd-insight[data-chart="${slot}"]`);
      const entry = getChartEntry(type);
      if (!el || !entry) return;
      try { entry.render(el, { type, ...themed, ...data }); } catch (e) { el.innerHTML = `<div class="bd-empty">Chart failed: ${escapeHtml(String((e as Error)?.message ?? e))}</div>`; }
    };
    // The charts use the board's own colours and names for its columns.
    const tokenHex = (name: string) => getComputedStyle(container).getPropertyValue(name).trim();
    const kindColor: Record<string, string> = { backlog: tokenHex("--text-secondary"), unstarted: tokenHex("--text-secondary"), started: tokenHex("--accent"), review: tokenHex("--neutral"), done: tokenHex("--positive"), canceled: tokenHex("--negative") };
    const colColor = (c: Column) => sanitizeColor(c.color, "") || kindColor[reviewStageOf(c) ? "review" : columnKind(c)];
    render("columns", "pie", { title: "Tickets by column", data: state.columns.map((c) => ({ label: c.label, value: cards.filter((x) => x.column === c.id).length })), options: { donut: true, showLegend: true, colors: state.columns.map(colColor) } });
    const people = [...new Set(cards.map((c) => c.owner ?? "unowned"))].sort((a, b) => a.localeCompare(b));
    const kindIs = (c: Card, ...ks: ColumnKind[]) => ks.includes(ctx.kinds.get(c.column) ?? "unstarted");
    const colLabelOf = (k: ColumnKind, fallback: string, review = false) => state.columns.find((c) => columnKind(c) === k && !!reviewStageOf(c) === review)?.label ?? fallback;
    const buckets: Array<{ label: string; color: string; test: (c: Card) => boolean }> = [
      { label: colLabelOf("unstarted", "To Do"), color: kindColor.unstarted, test: (c) => kindIs(c, "backlog", "unstarted") },
      { label: colLabelOf("started", "In Progress"), color: kindColor.started, test: (c) => kindIs(c, "started") && !stageOf(c.column) && !c.handedIn },
      { label: colLabelOf("started", "Review", true), color: kindColor.review, test: (c) => !!stageOf(c.column) || (!!c.handedIn && !kindIs(c, "done")) },
      { label: colLabelOf("done", "Done"), color: kindColor.done, test: (c) => kindIs(c, "done") },
      { label: colLabelOf("canceled", "Canceled"), color: kindColor.canceled, test: (c) => kindIs(c, "canceled") },
    ];
    const series = buckets.map((b) => ({ label: b.label, color: b.color, data: people.map((p) => cards.filter((c) => (c.owner ?? "unowned") === p && b.test(c)).length) })).filter((d) => d.data.some((n) => n > 0));
    render("assignees", "bar", {
      title: "Work by owner", labels: people.map(nameOf),
      datasets: series.map(({ label, data }) => ({ label, data })),
      options: { stacked: true, colors: series.map((s) => s.color) },
    });
    const days: string[] = [];
    for (let i = 29; i >= 0; i--) days.push(ymdOf(new Date(nowMs - i * DAY_MS).toISOString()));
    let cAcc = cards.filter((c) => ymdOf(c.createdAt) < days[0]).length, dAcc = doneCards.filter((c) => ymdOf(c.completedAt!) < days[0]).length;
    const created = days.map((d) => (cAcc += cards.filter((c) => ymdOf(c.createdAt) === d).length));
    const completed = days.map((d) => (dAcc += doneCards.filter((c) => ymdOf(c.completedAt!) === d).length));
    render("burnup", "line", { title: "Created vs completed, last 30 days (cumulative)", labels: days.map((d) => fmtDate(d)), datasets: [{ label: "Created", data: created }, { label: "Completed", data: completed }], options: { fill: false, smooth: true, showPoints: false } });
  }

  // The page's own activity, newest first, then what it dropped or fetched from the history file.
  function feedHistory(): Activity[] {
    const seen = new Set<string>();
    return [...[...state.activity].reverse(), ...ui.older].filter((a) => {
      const key = `${a.v}|${a.id}|${a.op}|${a.ts}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  // The board file keeps 1000 entries and moves older ones to its history file.
  const olderOnServer = () => ui.olderStart === null ? state.activity.length + ui.older.length >= 1000 : ui.olderStart > 0;

  async function showOlder() {
    if (ui.olderLoading) return;
    ui.feedShown += 100;
    if (feedHistory().length < ui.feedShown && olderOnServer() && !ui.olderOffline) {
      ui.olderLoading = true;
      renderFeed();
      const r = await transport.history(ui.olderStart ?? undefined);
      ui.olderLoading = false;
      if (!r) ui.olderOffline = true;
      else {
        ui.older.push(...r.entries.reverse());
        ui.olderStart = r.start;
        ui.olderUnreadable = r.unreadable;
      }
    }
    renderFeed();
  }

  // -- Decisions: questions on tickets, reported decisions to confirm, and AI questions to anyone. --------

  // The Decisions view as last drawn; cleared when the page changes it in place, so the next redraw replaces it.
  let dcHtml = "";
  /** Why this person cannot answer or confirm here; empty when they can (the same rule as canEdit). */
  const askBlocked = (): string => readOnly ? READ_ONLY
    : !actor ? "Add your name to answer or confirm."
    : myRole() === "blocked" ? "You are blocked on this board, so you cannot answer."
    : myRole() === "viewer" ? "You can read this board but not answer: an editor or the admin answers."
    : state.lifecycle.status !== "hot" ? "This board is closed, so answers cannot be saved."
    : "";
  const isOpenAsk = (c: Card | undefined): c is Card & { decision: CardAsk } => !!c?.decision && kinds().get(c.column) !== "done" && kinds().get(c.column) !== "canceled";
  const askCards = () => Object.values(state.cards).filter(isOpenAsk).sort((a, b) => a.decision.at.localeCompare(b.decision.at) || a.id.localeCompare(b.id));
  // A reported decision is listed once, under the first ticket of its scope that this page has.
  const pendingReports = (): Array<{ r: DecisionRecord; card: string }> => {
    const out: Array<{ r: DecisionRecord; card: string }> = [];
    const seen = new Set<string>();
    for (const r of Object.values(state.decisions ?? {})) {
      if (r.status !== "pending" || seen.has(r.id)) continue;
      const card = r.scope.map((s) => splitScope(mState(), s).card).find((id) => !!state.cards[id]);
      if (!card) continue;
      seen.add(r.id);
      out.push({ r, card });
    }
    return out.sort((a, b) => a.r.at.localeCompare(b.r.at) || a.r.id.localeCompare(b.r.id));
  };
  const decisionCount = () => askCards().length + pendingReports().length + aiQuestions().length;
  // The newest record that answered a ticket's question.
  const answerRecord = (card: string): DecisionRecord | undefined => Object.values(state.decisions ?? {}).filter((r) => r.answers?.card === card).sort((a, b) => b.at.localeCompare(a.at))[0];
  const draftChanged = (key: string, d: CardAsk) => ui.askDraft.has(key) && ui.askDraft.get(key) !== askRef(d);

  // -- Explainers: the optional help above an answer box. Data only; the board picks every renderer option. --
  // A mounted visual lives in explainLive while its surface shows it, moves into the redrawn slot on repaint, and is torn down once no visible slot holds it.
  const explainLive = new Map<string, { sig: string; mount: HTMLElement }>();
  const explainText = new Set<string>();
  const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function teardownExplainer(mount: HTMLElement) {
    mount.querySelectorAll("canvas").forEach((c) => { try { Chart.getChart(c)?.destroy(); } catch { /* ignored */ } });
    const host = mount.firstElementChild as (HTMLElement & { __fcTeardown?: () => void }) | null;
    try { host?.__fcTeardown?.(); } catch { /* ignored */ }
    mount.remove();
  }

  function renderExplainerInto(host: HTMLElement, x: Explainer): boolean {
    const themed = { theme: themeName, ...themeOverrides };
    const title = x.title ?? (x.kind === "flow" ? "Illustrative flow" : "Example chart");
    const still = reducedMotion();
    try {
      if (x.kind === "flow") {
        const entry = getChartEntry("flowchart");
        if (!entry) return false;
        entry.render(host, {
          type: "flowchart", title, direction: "LR", interactive: true, ...themed,
          nodes: x.nodes.map((n) => ({ id: n.id, label: n.label, ...(x.decisionPoint === n.id ? { kind: "decision" } : {}) })),
          edges: x.edges,
        });
        host.querySelectorAll(".fc-ctrl--ai, .fc-ctrl--sync, .fc-ctrl--tool").forEach((el) => el.remove());
        if (still) host.querySelectorAll(".fc-ctrl--play, .fc-playback").forEach((el) => el.remove());
      } else {
        const entry = getChartEntry(x.kind);
        if (!entry) return false;
        const data = x.kind === "pie"
          ? { type: "pie", title, data: x.labels.map((label, i) => ({ label, value: x.series[0].values[i] })), options: { showLegend: true }, ...themed }
          : x.kind === "line"
            ? { type: "line", title, labels: x.labels, datasets: x.series.map((s) => ({ label: s.label, data: s.values })), options: { fill: false, smooth: false, showPoints: true }, ...themed }
            : { type: "bar", title, labels: x.labels, datasets: x.series.map((s) => ({ label: s.label, data: s.values })), options: {}, ...themed };
        entry.render(host, data);
        if (still) host.querySelectorAll("canvas").forEach((c) => { const ch = Chart.getChart(c); if (ch) { ch.options.animation = false; ch.update("none"); } });
      }
      // Nothing from this slot reaches the chat or the network: no export, refresh, sync or click messages.
      host.querySelectorAll(".chart-card__actions, .export-btn").forEach((el) => el.remove());
      return true;
    } catch { return false; }
  }

  // The agreement box shows only while the chosen option is the one a proposal replaces something for.
  function syncReplacements() {
    for (const root of [mainEl, drawerEl]) {
      for (const sec of root.querySelectorAll<HTMLElement>(".bd-replace")) {
        const form = sec.closest<HTMLElement>("section.bd-decide");
        const want = sec.dataset.replaceChoice ?? "";
        const picked = form?.querySelector<HTMLInputElement>(".bd-decide__radio:checked")?.value;
        const applies = !want || picked === want;
        const consent = sec.querySelector<HTMLElement>(".bd-replace__consent");
        if (consent) consent.hidden = !applies;
        const box = sec.querySelector<HTMLInputElement>(".bd-decide__consent");
        if (box && !applies) box.checked = false;
        const stays = sec.querySelector<HTMLElement>(".bd-replace__stays");
        if (stays) stays.hidden = !(want && picked && picked !== want);
      }
    }
  }

  const noteDrafts = new Map<string, { ref: string; files: File[]; video: string; open: boolean }>();

  function noteDraft(sec: HTMLElement, create = false) {
    const id = sec.dataset.askCard ?? "", ref = sec.dataset.askRef ?? "";
    const existing = noteDrafts.get(id);
    if (!id || !ref) return undefined;
    if (existing?.ref === ref) return existing;
    if (!create) return undefined;
    const draft = { ref, files: [] as File[], video: "", open: true };
    noteDrafts.set(id, draft);
    return draft;
  }

  function syncNoteMedia() {
    for (const [id, draft] of noteDrafts) {
      const question = state.cards[id]?.decision;
      if (!question || draft.ref !== askRef(question)) noteDrafts.delete(id);
    }
    for (const details of cardEl.querySelectorAll<HTMLDetailsElement>(".bd-decide__attachments")) {
      const sec = details.closest<HTMLElement>("[data-ask-card]");
      if (!sec) continue;
      const draft = noteDraft(sec);
      details.open = draft?.open ?? false;
      const input = details.querySelector<HTMLInputElement>(".bd-decide__note-video")!;
      if (input.value !== (draft?.video ?? "")) input.value = draft?.video ?? "";
      const list = details.querySelector<HTMLElement>(".bd-decide__note-files-list")!;
      const html = (draft?.files ?? []).map((file, i) => `<li><span>${escapeHtml(file.name)}</span> <button type="button" class="bd-btn bd-btn--small" data-note-remove="${i}" aria-label="Remove ${escapeHtml(file.name)}">Remove</button></li>`).join("");
      if (list.innerHTML !== html) list.innerHTML = html;
    }
  }

  function mountExplainers() {
    syncReplacements();
    syncNoteMedia();
    const wanted = new Set<string>();
    for (const root of [mainEl, drawerEl]) {
      for (const sec of root.querySelectorAll<HTMLElement>(".bd-explain")) {
        const id = sec.dataset.explainCard ?? "";
        const scope = sec.dataset.explainScope ?? "";
        const key = `${scope}:${id}`;
        const x = state.cards[id]?.decision?.explainer;
        const slot = sec.querySelector<HTMLElement>(".bd-explain__slot");
        const text = sec.querySelector<HTMLDetailsElement>(".bd-explain__text");
        if (text && !sec.classList.contains("is-text-only")) text.open = explainText.has(key) || reducedMotion();
        if (!x || !slot || wanted.has(key)) continue;
        wanted.add(key);
        const sig = JSON.stringify([x, themeName, reducedMotion()]);
        const live = explainLive.get(key);
        if (live && live.sig === sig) {
          if (live.mount.parentElement !== slot) slot.appendChild(live.mount);
          continue;
        }
        if (live) { teardownExplainer(live.mount); explainLive.delete(key); }
        const mount = document.createElement("div");
        mount.className = `bd-explain__mount is-${x.kind}`;
        const host = document.createElement("div");
        mount.appendChild(host);
        // A renderer-wired click, menu or rename would message the chat; this slot only explains.
        for (const type of ["click", "dblclick", "contextmenu"]) {
          mount.addEventListener(type, (e) => {
            if ((e.target as Element | null)?.closest(".fc-node, .fc-edge, .fc-edge-label, canvas")) { e.stopPropagation(); if (type !== "click") e.preventDefault(); }
          }, true);
        }
        slot.appendChild(mount);
        if (renderExplainerInto(host, x)) explainLive.set(key, { sig, mount });
        else { teardownExplainer(mount); sec.classList.add("is-text-only"); if (text) text.open = true; }
      }
    }
    for (const [key, live] of [...explainLive]) {
      if (!wanted.has(key) || !live.mount.isConnected) { teardownExplainer(live.mount); explainLive.delete(key); }
    }
  }
  teardowns.push(() => { for (const live of explainLive.values()) teardownExplainer(live.mount); explainLive.clear(); });
  container.addEventListener("toggle", (e) => {
    const d = e.target as HTMLElement | null;
    if (!d?.matches?.(".bd-explain__text")) return;
    const key = d.dataset.explainText ?? "";
    if ((d as HTMLDetailsElement).open) explainText.add(key); else explainText.delete(key);
  }, true);

  function askPath(d: CardAsk, nowMs: number): string {
    const steps: PathStep[] = [
      { step: "work", label: "Asked", text: `${nameOf(d.by)} · ${relTime(d.at, nowMs)}`, state: "past" },
      { step: "wait", label: "Your call", text: canEdit() ? "Waiting for your answer" : "Waiting for a person to answer", state: "current" },
      { step: "done", label: "Recorded", text: `Then it goes back to ${nameOf(d.by)}`, state: "next" },
    ];
    return pathHtml(askHost, steps);
  }
  function savedPath(by: string): string {
    return pathHtml(askHost, [
      { step: "work", label: "Asked", text: nameOf(by), state: "past" },
      { step: "wait", label: "Your call", text: "Answered by you", state: "past" },
      { step: "done", label: "Recorded", text: `Saved; ${nameOf(by)} reads it next`, state: "current" },
    ]);
  }

  // What this page can show of the decisions a proposal would replace; a target that is not governing here blocks the agreement.
  function replaceView(d: CardAsk): ReplaceView | undefined {
    const r = d.replacement;
    if (!r) return undefined;
    const recs = r.replaces.map((id) => ({ id, rec: state.decisions?.[id] }));
    const current = recs.filter((x) => x.rec?.status === "governing").map((x) => ({ id: x.id, text: x.rec!.text, scope: x.rec!.scope }));
    const missing = recs.filter((x) => x.rec?.status !== "governing").map((x) => x.id);
    return { current, missing, sig: [askRef(d), ...recs.map((x) => `${x.id}:${x.rec?.status ?? "none"}:${x.rec?.replacedBy ?? ""}`)].join("|") };
  }
  const replaceApplies = (d: CardAsk, choice: string | undefined): boolean => !!d.replacement && (d.options?.length ? choice === d.replacement.choice : true);

  /** The question form of a ticket, for the Decisions view or the open ticket. */
  function askForm(card: Card, scope: "main" | "drawer", nowMs: number): string {
    const d = card.decision!;
    const key = `q:${card.id}`;
    const n = decisionCount();
    const heading = scope === "drawer"
      ? `<div class="bd-decide__h">${svg("sparkles", 12)} Your call <span class="bd-feed__when">${escapeHtml(nameOf(d.by))} asks · ${relTime(d.at, nowMs)}</span>${n > 1 ? `<button type="button" class="bd-btn bd-btn--small bd-decide__inbox" data-card="${escapeHtml(card.id)}">All decisions (${n})</button>` : ""}</div>`
      : undefined;
    const blocked = askBlocked();
    return askFormHtml(askHost, {
      card: card.id, ask: d, scope, blocked, nameButton: scope === "drawer" && !actor && !readOnly, drop: !!card.dropAsk, heading,
      path: askPath(d, nowMs), status: ui.askStatus.get(key), changed: draftChanged(key, d), busy: ui.askBusy.has(key), replace: replaceView(d),
    });
  }

  // A draft whose question disappeared without this page saving it: someone else answered it, or it was withdrawn.
  function noteTakenAsks() {
    for (const key of [...ui.askDraft.keys()]) {
      if (ui.askBusy.has(key) || !key.startsWith("q:")) continue;
      const id = key.slice(2);
      if (isOpenAsk(state.cards[id])) continue;
      ui.askDraft.delete(key);
      ui.askStatus.delete(key);
      const rec = answerRecord(id);
      const who = rec && rec.by !== actor ? rec.by : "";
      addDone({ key: `t:${id}:${Date.now()}`, tone: "taken", card: state.cards[id] ? id : undefined, fresh: true,
        text: who ? `${nameOf(who)} answered the question on ${id} before you saved. Your answer was not saved.` : `The question on ${id} was answered or withdrawn before you saved. Your answer was not saved.` });
    }
  }
  function addDone(e: DoneEntry) {
    ui.dcSaved.unshift(e);
    ui.dcSaved.length = Math.min(ui.dcSaved.length, 5);
    dcHtml = "";
  }

  function statusEls(key: string): HTMLElement[] {
    const sel = key.startsWith("q:") ? `section.bd-decide[data-ask-card="${CSS.escape(key.slice(2))}"] .bd-decide__status` : `.bd-dc__item[data-dc-key="${CSS.escape(key)}"] .bd-decide__status`;
    return [...cardEl.querySelectorAll<HTMLElement>(sel)];
  }
  function setAskStatus(key: string, st: AskStatus | null) {
    if (st) ui.askStatus.set(key, st); else ui.askStatus.delete(key);
    for (const el of statusEls(key)) { el.textContent = st?.text ?? ""; el.dataset.state = st?.state ?? "idle"; }
    dcHtml = "";
  }
  function setBusy(key: string, buttons: HTMLButtonElement[], on: boolean) {
    if (on) ui.askBusy.add(key); else ui.askBusy.delete(key);
    for (const b of buttons) { b.disabled = on; if (on) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy"); }
  }
  // Where focus goes after an item leaves the list: the next item, else the one before, else the heading.
  function neighbourOf(key: string): string | null {
    const order = [...mainEl.querySelectorAll<HTMLElement>(".bd-dc__item")].map((el) => el.dataset.dcKey ?? "");
    const i = order.indexOf(key);
    return i < 0 ? null : order[i + 1] ?? order[i - 1] ?? "";
  }
  function focusDecisions() {
    const k = ui.dcFocus;
    ui.dcFocus = null;
    if (k === null || ui.view !== "decisions") return;
    const el = (k ? mainEl.querySelector<HTMLElement>(`.bd-dc__item[data-dc-key="${CSS.escape(k)}"] .bd-dc__title`) : null) ?? mainEl.querySelector<HTMLElement>(".bd-dc__h");
    el?.focus();
  }
  function focusChanged(card: string) {
    const root = ui.view === "decisions" ? mainEl : drawerEl;
    root.querySelector<HTMLElement>(`section.bd-decide[data-ask-card="${CSS.escape(card)}"] .bd-decide__changed`)?.focus();
  }

  async function submitAsk(sec: HTMLElement) {
    const id = sec.dataset.askCard ?? "";
    const key = `q:${id}`;
    if (ui.askBusy.has(key)) return;
    const blocked = askBlocked();
    if (blocked) { showToast(blocked, true); if (!actor && !readOnly) askForName(); return; }
    const card = state.cards[id];
    if (!isOpenAsk(card)) { noteTakenAsks(); renderAll(); return; }
    const d = card.decision;
    const shown = sec.dataset.askRef ?? "";
    const draft = ui.askDraft.get(key);
    if (shown !== askRef(d) || (draft !== undefined && draft !== askRef(d))) {
      ui.askDraft.set(key, draft !== undefined && draft !== askRef(d) ? draft : shown);
      setAskStatus(key, { state: "changed", text: "The question changed. Read it again before you save." });
      renderAll();
      focusChanged(id);
      return;
    }
    const choice = sec.querySelector<HTMLInputElement>(".bd-decide__radio:checked")?.value;
    const box = sec.querySelector<HTMLTextAreaElement>(".bd-decide__answer");
    const text = box?.value.trim() ?? "";
    const structured = !!d.options?.length;
    if (structured ? !choice && !text : !text) {
      setAskStatus(key, { state: "error", text: structured ? "Choose one of the options first, or write your answer in the note." : "Write your answer first." });
      (structured ? sec.querySelector<HTMLInputElement>(".bd-decide__radio") : box)?.focus();
      return;
    }
    const replacing = replaceApplies(d, choice);
    if (replacing) {
      const view = replaceView(d)!;
      const consent = sec.querySelector<HTMLInputElement>(".bd-decide__consent");
      if (view.missing.length) {
        setAskStatus(key, { state: "error", text: `${view.missing.join(", ")} changed, so this replacement no longer applies. Nothing was saved. Ask ${nameOf(d.by)} to revise it.` });
        return;
      }
      if (!consent?.checked) {
        setAskStatus(key, { state: "error", text: `Agree to the replacement to save this, or pick another choice.` });
        consent?.focus();
        return;
      }
    }
    const media = noteDraft(sec);
    const video = media?.video.trim();
    const videoUrl = video ? noteVideoLink(video) : undefined;
    if (video && !videoUrl) {
      setAskStatus(key, { state: "error", text: "Enter a valid HTTP or HTTPS video link, or leave it blank." });
      sec.querySelector<HTMLInputElement>(".bd-decide__note-video")?.focus();
      return;
    }
    const info = sec.querySelector<HTMLInputElement>(".bd-decide__req")?.checked !== true;
    const inMain = mainEl.contains(sec);
    const next = inMain ? neighbourOf(key) : null;
    const buttons = [...sec.querySelectorAll<HTMLButtonElement>(".bd-decide__go")];
    setBusy(key, buttons, true);
    setAskStatus(key, { state: "saving", text: "Saving" });
    let noteImages: string[] = [];
    try { if (media?.files.length) noteImages = await encodeNoteImages(media.files); }
    catch (err) {
      setBusy(key, buttons, false);
      setAskStatus(key, { state: "error", text: err instanceof Error ? err.message : "Could not read the attachments." });
      return;
    }
    const r = await send([{ op: "decide", id, act: "answer", asked: shown, ...(choice ? { choice } : {}), ...(text ? { text } : {}), ...(replacing ? { acceptReplacement: true } : {}), ...(noteImages.length ? { noteImages } : {}), ...(videoUrl ? { videoUrl } : {}), info }], { silent: true });
    setBusy(key, buttons, false);
    if (r.ok) {
      noteDrafts.delete(id);
      ui.askDraft.delete(key);
      ui.askStatus.delete(key);
      const rec = answerRecord(id);
      addDone({ key: `s:${id}:${Date.now()}`, tone: "saved", card: id, path: d.showStatusPath === false ? undefined : savedPath(d.by), fresh: true, text: `Saved on ${id}: ${rec?.text ?? text}${rec?.replaces?.length ? ` (replaces ${rec.replaces.join(", ")})` : ""}` });
      showToast(`Answer sent to ${nameOf(d.by)}`);
      if (inMain) ui.dcFocus = next ?? "";
      renderAll();
      if (inMain) focusDecisions();
      else drawerEl.querySelector<HTMLElement>(rec ? `.bd-decision__rec[data-decision="${CSS.escape(rec.id)}"]` : ".bd-side__close")?.focus();
      return;
    }
    const now = state.cards[id];
    if (r.error === "no_actor") setAskStatus(key, { state: "error", text: "Add your name first. Nothing was saved." });
    else if (!isOpenAsk(now)) { noteTakenAsks(); ui.askStatus.delete(key); }
    else if (askRef(now.decision) !== shown || /changed, or was answered/i.test(r.message ?? "")) {
      ui.askDraft.set(key, shown);
      setAskStatus(key, { state: "changed", text: "The question changed after you opened it. Nothing was saved; read it again." });
      void sync();
    } else setAskStatus(key, { state: "error", text: `Not saved: ${r.message ?? r.error ?? "the board refused it"}` });
    renderAll();
    if (ui.askStatus.get(key)?.state === "changed") focusChanged(id);
  }

  async function dropOrKeep(sec: HTMLElement, drop: boolean) {
    const id = sec.dataset.askCard ?? "";
    const key = `q:${id}`;
    const card = state.cards[id];
    if (!card || ui.askBusy.has(key)) return;
    const ask = card.dropAsk;
    const asked = sec.dataset.askRef ?? "";
    if (!ask || !card.decision || asked !== askRef(card.decision)) {
      showToast("The drop request changed or was already answered. Nothing was saved.", true);
      renderAll();
      return;
    }
    const buttons = [...sec.querySelectorAll<HTMLButtonElement>(".bd-decide__drop, .bd-decide__keep")];
    const next = mainEl.contains(sec) ? neighbourOf(key) : null;
    setBusy(key, buttons, true);
    setAskStatus(key, { state: "saving", text: "Saving" });
    const r = await send([drop ? { op: "drop", id, asked, ...(ask.reason ? { reason: ask.reason } : {}), ...(ask.supersededBy ? { supersededBy: ask.supersededBy } : {}) } : { op: "restore", id, asked }], { silent: true });
    setBusy(key, buttons, false);
    if (!r.ok) { setAskStatus(key, { state: "error", text: `Not saved: ${r.message ?? r.error ?? "the board refused it"}` }); renderAll(); return; }
    ui.askDraft.delete(key);
    ui.askStatus.delete(key);
    showToast(drop ? `${id} dropped` : `${id} stays on the board`);
    if (next !== null) { addDone({ key: `s:${id}:${Date.now()}`, tone: "saved", card: id, fresh: true, text: drop ? `${id} dropped` : `${id} stays on the board` }); ui.dcFocus = next; }
    renderAll();
    focusDecisions();
  }

  async function reportAct(b: HTMLElement, inInbox: boolean) {
    const id = b.dataset.decisionId ?? "";
    const act = b.dataset.decisionAct === "confirm" ? "confirm" : "reject";
    const card = b.dataset.card ?? (ui.drawer?.kind === "card" ? ui.drawer.id : "");
    const key = `r:${id}`;
    if (!id || !card || ui.askBusy.has(key)) return;
    const row = b.closest<HTMLElement>(".bd-decide__actions");
    const buttons = [...(row?.querySelectorAll<HTMLButtonElement>("[data-decision-act]") ?? [])];
    const next = inInbox ? neighbourOf(key) : null;
    setBusy(key, buttons, true);
    if (inInbox) setAskStatus(key, { state: "saving", text: "Saving" });
    const r = await send([{ op: "decide", id: card, act, decision: id }], { silent: inInbox });
    setBusy(key, buttons, false);
    if (!r.ok) {
      if (inInbox) { setAskStatus(key, { state: "error", text: `Not saved: ${r.message ?? r.error ?? "the board refused it"}` }); renderAll(); }
      return;
    }
    ui.askStatus.delete(key);
    showToast(act === "confirm" ? `${id} accepted` : `${id} not accepted; the current choice stays`);
    if (inInbox) {
      addDone({ key: `s:${id}:${Date.now()}`, tone: "saved", card, fresh: true, text: act === "confirm" ? `${id} confirmed: it is in force now` : `${id} report rejected: the current choice stays` });
      ui.dcFocus = next ?? "";
      renderAll();
      focusDecisions();
    }
  }

  async function answerInbox(reqId: string) {
    const key = `a:${reqId}`;
    const item = mainEl.querySelector<HTMLElement>(`.bd-dc__item[data-dc-key="${CSS.escape(key)}"]`);
    const box = item?.querySelector<HTMLTextAreaElement>(".bd-dc__reqtext");
    const note = box?.value.trim() ?? "";
    if (!item || ui.askBusy.has(key)) return;
    if (!note) { setAskStatus(key, { state: "error", text: "Write your answer first." }); box?.focus(); return; }
    const next = neighbourOf(key);
    const buttons = [...item.querySelectorAll<HTMLButtonElement>(".bd-dc__reqgo")];
    setBusy(key, buttons, true);
    setAskStatus(key, { state: "saving", text: "Saving" });
    const r = await send([{ op: "resolve_request", id: reqId, note }], { silent: true });
    setBusy(key, buttons, false);
    const req = state.requests[reqId];
    const other = req?.status === "done" && !!req.resolvedBy && req.resolvedBy !== actor ? req.resolvedBy : "";
    const alreadyAnswered = r.notes?.find((note) => note.endsWith("; your answer was not recorded"));
    if (r.ok && !other && !alreadyAnswered) {
      ui.askStatus.delete(key);
      addDone({ key: `s:${reqId}:${Date.now()}`, tone: "saved", card: req?.card && state.cards[req.card] ? req.card : undefined, fresh: true, text: `Answer sent for ${reqId}: ${note.length > 120 ? `${note.slice(0, 120)}...` : note}` });
      showToast("Answer sent");
    } else if (alreadyAnswered || other || req?.status === "done") {
      ui.askStatus.delete(key);
      addDone({ key: `t:${reqId}:${Date.now()}`, tone: "taken", fresh: true, text: alreadyAnswered ? `${alreadyAnswered}.` : `${other || "Someone"} answered ${reqId} before you. Your answer was not sent.` });
    } else {
      setAskStatus(key, { state: "error", text: `Not sent: ${r.message ?? r.error ?? "the board refused it"}` });
      renderAll();
      return;
    }
    ui.dcFocus = next ?? "";
    renderAll();
    focusDecisions();
  }

  function renderDecisionsView() {
    const nowMs = Date.now();
    const blocked = askBlocked();
    const canAct = !blocked;
    const metaHtml = (by: string, at: string, card?: string) => `${avatarHtml(by, 18)}<span>${escapeHtml(nameOf(by))} asks · ${relTime(at, nowMs)}</span>${card && state.cards[card] ? `<span class="bd-req__card" data-card-open="${escapeHtml(card)}" title="Open the ticket">${escapeHtml(card)} · ${escapeHtml(state.cards[card].title)}</span>` : ""}`;
    const items: InboxItem[] = [];
    for (const c of askCards()) {
      items.push({ key: `q:${c.id}`, kind: c.dropAsk ? "drop" : "question", title: richText(c.decision.ask), meta: metaHtml(c.decision.by, c.decision.at, c.id), body: askForm(c, "main", nowMs) });
    }
    for (const { r, card } of pendingReports()) {
      const key = `r:${r.id}`;
      const current = r.replaces?.length ? r.replaces.map((id) => state.decisions?.[id]).filter((x): x is DecisionRecord => !!x).map((x) => ({ id: x.id, text: x.text })) : undefined;
      items.push({
        key, kind: "report",
        title: r.replaces?.length ? `${escapeHtml(r.id)} would replace ${escapeHtml(r.replaces.join(", "))}` : richText(r.text),
        meta: `${avatarHtml(r.by, 18)}<span>${escapeHtml(decisionSource(r))} · ${relTime(r.at, nowMs)}</span><span class="bd-req__card" data-card-open="${escapeHtml(card)}" title="Open the ticket">${escapeHtml(card)} · ${escapeHtml(state.cards[card].title)}</span>`,
        body: reportHtml(askHost, { id: r.id, card, current, proposed: r.text, blocked, status: ui.askStatus.get(key), busy: ui.askBusy.has(key) }),
      });
    }
    for (const q of aiQuestions()) {
      const key = `a:${q.id}`;
      items.push({ key, kind: "request", title: richText(q.text), meta: metaHtml(q.by, q.at, q.card), body: requestHtml(askHost, { id: q.id, blocked, status: ui.askStatus.get(key), busy: ui.askBusy.has(key) }) });
    }
    const review = canEdit() ? reviewQueue().length : 0;
    const note = !actor && !readOnly && items.length ? `Add your name to answer or confirm. <button type="button" class="bd-btn bd-btn--small bd-decide__name">Add your name</button>` : "";
    const html = inboxHtml(askHost, { items, count: canAct ? items.length : 0, review, note, done: ui.dcSaved });
    for (const d of ui.dcSaved) d.fresh = false;
    const active = document.activeElement;
    const radio = active instanceof HTMLInputElement && active.matches(".bd-decide__radio") && mainEl.contains(active) ? { card: active.dataset.card ?? "", ref: active.dataset.ref ?? "" } : null;
    if (html !== dcHtml || mainShown !== "decisions" || !mainEl.querySelector(".bd-dc")) {
      renderKeepingFocus(mainEl, html);
      dcHtml = html;
    }
    hydrateShots(mainEl);
    mountExplainers();
    for (const c of askCards()) if (askHasClip(c.decision)) applyRefs(null, c, () => true);
    // The question changed under the focused choice: focus moves to the notice that says so.
    if (radio && !mainEl.contains(document.activeElement)) {
      const sec = mainEl.querySelector<HTMLElement>(`section.bd-decide[data-ask-card="${CSS.escape(radio.card)}"]`);
      if (sec && sec.dataset.askRef !== radio.ref) sec.querySelector<HTMLElement>(".bd-decide__changed")?.focus({ preventScroll: true });
    }
  }

  function renderFeed() {
    const opening = feedEl.hidden && ui.feedOpen;
    feedEl.hidden = !ui.feedOpen;
    syncSheet();
    container.querySelector(".bd-btn--feed")?.classList.toggle("is-active", ui.feedOpen);
    if (!ui.feedOpen) return;
    const nowMs = Date.now();
    const open = openRequests();
    const q = queueOrder();
    const reqRows = open.map((r) => `
      <div class="bd-req">
        ${avatarHtml(r.by, 18)}
        <div class="bd-req__body">
          <div class="bd-req__text">${escapeHtml(r.text)}</div>
          <div class="bd-req__meta">${escapeHtml(r.id)} · ${relTime(r.at, nowMs)} · ${escapeHtml(seenText(`request:${r.id}`))}${r.card ? ` · <span data-card-open="${escapeHtml(r.card)}" class="bd-req__card">${escapeHtml(r.card)}</span>` : ""}</div>
        </div>
        ${canEdit() || r.by === actor ? `<button class="bd-req__withdraw" type="button" data-req="${escapeHtml(r.id)}" title="Withdraw this request">×</button>` : ""}
      </div>`).join("");
    const asks = aiQuestions();
    const decisions = Object.values(state.cards).filter((c) => c.decision && kinds().get(c.column) !== "done" && kinds().get(c.column) !== "canceled");
    const decisionRows = decisions.map((c) => `
      <div class="bd-req bd-req--ai">
        ${avatarHtml(c.decision!.by, 18)}
        <div class="bd-req__body">
          <div class="bd-req__text">${richText(c.decision!.ask)}</div>
          <div class="bd-req__meta">your call · ${relTime(c.decision!.at, nowMs)} · <span data-card-open="${escapeHtml(c.id)}" class="bd-req__card">${escapeHtml(c.id)}</span></div>
        </div>
        ${canEdit() ? `<button class="bd-btn bd-btn--small" type="button" data-card-open="${escapeHtml(c.id)}">Answer</button>` : ""}
      </div>`).join("");
    const askRows = asks.map((r) => `
      <div class="bd-req bd-req--ai">
        ${avatarHtml(r.by, 18)}
        <div class="bd-req__body">
          <div class="bd-req__text">${richText(r.text)}</div>
          <div class="bd-req__meta">${escapeHtml(r.id)} · ${relTime(r.at, nowMs)}${r.card ? ` · <span data-card-open="${escapeHtml(r.card)}" class="bd-req__card">${escapeHtml(r.card)}</span>` : ""}</div>
        </div>
        ${canEdit() ? `<button class="bd-btn bd-btn--small" type="button" data-answer="${escapeHtml(r.id)}">Answer</button>` : ""}
      </div>`).join("");
    const queueRows = q.map((id, i) => { const c = state.cards[id]; return `<div class="bd-side__item" data-card-open="${escapeHtml(id)}"><span class="bd-sub__key">#${i + 1}</span>${priorityIcon(c.priority, 12)}<span>${escapeHtml(c.title)}${c.queued?.for ? ` <em>for ${escapeHtml(nameOf(c.queued.for))}</em>` : ""}</span><span class="bd-feed__when">${escapeHtml(nameOf(c.queued?.by ?? ""))}</span></div>`; }).join("");
    const history = feedHistory();
    const rows = history.slice(0, ui.feedShown).map((a) => `
      <div class="bd-feed__row ${a.actor === actor ? "is-me" : ""}">
        ${avatarHtml(a.actor, 18)}
        <span class="bd-feed__what"><span class="bd-feed__who">${escapeHtml(nameOf(a.actor))}</span> ${describe(a, true)}</span>
        <span class="bd-feed__when" title="v${a.v} · ${escapeHtml(new Date(a.ts).toLocaleString())}">${nowMs - Date.parse(a.ts) > 7 * DAY_MS ? fmtDate(ymdOf(a.ts)) : relTime(a.ts, nowMs)}</span>
      </div>`).join("");
    const olderLeft = history.length > ui.feedShown || olderOnServer();
    const olderHtml = olderLeft && ui.olderOffline && history.length <= ui.feedShown
      ? `<div class="bd-feed__end">Older activity opens on the board's own page in a browser tab.</div>`
      : olderLeft ? `<button class="bd-btn bd-btn--small bd-feed__older" type="button"${ui.olderLoading ? ` aria-busy="true"` : ""}>${ui.olderLoading ? "Loading older activity" : "Show older"}</button>`
      : rows && ui.olderStart !== null ? `<div class="bd-feed__end">Start of the board's history${ui.olderUnreadable ? ` (${ui.olderUnreadable} ${ui.olderUnreadable === 1 ? "line" : "lines"} of the history file could not be read)` : ""}.</div>` : "";
    // A redraw (every poll) keeps focus on the same control.
    const sigOf = (el: HTMLElement) => `${el.tagName}|${el.className}|${Object.entries(el.dataset).map(([k, v]) => `${k}=${v}`).sort().join("&")}`;
    const had = document.activeElement instanceof HTMLElement && feedEl.contains(document.activeElement) ? sigOf(document.activeElement) : null;
    feedEl.innerHTML = `
      <div class="bd-side__head">Activity<button class="bd-side__close" type="button" aria-label="Close">×</button></div>
      ${asks.length || decisions.length ? `<div class="bd-side__section">The AI asks you</div><div class="bd-req__list">${decisionRows}${askRows}</div>` : ""}
      ${open.length ? `<div class="bd-side__section">Open requests for the AI</div><div class="bd-req__list">${reqRows}</div>` : ""}
      ${q.length ? `<div class="bd-side__section">AI queue (priority order)</div><div class="bd-side__list">${queueRows}</div>` : ""}
      ${open.length || q.length ? `<div class="bd-side__section">History</div>` : ""}
      ${rows || `<div class="bd-empty">Nothing yet.</div>`}
      ${olderHtml}`;
    feedEl.querySelector<HTMLButtonElement>(".bd-feed__older")?.addEventListener("click", () => { void showOlder(); });
    feedEl.querySelector(".bd-side__close")?.addEventListener("click", () => { ui.feedOpen = false; renderFeed(); container.querySelector<HTMLElement>(".bd-btn--feed")?.focus(); });
    if (opening && sheetMode() && drawerEl.hidden) feedEl.querySelector<HTMLElement>(".bd-side__close")?.focus();
    feedEl.querySelectorAll<HTMLElement>("[data-card-open]").forEach((el) => el.addEventListener("click", () => openDrawer("card", el.dataset.cardOpen!)));
    feedEl.querySelectorAll<HTMLButtonElement>(".bd-req__withdraw").forEach((b) => b.addEventListener("click", async () => { await send([{ op: "resolve_request", id: b.dataset.req!, note: "withdrawn" }]); }));
    feedEl.querySelectorAll<HTMLButtonElement>("[data-answer]").forEach((b) => b.addEventListener("click", () => answerRequest(b.dataset.answer!, b)));
    enhanceA11y(feedEl);
    if (had) ([...feedEl.querySelectorAll<HTMLElement>("button, a, [tabindex]")].find((el) => sigOf(el) === had) ?? feedEl.querySelector<HTMLElement>(".bd-side__close"))?.focus({ preventScroll: true });
  }

  function answerRequest(reqId: string, b: HTMLElement) {
      const req = state.requests[reqId];
      if (!req) return;
      pop.open(b, `
        <div class="bd-pop__title">Answer the AI</div>
        <div class="bd-pop__hint">${escapeHtml(req.text)}</div>
        <textarea class="bd-ask__text" rows="3" maxlength="500" placeholder="Your answer" aria-label="Your answer"></textarea>
        <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-answer__send">Send</button><span class="bd-pop__hint">The AI reads it the next time it looks at the board.</span></div>`,
        (p, close) => {
          const ta = p.querySelector<HTMLTextAreaElement>("textarea")!;
          ta.focus();
          const go = async () => { const note = ta.value.trim(); if (!note) { ta.focus(); return; } const r = await send([{ op: "resolve_request", id: req.id, note }]); if (r.ok) { close(); showToast("Answer sent"); } };
          p.querySelector(".bd-answer__send")!.addEventListener("click", () => { void go(); });
          ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
        }, "bd-pop--ask");
  }

  function drawerDirty(): boolean {
    const checksChanged = ui.drawerEdit && ui.drawer?.kind === "card" && ui.checkDraft !== null
      && JSON.stringify(ui.checkDraft.map((k) => ({ id: k.id, text: k.text, picture: k.picture }))) !== JSON.stringify((ui.drawerBase?.checks ?? []).map((k) => ({ id: k.id, text: k.text, picture: !!k.picture })));
    return !!ui.drawer && (checksChanged || Array.from(drawerEl.querySelectorAll<FieldEl>(".bd-form input, .bd-form textarea, .bd-form select, .bd-comment__new")).some((el) => isDirty(el)));
  }
  // Every way out of a drawer with typed text asks first (close button, Escape, another ticket).
  async function leaveDrawer(anchor: HTMLElement | null = null): Promise<boolean> {
    if (!drawerDirty()) return true;
    return askConfirm(anchor, "Close this ticket and throw away what you typed?", "Discard", true);
  }

  function openDrawer(kind: "card" | "story", id: string, focus = false) {
    // The ticket that is already open: keep what is typed in it.
    if (ui.drawer?.kind === kind && ui.drawer.id === id && drawerDirty()) return;
    if (ui.drawer && (ui.drawer.kind !== kind || ui.drawer.id !== id) && drawerDirty()) {
      void leaveDrawer().then((ok) => { if (ok) { drawerEl.innerHTML = ""; openDrawerNow(kind, id, focus); } });
      return;
    }
    openDrawerNow(kind, id, focus);
  }

  function openDrawerNow(kind: "card" | "story", id: string, focus: boolean) {
    ui.drawer = { kind, id };
    ui.drawerEdit = false;
    ui.checkDraft = null;
    ui.basisChain.clear();
    ui.drawerBase = kind === "card" && state.cards[id] ? structuredClone(state.cards[id]) : null;
    ui.storyBase = kind === "story" && state.stories[id] ? structuredClone(state.stories[id]) : null;
    renderDrawer();
    if (drawerEl.dataset.key !== `${kind}:${id}`) drawerEl.scrollTop = 0;
    drawerEl.dataset.key = `${kind}:${id}`;
    drawerSeenV = kind === "card" ? state.cards[id]?.v ?? -1 : state.stories[id]?.v ?? -1;
    if (ui.view === "stories") renderStoriesView();
    enhanceA11y(drawerEl);
    if (isStandaloneMode() && window.innerWidth < 720 && history.state?.bdDrawer !== true) { try { history.pushState({ bdDrawer: true }, ""); } catch { /* sandboxed */ } }
    syncTicketParam(id);
    // A viewer's title field is disabled and cannot take focus: fall back to Close.
    if (focus || sheetMode()) (drawerEl.querySelector<HTMLElement>(".bd-form__title:not([disabled]), .bd-doc__title") ?? drawerEl.querySelector<HTMLElement>(".bd-side__close"))?.focus();
  }

  function closeDrawer() {
    const was = ui.drawer;
    ui.drawer = null;
    if (history.state?.bdDrawer === true) { try { history.back(); } catch { /* sandboxed */ } }
    else syncTicketParam(null);
    ui.drawerBase = null;
    ui.storyBase = null;
    renderDrawer();
    if (ui.view === "stories") renderStoriesView();
    if (was?.kind === "card") mainEl.querySelector<HTMLElement>(`.bd-card[data-id="${CSS.escape(was.id)}"]`)?.focus({ preventScroll: true });
  }

  // The address bar names the open ticket (?ticket=ID), so a person can copy a link to it.
  function syncTicketParam(id: string | null) {
    if (!isStandaloneMode()) return;
    try {
      const url = new URL(location.href);
      if (url.searchParams.get("ticket") === id) return;
      if (id) url.searchParams.set("ticket", id); else url.searchParams.delete("ticket");
      history.replaceState(history.state, "", url);
    } catch { /* sandboxed */ }
  }

  function renderDrawer() {
    const d = ui.drawer;
    if (!d || (d.kind === "card" && !state.cards[d.id]) || (d.kind === "story" && !state.stories[d.id])) {
      drawerEl.hidden = true; drawerEl.innerHTML = ""; ui.drawer = null; syncSheet();
      if (d) syncTicketParam(null);
      mountExplainers();
      return;
    }
    drawerEl.hidden = false;
    if (d.kind === "card") renderCardDrawer(state.cards[d.id]); else renderStoryDrawer(state.stories[d.id]);
    mountExplainers();
    enhanceA11y(drawerEl);
    syncSheet();
  }

  function opt(value: string, label: string, current: string | undefined): string {
    return `<option value="${escapeHtml(value)}" ${value === (current ?? "") ? "selected" : ""}>${escapeHtml(label)}</option>`;
  }

  function sectionBlock(card: Card, key: SectionKey): string {
    const hints = SECTION_HINTS[card.kind === "bug" ? "bug" : "default"];
    return `<label class="bd-sec"><span class="bd-sec__label">${SECTION_LABELS[key]}</span><textarea class="bd-sec__text" name="sec_${key}" rows="3" placeholder="${escapeHtml(hints[key])}">${escapeHtml(card.sections[key].text)}</textarea></label>`;
  }

  function checkEditorHtml(card: Card): string {
    const rows = ui.checkDraft ?? [];
    return `<fieldset class="bd-checkedit"><legend class="bd-sec__label">Done when</legend>
      <p class="bd-pop__hint">One observable requirement per check. Changed requirements need fresh proof; earlier versions stay in history.</p>
      ${rows.map((row) => {
        const old = card.checks?.find((k) => k.id === row.id);
        const unchanged = old?.text === row.text && !!old?.picture === row.picture;
        return `<div class="bd-checkedit__row" data-row="${escapeHtml(row.key)}"${row.id ? ` data-check-id="${escapeHtml(row.id)}"` : ""}>
          <div class="bd-checkedit__head"><span class="bd-checkedit__meta">${row.id ? `${escapeHtml(row.id)} · version ${row.revision}` : "New check"} · ${row.proven && unchanged ? "Proven" : "Needs proof"}</span><button type="button" class="bd-btn bd-btn--small bd-checkedit__remove" aria-label="${escapeHtml(`Remove ${row.id ?? "new check"}`)}">Remove</button></div>
          <textarea class="bd-sec__text bd-checkedit__text" name="check_${escapeHtml(row.key)}" maxlength="300" rows="2" aria-label="${escapeHtml(`Requirement ${row.id ?? "new check"}`)}">${escapeHtml(row.text)}</textarea>
          <label class="bd-decide__changes"><input type="checkbox" class="bd-checkedit__picture" name="picture_${escapeHtml(row.key)}"${row.picture ? " checked" : ""}> Ask for a picture</label>
        </div>`;
      }).join("")}
      <button type="button" class="bd-btn bd-btn--small bd-checkedit__add"${rows.length >= 8 ? " disabled" : ""}>Add a check</button>
    </fieldset>`;
  }

  function checkHistoryHtml(card: Card): string {
    const history = card.checkArchive ?? [];
    if (!history.length) return "";
    const shown = ui.earlierChecks.has(card.id);
    return `<div class="bd-checkhistory"><button type="button" class="bd-btn bd-btn--small" data-check-history aria-expanded="${shown}">${shown ? "Hide earlier check versions" : `Show earlier check versions (${history.length})`}</button>${shown ? `<div class="bd-decision__earlier">${history.map((k) => `<section class="bd-checkedit__row" data-check-version="${escapeHtml(k.id)}@${k.revision ?? 1}"><div class="bd-checkedit__meta">${escapeHtml(k.id)} · version ${k.revision ?? 1} · ${(card.checks ?? []).some((c) => c.id === k.id) ? "Earlier requirement" : "Removed check"}</div><div>${escapeHtml(k.text)}</div>${k.evidence ? `<div class="bd-check__ev">Earlier proof: ${richText(k.evidence.text)} <span class="bd-feed__when">${escapeHtml(nameOf(k.evidence.by))} · ${relTime(k.evidence.at, Date.now())}</span></div>` : k.unproven ? `<div class="bd-check__ev">Not proven: ${richText(k.unproven.reason)}</div>` : `<div class="bd-pop__hint">No proof recorded for this version</div>`}${checkShots(k, undefined)}${lookHtml(k, Date.now())}${k.rejected ? `<div class="bd-check__rej">${escapeHtml(nameOf(k.rejected.by))} rejected: ${richText(k.rejected.reason)}</div>` : ""}<div class="bd-pop__hint">${k.ended.why === "retired" ? "Removed" : k.ended.why === "rollback" ? "Rolled back" : "Revised"} by ${escapeHtml(nameOf(k.ended.by))} · ${relTime(k.ended.at, Date.now())}</div></section>`).join("")}</div>` : ""}</div>`;
  }

  // The ticket as a document: what it is, what was done, and the proof, without the form around it.
  const DOC_HEAD: Record<SectionKey, string> = { problem: "Problem", solution: "Solution", alternatives: "Alternatives not used", value: "Value" };
  function readView(card: Card, f: Flags, editable: boolean, extra: { decisionTop: string; progressLine: string; reviewTop: string; stamp: string }): string {
    const text = (k: SectionKey) => card.sections[k]?.text?.trim() ?? "";
    const chip = (field: string, html: string, title: string) => `<button type="button" class="bd-doc__chip" data-edit="${field}" title="${escapeHtml(title)}" ${editable ? "" : "disabled"}>${html}</button>`;
    const checks = card.checks ?? [];
    const proven = checks.filter((k) => k.evidence).length;
    const missing = SECTION_KEYS.filter((k) => !text(k));
    const nowMs = Date.now();
    const rc = card.recap;
    const rcOld = !!rc && (card.reviews ?? []).some((r) => r.verdict === "changes" && r.at >= rc.at);
    const recapHtml = rc ? resultBlock(card, nowMs, rcOld) : "";
    const heroFile = rc ? heroOf(card)?.file : undefined;
    const folded = !!rc && !rcOld;
    const asked = (["problem", "solution", "value"] as SectionKey[]).map((k) => text(k) ? `<h3 class="bd-doc__h">${DOC_HEAD[k]}</h3><div class="bd-doc__p">${richText(text(k))}</div>` : "").join("");
    const altHtml = text("alternatives") ? `<details class="bd-doc__alt"><summary>${DOC_HEAD.alternatives}</summary><div class="bd-doc__p">${richText(text("alternatives"))}</div></details>` : "";
    const hasTech = checks.some((k) => k.evidence) || (!!card.aiReview?.note && !!card.aiReview.summary) || (card.reviews ?? []).some((r) => r.note && r.summary);
    return `
      <div class="bd-doc">
        <h2 class="bd-doc__title" tabindex="-1">${escapeHtml(card.title)}</h2>
        <div class="bd-doc__chips">
          ${chip("column", escapeHtml(colLabel(card.column)), "Column")}
          ${card.priority && card.priority !== "none" ? chip("priority", `${priorityIcon(card.priority, 12)} ${escapeHtml(PRIORITY_META[card.priority].label)}`, "Priority") : ""}
          ${chip("kind", escapeHtml(KIND_META[(card.kind ?? "task") as (typeof KINDS)[number]]?.label ?? "Task"), "Type")}
          ${typeof card.estimate === "number" ? chip("estimate", escapeHtml(fmtEstimate(card.estimate, state.estimateUnit)), "Estimate") : ""}
          ${card.due ? chip("due", `due ${escapeHtml(fmtDate(card.due))}`, "Due date") : ""}
          ${card.story ? chip("story", escapeHtml(card.story), state.stories[card.story]?.title ?? "Story") : ""}
          <button type="button" class="bd-doc__chip" data-people="${escapeHtml(card.id)}" title="Owner, collaborators, active workers and followers">${card.owner ? `${avatarHtml(card.owner, 14, "", true)} ${escapeHtml(nameOf(card.owner))}` : "no owner"}</button>
          ${(card.labels ?? []).map((l) => `<span class="bd-label" style="${labelStyle(l)}">${escapeHtml(l)}</span>`).join("")}
        </div>
        ${card.collaborators?.length ? `<div class="bd-form__people"><span>Collaborators: ${escapeHtml(card.collaborators.map(nameOf).join(", "))}</span><span>Currently working: ${card.workers.length ? escapeHtml(card.workers.map(nameOf).join(", ")) : "nobody"}</span></div>` : ""}
        ${extra.decisionTop}
        ${extra.progressLine}
        ${recapHtml}
        ${extra.reviewTop}
        ${folded ? "" : asked}
        <h3 class="bd-doc__h">Done when${checks.length ? ` <span class="bd-doc__count ${proven === checks.length ? "is-ok" : ""}">${proven} of ${checks.length} proven</span>` : ""}${hasTech ? `<button type="button" class="bd-doc__techbtn" data-tech aria-expanded="${ui.showTech}">${ui.showTech ? "Hide" : "Show"} technical detail</button>` : ""}</h3>
        ${checks.length ? `<ul class="bd-checks">${checks.map((k) => `<li class="bd-check ${k.evidence ? "is-proven" : ""} ${k.rejected && !k.evidence ? "is-rejected" : ""} ${k.unproven && !k.evidence ? "is-unproven" : ""}">${editable
          ? `<button type="button" class="bd-check__mark" data-check="${escapeHtml(k.id)}" title="${k.evidence ? "Not convinced? Reject this proof and say why" : "Prove it yourself"}" aria-label="${escapeHtml(k.evidence ? `Reject the proof for ${k.id}` : `Prove ${k.id} yourself`)}">${k.evidence ? "✓" : k.unproven ? "!" : "○"}</button>`
          : `<span class="bd-check__mark" aria-hidden="true">${k.evidence ? "✓" : k.unproven ? "!" : "○"}</span>`}<div><div class="bd-check__text">${escapeHtml(k.text)}<span class="bd-check__revision">${escapeHtml(k.id)} · version ${k.revision ?? 1}${k.evidence ? " · Proven" : " · Needs proof"}</span><span class="bd-sr">${k.evidence ? " (proven)" : k.unproven ? " (could not be proven)" : " (not proven yet)"}</span>${editable ? `<button type="button" class="bd-check__pic ${k.picture ? "is-on" : ""}" data-pic="${escapeHtml(k.id)}" aria-pressed="${!!k.picture}" title="${k.picture ? "A picture is asked for: the agent attaches one when it can. Click to stop asking" : "Ask the agent for a picture of this check"}" aria-label="${escapeHtml(`Ask for a picture: ${k.text}`)}">${svg("photo", 12)}</button>` : k.picture ? `<span class="bd-check__pic is-on" title="A picture is asked for">${svg("photo", 12)}</span>` : ""}</div>${checkShots(k, heroFile)}${k.evidence ? `<div class="bd-check__ev bd-tech">${richText(k.evidence.text)} <span class="bd-feed__when">${escapeHtml(nameOf(k.evidence.by))} · ${relTime(k.evidence.at, nowMs)}</span></div>` : ""}${notSeenHtml(k, nowMs)}${lookHtml(k, nowMs)}${k.rejected && !k.evidence ? `<div class="bd-check__rej">${escapeHtml(nameOf(k.rejected.by))} rejected the proof: ${richText(k.rejected.reason)} <span class="bd-feed__when">it said: ${escapeHtml(k.rejected.was.slice(0, 160))} · ${escapeHtml(actorKindOf(k.rejected.by) === "ai" ? relTime(k.rejected.at, nowMs) : seenText(`reject:${card.id}:${k.id}:${k.rejected.at}`))}</span></div>` : ""}</div></li>`).join("")}</ul>`
          : `<p class="bd-doc__empty">No acceptance checks yet${editable ? ". Choose Edit, then Add a check for each observable requirement" : ""}.</p>`}
        ${checkHistoryHtml(card)}
        ${folded && (asked || altHtml) ? `<details class="bd-doc__asked"><summary>What was asked</summary>${asked}${altHtml}</details>` : altHtml}
        ${card.notes ? `<h3 class="bd-doc__h">Notes</h3><div class="bd-doc__p">${richText(card.notes)}</div>` : ""}
        ${missing.length && !f.done ? `<p class="bd-doc__empty">Not written yet: ${missing.map((k) => DOC_HEAD[k]).join(", ")}.</p>` : ""}
        ${card.props?.length ? `<div class="bd-props">${card.props.map((p) => `<div class="bd-props__row"><span>${escapeHtml(p.key)}</span><span>${richText(p.value)}</span></div>`).join("")}</div>` : ""}
        <div class="bd-form__actions">
          ${editable ? "" : !actor ? `<span class="bd-empty">Type your name at the top of the page to change things.</span>` : state.lifecycle.status !== "hot" ? `<span class="bd-empty">The board is ${state.lifecycle.status === "cold" ? "closed" : "archived"}; reopen it to change things.</span>` : `<span class="bd-empty">You can look and ask; ask the admin for editor rights to change things.</span>`}
          ${extra.stamp}
        </div>
      </div>`;
  }

  function renderCardDrawer(card: Card) {
    const ctx = computeAll();
    const editable = canEdit();
    const f = ctx.flags.get(card.id)!;
    const kids = childrenOf(card.id);
    const history = state.activity.filter((a) => a.id === card.id || a.to === card.id).reverse().slice(0, 20);
    const fieldName = (f: string) => f.startsWith("section:") ? SECTION_LABELS[f.slice(8) as SectionKey] ?? f : f.startsWith("status:") ? `${SECTION_LABELS[f.slice(7) as SectionKey] ?? f} status` : f === "column" ? "column" : f;
    const changeRows = (card.changes ?? []).slice().reverse().slice(0, 40).map((ch, i) => {
      const isText = ch.field.startsWith("section:") || ch.field === "notes" || ch.field === "title";
      const value = (x?: string) => ch.field === "owner" ? nameOf(x ?? "none") : x ?? "none";
      const what = ch.field === "created" ? `created in ${escapeHtml(ch.to ?? "")}`
        : isText ? `changed ${escapeHtml(fieldName(ch.field))}${ch.from ? `<div class="bd-hist__old">was: ${escapeHtml(ch.from.slice(0, 280))}${ch.from.length > 280 ? "..." : ""}</div>` : ""}`
        // Values stored as "[object Object]" are lost: say only what changed.
        : [ch.from, ch.to].some((x) => x?.includes("[object Object]")) ? `changed ${escapeHtml(fieldName(ch.field))}`
        : `${escapeHtml(fieldName(ch.field))}: ${escapeHtml(value(ch.from))} → ${escapeHtml(value(ch.to))}`;
      // Texts truncated at 200, 2000 or 100000 characters plus "..." cannot be restored.
      const cut = !!ch.from && ch.from.endsWith("...") && [203, 2003, 100_003].includes(ch.from.length);
      const current = ch.field.startsWith("section:") ? card.sections[ch.field.slice(8) as SectionKey]?.text : ch.field === "notes" ? card.notes ?? "" : undefined;
      const restore = editable && current !== undefined && ch.from && ch.from !== current && !cut
        ? `<button type="button" class="bd-btn bd-btn--small bd-hist__restore" data-restore="${(card.changes ?? []).length - 1 - i}">Restore</button>` : "";
      return `<div class="bd-side__item is-hist">${avatarHtml(ch.by, 14)}<span>${what}</span>${restore}<span class="bd-feed__when">${relTime(ch.at, ctx.nowMs)}</span></div>`;
    }).join("");
    const reqs = Object.values(state.requests).filter((r) => r.card === card.id).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
    const ro = editable ? "" : "disabled";
    const storyOpts = [opt("", "No story", card.story), ...Object.values(state.stories).map((s) => opt(s.id, `${s.id} ${s.title}`, card.story))].join("");
    const colOpts = state.columns.map((c) => opt(c.id, c.label, card.column)).join("");
    const prioOpts = ["none", "low", "medium", "high", "urgent"].map((p) => opt(p, PRIORITY_META[p as Priority].label, card.priority ?? "none")).join("");
    const kindOpts = KINDS.map((k) => opt(k, KIND_META[k].label, card.kind ?? "task")).join("");
    const words = SECTION_KEYS.reduce((n, k) => n + wordCount(card.sections[k]?.text), 0);
    const editing = editable && ui.drawerEdit;
    const stamp = `<span class="bd-form__stamp">${avatarHtml(card.createdBy, 14)} created ${relTime(card.createdAt, ctx.nowMs)} · ${avatarHtml(card.updatedBy, 14)} updated ${relTime(card.updatedAt, ctx.nowMs)}${card.reviewedBy ? ` · reviewed by ${escapeHtml(nameOf(card.reviewedBy))}` : ""}${card.aiApproved ? ` · AI approved by ${escapeHtml(nameOf(card.aiApproved.by))}` : ""}</span>`;
    const flagsHtml = [
      card.flag ? `<span class="bd-chip bd-chip--flag">${svg("flag", 11)} flagged</span>` : "",
      f.late ? `<span class="bd-chip bd-chip--due is-late">late</span>` : "",
      f.stale ? `<span class="bd-chip bd-chip--stale">stale ${f.daysInColumn}d</span>` : "",
      f.blocked ? `<span class="bd-chip bd-chip--blocked">blocked</span>` : "",
      card.queued ? `<span class="bd-chip bd-chip--queued">${svg("sparkles", 11)} given to ${escapeHtml(nameOf(card.queued.for ?? "the AI"))}</span>` : "",
      f.done ? (kids.some((k) => k.kind === "bug" && !ctx.flags.get(k.id)?.done && !ctx.flags.get(k.id)?.canceled)
        ? `<span class="bd-chip bd-chip--blocked">done, but a bug under it is still open</span>`
        : `<span class="bd-chip bd-chip--due is-ok">done ${relTime(card.completedAt, ctx.nowMs)}</span>`) : "",
      // A later done column (Live after Approved): when it got there.
      f.done && card.column !== doneColumn() ? `<span class="bd-chip bd-chip--due is-ok">${escapeHtml(colLabel(card.column))} ${relTime(card.movedAt, ctx.nowMs)}</span>` : "",
    ].filter(Boolean).join("");
    const labelChips = Object.keys(state.labels).sort().map((l) => `<button type="button" class="bd-label bd-label--pick ${card.labels?.includes(l) ? "is-on" : ""}" data-label="${escapeHtml(l)}" style="${labelStyle(l)}" ${ro}>${escapeHtml(l)}</button>`).join("");
    const ar = card.aiReview;
    const inHumanReview = f.inReview && !f.done;
    const arLine = ar
      ? `<div class="bd-review__state bd-review__state--${ar.status}">${svg("sparkles", 12)} AI review: <b>${ar.status === "pending" ? (reviewOverdue(card) ? `none after ${waitHours()} h; read it, then approve it or send it back without one` : "waiting for an AI that did not work on it") : ar.status === "passed" ? `passed by ${escapeHtml(nameOf(ar.by ?? "an AI"))}` : `changes requested by ${escapeHtml(nameOf(ar.by ?? "an AI"))}`}</b>${graded(card) ? `<div class="bd-review__grade"><span class="bd-chip bd-chip--conf bd-chip--conf-${ar.confidence}">${ar.confidence} confidence</span> ${passMeans(card)}. <b>${escapeHtml(adviceLong(ar))}</b></div>` : ""}${ar.status === "passed" ? `<div class="bd-review__session">${escapeHtml(sessionLong(ar.session))}</div>` : ""}${ar.summary ? `<div class="bd-review__summary">${escapeHtml(ar.summary)}</div>` : ""}${ar.note ? `<div class="bd-review__note ${ar.summary ? "bd-tech" : ""}">${escapeHtml(ar.note)}</div>` : ""}</div>`
      : state.policy.aiPeerReview && isAiWork(card) && !f.done ? `<div class="bd-review__state">${svg("sparkles", 12)} AI review: not handed in yet</div>` : "";
    const reviewRows = (card.reviews ?? []).slice().reverse().map((r) => `<div class="bd-side__item is-hist">${avatarHtml(r.by, 14)}<span><b>${r.verdict === "approve" ? "approved" : r.verdict === "pass" ? "passed" : "sent back"}</b>${r.kind === "ai" ? ` (${sessionShort(r.session)})` : ""}${r.summary ? `: ${escapeHtml(r.summary)}` : r.note ? `: ${escapeHtml(r.note)}` : ""}${r.summary && r.note ? `<span class="bd-tech bd-review__detail">${escapeHtml(r.note)}</span>` : ""}</span><span class="bd-feed__when">${relTime(r.at, ctx.nowMs)}${r.kind === "human" && r.verdict === "changes" && aiOn(card) ? ` · ${escapeHtml(seenText(`back:${card.id}:${r.at}`))}` : ""}</span></div>`).join("");
    const waitsForAi = peerPending(card) && !reviewOverdue(card);
    const asksOpen = aiQuestions().some((r) => r.card === card.id);
    const reviewActions = inHumanReview && editable ? `${waitsForAi && !asksOpen ? `<div class="bd-review__wait">Waiting for an AI that did not do the work to review it. It can be approved without that review after ${waitHours()} h, or now with a reason.</div>` : asksOpen ? `<div class="bd-review__wait">The AI asked a question on this ticket: answer it before you approve.</div>` : ""}<div class="bd-review__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small bd-drawer__approve" ${waitsForAi ? `disabled title="${escapeHtml(`Waiting for the AI review (or ${waitHours()} h without one)`)}"` : asksOpen ? `disabled title="The AI asked a question on this ticket; answer it first"` : ` title="${escapeHtml(approveWords(doneColumn()).title)}"`}>${escapeHtml(approveWords(doneColumn()).button)}</button>${waitsForAi && !asksOpen ? `<button type="button" class="bd-btn bd-btn--small bd-drawer__override">Approve without AI review…</button>` : ""}<button type="button" class="bd-btn bd-btn--small bd-drawer__sendback">Send back…</button></div>` : "";
    // What only the person can do comes first: their answer goes to whoever asked, as a comment.
    const decisionBlocks = decisionHtml(card, f.done, editable, ctx.nowMs);
    const decisionTop = card.decision && !f.done ? askForm(card, "drawer", ctx.nowMs) : "";
    const dr = f.canceled ? card.dropped : undefined;
    const supLink = (id: string) => state.cards[id] ? `<span class="bd-req__card" data-card-open="${escapeHtml(id)}">${escapeHtml(id)}</span> "${escapeHtml(state.cards[id].title)}"` : escapeHtml(id);
    const replaces = Object.values(state.cards).filter((c) => c.dropped?.supersededBy === card.id && ctx.flags.get(c.id)?.canceled);
    const droppedTop = f.canceled ? `<section class="bd-dropbox" aria-label="Dropped">
        <div class="bd-dropbox__h">Dropped <span class="bd-feed__when">${escapeHtml(nameOf(dr?.by ?? card.movedBy))} · ${relTime(dr?.at ?? card.movedAt, ctx.nowMs)}${dr?.from ? ` · was in ${escapeHtml(colLabel(dr.from))}` : ""}</span></div>
        ${dr?.supersededBy ? `<div class="bd-dropbox__line">Superseded by ${supLink(dr.supersededBy)}</div>` : ""}
        ${dr?.reason ? `<div class="bd-dropbox__line">${richText(dr.reason)}</div>` : ""}
        ${editable ? `<div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--small bd-dropbox__back">Bring it back</button><span class="bd-pop__hint">It returns to ${escapeHtml(colLabel(restoreTarget(card)))}.</span></div>` : ""}
      </section>`
      : replaces.length ? `<div class="bd-dropbox__replaces">Replaces ${replaces.map((c) => supLink(c.id)).join(", ")}</div>` : "";
    // In Review the person's job sits under the recap; the history of reviews stays at the bottom.
    const reviewTop = inHumanReview && (arLine || reviewActions) ? `<div class="bd-review bd-review--top">${arLine}${reviewActions}</div>` : "";
    const reviewHtml = (!inHumanReview && arLine) || reviewRows ? `
      <div class="bd-side__section">Review</div>
      <div class="bd-review">
        ${inHumanReview ? "" : arLine}
        ${reviewRows ? `<div class="bd-side__list">${reviewRows}</div>` : ""}
      </div>` : "";
    // One line while someone works on it; the claim's mechanics live in its tooltip and the ⋯ menu.
    const working = card.claim && !f.done && !card.decision && !card.handedIn && !stageOf(card.column) ? card.claim : null;
    const stDrawer = statusFor(card, ctx.kinds, ctx.nowMs);
    const earlierLine = !f.done && stDrawer.earlier ? `<div class="bd-form__progress bd-form__progress--earlier" title="${escapeHtml(`Written before the latest claim, return, review or hand-in, so it may no longer be true`)}">${avatarHtml(stDrawer.earlier.by, 14, "", true)} <span><b>Earlier progress:</b> ${escapeHtml(stDrawer.earlier.note)}</span> <span class="bd-feed__when">${escapeHtml(nameOf(stDrawer.earlier.by))} · ${relTime(stDrawer.earlier.at, ctx.nowMs)}</span></div>` : "";
    const waitingLine = !f.done && stDrawer.waiting ? (() => {
      const w = stDrawer.waiting;
      const detail = w.kind === "returned" ? `${escapeHtml(nameOf(w.by))} asked for changes ${relTime(w.at, ctx.nowMs)}: ${escapeHtml(w.reason)}` : `${escapeHtml(nameOf(w.from ?? w.to ?? "The holder"))}'s claim ended ${relTime(w.at, ctx.nowMs)}: ${escapeHtml(w.reason)}. The work is kept`;
      return `<div class="bd-form__progress" title="Nobody is working on it. ${w.to ? escapeHtml(`${nameOf(w.to)} claims it again to continue, or a person hands it to someone else.`) : "A person continues it."}">${avatarHtml(w.to ?? w.by, 14, "", true)} <span><b>${escapeHtml(stDrawer.label)}.</b> ${detail}</span></div>`;
    })() : "";
    const progressNowLine = !f.done && (stDrawer.now || working) ? `<div class="bd-form__progress"${working ? ` title="${escapeHtml(`${nameOf(working.by)} claimed it ${relTime(working.at, ctx.nowMs)} (attempt ${working.attempt}). The claim ends ${clock(claimEnds(working))} unless the work is handed in; the claim then ends and the ticket stays where it is, with the work kept. Release it or roll it back from the ⋯ menu.`)}"` : ""}>${avatarHtml(stDrawer.now?.by ?? working!.by, 14, "", true)} <span>${stDrawer.now ? `<b>Now:</b> ${escapeHtml(stDrawer.now.note)}` : `<b>${escapeHtml(stDrawer.label)}</b>`}</span> <span class="bd-feed__when">${stDrawer.now ? `note ${relTime(stDrawer.now.at, ctx.nowMs)}${working ? " · " : ""}` : ""}${working ? `claim ${leftShort(claimEnds(working) - ctx.nowMs)}` : ""}</span></div>` : "";
    const progressLine = waitingLine ? `${waitingLine}${earlierLine}` : `${progressNowLine}${earlierLine}`;
    const protectedDeps = (card.personBlockers ?? (state.actors[card.lastBy?.blockedBy?.by ?? card.createdBy]?.kind === "ai" ? [] : card.blockedBy ?? [])).filter((id) => !card.pmDelegatedBlockers?.includes(id));
    const dependencyControls = editable && myRole() === "admin" && state.projectManager && card.blockedBy?.length ? `<details class="bd-form__notes"><summary>Project Manager dependency permissions</summary><p>Protected dependencies can only be changed by a person.</p>${card.blockedBy.map((id) => `<p>${escapeHtml(state.cards[id]?.title ?? id)}: <button type="button" class="bd-btn bd-btn--small" data-pm-blocker="${escapeHtml(id)}" data-protect="${!protectedDeps.includes(id)}">${protectedDeps.includes(id) ? "Let the Project Manager change this" : "Protect this dependency"}</button></p>`).join("")}</details>` : "";
    const noteLinks = (card.notes?.match(/\bhttps?:\/\/[^\s<>"']+/g) ?? []).map((u) => u.replace(/[.,;:!?)\]]+$/, ""));
    renderKeepingFocus(drawerEl, `
      <div class="bd-side__head"><span class="bd-card__key">${escapeHtml(card.id)}</span>${flagsHtml}<span class="bd-card__spacer"></span>${editable && !editing ? `<button class="bd-btn bd-btn--small bd-doc__edit" type="button">Edit</button>` : ""}<button class="bd-btn bd-btn--small bd-drawer__ask" type="button">Ask AI</button><button class="bd-btn bd-btn--small bd-drawer__more" type="button">⋯</button><button class="bd-side__close" type="button" aria-label="Close">×</button></div>
      ${editing ? "" : readView(card, f, editable, { decisionTop: droppedTop + decisionBlocks + decisionTop, progressLine, reviewTop, stamp }) + dependencyControls}
      ${!editing ? "" : `<form class="bd-form">
        <div class="bd-form__titlerow"><input class="bd-form__title" name="title" value="${escapeHtml(card.title)}" maxlength="300" ${ro}><span class="bd-form__owner" data-people="${escapeHtml(card.id)}" title="Owner, collaborators, active workers and followers">${card.owner ? avatarHtml(card.owner, 22, "", true) : svg("users", 16)}</span></div>
        ${progressLine}
        <div class="bd-form__people"><span>Owner <b>${escapeHtml(nameOf(card.owner ?? "nobody"))}</b></span>${card.collaborators?.length ? `<span>Collaborators: ${escapeHtml(card.collaborators.map(nameOf).join(", "))}</span>` : ""}${card.workers.length ? `<span>Working: ${card.workers.map((w) => avatarHtml(w, 14)).join("")}</span>` : ""}${card.viewers.length ? `<span>Viewers: ${card.viewers.map((w) => avatarHtml(w, 14)).join("")}</span>` : ""}<button type="button" class="bd-btn bd-btn--small" data-people="${escapeHtml(card.id)}">Change</button></div>
        <div class="bd-form__grid">
          <label>Column<select name="column" ${ro}>${colOpts}</select></label>
          <label>Priority<select name="priority" ${ro}>${prioOpts}</select></label>
          <label>Type<select name="kind" ${ro}>${kindOpts}</select></label>
          <label>Due<input name="due" type="date" value="${escapeHtml(card.due ?? "")}" ${ro}></label>
          <label>Estimate (${escapeHtml(UNIT_META[state.estimateUnit]?.long ?? "story points")})<input name="estimate" type="number" min="0" step="0.5" value="${card.estimate ?? ""}" ${ro}></label>
          <label>Story<select name="story" ${ro}>${storyOpts}</select></label>
          <label>Parent<input name="parent" value="${escapeHtml(card.parent ?? "")}" placeholder="card id" ${ro}></label>
          <label>Blocked by<input name="blockedBy" value="${escapeHtml((card.blockedBy ?? []).join(", "))}" placeholder="card ids" ${ro}></label>
          <label class="bd-form__wide">Flag (impediment)<input name="flag" value="${escapeHtml(card.flag ?? "")}" placeholder="Why is this stuck? Empty = not flagged" ${ro}></label>
        </div>
        <div class="bd-form__labels"><span class="bd-side__section">Labels</span><div class="bd-labelpick">${labelChips || `<span class="bd-empty">No labels on this board yet. The AI seeds them, or add one:</span>`}${editable ? `<input class="bd-labelpick__new" placeholder="+ new label" maxlength="40">` : ""}</div></div>
        <div class="bd-form__sections">
          <div class="bd-form__sechead"><span class="bd-side__section">Description</span><span class="bd-words ${words > state.policy.maxDescriptionWords ? "is-over" : ""}">${words}/${state.policy.maxDescriptionWords} words</span></div>
          ${SECTION_KEYS.map((k) => sectionBlock(card, k)).join("")}
          ${checkEditorHtml(card)}
          <label class="bd-form__notes">Notes<textarea name="notes" rows="2" placeholder="Anything else" ${ro}>${escapeHtml(card.notes ?? "")}</textarea></label>
          ${noteLinks.length ? `<div class="bd-form__links">${svg("link", 11)}${noteLinks.map((u) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(u)}">${escapeHtml(u.length > 60 ? `${u.slice(0, 57)}...` : u)}</a>`).join("")}</div>` : ""}
        </div>
        <div class="bd-form__actions">
          <button type="submit" class="bd-btn bd-btn--primary">Save</button><button type="button" class="bd-btn bd-doc__cancel">Cancel</button><button type="button" class="bd-btn bd-btn--danger bd-form__delete">Delete</button>
          ${stamp}
        </div>
      </form>`}
      ${reviewHtml}
      <div class="bd-side__section">Comments${card.comments?.length ? ` <span class="bd-feed__when">${card.comments.length}</span>` : ""}</div>
      <div class="bd-comments">
        ${(card.comments ?? []).map((c) => `<div class="bd-comment ${c.by === actor ? "is-me" : ""}"><div class="bd-comment__head">${avatarHtml(c.by, 14)} <b>${escapeHtml(nameOf(c.by))}</b><span class="bd-feed__when">${relTime(c.at, ctx.nowMs)}${c.kind === "human" && (aiOn(card) || mentionsAi(c.text)) ? ` · ${escapeHtml(seenText(`comment:${card.id}:${c.id}`))}` : ""}</span></div><div class="bd-comment__text">${richText(c.text)}</div></div>`).join("") || `<div class="bd-empty">No comments yet.</div>`}
        ${actor && myRole() !== "blocked" && state.lifecycle.status === "hot" ? `<textarea class="bd-comment__new" rows="2" maxlength="4000" placeholder="Comment for the humans and AIs on this ticket. @name mentions someone; Ctrl+Enter sends" aria-label="New comment"></textarea><div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--small bd-comment__send">Comment</button></div>` : ""}
      </div>
      ${reqs.length ? `<div class="bd-side__section">Requests</div><div class="bd-side__list">${reqs.map((r) => `<div class="bd-side__item is-hist">${avatarHtml(r.by, 14)}<span>${r.to === "human" ? "<b>asks you:</b> " : ""}${richText(r.text)}${r.status === "done" ? ` <em>· ${r.to === "human" ? "answered" : "done"}${r.note ? `: ${richText(r.note)}` : ""}</em>` : ""}</span>${r.to === "human" && r.status === "open" && canEdit() ? `<button type="button" class="bd-btn bd-btn--small bd-btn--primary" data-answer="${escapeHtml(r.id)}">Answer</button>` : ""}<span class="bd-feed__when">${relTime(r.at, ctx.nowMs)}</span></div>`).join("")}</div>` : ""}
      ${!card.parent ? `<div class="bd-side__section">Subtasks${kids.length ? ` <span class="bd-feed__when">${kids.filter((k) => ctx.flags.get(k.id)?.done).length} of ${kids.length} done</span>` : ""}</div>
      <div class="bd-side__list">${kids.map((k) => `<div class="bd-side__item" data-card-open="${escapeHtml(k.id)}"><span class="bd-card__key">${escapeHtml(k.id)}</span><span>${escapeHtml(k.title)}</span><span class="bd-chip ${ctx.flags.get(k.id)?.done ? "bd-chip--ok" : ""}">${escapeHtml(colLabel(k.column))}</span>${avatarHtml(k.owner, 14)}</div>`).join("")}
        ${editable ? `<input class="bd-drawer__subadd" placeholder="+ Add a subtask, Enter" maxlength="300" aria-label="Add a subtask">` : kids.length ? "" : `<div class="bd-empty">No subtasks.</div>`}</div>` : ""}
      ${changeRows || history.length ? `<details class="bd-hist"><summary class="bd-side__section">History</summary><div class="bd-side__list">${changeRows || history.map((a) => `<div class="bd-side__item is-hist">${avatarHtml(a.actor, 14)}<span>${describe(a, false)}</span><span class="bd-feed__when">${relTime(a.ts, ctx.nowMs)}</span></div>`).join("")}</div></details>` : ""}`);
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-answer]").forEach((b) => b.addEventListener("click", () => answerRequest(b.dataset.answer!, b)));

    drawerEl.querySelector(".bd-side__close")?.addEventListener("click", (e) => { void leaveDrawer(e.currentTarget as HTMLElement).then((ok) => { if (ok) closeDrawer(); }); });
    drawerEl.querySelector(".bd-drawer__ask")?.addEventListener("click", (e) => askAi(card.id, e.currentTarget as HTMLElement));
    drawerEl.querySelector(".bd-drawer__more")?.addEventListener("click", (e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); showCardMenu(card, r.left, r.bottom + 4); });
    drawerEl.querySelectorAll<HTMLElement>("[data-people]").forEach((el) => el.addEventListener("click", () => openPeople(card.id, el)));
    drawerEl.querySelectorAll<HTMLElement>("[data-card-open]").forEach((el) => el.addEventListener("click", () => openDrawer("card", el.dataset.cardOpen!)));
    // Read view to form and back: Edit, a property chip (focuses its field), Cancel (asks before dropping typed text).
    const toForm = (field?: string) => { ui.checkDraft = (card.checks ?? []).map((k) => ({ key: k.id, id: k.id, text: k.text, picture: !!k.picture, revision: k.revision ?? 1, proven: !!k.evidence })); ui.drawerEdit = true; renderDrawer(); (drawerEl.querySelector<HTMLElement>(field ? `.bd-form [name="${field}"]` : ".bd-form__title") ?? drawerEl.querySelector<HTMLElement>(".bd-form__title"))?.focus(); };
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-pm-blocker]").forEach((button) => button.addEventListener("click", async () => {
      const protect = button.dataset.protect === "true";
      if (!protect && !(await askConfirm(button, "Let the Project Manager correct this dependency without asking you?", "Allow changes"))) return;
      await send([{ op: "pm_protect", id: card.id, blocker: button.dataset.pmBlocker!, protect }]);
    }));
    drawerEl.querySelector(".bd-doc__edit")?.addEventListener("click", () => toForm());
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-edit]").forEach((b) => b.addEventListener("click", () => toForm(b.dataset.edit)));
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-check]").forEach((b) => b.addEventListener("click", () => proofPop(card, b.dataset.check!, b)));
    drawerEl.querySelector<HTMLButtonElement>("[data-check-history]")?.addEventListener("click", () => { if (ui.earlierChecks.has(card.id)) ui.earlierChecks.delete(card.id); else ui.earlierChecks.add(card.id); renderDrawer(); });
    const redrawChecks = () => { const saved = captureFields(drawerEl); renderDrawer(); restoreFields(drawerEl, saved); };
    drawerEl.querySelectorAll<HTMLElement>(".bd-checkedit__row").forEach((row) => {
      const draft = () => ui.checkDraft?.find((r) => r.key === row.dataset.row);
      fresh(row.querySelector<HTMLTextAreaElement>(".bd-checkedit__text"))?.addEventListener("input", (e) => { const r = draft(); if (r) r.text = (e.target as HTMLTextAreaElement).value; });
      fresh(row.querySelector<HTMLInputElement>(".bd-checkedit__picture"))?.addEventListener("change", (e) => { const r = draft(); if (r) r.picture = (e.target as HTMLInputElement).checked; });
      fresh(row.querySelector<HTMLButtonElement>(".bd-checkedit__remove"))?.addEventListener("click", () => { ui.checkDraft = (ui.checkDraft ?? []).filter((r) => r.key !== row.dataset.row); redrawChecks(); });
    });
    drawerEl.querySelector<HTMLButtonElement>(".bd-checkedit__add")?.addEventListener("click", () => {
      if (!ui.checkDraft || ui.checkDraft.length >= 8) return;
      const key = `new-${++ui.checkRowSeq}`;
      ui.checkDraft.push({ key, text: "", picture: false, revision: 1, proven: false });
      redrawChecks();
      drawerEl.querySelector<HTMLTextAreaElement>(`.bd-checkedit__row[data-row="${key}"] .bd-checkedit__text`)?.focus();
    });
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-pic]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.pic!;
      void send([{ op: "upsert", card: { id: card.id, checks: (card.checks ?? []).map((k) => ({ id: k.id, text: k.text, picture: k.id === id ? !k.picture : !!k.picture })) } }]);
    }));
    hydrateShots(drawerEl);
    applyRefs(drawerEl, card, () => ui.drawer?.kind === "card" && ui.drawer.id === card.id);
    drawerEl.classList.toggle("show-tech", ui.showTech);
    drawerEl.querySelector("[data-tech]")?.addEventListener("click", () => { ui.showTech = !ui.showTech; renderDrawer(); });
    drawerEl.querySelector(".bd-doc__cancel")?.addEventListener("click", (e) => { void leaveDrawer(e.currentTarget as HTMLElement).then((ok) => { if (!ok) return; ui.drawerEdit = false; renderDrawer(); drawerEl.querySelector<HTMLElement>(".bd-doc__title")?.focus(); }); });
    drawerEl.querySelectorAll<HTMLButtonElement>(".bd-label--pick").forEach((b) => b.addEventListener("click", async () => {
      const name = b.dataset.label!;
      const next = card.labels?.includes(name) ? (card.labels ?? []).filter((l) => l !== name) : [...(card.labels ?? []), name];
      await send([{ op: "upsert", card: { id: card.id, labels: next } }]);
    }));
    drawerEl.querySelector<HTMLButtonElement>(".bd-drawer__approve")?.addEventListener("click", async (e) => {
      const target = doneColumn();
      if (!target) { showToast("This board has no done column", true); return; }
      const stop = settleStop(card.id);
      if (stop) { showToast(stop, true); return; }
      if (!(await confirmOpenSubtasks(card.id, e.currentTarget as HTMLElement))) return;
      const r = await send([{ op: "move", id: card.id, column: target }]);
      if (r.ok) showToast(`${card.id} ${approveWords(target).done}`);
    });
    drawerEl.querySelector<HTMLButtonElement>(".bd-drawer__sendback")?.addEventListener("click", (e) => sendBack(card.id, e.currentTarget as HTMLElement));
    drawerEl.querySelector<HTMLButtonElement>(".bd-drawer__override")?.addEventListener("click", (e) => approveWithoutReview(card.id, e.currentTarget as HTMLElement));
    drawerEl.querySelector<HTMLButtonElement>("[data-earlier-decisions]")?.addEventListener("click", () => {
      if (ui.earlierDecisions.has(card.id)) ui.earlierDecisions.delete(card.id); else ui.earlierDecisions.add(card.id);
      renderDrawer();
    });
    const recordBox = drawerEl.querySelector<HTMLDetailsElement>(".bd-record");
    if (recordBox) {
      recordBox.addEventListener("toggle", () => { if (recordBox.open) ui.recordOpen.add(card.id); else ui.recordOpen.delete(card.id); });
      const scopeNow = (): string[] => {
        const part = recordBox.querySelector<HTMLSelectElement>(".bd-record__part")?.value ?? "*";
        return [...new Set([part === "*" ? card.id : `${card.id}:${part}`, ...(recordBox.querySelector<HTMLInputElement>(".bd-record__scope")?.value ?? "").split(/[\s,]+/).filter(Boolean)])];
      };
      const replacedNow = () => [...recordBox.querySelectorAll<HTMLInputElement>(".bd-record__rep:checked")].map((i) => i.value);
      // Parts of a replaced record that the new scope leaves out: each needs a stated reason.
      const leftOut = (): string[] => {
        const scope = scopeNow();
        const whole = new Set(scope.map((s) => splitScope(mState(), s)).filter((s) => s.part === "*").map((s) => s.card));
        const out = new Set<string>();
        for (const id of replacedNow()) for (const e of mState().decisions?.[id]?.scope ?? []) if (!scope.includes(e) && !whole.has(splitScope(mState(), e).card)) out.add(e);
        return [...out];
      };
      const drops = recordBox.querySelector<HTMLElement>(".bd-record__drops")!;
      const refreshDrops = () => {
        const kept = new Map([...drops.querySelectorAll<HTMLInputElement>("input[data-part]")].map((i) => [i.dataset.part!, i.value]));
        const miss = leftOut();
        drops.hidden = !miss.length;
        drops.innerHTML = miss.map((e) => `<label class="bd-align__row"><span class="bd-align__part">No longer covers <b>${escapeHtml(e)}</b></span><input class="bd-align__why" data-part="${escapeHtml(e)}" maxlength="300" placeholder="Why it is left out" aria-label="${escapeHtml(`Why ${e} is left out`)}" value="${escapeHtml(kept.get(e) ?? "")}"></label>`).join("");
      };
      recordBox.addEventListener("input", (e) => { if ((e.target as HTMLElement).matches(".bd-record__scope, .bd-record__part, .bd-record__rep")) refreshDrops(); });
      recordBox.addEventListener("change", (e) => { if ((e.target as HTMLElement).matches(".bd-record__rep")) refreshDrops(); });
      recordBox.querySelector<HTMLButtonElement>(".bd-record__go")?.addEventListener("click", async () => {
        const area = recordBox.querySelector<HTMLTextAreaElement>(".bd-record__text")!;
        const text = area.value.trim();
        if (!text) { showToast("Write what was decided", true); area.focus(); return; }
        const gone = [...drops.querySelectorAll<HTMLInputElement>("input[data-part]")].map((i) => ({ part: i.dataset.part!, why: i.value.trim() }));
        const blank = gone.find((g) => !g.why);
        if (blank) { showToast(`Say why ${blank.part} is no longer covered`, true); drops.querySelector<HTMLInputElement>(`input[data-part="${CSS.escape(blank.part)}"]`)?.focus(); return; }
        const replaces = replacedNow();
        const r = await send([{ op: "decide", id: card.id, text, scope: scopeNow(), ...(replaces.length ? { replaces } : {}), ...(gone.length ? { drop: gone } : {}), ...(recordBox.querySelector<HTMLInputElement>(".bd-record__info")?.checked ? { info: true } : {}) }]);
        if (r.ok) { ui.recordOpen.delete(card.id); area.value = ""; recordBox.open = false; renderDrawer(); showToast("Decision recorded"); }
      });
      refreshDrops();
    }
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-align-updated]").forEach((b) => b.addEventListener("click", async () => {
      const r = await send([{ op: "reconcile", id: card.id, decision: b.dataset.d!, parts: [{ part: b.dataset.part! }] }]);
      if (r.ok) showToast("Marked as updated");
    }));
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-align-same]").forEach((b) => b.addEventListener("click", async () => {
      const why = b.closest(".bd-align__row")?.querySelector<HTMLInputElement>(".bd-align__why");
      const reason = why?.value.trim();
      if (!reason) { showToast("Say why this part stays as it is", true); why?.focus(); return; }
      const r = await send([{ op: "reconcile", id: card.id, decision: b.dataset.d!, parts: [{ part: b.dataset.part!, unchanged: reason }] }]);
      if (r.ok) showToast("Kept as it is");
    }));
    drawerEl.querySelector(".bd-dropbox__back")?.addEventListener("click", () => { void bringBack(card.id); });
    drawerEl.querySelectorAll<HTMLButtonElement>("[data-restore]").forEach((btn) => btn.addEventListener("click", async () => {
      const ch = card.changes?.[Number(btn.dataset.restore)];
      if (!ch?.from) return;
      if (ch.field === "notes") {
        if (!(await askConfirm(btn, "Put the earlier notes back?", "Restore"))) return;
        const r = await send([{ op: "upsert", card: { id: card.id, notes: ch.from } }]);
        if (r.ok) showToast("Notes restored");
        return;
      }
      if (!ch.field.startsWith("section:")) return;
      const key = ch.field.slice(8) as SectionKey;
      if (!(await askConfirm(btn, `Put the earlier ${SECTION_LABELS[key]} text back?`, "Restore"))) return;
      const r = await send([{ op: "section", id: card.id, key, text: ch.from }]);
      if (r.ok) showToast(`${SECTION_LABELS[key]} restored`);
    }));
    const commentBox = drawerEl.querySelector<HTMLTextAreaElement>(".bd-comment__new");
    const postComment = async () => {
      const commentBox = drawerEl.querySelector<HTMLTextAreaElement>(".bd-comment__new");
      const text = commentBox?.value.trim();
      if (!commentBox || !text) { commentBox?.focus(); return; }
      commentBox.value = "";
      const r = await send([{ op: "comment", id: card.id, text }], { silent: true });
      if (!r.ok) { showToast(r.message ?? "Could not post the comment", true); const again = drawerEl.querySelector<HTMLTextAreaElement>(".bd-comment__new"); if (again) again.value = text; }
    };
    drawerEl.querySelector(".bd-comment__send")?.addEventListener("click", () => { void postComment(); });
    fresh(commentBox)?.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void postComment(); } });
    const subAdd = fresh(drawerEl.querySelector<HTMLInputElement>(".bd-drawer__subadd"));
    subAdd?.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const title = subAdd.value.trim();
      if (!title) return;
      subAdd.value = "";
      const story = state.cards[card.id]?.story;
      const res = await send([{ op: "upsert", card: { title, parent: card.id, ...(story ? { story } : {}) } }], { silent: true });
      if (!res.ok) { showToast(res.message ?? "Could not add the subtask", true); return; }
      ui.expanded.add(card.id);
      showToast(`Added ${res.notes?.find((n) => n.startsWith("created "))?.slice(8) ?? "a subtask"}`);
      drawerEl.querySelector<HTMLInputElement>(".bd-drawer__subadd")?.focus();
    });
    const newLabel = fresh(drawerEl.querySelector<HTMLInputElement>(".bd-labelpick__new"));
    newLabel?.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const name = newLabel.value.trim();
      if (!name) return;
      const labels = state.cards[card.id]?.labels ?? [];
      await send([{ op: "label_add", name }, { op: "upsert", card: { id: card.id, labels: labels.includes(name) ? labels : [...labels, name] } }]);
    });
    const cardId = card.id;
    fresh(drawerEl.querySelector<HTMLFormElement>(".bd-form"))?.addEventListener("submit", (e) => { e.preventDefault(); void saveCard(cardId, e.currentTarget as HTMLFormElement); });
    drawerEl.querySelector(".bd-form__delete")?.addEventListener("click", async () => {
      const del = drawerEl.querySelector<HTMLElement>(".bd-form__delete");
      if (!(await askConfirm(del, `Delete ${card.id} "${card.title}"?`, "Delete", true))) return;
      const res = await send([{ op: "remove", id: card.id }]);
      if (res.ok) { closeDrawer(); showToast(`Deleted ${card.id}`); }
    });
  }

  // Reads the ticket as it is now and sends the version it was opened at, so a change saved by someone else in between is not overwritten silently.
  async function saveCard(id: string, form: HTMLFormElement) {
      const card = state.cards[id];
      if (!card || !canEdit()) return;
      const fd = new FormData(form);
      const str = (k: string) => String(fd.get(k) ?? "").trim();
      const list = (k: string) => str(k).split(",").map((s) => s.trim()).filter(Boolean);
      const patch: Record<string, unknown> = { id: card.id };
      const title = str("title"); if (title && title !== card.title) patch.title = title;
      const priority = str("priority") as Priority; if (priority !== (card.priority ?? "none")) patch.priority = priority;
      const kind = str("kind"); if (kind !== (card.kind ?? "task")) patch.kind = kind;
      const due = str("due"); if (due !== (card.due ?? "")) patch.due = due || null;
      const est = str("estimate"); const estN = est === "" ? null : Number(est); if ((estN ?? null) !== (card.estimate ?? null)) patch.estimate = estN;
      const story = str("story"); if (story !== (card.story ?? "")) patch.story = story || null;
      const parent = str("parent"); if (parent !== (card.parent ?? "")) patch.parent = parent || null;
      const flag = str("flag"); if (flag !== (card.flag ?? "")) patch.flag = flag || null;
      const blockedBy = list("blockedBy"); if (blockedBy.join("|") !== (card.blockedBy ?? []).join("|")) patch.blockedBy = blockedBy;
      const notes = str("notes"); if (notes !== (card.notes ?? "")) patch.notes = notes || null;
      const sections: Record<string, string> = {};
      for (const k of SECTION_KEYS) { const t = str(`sec_${k}`); if (t !== card.sections[k].text) sections[k] = t; }
      if (Object.keys(sections).length) patch.sections = sections;
      const checks = (ui.checkDraft ?? []).map((row) => ({ ...(row.id ? { id: row.id } : {}), text: row.text.trim(), picture: row.picture }));
      if (checks.some((k) => !k.text)) { showToast("Write a requirement for each check, or remove its empty row", true); return; }
      const currentChecks = (card.checks ?? []).map((k) => ({ id: k.id, text: k.text, picture: !!k.picture }));
      if (JSON.stringify(checks) !== JSON.stringify(currentChecks)) patch.checks = checks;
      // A field you are about to overwrite was changed by someone else since you opened the ticket: say so before saving.
      const base = ui.drawerBase?.id === card.id ? ui.drawerBase : null;
      let overwrite = false;
      if (base) {
        const clash = Object.keys(patch).filter((k) => {
          if (k === "id") return false;
          if (k === "sections") return Object.keys(sections).some((sk) => base.sections[sk as SectionKey]?.text !== card.sections[sk as SectionKey]?.text);
          return JSON.stringify((base as unknown as Record<string, unknown>)[k] ?? null) !== JSON.stringify((card as unknown as Record<string, unknown>)[k] ?? null);
        });
        if (clash.length) {
          if (!(await askConfirm(form.querySelector<HTMLElement>(".bd-form__actions .bd-btn--primary"), `${nameOf(card.updatedBy)} changed ${clash.map((k) => (k === "sections" ? "the description" : k)).join(", ")} on ${card.id} after you opened it. Save your version over theirs?`, "Save mine"))) return;
          overwrite = true;
        }
      }
      const column = str("column");
      const build = (withBase: boolean): Op[] => {
        const ops: Op[] = [];
        if (Object.keys(patch).length > 1) ops.push({ op: "upsert", card: { ...patch, ...(withBase && base && !overwrite ? { baseV: base.v } : {}) } as { id: string } });
        if (column && column !== card.column) ops.push({ op: "move", id: card.id, column });
        return ops;
      };
      if (!build(false).length) { showToast("Nothing changed"); return; }
      const saveBtn = form.querySelector<HTMLElement>(".bd-form__actions .bd-btn--primary");
      let res = await send(build(true), { silent: true });
      const race = !res.ok ? /Changed since you read it: (.+?) on \S+ \(by (.+?)\)/.exec(res.message ?? "") : null;
      if (race) {
        if (!(await askConfirm(saveBtn, `${race[2]} saved ${race[1]} on ${card.id} while you were editing. Save your version over theirs?`, "Save mine"))) return;
        res = await send(build(false), { silent: true });
      }
      if (!res.ok) { showToast(res.message ?? `Refused: ${res.error}`, true); return; }
      for (const n of res.notes ?? []) showToast(n);
      showToast(`Saved ${card.id}`);
      if (state.cards[card.id]) ui.drawerBase = structuredClone(state.cards[card.id]);
      if (ui.drawer?.id === card.id) { ui.drawerEdit = false; renderDrawer(); drawerEl.querySelector<HTMLElement>(".bd-doc__title")?.focus(); }
  }

  function renderStoryDrawer(story: Story) {
    const ctx = computeAll();
    const linked = Object.values(state.cards).filter((c) => c.story === story.id).sort(sortCards);
    const done = linked.filter((c) => ctx.flags.get(c.id)?.done).length;
    const ro = canEdit() ? "" : "disabled";
    renderKeepingFocus(drawerEl, `
      <div class="bd-side__head"><span class="bd-card__key">${escapeHtml(story.id)}</span><span class="bd-story__pct">${done} of ${linked.length} done</span><span class="bd-card__spacer"></span><button class="bd-side__close" type="button" aria-label="Close">×</button></div>
      <form class="bd-form">
        <input class="bd-form__title" name="title" value="${escapeHtml(story.title)}" maxlength="300" ${ro}>
        <div class="bd-form__grid">
          <label>Owner<input name="owner" value="${escapeHtml(story.owner ?? "")}" placeholder="actor id" ${ro}></label>
          <label>Target<input name="targetDate" type="date" value="${escapeHtml(story.targetDate ?? "")}" ${ro}></label>
          <label class="bd-form__wide">Goal<input name="goal" value="${escapeHtml(story.goal ?? "")}" placeholder="One measurable outcome" ${ro}></label>
          <label class="bd-form__wide">Story<textarea name="body" rows="10" placeholder="As a ..., I want ..., so that ...&#10;&#10;Context, scope, acceptance criteria. Either the AI or you can write here." ${ro}>${escapeHtml(story.body ?? "")}</textarea></label>
        </div>
        <div class="bd-form__actions">
          ${canEdit() ? `<button type="submit" class="bd-btn bd-btn--primary">Save</button><button type="button" class="bd-btn bd-btn--danger bd-form__delete">Delete</button>` : ""}
          <span class="bd-form__stamp">${avatarHtml(story.createdBy, 14)} created · ${avatarHtml(story.updatedBy, 14)} updated ${relTime(story.updatedAt, ctx.nowMs)}</span>
        </div>
      </form>
      <div class="bd-side__section">Tickets</div>
      <div class="bd-side__list">${linked.map((k) => `<div class="bd-side__item" data-card-open="${escapeHtml(k.id)}"><span class="bd-card__key">${escapeHtml(k.id)}</span><span>${escapeHtml(k.title)}</span><span class="bd-chip ${ctx.flags.get(k.id)?.done ? "bd-chip--ok" : ""}">${escapeHtml(colLabel(k.column))}</span></div>`).join("") || `<div class="bd-empty">No tickets link here yet. Set "Story" on a ticket, or drop it into this swimlane.</div>`}</div>`);
    drawerEl.querySelector(".bd-side__close")?.addEventListener("click", (e) => { void leaveDrawer(e.currentTarget as HTMLElement).then((ok) => { if (ok) closeDrawer(); }); });
    drawerEl.querySelectorAll<HTMLElement>("[data-card-open]").forEach((el) => el.addEventListener("click", () => openDrawer("card", el.dataset.cardOpen!)));
    const storyId = story.id;
    fresh(drawerEl.querySelector<HTMLFormElement>(".bd-form"))?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget as HTMLFormElement;
      const cur = state.stories[storyId];
      if (!cur || !canEdit()) return;
      const fd = new FormData(form);
      const str = (k: string) => String(fd.get(k) ?? "").trim();
      const patch: Record<string, unknown> = { id: cur.id };
      const title = str("title"); if (title && title !== cur.title) patch.title = title;
      for (const k of ["owner", "targetDate", "goal", "body"] as const) { const v = k === "owner" ? actorNamed(state.actors, str(k)) : str(k); if (v !== (cur[k] ?? "")) patch[k] = v || null; }
      if (Object.keys(patch).length === 1) { showToast("Nothing changed"); return; }
      const saveBtn = form.querySelector<HTMLElement>(".bd-form__actions .bd-btn--primary");
      const base = ui.storyBase?.id === cur.id ? ui.storyBase : null;
      const names: Record<string, string> = { title: "title", owner: "owner", targetDate: "target date", goal: "goal", body: "story text" };
      const clash = base ? Object.keys(patch).filter((k) => k !== "id" && JSON.stringify((base as unknown as Record<string, unknown>)[k] ?? null) !== JSON.stringify((cur as unknown as Record<string, unknown>)[k] ?? null)) : [];
      if (clash.length && !(await askConfirm(saveBtn, `${nameOf(cur.updatedBy)} changed the ${clash.map((k) => names[k] ?? k).join(", ")} of ${cur.id} after you opened it. Save your version over theirs?`, "Save mine"))) return;
      let res = await send([{ op: "upsert_story", story: { ...patch, ...(base && !clash.length ? { baseV: base.v } : {}) } as { id: string } }], { silent: true });
      const race = !res.ok ? /Changed since you read it: story \S+ \(by (.+?)\)/.exec(res.message ?? "") : null;
      if (race) {
        if (!(await askConfirm(saveBtn, `${race[1]} saved ${cur.id} while you were editing. Save your version over theirs?`, "Save mine"))) return;
        res = await send([{ op: "upsert_story", story: patch as { id: string } }], { silent: true });
      }
      if (!res.ok) { showToast(res.message ?? `Refused: ${res.error}`, true); return; }
      showToast(`Saved ${cur.id}`);
      if (state.stories[cur.id]) ui.storyBase = structuredClone(state.stories[cur.id]);
    });
    drawerEl.querySelector(".bd-form__delete")?.addEventListener("click", async () => {
      if (!(await askConfirm(drawerEl.querySelector<HTMLElement>(".bd-form__delete"), `Delete story ${story.id}? Its tickets stay, just unlinked.`, "Delete", true))) return;
      const res = await send([{ op: "remove_story", id: story.id }]);
      if (res.ok) closeDrawer();
    });
  }

  // -- Popovers: people, priority, ask, download, board ----------------------------

  function openPeople(cardId: string, anchor: HTMLElement) {
    const card = state.cards[cardId];
    if (!card) return;
    const people = knownActors();
    const row = (id: string) => `
      <div class="bd-people__row">
        ${avatarHtml(id, 18)}<span class="bd-people__name">${escapeHtml(nameOf(id))}</span>
        <label title="Responsible for the outcome"><input type="radio" name="owner" value="${escapeHtml(id)}" ${card.owner === id ? "checked" : ""} ${canEdit() ? "" : "disabled"}> owner</label>
        <label title="Collaborator: may help, but has not started work"><input type="checkbox" name="collaborator" value="${escapeHtml(id)}" ${card.collaborators?.includes(id) ? "checked" : ""} ${canEdit() ? "" : "disabled"}> can help</label>
        <label title="Following"><input type="checkbox" name="viewer" value="${escapeHtml(id)}" ${card.viewers.includes(id) ? "checked" : ""} ${canEdit() ? "" : "disabled"}> viewer</label>
      </div>`;
    pop.open(anchor, `
      <div class="bd-pop__title">${svg("users", 14)} People on ${escapeHtml(card.id)}</div>
      <p class="bd-people__status">Currently working: ${card.workers.length ? escapeHtml(card.workers.map(nameOf).join(", ")) : "nobody"}. Agents claim when they start.</p>
      <div class="bd-people">${people.map(row).join("")}</div>
      <label class="bd-people__row bd-people__row--none"><input type="radio" name="owner" value="" ${!card.owner ? "checked" : ""} ${canEdit() ? "" : "disabled"}> no owner</label>
      ${canEdit() ? `<div class="bd-people__add"><input placeholder="Add a person or AI by id, Enter" maxlength="80"></div><div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-people__apply">Apply</button><span class="bd-pop__hint">One owner is responsible. Collaborators may help; permission starts nobody.</span></div>` : ""}`,
      (p, close) => {
        const add = p.querySelector<HTMLInputElement>(".bd-people__add input");
        add?.addEventListener("keydown", (e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const id = actorNamed(state.actors, add.value.trim());
          if (!id) return;
          p.querySelector(".bd-people")!.insertAdjacentHTML("beforeend", row(id));
          add.value = "";
        });
        p.querySelector(".bd-people__apply")?.addEventListener("click", async () => {
          const owner = (p.querySelector<HTMLInputElement>('input[name="owner"]:checked')?.value ?? "") || null;
          const collaborators = [...p.querySelectorAll<HTMLInputElement>('input[name="collaborator"]:checked')].map((i) => i.value);
          const viewers = [...p.querySelectorAll<HTMLInputElement>('input[name="viewer"]:checked')].map((i) => i.value);
          const patch: Record<string, unknown> = { id: card.id, baseV: card.v };
          if (owner !== (card.owner ?? null)) patch.owner = owner;
          if (JSON.stringify([...collaborators].sort()) !== JSON.stringify([...(card.collaborators ?? [])].sort())) patch.collaborators = collaborators;
          if (JSON.stringify([...viewers].sort()) !== JSON.stringify([...card.viewers].sort())) patch.viewers = viewers;
          close();
          if (Object.keys(patch).length > 2) await send([{ op: "upsert", card: patch as { id: string } }]);
        });
      }, "bd-pop--people");
  }

  function openPriority(cardId: string, anchor: HTMLElement) {
    const card = state.cards[cardId];
    if (!card) return;
    if (!canEdit()) { refuseReadOnly("change the priority"); return; }
    pop.open(anchor, `<div class="bd-priopick">${PRIORITIES.map((p) => `<button type="button" class="bd-priopick__btn ${(card.priority ?? "none") === p ? "is-active" : ""}" data-p="${p}" title="${PRIORITY_META[p].label}">${priorityIcon(p, 18)}<span>${PRIORITY_META[p].label}</span></button>`).join("")}</div>`,
      (p, close) => {
        p.querySelectorAll<HTMLButtonElement>(".bd-priopick__btn").forEach((b) => b.addEventListener("click", async () => {
          ui.focusCardAfterRender = card.id;
          close();
          await send([{ op: "upsert", card: { id: card.id, priority: b.dataset.p } }]);
        }));
      }, "bd-pop--prio");
  }

  // The owner slot of a ticket nobody owns: who does it. Every hand-off to the AI can be undone.
  function openAssign(cardId: string, anchor: HTMLElement) {
    const card = state.cards[cardId];
    if (!card) return;
    if (!canEdit()) { refuseReadOnly("hand out tickets"); return; }
    const r = anchor.getBoundingClientRect();
    const closed = kinds().get(card.column) === "done" || !!stageOf(card.column) || !!card.handedIn || !!card.hiddenFromAi;
    const why = closed ? (card.hiddenFromAi ? "hidden from the AI" : "already handed in") : undefined;
    const ais = knownActors().filter((id) => actorKindOf(id) === "ai");
    const items: MenuItem[] = card.queued
      ? [{ label: "Take it back from the AI", onClick: () => { void aiDoNow(card.id); } }]
      : [
        { label: "Give to the AI now", hint: why ?? "A", disabled: closed, onClick: () => { void aiDoNow(card.id); } },
        { label: "Add to the AI's queue", hint: why, disabled: closed, onClick: () => { void aiDoNow(card.id, undefined, false); } },
        ...(ais.length > 1 ? [{ label: "Give to…", disabled: closed, submenu: () => ais.map((ai) => ({ label: nameOf(ai), icon: avatarHtml(ai, 14), onClick: () => { void aiDoNow(card.id, ai); } })) }] : []),
      ];
    items.push({ separator: true, label: "" });
    if (actor) items.push({ label: "Take it myself", onClick: () => { void send([{ op: "upsert", card: { id: card.id, owner: actor } }]); } });
    items.push({ label: "Assign to someone…", onClick: () => openPeople(card.id, anchor) });
    menu.show(r.left, r.bottom + 4, items);
  }

  // Gives a ticket to the AI (first in its queue, or at the end), or takes it back.
  async function aiDoNow(id: string, forAgent?: string, now = true) {
    const card = state.cards[id];
    if (!card) return;
    if (card.queued) {
      const r = await send([{ op: "unpick", id }], { silent: true });
      if (r.ok) showToast(`${id} is no longer given to the AI`); else showToast(r.message ?? "Refused", true);
      return;
    }
    const r = await send([{ op: "pick", id, now, ...(forAgent ? { for: forAgent } : {}) }], { silent: true });
    if (!r.ok) { showToast(r.message ?? "Refused", true); return; }
    showToast(`${id} given to ${forAgent ?? "the AI"}${now ? "" : ", after what it already has"}`, false, { label: "Undo", run: () => { void send([{ op: "unpick", id }], { silent: true }); } });
    const app = getAppInstance();
    if (now && app && !isStandaloneMode()) {
      app.sendMessage({ role: "user", content: [{ type: "text", text: `[Board "${state.title}"] Please start ${id} now: ${card.title}. It is first in the board's AI queue.` }] }).catch(() => undefined);
    }
  }

  function addSubtask(parentId: string, anchor: HTMLElement) {
    const parent = state.cards[parentId];
    if (!parent || !canEdit()) return;
    pop.open(anchor, `
      <div class="bd-pop__title">New subtask of <b>${escapeHtml(parent.id)}</b></div>
      <input class="bd-subadd__input" placeholder="Subtask title, Enter to add" maxlength="300" aria-label="Subtask title">
      <div class="bd-pop__actions"><span class="bd-pop__hint">Enter adds it and stays open for the next one. Esc closes.</span></div>`,
      (p) => {
        const input = p.querySelector<HTMLInputElement>(".bd-subadd__input")!;
        input.focus();
        input.addEventListener("keydown", async (e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const title = input.value.trim();
          if (!title) return;
          input.value = "";
          const res = await send([{ op: "upsert", card: { title, parent: parentId, ...(parent.story ? { story: parent.story } : {}) } }], { silent: true });
          if (!res.ok) { showToast(res.message ?? "Could not add the subtask", true); input.value = title; input.focus(); return; }
          ui.expanded.add(parentId);
          renderBoardView();
          const made = res.notes?.find((n) => n.startsWith("created "))?.slice(8);
          showToast(`Added ${made ?? "a subtask"} under ${parentId}`);
          input.focus();
        });
      }, "bd-pop--subadd");
  }

  // A proof in the read view: reject an agent's proof with a reason, or prove a check yourself.
  function proofPop(card: Card, checkId: string, anchor: HTMLElement) {
    const k = card.checks?.find((c) => c.id === checkId);
    if (!k) return;
    const proven = !!k.evidence;
    const backToWork = proven && !!stageOf(card.column) && actorKindOf(k.evidence!.by) === "ai";
    pop.open(anchor, `
      <div class="bd-pop__title">${proven ? `Reject the proof for <b>${escapeHtml(k.id)}</b>` : `Prove <b>${escapeHtml(k.id)}</b> yourself`}</div>
      <div class="bd-proof__check">${escapeHtml(k.text)}</div>
      ${proven ? `<div class="bd-check__ev">${richText(k.evidence!.text)}</div>` : ""}
      <textarea class="bd-proof__text" rows="3" maxlength="${proven ? 500 : 1000}" placeholder="${proven ? "Why does this not convince you?" : "What shows it is done? e.g. checked it by hand on the page"}" aria-label="${proven ? "Why the proof does not convince you" : "What shows it is done"}"></textarea>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-proof__go">${proven ? "Reject proof" : "Mark proven"}</button><span class="bd-pop__hint">${proven ? (backToWork ? "It goes back to the agent with your reason, for this check." : "The proof is cleared; the agent is told which check to prove again.") : "Your note becomes its evidence."}</span></div>`,
      (p, close) => {
        const ta = p.querySelector<HTMLTextAreaElement>(".bd-proof__text")!;
        ta.focus();
        const go = async () => {
          const v = ta.value.trim();
          if (!v) { ta.focus(); return; }
          const r = await send([proven ? { op: "evidence", id: card.id, check: k.id, revision: k.revision ?? 1, text: null, reason: v } : { op: "evidence", id: card.id, check: k.id, revision: k.revision ?? 1, text: v }]);
          if (r.ok) { close(); showToast(proven ? `${k.id}: proof rejected${backToWork ? `; ${card.id} went back to the agent` : ""}` : `${k.id} proven`); }
        };
        p.querySelector(".bd-proof__go")!.addEventListener("click", () => { void go(); });
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
      });
  }

  function sendBack(id: string, anchor: HTMLElement) {
    const card = state.cards[id];
    if (!card) return;
    pop.open(anchor, `
      <div class="bd-pop__title">Send <b>${escapeHtml(id)}</b> back</div>
      <textarea class="bd-sendback__text" rows="3" maxlength="1000" placeholder="What has to change?" aria-label="What has to change"></textarea>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-sendback__go">Send back</button><span class="bd-pop__hint">It returns to ${escapeHtml(colLabel(state.columns.find((c) => columnKind(c) === "started" && !reviewStageOf(c))?.id))} with your note for whoever works on it.</span></div>`,
      (p, close) => {
        const ta = p.querySelector<HTMLTextAreaElement>(".bd-sendback__text")!;
        ta.focus();
        const go = async () => {
          const note = ta.value.trim();
          if (!note) { ta.focus(); return; }
          const r = await send([{ op: "review", id, verdict: "changes", note }]);
          if (r.ok) { close(); showToast(`${id} sent back with your note`); }
        };
        p.querySelector(".bd-sendback__go")!.addEventListener("click", () => { void go(); });
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
      }, "bd-pop--sendback");
  }

  // Approve before the AI review arrives: the person says why, and the reason stays on the ticket.
  function approveWithoutReview(id: string, anchor: HTMLElement) {
    const card = state.cards[id];
    const target = doneColumn();
    if (!card) return;
    if (!target) { showToast("This board has no done column", true); return; }
    const stop = settleStop(id);
    if (stop) { showToast(`${stop} Approving without an AI review does not skip this.`, true); return; }
    pop.open(anchor, `
      <div class="bd-pop__title">Approve <b>${escapeHtml(id)}</b> without an AI review</div>
      <label class="bd-override__label" for="bd-override-text">Why approve it now? (required)</label>
      <textarea id="bd-override-text" class="bd-override__text" rows="3" maxlength="500" required aria-required="true" aria-describedby="bd-override-hint bd-override-err" placeholder="For example: I checked it myself, it is urgent"></textarea>
      <div class="bd-override__err" id="bd-override-err" role="alert"></div>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-override__go" title="${escapeHtml(approveWords(target).title)}">${escapeHtml(approveWords(target).button)}</button><button type="button" class="bd-btn bd-override__cancel">Cancel</button></div>
      <p class="bd-pop__hint" id="bd-override-hint">Only the wait for the AI review is skipped; blockers and open questions still apply. Your reason is saved on the ticket.</p>`,
      (p, close) => {
        const ta = p.querySelector<HTMLTextAreaElement>(".bd-override__text")!;
        const err = p.querySelector<HTMLElement>(".bd-override__err")!;
        const goBtn = p.querySelector<HTMLButtonElement>(".bd-override__go")!;
        ta.focus();
        const go = async () => {
          const reason = ta.value.trim();
          if (!reason) { err.textContent = "Write a reason first: it is saved on the ticket."; ta.setAttribute("aria-invalid", "true"); ta.focus(); return; }
          if (!(await confirmOpenSubtasks(id, goBtn))) return;
          goBtn.disabled = true;
          const r = await send([{ op: "move", id, column: target, overrideReason: reason }], { silent: true });
          goBtn.disabled = false;
          if (r.ok) { close(); showToast(`${id} ${approveWords(target).done} without an AI review`); return; }
          const why = r.error === "network" ? "Could not reach the board. Try again." : r.message ?? "The board refused this approval.";
          if (p.isConnected) err.textContent = why; else showToast(why, true);
        };
        goBtn.addEventListener("click", () => { void go(); });
        p.querySelector(".bd-override__cancel")!.addEventListener("click", () => close());
        ta.addEventListener("input", () => { if (ta.value.trim()) { err.textContent = ""; ta.removeAttribute("aria-invalid"); } });
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
      }, "bd-pop--sendback bd-pop--override");
  }

  // In-page confirm and text prompts: window.confirm/prompt return "cancel" silently in sandboxed hosts (MCP Apps iframes).
  function askConfirm(anchor: HTMLElement | null, message: string, okLabel = "OK", danger = false): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (v: boolean) => { if (!settled) { settled = true; resolve(v); } };
      pop.open(anchor ?? { x: Math.max(8, window.innerWidth / 2 - 180), y: Math.max(8, window.innerHeight / 3) }, `
        <div class="bd-pop__title">${escapeHtml(message)}</div>
        <div class="bd-pop__actions"><button type="button" class="bd-btn ${danger ? "bd-btn--danger" : "bd-btn--primary"} bd-confirm__ok">${escapeHtml(okLabel)}</button><button type="button" class="bd-btn bd-confirm__cancel">Cancel</button></div>`,
        (p, close) => {
          p.querySelector(".bd-confirm__ok")!.addEventListener("click", () => { settle(true); close(); });
          p.querySelector(".bd-confirm__cancel")!.addEventListener("click", () => { settle(false); close(); });
          p.querySelector<HTMLElement>(".bd-confirm__cancel")!.focus();
        }, "bd-pop--confirm", () => settle(false));
    });
  }

  function askText(anchor: HTMLElement | null, title: string, placeholder: string, okLabel = "OK"): Promise<string | null> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (v: string | null) => { if (!settled) { settled = true; resolve(v); } };
      pop.open(anchor ?? { x: Math.max(8, window.innerWidth / 2 - 180), y: Math.max(8, window.innerHeight / 3) }, `
        <div class="bd-pop__title">${escapeHtml(title)}</div>
        <input class="bd-subadd__input bd-asktext__input" maxlength="200" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(title)}">
        <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-confirm__ok">${escapeHtml(okLabel)}</button><button type="button" class="bd-btn bd-confirm__cancel">Cancel</button></div>`,
        (p, close) => {
          const input = p.querySelector<HTMLInputElement>(".bd-asktext__input")!;
          input.focus();
          const ok = () => { settle(input.value.trim()); close(); };
          p.querySelector(".bd-confirm__ok")!.addEventListener("click", ok);
          p.querySelector(".bd-confirm__cancel")!.addEventListener("click", () => { settle(null); close(); });
          input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
        }, "bd-pop--confirm", () => settle(null));
    });
  }

  async function confirmRollback(id: string, holder: string, anchor: HTMLElement | null) {
    if (!(await askConfirm(anchor, `Roll back what ${holder} changed on ${id} under its claim, remove the subtasks it created there, and free the ticket? The history keeps every value.`, "Roll back", true))) return;
    const r = await send([{ op: "release", id, rollback: true }], { silent: true });
    if (r.ok) showToast(r.notes?.[0] ?? `${id} rolled back`); else showToast(r.message ?? "Refused", true);
  }

  async function confirmOpenSubtasks(id: string, anchor: HTMLElement): Promise<boolean> {
    const open = childrenOf(id).filter((k) => { const kk = kinds().get(k.column); return kk !== "done" && kk !== "canceled"; });
    if (!open.length) return true;
    return askConfirm(anchor, `${id} still has ${open.length} open subtask${open.length === 1 ? "" : "s"} (${open.map((k) => k.id).join(", ")}). Approve it anyway?`, "Approve anyway");
  }

  function askAi(cardId: string | null, anchor: HTMLElement) {
    const card = cardId ? state.cards[cardId] : null;
    pop.open(anchor, `
      <div class="bd-pop__title">${card ? `Ask the AI about <b>${escapeHtml(card.id)}</b>` : "Ask the AI"}</div>
      <textarea class="bd-ask__text" rows="3" maxlength="2000" placeholder="${card ? "e.g. unblock this, the API is ready now" : "e.g. re-plan the backlog around the launch date"}"></textarea>
      <div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-ask__send">Send</button><span class="bd-pop__hint">The AI reads it next time it looks at the board. Ctrl+Enter sends.</span></div>
      ${(() => {
        const recent = Object.values(state.requests).filter((r) => !cardId || r.card === cardId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
        return recent.length ? `<div class="bd-side__section">Recent</div><div class="bd-ask__recent">${recent.map((r) => `<div class="bd-ask__item">${avatarHtml(r.by, 14)} <span>${richText(r.text.slice(0, 160))}</span>${r.status === "done" ? `<div class="bd-ask__answer">${avatarHtml(r.resolvedBy, 14)} ${richText(r.note ?? "done")}</div>` : `<div class="bd-ask__answer is-open">${r.to === "human" ? "waiting for a human" : `waiting for the AI · ${escapeHtml(seenText(`request:${r.id}`))}`}</div>`}</div>`).join("")}</div>` : "";
      })()}`,
      (p, close) => {
        const ta = p.querySelector<HTMLTextAreaElement>(".bd-ask__text")!;
        ta.focus();
        const submit = async () => {
          const text = ta.value.trim();
          if (!text) { ta.focus(); return; }
          const res = await send([{ op: "request", text, card: cardId }]);
          if (!res.ok) return;
          close();
          showToast("Request left for the AI");
          const app = getAppInstance();
          if (app && !isStandaloneMode()) {
            app.sendMessage({ role: "user", content: [{ type: "text", text: `[Board "${state.title}"] ${cardId ? `About ${cardId}: ` : ""}${text}\n(Saved on the board as a request; mark it answered on the board when you are done.)` }] }).catch(() => undefined);
          }
        };
        p.querySelector(".bd-ask__send")!.addEventListener("click", () => { void submit(); });
        ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submit(); } });
      }, "bd-pop--ask");
  }

  function buildMarkdownReport(): string {
    const ctx = computeAll();
    const h = (id: string) => state.cards[id];
    const lines: string[] = [];
    lines.push(`# ${state.title}`, state.subtitle ? `_${state.subtitle}_` : "", `Generated ${new Date().toLocaleString()} · board v${state.version} · ${Object.keys(state.cards).length} tickets`, "");
    const cards = Object.values(state.cards);
    const count = (fn: (c: Card, f: Flags) => boolean) => cards.filter((c) => fn(c, ctx.flags.get(c.id)!)).length;
    lines.push(`## Summary`, "", `| In progress | In review | Done | Late | Stale | Blocked | Flagged | Queued for AI | Open requests |`, `|---|---|---|---|---|---|---|---|---|`,
      `| ${count((c) => ctx.kinds.get(c.column) === "started" && !stageOf(c.column) && !c.handedIn)} | ${count((c, f) => !!stageOf(c.column) || (!!c.handedIn && !f.done))} | ${count((_, f) => f.done)} | ${count((_, f) => f.late)} | ${count((_, f) => f.stale)} | ${count((_, f) => f.blocked)} | ${count((c) => !!c.flag)} | ${queueOrder().length} | ${openRequests().length} |`, "");
    const live = cards.filter((c) => { const f = ctx.flags.get(c.id)!; return !f.done && !f.canceled && c.decisions?.length; })
      .map((c) => ({ c, recs: cardDecisions(mState(), mCard(c), false).current.filter((r): r is DecisionRecord => "text" in r) })).filter((x) => x.recs.length);
    if (live.length) {
      lines.push(`## Current decisions`, "");
      for (const { c, recs } of live) for (const r of recs) {
        lines.push(`- ${c.id} · ${r.id} (${r.status}; ${decisionSource(r)}): ${r.text.replace(/\s+/g, " ")}`);
        for (const image of r.images ?? []) lines.push(`  - Picture: ${image.file}${image.removed ? ` (removed ${image.removed})` : " (on the board)"}`);
      }
      lines.push("");
    }
    const waitingCount = count((c) => statusFor(c, ctx.kinds, ctx.nowMs).phase === "waiting");
    if (waitingCount) lines.push(`Waiting for pickup: ${waitingCount} (sent back or claim ended; still counted in In progress, not as someone working on it).`, "");
    const estOf = (xs: Card[]) => xs.reduce((n, c) => n + (typeof c.estimate === "number" ? c.estimate : 0), 0);
    if (cards.some((c) => typeof c.estimate === "number")) {
      const openCards = cards.filter((c) => { const f = ctx.flags.get(c.id)!; return !f.done && !f.canceled; });
      lines.push(`Estimates (${UNIT_META[state.estimateUnit]?.long ?? "story points"}): ${fmtEstimate(estOf(openCards), state.estimateUnit)} open, ${fmtEstimate(estOf(cards.filter((c) => ctx.flags.get(c.id)!.done)), state.estimateUnit)} done; ${openCards.filter((c) => typeof c.estimate !== "number").length} open ticket(s) without an estimate.`, "");
    }
    const open = openRequests();
    if (open.length) { lines.push(`## Open requests for the AI`, ""); for (const r of open) lines.push(`- **${r.id}** by ${nameOf(r.by)}${r.card ? ` on ${r.card}` : ""}: ${r.text}`); lines.push(""); }
    for (const col of state.columns) {
      const inCol = cards.filter((c) => c.column === col.id).sort(sortCards);
      lines.push(`## ${col.label} (${inCol.length})`, "");
      for (const c of inCol) {
        const f = ctx.flags.get(c.id)!;
        const meta = [c.kind && c.kind !== "task" ? KIND_META[c.kind]?.label : "", c.priority && c.priority !== "none" ? `priority ${c.priority}` : "", c.owner ? `owner ${nameOf(c.owner)}` : "", c.due ? `due ${c.due}${f.done && c.completedAt ? (ymdOf(c.completedAt) > c.due ? " (finished late)" : " (on time)") : ""}` : "", typeof c.estimate === "number" ? `estimate ${fmtEstimate(c.estimate, state.estimateUnit)}` : "", c.labels?.length ? `labels ${c.labels.join(", ")}` : "", c.story ? `story ${c.story}` : "", c.parent ? `subtask of ${c.parent}` : "", c.flag ? `FLAGGED: ${c.flag}` : "", f.late ? "LATE" : "", f.blocked ? "BLOCKED" : ""].filter(Boolean).join(" · ");
        lines.push(`### ${c.id} ${c.title}`, meta ? `_${meta}_` : "", "");
        if (c.collaborators?.length) lines.push(`Collaborators: ${c.collaborators.map(nameOf).join(", ")} (permission to help); currently working: ${c.workers.map(nameOf).join(", ") || "nobody"}.`, "");
        if (c.recap) lines.push("**In plain words**", "", ...(c.recap.result ? [`- Result: ${RESULT_META[c.recap.result]?.label ?? c.recap.result}`] : []), `- Looked for: ${c.recap.lookedFor}`, `- Found: ${c.recap.found}`, `- Next: ${c.recap.next}`, "");
        for (const k of SECTION_KEYS) { const s = c.sections[k]; if (s.text) lines.push(`**${SECTION_LABELS[k]}**`, "", s.text, ""); }
        if (c.checks?.length) lines.push("**Done when**", "", ...c.checks.map((k) => `- [${k.evidence ? "x" : " "}] ${k.text}${k.evidence ? ` (evidence: ${k.evidence.text})` : k.unproven ? ` (not proven: ${k.unproven.reason})` : ""}${k.look ? ` (screen checker ${nameOf(k.look.by)}: ${k.look.result.replace("_", " ")})` : ""}${k.evidence?.images?.length ? ` (${k.evidence.images.length} picture${k.evidence.images.length === 1 ? "" : "s"} on the board)` : ""}`), "");
        if (c.notes) lines.push(c.notes, "");
        const kids = childrenOf(c.id);
        if (kids.length) { lines.push(`Subtasks: ${kids.map((k) => `${k.id} ${k.title} (${colLabel(k.column)}${k.kind === "bug" && !ctx.flags.get(k.id)?.done && !ctx.flags.get(k.id)?.canceled ? ", OPEN BUG" : ""})`).join("; ")}`, ""); }
      }
    }
    const stories = Object.values(state.stories);
    if (stories.length) { lines.push(`## Stories`, ""); for (const s of stories) { const linked = cards.filter((c) => c.story === s.id); lines.push(`### ${s.id} ${s.title}`, s.goal ? `Goal: ${s.goal}` : "", s.body ?? "", `Tickets: ${linked.map((c) => `${c.id} (${colLabel(c.column)})`).join(", ") || "none"}`, ""); } }
    lines.push(`## Recent activity`, "");
    for (const a of [...state.activity].reverse().slice(0, 40)) lines.push(`- ${new Date(a.ts).toLocaleString()} · ${nameOf(a.actor)}: ${describe(a, false).replace(/<[^>]+>/g, "")}`);
    void h;
    return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
  }

  function buildCsv(): string {
    const cols = ["id", "title", "column", "kind", "priority", "owner", "collaborators", "workers", "viewers", "due", `estimate (${state.estimateUnit})`, "labels", "story", "parent", "flag", "created", "createdBy", "updated", "updatedBy", "completed"];
    const esc = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const colOrder = new Map(state.columns.map((c, i) => [c.id, i]));
    const rows = Object.values(state.cards).sort((a, b) => (colOrder.get(a.column) ?? 99) - (colOrder.get(b.column) ?? 99) || sortCards(a, b)).map((c) => [c.id, c.title, colLabel(c.column), KIND_META[c.kind ?? "task"]?.label ?? c.kind ?? "Task", c.priority ?? "none", c.owner ?? "", (c.collaborators ?? []).join("; "), c.workers.join("; "), c.viewers.join("; "), c.due ?? "", c.estimate ?? "", (c.labels ?? []).join("; "), c.story ?? "", c.parent ?? "", c.flag ?? "", c.createdAt, c.createdBy, c.updatedAt, c.updatedBy, c.completedAt ?? ""].map(esc).join(","));
    return [cols.join(","), ...rows].join("\n");
  }

  async function downloadText(filename: string, text: string) {
    if (isStandaloneMode()) {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      showToast(`Downloaded ${filename}`);
      return;
    }
    const app = getAppInstance();
    if (!app) { showToast("Not connected", true); return; }
    try {
      const r: any = await app.callServerTool({ name: "save_file", arguments: { filename, data: text, encoding: "utf-8" } });
      showToast(r?.content?.[0]?.text ?? `Saved ${filename}`, !!r?.isError);
    } catch (e: any) { showToast(`Save failed: ${e?.message ?? e}`, true); }
  }

  function downloadStem(): string { return state.title.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60) || state.boardId; }

  // -- One by one: the tickets waiting for this person, one at a time ---------------------
  // The plain-words summary, the AI review and the checks; approve, send back or skip with one key.
  function reviewQueue(): string[] {
    const { flags } = computeAll();
    const rank = (c: Card) => (safeToApprove(c) ? 0 : graded(c) ? 1 : 2);
    return Object.values(state.cards)
      .filter((c) => { const f = flags.get(c.id)!; return f.inReview && !f.done && (!peerPending(c) || reviewOverdue(c)); })
      .sort((a, b) => rank(a) - rank(b) || sortCards(a, b))
      .map((c) => c.id);
  }
  let reviewEl: HTMLDivElement | null = null;
  let reviewOpener: HTMLElement | null = null;
  function openReview() {
    const queue = reviewQueue();
    if (!queue.length) { showToast("Nothing is waiting for your approval"); return; }
    reviewOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ui.review = { queue, i: 0, back: false, tech: false, approved: 0, sent: 0 };
    renderReview();
  }
  function closeReview() {
    ui.review = null;
    reviewEl?.remove();
    reviewEl = null;
    renderAll();
    (reviewOpener?.isConnected ? reviewOpener : summaryEl.querySelector<HTMLElement>(".bd-sum--review"))?.focus();
  }
  // A ticket approved or sent back meanwhile (here, elsewhere in the page, or by an agent) is passed over.
  function stillWaiting(id: string): boolean {
    const c = state.cards[id];
    if (!c) return false;
    const f = computeAll().flags.get(id)!;
    return f.inReview && !f.done && (!peerPending(c) || reviewOverdue(c));
  }
  function reviewStep(dir: 1 | -1) {
    const rv = ui.review;
    if (!rv) return;
    let i = rv.i + dir;
    while (i >= 0 && i < rv.queue.length && !stillWaiting(rv.queue[i])) i += dir;
    if (i < 0) return;
    rv.i = i;
    rv.back = false;
    rv.tech = false;
    renderReview();
  }
  function renderReview() {
    const rv = ui.review;
    if (!rv) return;
    if (!reviewEl) {
      reviewEl = document.createElement("div");
      reviewEl.className = "bd-rv";
      reviewEl.setAttribute("role", "dialog");
      reviewEl.setAttribute("aria-modal", "true");
      reviewEl.setAttribute("aria-label", "Review one by one");
      reviewEl.addEventListener("keydown", onReviewKey);
      reviewEl.addEventListener("pointerdown", (e) => { if (e.target === reviewEl) closeReview(); });
      container.appendChild(reviewEl);
    }
    if (rv.i < rv.queue.length && !stillWaiting(rv.queue[rv.i])) { reviewStep(1); return; }
    if (rv.i >= rv.queue.length) {
      const left = rv.queue.filter((id) => stillWaiting(id)).length;
      reviewEl.innerHTML = `
        <div class="bd-rv__panel">
          <div class="bd-rv__head"><span class="bd-rv__pos">All done</span><span class="bd-card__spacer"></span><button type="button" class="bd-side__close bd-rv__close" aria-label="Close">×</button></div>
          <p class="bd-rv__end">${rv.approved} approved, ${rv.sent} sent back${left ? `, ${left} left for later` : ""}.</p>
          <div class="bd-rv__actions"><button type="button" class="bd-btn bd-btn--primary bd-rv__close bd-rv__done">Close</button></div>
        </div>`;
    } else {
      const id = rv.queue[rv.i];
      const c = state.cards[id];
      const ar = c.aiReview;
      const checks = c.checks ?? [];
      const proven = checks.filter((k) => k.evidence).length;
      const openAsk = aiQuestions().some((r) => r.card === id);
      const fallback = c.sections.value?.text || c.sections.solution?.text || "";
      const recap = c.recap
        ? resultBlock(c, Date.now(), false)
        : `<p class="bd-rv__none">The agent left no plain-words summary.${fallback ? ` What it was for: ${escapeHtml(fallback.length > 300 ? `${fallback.slice(0, 300)}…` : fallback)}` : ""}</p>`;
      const review = ar?.status === "passed"
        ? `<div class="bd-rv__review">${ar.confidence ? `<span class="bd-chip bd-chip--conf bd-chip--conf-${ar.confidence}">${escapeHtml(ar.confidence)} confidence</span> ` : ""}${escapeHtml(adviceLong(ar))} <span class="bd-rv__by">${escapeHtml(nameOf(ar.by ?? "An AI"))} · ${escapeHtml(sessionShort(ar.session))}</span>${ar.summary ? `<div class="bd-review__summary">${escapeHtml(ar.summary)}</div>` : ""}${rv.tech && ar.note ? `<div class="bd-review__note">${escapeHtml(ar.note)}</div>` : ""}</div>`
        : ar?.status === "changes" ? `<div class="bd-rv__review is-soon">${escapeHtml(nameOf(ar.by ?? "An AI reviewer"))} asked for changes. Read why before you approve.${ar.summary ? `<div class="bd-review__summary">${escapeHtml(ar.summary)}</div>` : ""}</div>`
        : ar?.status === "pending" && reviewOverdue(c) ? `<div class="bd-rv__review is-soon">No AI review came within ${waitHours()} h. Read it before you approve.</div>`
        : `<div class="bd-rv__review is-soon">No AI review on this one. Read it before you approve.</div>`;
      const checkList = checks.length
        ? `<ul class="bd-checks">${checks.map((k) => `<li class="bd-check ${k.evidence ? "is-proven" : ""} ${k.unproven && !k.evidence ? "is-unproven" : ""}"><span class="bd-check__mark" aria-hidden="true">${k.evidence ? "✓" : k.unproven ? "!" : "○"}</span><div><div class="bd-check__text">${escapeHtml(k.text)}</div>${(k.evidence?.images ?? []).some((img) => img.file !== heroOf(c)?.file) ? `<div class="bd-check__shots">${k.evidence!.images!.filter((img) => img.file !== heroOf(c)?.file).map((img) => shotHtml(img, k.text, "sm")).join("")}</div>` : ""}${rv.tech && k.evidence ? `<div class="bd-check__ev">${richText(k.evidence.text)}</div>` : ""}${notSeenHtml(k, Date.now())}</div></li>`).join("")}</ul>`
        : `<p class="bd-rv__none">No acceptance checks.</p>`;
      reviewEl.innerHTML = `
        <div class="bd-rv__panel">
          <div class="bd-rv__head"><span class="bd-rv__pos">${rv.i + 1} of ${rv.queue.length}</span><span class="bd-card__key">${escapeHtml(id)}</span><span class="bd-card__spacer"></span><button type="button" class="bd-side__close bd-rv__close" aria-label="Close">×</button></div>
          <h2 class="bd-rv__title">${escapeHtml(c.title)}</h2>
          ${c.recap ? recap : `<section class="bd-recap" aria-label="In plain words"><div class="bd-recap__h">In plain words</div>${recap}</section>`}
          ${review}
          <div class="bd-rv__checks"><div class="bd-doc__h">Done when <span class="bd-doc__count ${proven === checks.length ? "is-ok" : ""}">${proven} of ${checks.length} proven</span><button type="button" class="bd-doc__techbtn bd-rv__tech" aria-expanded="${rv.tech}">${rv.tech ? "Hide" : "Show"} technical detail</button></div>${checkList}</div>
          ${openAsk ? `<p class="bd-rv__none">The AI asked a question on this ticket: answer it in the ticket first.</p>` : ""}
          ${rv.back
            ? `<div class="bd-rv__backbox"><textarea class="bd-rv__note" rows="3" maxlength="1000" placeholder="What has to change?" aria-label="What has to change"></textarea><div class="bd-rv__actions"><button type="button" class="bd-btn bd-btn--primary bd-rv__sendgo">Send back</button><button type="button" class="bd-btn bd-rv__sendcancel">Cancel</button></div></div>`
            : `<div class="bd-rv__actions">
              <button type="button" class="bd-btn bd-btn--primary bd-rv__approve" ${openAsk ? "disabled" : ""}>Approve <kbd>A</kbd></button>
              <button type="button" class="bd-btn bd-rv__back">Send back <kbd>S</kbd></button>
              <button type="button" class="bd-btn bd-rv__skip">Skip <kbd>→</kbd></button>
              <button type="button" class="bd-btn bd-rv__prev" ${rv.queue.slice(0, rv.i).some((x) => stillWaiting(x)) ? "" : "disabled"}>Previous <kbd>←</kbd></button>
              <button type="button" class="bd-btn bd-rv__open">Open the ticket <kbd>O</kbd></button>
            </div>`}
        </div>`;
    }
    const el = reviewEl;
    el.querySelectorAll(".bd-rv__close").forEach((b) => b.addEventListener("click", () => closeReview()));
    el.querySelector(".bd-rv__approve")?.addEventListener("click", (e) => { void reviewApprove(e.currentTarget as HTMLElement); });
    el.querySelector(".bd-rv__back")?.addEventListener("click", () => { rv.back = true; renderReview(); });
    el.querySelector(".bd-rv__skip")?.addEventListener("click", () => reviewStep(1));
    el.querySelector(".bd-rv__prev")?.addEventListener("click", () => reviewStep(-1));
    el.querySelector(".bd-rv__open")?.addEventListener("click", () => { const id = rv.queue[rv.i]; closeReview(); openDrawer("card", id, true); });
    el.querySelector(".bd-rv__tech")?.addEventListener("click", () => { rv.tech = !rv.tech; renderReview(); });
    el.querySelector(".bd-rv__sendgo")?.addEventListener("click", () => { void reviewSendBack(); });
    el.querySelector(".bd-rv__sendcancel")?.addEventListener("click", () => { rv.back = false; renderReview(); });
    hydrateShots(el);
    const shown = rv.i < rv.queue.length ? state.cards[rv.queue[rv.i]] : undefined;
    if (shown) applyRefs(el, shown, () => ui.review === rv && rv.queue[rv.i] === shown.id);
    el.querySelector<HTMLElement>(rv.back ? ".bd-rv__note" : ".bd-rv__approve:not([disabled]), .bd-rv__done, .bd-rv__skip")?.focus({ preventScroll: true });
  }
  async function reviewApprove(btn: HTMLElement) {
    const rv = ui.review;
    if (!rv) return;
    const id = rv.queue[rv.i];
    const target = doneColumn();
    if (!target) { showToast("This board has no done column", true); return; }
    const stop = settleStop(id);
    if (stop) { showToast(stop, true); return; }
    if (!(await confirmOpenSubtasks(id, btn))) return;
    const r = await send([{ op: "move", id, column: target }]);
    if (!r.ok || ui.review !== rv) return;
    rv.approved++;
    showToast(`${id} ${approveWords(target).done}`);
    reviewStep(1);
  }
  async function reviewSendBack() {
    const rv = ui.review;
    if (!rv || !reviewEl) return;
    const ta = reviewEl.querySelector<HTMLTextAreaElement>(".bd-rv__note");
    const note = ta?.value.trim();
    if (!note) { ta?.focus(); return; }
    const id = rv.queue[rv.i];
    const r = await send([{ op: "review", id, verdict: "changes", note }]);
    if (!r.ok || ui.review !== rv) return;
    rv.sent++;
    showToast(`${id} sent back with your note`);
    reviewStep(1);
  }
  function onReviewKey(e: KeyboardEvent) {
    const rv = ui.review;
    if (!rv || !reviewEl) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (rv.back) { rv.back = false; renderReview(); } else closeReview();
      return;
    }
    // Focus stays inside the view.
    if (e.key === "Tab") {
      const els = [...reviewEl.querySelectorAll<HTMLElement>("button:not([disabled]), textarea")];
      if (!els.length) return;
      const at = els.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      els[e.shiftKey ? (at <= 0 ? els.length - 1 : at - 1) : (at === els.length - 1 ? 0 : at + 1)].focus();
      return;
    }
    if (e.target instanceof HTMLElement && e.target.matches("textarea, input")) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void reviewSendBack(); }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    const atEnd = rv.i >= rv.queue.length;
    if (key === "arrowright" || key === "j") { e.preventDefault(); if (!atEnd) reviewStep(1); }
    else if (key === "arrowleft" || key === "k") { e.preventDefault(); reviewStep(-1); }
    else if (atEnd) return;
    else if (key === "a") { e.preventDefault(); const b = reviewEl.querySelector<HTMLButtonElement>(".bd-rv__approve"); if (b && !b.disabled) void reviewApprove(b); }
    else if (key === "s") { e.preventDefault(); rv.back = true; renderReview(); }
    else if (key === "o") { e.preventDefault(); reviewEl.querySelector<HTMLButtonElement>(".bd-rv__open")?.click(); }
  }

  function openLegend(anchor: HTMLElement) {
    const row = (icon: string, text: string) => `<div class="bd-legend__row"><span class="bd-legend__icon">${icon}</span><span>${text}</span></div>`;
    pop.open(anchor, `
      <div class="bd-pop__title">What the icons mean</div>
      <div class="bd-legend">
        ${PRIORITIES.filter((p) => p !== "none").map((p) => row(priorityIcon(p, 14), `Priority: ${PRIORITY_META[p].label}`)).join("")}
        ${KINDS.filter((k) => k !== "task").map((k) => row(typeIcon(k, 14), KIND_META[k].label)).join("")}
        ${row(`<span class="bd-avatar bd-avatar--human" style="--bd-av-h:210;width:18px;height:18px;font-size:7px">AB</span>`, "A person")}
        ${row(`<span class="bd-avatar bd-avatar--ai" style="--bd-av-h:280;width:18px;height:18px;font-size:7px;--bd-orb-rw:2.5px">AI</span>`, "An AI agent: an orb with a ring. It turns while the agent works and taps while it waits for you")}
        ${row(`<span class="bd-owner--none bd-legend__slot"></span>`, "Nobody does it yet: click to give it to the AI, take it or assign it (or press A on a ticket)")}
        ${row(svg("sparkles", 13), "Something about the AI: its review, a question it asked, work given to it")}
        ${row(svg("clock", 13), "An agent is working on it, and how long its claim has left")}
        ${row(`<span class="bd-dots">●●●</span>`, "Days in this column")}
        ${row(`<span class="bd-chip bd-chip--you">your call</span>`, "Only you can take the next step (a choice, a document, a permission, a test): answer it in the ticket")}
        ${row(`<span class="bd-chip bd-chip--muted">continues…</span>`, "An agent's claim ran out: the next agent picks up its work and keeps its approach")}
        ${row(svg("flag", 13), "Flagged as stuck")}
        ${row(svg("message", 13), "Comments")}
        ${row(svg("dots", 13), "Actions (also right-click)")}
      </div>`, () => undefined, "bd-pop--legend");
  }

  function openDownload(anchor: HTMLElement) {
    const stem = downloadStem();
    pop.open(anchor, `
      <div class="bd-pop__title">Download</div>
      <div class="bd-pop__list">
        <button type="button" class="bd-pop__item" data-dl="md"><b>Report (Markdown)</b><span>Summary, every ticket with its four sections, stories, requests, activity</span></button>
        <button type="button" class="bd-pop__item" data-dl="csv"><b>Tickets (CSV)</b><span>One row per ticket for spreadsheets</span></button>
        <button type="button" class="bd-pop__item" data-dl="png"><b>Board image (PNG)</b><span>What you see now</span></button>
      </div>`,
      (p, close) => {
        p.querySelectorAll<HTMLButtonElement>("[data-dl]").forEach((b) => b.addEventListener("click", () => {
          close();
          const kind = b.dataset.dl;
          if (kind === "md") void downloadText(`${stem} report.md`, buildMarkdownReport());
          else if (kind === "csv") void downloadText(`${stem} tickets.csv`, buildCsv());
          else cardEl.querySelector<HTMLButtonElement>(".export-btn")?.click();
        }));
      }, "bd-pop--dl");
  }

  // -- Quick actions ---------------------------------------------------------------

  // The card menu, ordered by use: open and move it, describe it, then hand it to the AI, then the rare and risky.
  function showCardMenu(card: Card, x: number, y: number) {
    const set = (patch: Record<string, unknown>) => () => { void send([{ op: "upsert", card: { id: card.id, ...patch } }]); };
    const anchorFor = () => mainEl.querySelector<HTMLElement>(`.bd-card[data-id="${CSS.escape(card.id)}"], .bd-sub[data-id="${CSS.escape(card.id)}"], .bd-dropped__row[data-id="${CSS.escape(card.id)}"]`) ?? mainEl;
    const sep: MenuItem = { separator: true, label: "" };
    const aiGroup: MenuItem[] = [
      { label: "Ask AI about this…", onClick: () => askAi(card.id, anchorFor()) },
      ...(canEdit() && state.policy.roomsEnabled ? [{ label: "Debate in a room…", onClick: () => openRoomPop(card.id, anchorFor()) }] : []),
    ];
    if (!canEdit()) { menu.show(x, y, [{ label: "Open", onClick: () => openDrawer("card", card.id, true) }, sep, ...aiGroup]); return; }
    const del: MenuItem = { label: "Delete…", danger: true, onClick: () => { void askConfirm(anchorFor(), `Delete ${card.id} "${card.title}"?`, "Delete", true).then((ok) => { if (ok) void send([{ op: "remove", id: card.id }]); }); } };
    if (kinds().get(card.column) === "canceled") {
      menu.show(x, y, [{ label: "Open", onClick: () => openDrawer("card", card.id, true) }, { label: "Bring it back", hint: colLabel(restoreTarget(card)), onClick: () => { void bringBack(card.id); } }, sep, del]);
      return;
    }
    const closed = kinds().get(card.column) === "done" || !!stageOf(card.column) || !!card.handedIn || !!card.hiddenFromAi;
    const why = card.hiddenFromAi ? "hidden from the AI" : closed ? "already handed in" : undefined;
    const ais = knownActors().filter((id) => actorKindOf(id) === "ai");
    const give: MenuItem = card.queued
      ? { label: "Take it back from the AI", hint: "A", onClick: () => { void aiDoNow(card.id); } }
      : ais.length < 2 || closed
        ? { label: "Give to the AI now", hint: why ?? "A", disabled: closed, onClick: () => { void aiDoNow(card.id); } }
        : { label: "Give to the AI now", hint: why, disabled: closed, submenu: () => [
          { label: "Any AI (the first free agent takes it)", onClick: () => { void aiDoNow(card.id); } },
          sep,
          ...ais.map((ai) => ({ label: nameOf(ai), icon: avatarHtml(ai, 14), onClick: () => { void aiDoNow(card.id, ai); } })),
        ] };
    const items: MenuItem[] = [
      { label: "Open", onClick: () => openDrawer("card", card.id, true) },
      { label: "Move to", hint: colLabel(card.column), submenu: () => state.columns.filter((c) => columnKind(c) !== "canceled").map((c) => ({ label: c.label, checked: c.id === card.column, disabled: c.id === card.column, onClick: () => { void send([{ op: "move", id: card.id, column: c.id }]); } })) },
      { label: "Priority", hint: prioLabel(card.priority), submenu: () => PRIORITIES.map((p) => ({ label: PRIORITY_META[p].label, icon: priorityIcon(p, 14), checked: (card.priority ?? "none") === p, onClick: set({ priority: p }) })) },
      { label: "Type", hint: KIND_META[card.kind ?? "task"]?.label, submenu: () => KINDS.map((k) => ({ label: KIND_META[k].label, icon: typeIcon(k, 13), checked: (card.kind ?? "task") === k, onClick: set({ kind: k }) })) },
      { label: "People…", hint: card.owner ?? "nobody", onClick: () => openPeople(card.id, anchorFor()) },
      card.flag
        ? { label: "Clear the flag", onClick: set({ flag: null }) }
        : { label: "Flag as stuck…", onClick: () => { void askText(anchorFor(), `Why is ${card.id} stuck?`, "e.g. waiting for the API key", "Flag").then((reason) => { if (reason !== null) void send([{ op: "upsert", card: { id: card.id, flag: reason || "stuck" } }]); }); } },
      ...(!card.parent && kinds().get(card.column) !== "done" ? [{ label: "Add subtask…", onClick: () => addSubtask(card.id, anchorFor()) }] : []),
      ...(card.parent ? [{ label: "Detach from its parent", onClick: set({ parent: null }) }] : []),
      sep,
      give,
      ...aiGroup,
    ];
    if (canApprove() && (state.policy.aiNeedsApproval || card.aiApproved)) {
      items.push(card.aiApproved ? { label: "Revoke AI approval", onClick: () => { void send([{ op: "revoke_ai", id: card.id }]); } } : { label: "AI may work on this", onClick: () => { void send([{ op: "approve_ai", id: card.id }]); } });
    }
    if (canAdmin()) {
      items.push(card.hiddenFromAi ? { label: "Show to the AI", onClick: () => { void send([{ op: "hide_from_ai", id: card.id, hidden: false }]); } } : { label: "Hide from the AI", onClick: () => { void send([{ op: "hide_from_ai", id: card.id, hidden: true }]); } });
    }
    if (card.claim) {
      const holder = card.claim.by;
      items.push(sep,
        { label: `Release ${holder}'s claim`, hint: "keeps its edits", onClick: () => { void send([{ op: "release", id: card.id }]); } },
        { label: `Roll back ${holder}'s changes…`, danger: true, onClick: () => { void confirmRollback(card.id, holder, anchorFor()); } });
    }
    const back = (list: MenuItem[]): MenuItem[] => list.map((it) => ({
      ...it,
      onClick: it.onClick ? () => { ui.focusCardAfterRender = card.id; it.onClick!(); } : undefined,
      submenu: it.submenu ? () => back(it.submenu!()) : undefined,
    }));
    items.splice(0, items.length, ...back(items));
    items.push(sep, { label: "Drop…", hint: "no longer needed", onClick: () => dropPop(card, anchorFor()) }, del);
    menu.show(x, y, items);
  }

  // -- board interactions --------------------------------------------------------

  function wireBoardInteractions() {
    mainEl.querySelectorAll<HTMLButtonElement>(".bd-column__add, .bd-firstrun__add").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const same = ui.quickAddCol === btn.dataset.col && (!ui.lanes || ui.quickAddLane === "");
      ui.quickAddCol = same ? null : btn.dataset.col!;
      ui.quickAddLane = same ? null : "";
      renderBoardView();
      mainEl.querySelector<HTMLInputElement>(".bd-quickadd__input")?.focus();
    }));
    mainEl.querySelectorAll<HTMLButtonElement>(".bd-lane__add").forEach((btn) => btn.addEventListener("click", (e) => {
      e.stopPropagation();
      ui.quickAddCol = btn.dataset.col!;
      ui.quickAddLane = btn.dataset.lane ?? "";
      renderBoardView();
      mainEl.querySelector<HTMLInputElement>(".bd-quickadd__input")?.focus();
    }));
    const quick = fresh(mainEl.querySelector<HTMLInputElement>(".bd-quickadd__input"));
    quick?.addEventListener("keydown", async (e) => {
      if (e.key === "Escape") { ui.quickAddCol = null; ui.quickAddLane = null; renderBoardView(); return; }
      if (e.key !== "Enter") return;
      const title = quick.value.trim();
      if (!title) return;
      quick.value = "";
      const res = await send([{ op: "upsert", card: { title, column: ui.quickAddCol!, ...(ui.lanes && ui.quickAddLane ? { story: ui.quickAddLane } : {}) } }], { silent: true });
      if (res.ok) mainEl.querySelector<HTMLInputElement>(".bd-quickadd__input")?.focus();
      else { showToast(res.message ?? "Could not add the ticket", true); const q2 = mainEl.querySelector<HTMLInputElement>(".bd-quickadd__input"); if (q2) { q2.value = title; q2.focus(); } }
    });
    quick?.addEventListener("pointerdown", (e) => e.stopPropagation());
    mainEl.querySelectorAll<HTMLElement>("[data-story-open]").forEach((el) => el.addEventListener("click", () => openDrawer("story", el.dataset.storyOpen!)));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-expand]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = b.dataset.expand!;
      if (ui.expanded.has(id)) ui.expanded.delete(id); else ui.expanded.add(id);
      renderBoardView();
    }));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-approve]").forEach((b) => b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const target = doneColumn();
      if (!target) { showToast("This board has no done column", true); return; }
      const stop = settleStop(b.dataset.approve!);
      if (stop) { showToast(stop, true); return; }
      if (!(await confirmOpenSubtasks(b.dataset.approve!, b))) return;
      await send([{ op: "move", id: b.dataset.approve!, column: target }]);
    }));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-sendback]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); sendBack(b.dataset.sendback!, b); }));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-hold]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); void send([{ op: "hold", id: b.dataset.hold!, hold: b.dataset.holdOn === "1" }]); }));
    mainEl.querySelectorAll<HTMLButtonElement>(".bd-card [data-room-open]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); ui.roomId = b.dataset.roomOpen!; setView("rooms"); renderAll(); }));
    mainEl.querySelectorAll<HTMLElement>("[data-people]").forEach((el) => el.addEventListener("click", (e) => { e.stopPropagation(); openPeople(el.dataset.people!, el); }));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-prio]").forEach((el) => el.addEventListener("click", (e) => { e.stopPropagation(); openPriority(el.dataset.prio!, el); }));
    mainEl.querySelectorAll<HTMLButtonElement>("[data-assign]").forEach((el) => el.addEventListener("click", (e) => { e.stopPropagation(); openAssign(el.dataset.assign!, el); }));

    mainEl.querySelectorAll<HTMLElement>(".bd-card").forEach((el) => {
      const id = el.dataset.id!;
      el.addEventListener("click", (e) => {
        if (el.dataset.dragged === "1") return;
        if ((e.target as HTMLElement).closest(".bd-card__title[contenteditable], .bd-card__more, .bd-sub, .bd-subs__toggle, [data-people], [data-prio], [data-approve], [data-sendback], [data-hold], [data-assign], [data-room-open]")) return;
        e.stopPropagation();
        openDrawer("card", id, window.innerWidth < 720);
      });
      el.addEventListener("contextmenu", (e) => {
        if ((e.target as HTMLElement).closest(".bd-sub")) return;
        const card = state.cards[id];
        if (!card) return;
        e.preventDefault(); e.stopPropagation();
        showCardMenu(card, e.clientX, e.clientY);
      });
      el.querySelector<HTMLButtonElement>(".bd-card__more")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const card = state.cards[id];
        if (!card) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        showCardMenu(card, r.left, r.bottom + 4);
      });
      const titleEl = el.querySelector<HTMLElement>(".bd-card__head > .bd-card__title");
      titleEl?.addEventListener("dblclick", (e) => { e.stopPropagation(); if (canEdit()) startRename(id, titleEl); });
      el.addEventListener("pointerdown", (e) => onPointerDown(e, el, false));
      el.addEventListener("keydown", (e) => {
        if (e.target !== el) return;
        const card = state.cards[id];
        if (!card) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDrawer("card", id, true); }
        else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); const r = el.getBoundingClientRect(); showCardMenu(card, r.left + 16, r.top + 28); }
        else if (e.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); void moveByKeyboard(id, e.key); }
        else if ((e.key === "a" || e.key === "A") && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (!canEdit()) { refuseReadOnly("hand out tickets"); return; }
          const closed = kinds().get(card.column) === "done" || !!stageOf(card.column) || !!card.handedIn || !!card.hiddenFromAi;
          if (closed && !card.queued) { showToast(`${id} is ${card.hiddenFromAi ? "hidden from the AI" : "already handed in"}`, true); return; }
          void aiDoNow(id);
        }
      });
    });
    // Icon controls that are not <button>s still answer Enter and Space.
    mainEl.querySelectorAll<HTMLElement>('[role="button"][tabindex]').forEach((el) => el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); el.click(); }
    }));
    mainEl.querySelectorAll<HTMLElement>(".bd-sub").forEach((el) => {
      const id = el.dataset.id!;
      el.addEventListener("click", (e) => { if (el.dataset.dragged === "1") return; e.stopPropagation(); openDrawer("card", id); });
      el.addEventListener("contextmenu", (e) => { const card = state.cards[id]; if (!card) return; e.preventDefault(); e.stopPropagation(); showCardMenu(card, e.clientX, e.clientY); });
      el.addEventListener("pointerdown", (e) => onPointerDown(e, el, true));
    });
  }

  // Alt+Left/Right moves a card between columns, Alt+Up/Down within one.
  async function moveByKeyboard(id: string, key: string) {
    const card = state.cards[id];
    if (!card) return;
    if (!canEdit()) { refuseReadOnly("move tickets"); return; }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      const i = state.columns.findIndex((c) => c.id === card.column);
      const next = state.columns[i + (key === "ArrowLeft" ? -1 : 1)];
      if (!next) return;
      const r = await send([{ op: "move", id, column: next.id }]);
      if (r.ok) showToast(`${id} → ${colLabel(state.cards[id]?.column)}`);
    } else {
      const sibs = columnCards(card.column, null, computeAll());
      const i = sibs.findIndex((c) => c.id === id);
      const j = i + (key === "ArrowUp" ? -1 : 1);
      if (i < 0 || j < 0 || j >= sibs.length) return;
      const beyond = sibs[key === "ArrowUp" ? j - 1 : j + 1];
      const ordinal = beyond ? (sibs[j].ordinal + beyond.ordinal) / 2 : sibs[j].ordinal + (key === "ArrowUp" ? -1 : 1);
      await send([{ op: "move", id, column: card.column, ordinal }]);
    }
    mainEl.querySelector<HTMLElement>(`.bd-card[data-id="${CSS.escape(id)}"]`)?.focus();
  }

  function startRename(id: string, titleEl: HTMLElement) {
    const card = state.cards[id];
    if (!card) return;
    const original = card.title;
    ui.renaming = id;
    try { titleEl.contentEditable = "plaintext-only"; } catch { titleEl.contentEditable = "true"; }
    titleEl.focus();
    const range = document.createRange(); range.selectNodeContents(titleEl);
    const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range);
    const finish = async (commit: boolean) => {
      titleEl.removeAttribute("contenteditable");
      ui.renaming = null;
      const next = (titleEl.textContent ?? "").trim();
      if (!commit || !next || next === original) { titleEl.textContent = original; renderBoardView(); return; }
      await send([{ op: "upsert", card: { id, title: next } }]);
    };
    titleEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); titleEl.blur(); }
      if (e.key === "Escape") { e.preventDefault(); titleEl.textContent = original; titleEl.blur(); }
    });
    titleEl.addEventListener("blur", () => { void finish(true); }, { once: true });
  }

  // -- drag: cards reorder or move; subtask rows re-parent (drop on a card) or detach (drop on a column) -----------

  function onPointerDown(e: PointerEvent, el: HTMLElement, sub: boolean) {
    if (e.button !== 0 || ui.dragging) return;
    if (!canEdit()) { nudgeReadOnly(e); return; }
    const t = e.target as HTMLElement;
    if (t.closest("button, input, textarea, select, [contenteditable], .bd-sub") && !(sub && t.closest(".bd-sub") === el)) return;
    e.stopPropagation();
    const id = el.dataset.id!;
    const lock = state.locks[id];
    if (lock && !isMine(lock)) { showToast(`${nameOf(lock.actor)} is moving ${id} right now`, true); return; }
    const startX = e.clientX, startY = e.clientY, pointerId = e.pointerId;
    let started = false;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!started) {
        if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 4) return;
        started = true;
        beginDrag(id, el, ev, sub);
      }
      moveDrag(ev);
    };
    const stop = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onCancel); };
    const onUp = (ev: PointerEvent) => { if (ev.pointerId !== pointerId) return; stop(); if (started) void endDrag(true); };
    const onCancel = () => { stop(); if (started) void endDrag(false); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function readOnlyWhy(what: string): string {
    return readOnly ? READ_ONLY
      : !actor ? `Add your name first (top of the page); then you can ${what}`
      : state.lifecycle.status !== "hot" ? `The board is closed; reopen it to ${what}`
      : myRole() === "blocked" ? "You are blocked on this board" : `You can look but not ${what}; ask the admin for editor rights`;
  }

  // Says why, and without a name puts the cursor where the name goes.
  function refuseReadOnly(what: string): void {
    showToast(readOnlyWhy(what), true);
    if (!actor) askForName();
  }

  function nudgeReadOnly(e: PointerEvent) {
    if ((e.target as HTMLElement).closest("button, input, textarea, select, a")) return;
    const sx = e.clientX, sy = e.clientY;
    const stop = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", stop); window.removeEventListener("pointercancel", stop); };
    const onMove = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6) return;
      stop();
      refuseReadOnly("move tickets");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function beginDrag(id: string, el: HTMLElement, ev: PointerEvent, sub: boolean) {
    menu.close(); pop.close();
    const rect = el.getBoundingClientRect();
    const ghost = el.cloneNode(true) as HTMLElement;
    ghost.classList.add("bd-ghost");
    ghost.style.width = `${rect.width}px`; ghost.style.left = `${rect.left}px`; ghost.style.top = `${rect.top}px`;
    document.body.appendChild(ghost);
    let placeholder: HTMLElement | null = null;
    let prevId: string | null = null, nextId: string | null = null;
    if (!sub) {
      placeholder = document.createElement("div");
      placeholder.className = "bd-placeholder";
      placeholder.style.height = `${rect.height}px`;
      const list0 = el.parentElement;
      const sibs = list0 ? Array.from(list0.querySelectorAll<HTMLElement>(":scope > .bd-card")) : [];
      const idx0 = sibs.indexOf(el);
      prevId = idx0 > 0 ? sibs[idx0 - 1].dataset.id ?? null : null;
      nextId = idx0 >= 0 && idx0 < sibs.length - 1 ? sibs[idx0 + 1].dataset.id ?? null : null;
      el.parentElement?.insertBefore(placeholder, el);
    }
    el.classList.add("bd-card--dragging");
    const fromCol = el.closest<HTMLElement>(".bd-column")?.dataset.col ?? state.cards[id]?.column ?? "";
    try { el.setPointerCapture(ev.pointerId); } catch { /* unsupported */ }
    const onBlur = () => { void endDrag(false); };
    window.addEventListener("blur", onBlur);
    ui.dragging = {
      id, ghost, placeholder, sourceEl: el, startX: ev.clientX - rect.left, startY: ev.clientY - rect.top, pointerId: ev.pointerId,
      outside: false, fromCol, prevId, nextId, onBlur, sub, target: null, targetKind: null,
      lockTimer: window.setInterval(() => { void transport.write([{ op: "lock", id }]).catch(() => undefined); }, 5000),
    };
    void transport.write([{ op: "lock", id }]).then((r) => { if (!r.ok && ui.dragging?.id === id) { showToast(r.message ?? "Card is locked", true); void endDrag(false); } }).catch(() => undefined);
    document.body.classList.add("bd-dragging-body");
  }

  function setTarget(d: NonNullable<typeof ui.dragging>, el: HTMLElement | null, kind: "card" | "column" | null) {
    if (d.target && d.target !== el) d.target.classList.remove("bd-droptarget");
    d.target = el; d.targetKind = kind;
    if (el) el.classList.add("bd-droptarget");
  }

  function moveDrag(ev: PointerEvent) {
    const d = ui.dragging;
    if (!d) return;
    d.ghost.style.left = `${ev.clientX - d.startX}px`;
    d.ghost.style.top = `${ev.clientY - d.startY}px`;
    const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    if (d.sub) {
      const card = under?.closest<HTMLElement>(".bd-card");
      const column = under?.closest<HTMLElement>(".bd-column");
      const parent = state.cards[d.id]?.parent;
      if (card && card.dataset.id !== parent && card.dataset.id !== d.id) { d.outside = false; setTarget(d, card, "card"); return; }
      if (column) { d.outside = false; setTarget(d, column, "column"); return; }
      d.outside = true; setTarget(d, null, null);
      return;
    }
    const column = under?.closest<HTMLElement>(".bd-column");
    if (!column || !d.placeholder) { d.outside = true; if (d.placeholder) d.placeholder.hidden = true; return; }
    d.outside = false;
    d.placeholder.hidden = false;
    const list = column.querySelector<HTMLElement>(".bd-column__cards");
    if (!list) return;
    const siblings = Array.from(list.querySelectorAll<HTMLElement>(":scope > .bd-card")).filter((c) => c !== d.sourceEl);
    let before: HTMLElement | null = null;
    for (const s of siblings) { const r = s.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { before = s; break; } }
    if (before) list.insertBefore(d.placeholder, before);
    else { const quick = list.querySelector(":scope > .bd-quickadd"); if (quick) list.insertBefore(d.placeholder, quick); else list.appendChild(d.placeholder); }
  }

  async function endDrag(commit: boolean) {
    const d = ui.dragging;
    if (!d) return;
    ui.dragging = null;
    window.clearInterval(d.lockTimer);
    window.removeEventListener("blur", d.onBlur);
    try { d.sourceEl.releasePointerCapture(d.pointerId); } catch { /* released */ }
    document.body.classList.remove("bd-dragging-body");
    d.ghost.remove();
    d.sourceEl.classList.remove("bd-card--dragging");
    d.sourceEl.dataset.dragged = "1";
    setTimeout(() => { delete d.sourceEl.dataset.dragged; }, 0);
    const targetEl = d.target, targetKind = d.targetKind;
    setTarget(d, null, null);
    const card = state.cards[d.id];

    if (d.sub) {
      if (!commit || d.outside || !card || !targetKind) { await send([{ op: "unlock", id: d.id }], { silent: true }); renderBoardView(); return; }
      const targetId = targetEl?.dataset.id;
      const targetCol = targetEl?.dataset.col;
      if (targetKind === "card" && targetId) {
        await send([{ op: "upsert", card: { id: d.id, parent: targetId } }]);
        showToast(`${d.id} is now a subtask of ${targetId}`);
      } else if (targetKind === "column" && targetCol) {
        const ops: Op[] = [{ op: "upsert", card: { id: d.id, parent: null } }];
        if (targetCol !== card.column) ops.push({ op: "move", id: d.id, column: targetCol });
        await send(ops);
        showToast(`${d.id} is a card of its own in ${colLabel(targetCol)}`);
      }
      return;
    }

    const column = d.placeholder?.closest<HTMLElement>(".bd-column");
    const list = d.placeholder?.parentElement;
    if (!commit || d.outside || !column || !list || !card || !d.placeholder) {
      d.placeholder?.remove();
      await send([{ op: "unlock", id: d.id }], { silent: true });
      return;
    }
    const targetCol = column.dataset.col!;
    const laneStory = column.dataset.story;
    const siblings = Array.from(list.children).filter((c) => c !== d.placeholder && c !== d.sourceEl && (c as HTMLElement).classList.contains("bd-card")) as HTMLElement[];
    const idx = Array.from(list.children).filter((c) => c !== d.sourceEl).indexOf(d.placeholder);
    const after = siblings[idx - 1] ? state.cards[siblings[idx - 1].dataset.id!] : undefined;
    const next = siblings[idx] ? state.cards[siblings[idx].dataset.id!] : undefined;
    let ordinal: number;
    if (after && next) ordinal = (after.ordinal + next.ordinal) / 2;
    else if (next) ordinal = next.ordinal - 0.5;
    else if (after) ordinal = after.ordinal + 0.5;
    else ordinal = 0;
    d.placeholder.remove();
    const ops: Op[] = [];
    const storyChange = laneStory !== undefined && (card.story ?? "") !== laneStory;
    if (storyChange) ops.push({ op: "upsert", card: { id: d.id, story: laneStory || null } });
    const samePlace = targetCol === d.fromCol && (after?.id ?? null) === d.prevId && (next?.id ?? null) === d.nextId;
    if (!samePlace) ops.push({ op: "move", id: d.id, column: targetCol, ordinal });
    if (!ops.length) { await send([{ op: "unlock", id: d.id }], { silent: true }); return; }
    const res = await send(ops);
    if (res.ok && card.column !== targetCol && !res.notes?.length) showToast(`${d.id} → ${colLabel(targetCol)}`);
  }

  // -- header controls --

  function setView(view: typeof ui.view) {
    ui.view = view;
    container.querySelectorAll(".bd-tab").forEach((t) => { const on = (t as HTMLElement).dataset.view === view; t.classList.toggle("is-active", on); t.setAttribute("aria-selected", String(on)); });
    container.querySelector(".bd-btn--settings")?.classList.toggle("is-active", view === "access");
  }

  // The name is changed where people and settings live.
  container.querySelector<HTMLButtonElement>(".bd-actor")!.addEventListener("click", () => {
    if (!actor) { askForName(); return; }
    setView("access"); renderAll(); mainEl.querySelector<HTMLInputElement>(".bd-access__name-input")?.focus();
  });
  container.querySelector<HTMLButtonElement>(".bd-btn--settings")!.addEventListener("click", () => { setView(ui.view === "access" ? "board" : "access"); renderAll(); });
  // A redraw during an IME composition would end it; the redraw waits instead.
  const onCompStart = () => { ui.composing = true; };
  const onCompEnd = () => { ui.composing = false; if (ui.pendingRender) { ui.pendingRender = false; setTimeout(() => renderAll(), 0); } };
  container.addEventListener("compositionstart", onCompStart);
  container.addEventListener("compositionend", onCompEnd);
  teardowns.push(() => { container.removeEventListener("compositionstart", onCompStart); container.removeEventListener("compositionend", onCompEnd); });
  const searchInput = container.querySelector<HTMLInputElement>(".bd-search")!;
  let searchTimer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { ui.search = searchInput.value.trim(); if (ui.view === "board") renderBoardView(); else if (ui.view === "stories") renderStoriesView(); }, 120);
  });
  container.querySelectorAll<HTMLButtonElement>(".bd-tab").forEach((tab) => tab.addEventListener("click", () => { setView(tab.dataset.view as typeof ui.view); renderAll(); }));
  // Decisions, in the Decisions view and in the open ticket: one set of listeners on the card, so redraws never add a second.
  cardEl.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const summary = target.closest(".bd-decide__attachments > summary");
    const details = summary?.parentElement;
    if (details instanceof HTMLDetailsElement) {
      const sec = details.closest<HTMLElement>("[data-ask-card]");
      const draft = sec ? noteDraft(sec, true) : undefined;
      if (draft) draft.open = !details.open;
    }
    const b = target.closest<HTMLElement>("button, [data-card-open]");
    if (!b || !cardEl.contains(b) || (b instanceof HTMLButtonElement && b.disabled)) return;
    const sec = b.closest<HTMLElement>("section.bd-decide[data-ask-card]");
    const inbox = b.closest<HTMLElement>(".bd-dc");
    if (sec && b.matches("[data-note-remove]")) {
      const draft = noteDraft(sec);
      if (draft) draft.files.splice(Number(b.dataset.noteRemove), 1);
      syncNoteMedia();
      sec.querySelector<HTMLInputElement>(".bd-decide__note-files")?.focus();
      setAskStatus(`q:${sec.dataset.askCard}`, { state: "idle", text: "Image removed" });
      return;
    }
    if (sec && b.matches(".bd-decide__go")) { void submitAsk(sec); return; }
    if (sec && b.matches(".bd-decide__drop, .bd-decide__keep")) { void dropOrKeep(sec, b.matches(".bd-decide__drop")); return; }
    if (b.matches(".bd-decide__name")) { askForName(); return; }
    if (b.matches(".bd-decide__inbox")) {
      setView("decisions"); renderAll();
      mainEl.querySelector<HTMLElement>(`.bd-dc__item[data-dc-key="q:${CSS.escape(b.dataset.card ?? "")}"] .bd-dc__title`)?.focus();
      return;
    }
    if (b.matches("[data-decision-act]") && (inbox || drawerEl.contains(b))) { void reportAct(b, !!inbox); return; }
    if (!inbox) return;
    if (b.matches(".bd-dc__reqgo")) void answerInbox(b.dataset.req ?? "");
    else if (b.matches(".bd-dc__review")) openReview();
    else if (b.matches("[data-dc-dismiss]")) {
      const key = b.dataset.dcDismiss;
      const i = ui.dcSaved.findIndex((d) => d.key === key);
      if (i >= 0) ui.dcSaved.splice(i, 1);
      ui.dcFocus = "";
      renderAll();
      focusDecisions();
    } else if (b.matches("[data-card-open]")) openDrawer("card", b.dataset.cardOpen!);
  });
  cardEl.addEventListener("change", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !t.matches(".bd-decide__radio, .bd-decide__note-files")) return;
    const sec = t.closest<HTMLElement>("section.bd-decide[data-ask-card]");
    if (!sec) return;
    const key = `q:${sec.dataset.askCard}`;
    if (t.matches(".bd-decide__note-files")) {
      const picked = Array.from(t.files ?? []);
      t.value = "";
      if (!picked.length) return;
      const draft = noteDraft(sec, true);
      if (!draft) return;
      if (draft.files.length + picked.length > NOTE_IMAGE_COUNT || picked.some((file) => !file.size || file.size > NOTE_IMAGE_LIMIT)) {
        setAskStatus(key, { state: "error", text: "Choose up to two images, each no larger than 4 MB." });
        return;
      }
      draft.files.push(...picked);
      ui.askDraft.set(key, draft.ref);
      syncNoteMedia();
      setAskStatus(key, { state: "idle", text: `${draft.files.length} ${draft.files.length === 1 ? "image" : "images"} ready to attach` });
      return;
    }
    ui.askDraft.set(key, t.dataset.ref ?? "");
    for (const box of sec.querySelectorAll<HTMLInputElement>(".bd-decide__consent")) box.checked = false;
    syncReplacements();
    for (const n of cardEl.querySelectorAll(`section.bd-decide[data-ask-card="${CSS.escape(sec.dataset.askCard ?? "")}"] .bd-decide__changed`)) n.remove();
    const label = t.closest(".bd-decide__opt")?.querySelector(".bd-decide__optlabel")?.textContent ?? t.value;
    setAskStatus(key, { state: "idle", text: `Ready to save: ${label}` });
  });
  cardEl.addEventListener("input", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.matches(".bd-decide__note-video")) {
      const sec = t.closest<HTMLElement>("[data-ask-card]");
      const draft = sec ? noteDraft(sec, true) : undefined;
      if (draft && sec) { draft.video = t.value; ui.askDraft.set(`q:${sec.dataset.askCard}`, draft.ref); }
      return;
    }
    if (!(t instanceof HTMLTextAreaElement)) return;
    const sec = t.closest<HTMLElement>("section.bd-decide[data-ask-card]");
    if (sec && t.matches(".bd-decide__answer") && !ui.askDraft.has(`q:${sec.dataset.askCard}`)) ui.askDraft.set(`q:${sec.dataset.askCard}`, sec.dataset.askRef ?? "");
  });
  cardEl.addEventListener("keydown", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement) || e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
    const sec = t.closest<HTMLElement>("section.bd-decide[data-ask-card]");
    if (sec && t.matches(".bd-decide__answer")) { e.preventDefault(); void submitAsk(sec); }
    else if (t.matches(".bd-dc__reqtext")) { e.preventDefault(); void answerInbox(t.dataset.req ?? ""); }
  });
  container.querySelector<HTMLButtonElement>(".bd-btn--ask")!.addEventListener("click", (e) => askAi(null, e.currentTarget as HTMLElement));
  container.querySelector<HTMLButtonElement>(".bd-btn--feed")!.addEventListener("click", () => { ui.feedOpen = !ui.feedOpen; renderFeed(); });
  // Rare actions live in one menu, so the header shows only what is used every day.
  container.querySelector<HTMLButtonElement>(".bd-btn--more")!.addEventListener("click", (e) => {
    const btn = e.currentTarget as HTMLElement;
    const r = btn.getBoundingClientRect();
    menu.show(r.left, r.bottom + 4, [
      ...(sheetMode() ? [
        { label: "Filter tickets…", onClick: () => { void askText(btn, "Show tickets that contain", "words in the title or text", "Filter").then((q) => { if (q === null) return; ui.search = q.trim(); searchInput.value = ui.search; setView("board"); renderAll(); }); } },
        { label: "Ask AI…", onClick: () => askAi(null, btn) },
        { separator: true, label: "" },
      ] : []),
      { label: "Download…", onClick: () => openDownload(btn) },
      { label: "What the icons mean", onClick: () => openLegend(btn) },
    ]);
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || ui.review) return;
    if (ui.dragging) { void endDrag(false); return; }
    if (!ui.drawer || menu.isOpen() || pop.isOpen()) return;
    const t = document.activeElement;
    if (t instanceof HTMLElement && drawerEl.contains(t) && t.matches("input, textarea, select")) { e.preventDefault(); t.blur(); drawerEl.focus?.(); return; }
    void leaveDrawer().then((ok) => { if (ok) closeDrawer(); });
  };
  document.addEventListener("keydown", onKey);
  teardowns.push(() => document.removeEventListener("keydown", onKey));
  const onPop = () => {
    if (!ui.drawer) { syncTicketParam(null); return; }
    if (drawerDirty()) {
      try { history.pushState({ bdDrawer: true }, ""); } catch { /* sandboxed */ }
      syncTicketParam(ui.drawer.id);
      void leaveDrawer().then((ok) => { if (ok) closeDrawer(); });
    } else closeDrawer();
  };
  window.addEventListener("popstate", onPop);
  teardowns.push(() => window.removeEventListener("popstate", onPop));
  const onUnload = () => markSeen();
  window.addEventListener("beforeunload", onUnload);
  teardowns.push(() => window.removeEventListener("beforeunload", onUnload));

  // -- polling --

  const intervalMs = Math.max(((payload.interval ?? 2) * 1000), 1000);
  const pollTimer = window.setInterval(() => { void sync(); }, intervalMs);
  const tickTimer = window.setInterval(() => {
    if (ui.dragging) return;
    if (orbSignature() !== renderedOrbs) renderAll(); else if (ui.view === "board") renderSummary();
  }, 30_000);
  teardowns.push(() => { window.clearInterval(pollTimer); window.clearInterval(tickTimer); });
  // At most eight orbs move at once: those of the most recently active agents.
  let orbCapQueued = false;
  const orbCap = new MutationObserver(() => {
    if (orbCapQueued) return;
    orbCapQueued = true;
    requestAnimationFrame(() => {
      orbCapQueued = false;
      [...container.querySelectorAll<HTMLElement>(".bd-avatar.is-working")].sort((a, b) => Number(b.dataset.orbAt) - Number(a.dataset.orbAt))
        .slice(8).forEach((el) => el.classList.remove("is-working"));
    });
  });
  orbCap.observe(container, { childList: true, subtree: true });
  teardowns.push(() => orbCap.disconnect());
  teardowns.push(() => { if (ui.dragging) void endDrag(false); });

  containerAny.__bdTeardown = () => { while (teardowns.length) { try { teardowns.pop()?.(); } catch { /* ignored */ } } };

  if (!payload.theme && typeof matchMedia === "function") {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => {
      themeName = mq.matches ? "gray-copilot" : "corporate";
      const t = resolveTheme(themeName, themeOverrides);
      if (t) applyTheme(container, t);
      syncThemeExtras();
      destroyCharts();
      renderAll();
    };
    mq.addEventListener("change", onScheme);
    teardowns.push(() => mq.removeEventListener("change", onScheme));
  }

  // ?ticket=ID opens that ticket (or story) once the board has loaded; the id may be in any case.
  function openLinked() {
    const asked = params.get("ticket")?.trim() ?? "";
    if (!asked || !bootstrapped) return;
    const want = asked.toLowerCase();
    const card = Object.keys(state.cards).find((k) => k.toLowerCase() === want);
    const story = card ? undefined : Object.keys(state.stories).find((k) => k.toLowerCase() === want);
    if (card) {
      openDrawer("card", card);
      mainEl.querySelector<HTMLElement>(`.bd-card[data-id="${CSS.escape(card)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if (story) openDrawer("story", story);
    else { showToast(`This board has no ticket ${asked.slice(0, 40)}`, true); syncTicketParam(null); }
  }

  renderAll();
  void sync().then(() => { openLinked(); join(); });

  addHtmlExportButton(cardEl, () => `${downloadStem()} board`, (clone) => {
    clone.querySelectorAll<HTMLElement>(".bd-drawer, .bd-feed, .bd-header__right, .bd-quickadd, .bd-column__add, .bd-card__more, .bd-banner, .bd-colnav, .bd-toasts").forEach((el) => el.remove());
    clone.querySelectorAll<HTMLElement>(".bd-columns, .bd-lanes, .bd-column__cards, .bd-insights, .bd-stories").forEach((el) => { el.style.overflow = "visible"; el.style.maxHeight = "none"; });
  });
  // The Download menu owns the PNG entry; the generic export icon would duplicate it.
  cardEl.querySelector<HTMLElement>(".export-btn")?.setAttribute("hidden", "");
}

registerChart("board", "render_board", renderBoard);
