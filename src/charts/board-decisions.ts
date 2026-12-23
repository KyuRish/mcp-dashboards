// Decisions view builders and the question form shared with the ticket; board.ts owns state, writes and wiring.

import { noteMediaFields } from "./board-note-fields.js";

export interface ProofImage { file: string; type: string; bytes: number; removed?: string }
export interface AskOption { id: string; label: string; detail?: string; image?: ProofImage; video?: string }
/** A ticket question (board-model AskedDecision). */
export interface CardAsk {
  ask: string; by: string; at: string; ref?: string; context?: string;
  options?: AskOption[]; recommended?: string; recommendationReason?: string;
  image?: ProofImage; video?: string;
  explainer?: Explainer; showStatusPath?: false;
  replacement?: { replaces: string[]; choice?: string; detail: string };
}

/** Data-only help above an answer (board-model AskExplainer). */
export type Explainer =
  | { kind: "flow"; title?: string; caption?: string; nodes: Array<{ id: string; label: string }>; edges: Array<{ from: string; to: string; label?: string }>; decisionPoint?: string }
  | { kind: "bar" | "line" | "pie"; title?: string; caption?: string; labels: string[]; series: Array<{ label: string; values: number[] }> };

/** The ref an answer names: the server's ref for a structured question, its time for a plain one. */
export const askRef = (d: CardAsk): string => d.ref ?? d.at;

export type AskState = "idle" | "saving" | "saved" | "error" | "changed" | "taken";
export interface AskStatus { state: AskState; text: string }

/** A clip's board link, pending, or unavailable. */
export type ClipLink = { href: string } | "loading" | "gone";

export interface AskHost {
  esc(s: string): string;
  rich(s: string): string;
  shot(img: ProofImage, caption: string, size: "lg" | "sm" | "card"): string;
  /** key is an option id, or "" for the clip of the whole question. */
  clip(card: string, key: string): ClipLink;
  /** The name people see for an actor. */
  name(id: string): string;
}

export interface PathStep { step: "work" | "wait" | "done"; label: string; text: string; state: "past" | "current" | "next" }

export function pathHtml(h: AskHost, steps: PathStep[]): string {
  return `<ol class="bd-dpath" aria-label="Where this decision stands">${steps.map((s) => `<li class="bd-dpath__step is-${s.state}" data-step="${s.step}"${s.state === "current" ? ` aria-current="step"` : ""}><span class="bd-dpath__dot" aria-hidden="true"></span><span class="bd-dpath__label">${h.esc(s.label)}</span><span class="bd-dpath__text">${h.esc(s.text)}</span></li>`).join("")}</ol>`;
}

export function clipHtml(h: AskHost, card: string, key: string, label: string): string {
  const c = h.clip(card, key);
  if (typeof c === "object") return `<a class="bd-decide__clip" href="${h.esc(c.href)}" target="_blank" rel="noopener noreferrer" aria-label="${h.esc(`Open clip for ${label} in a new tab`)}">Open clip</a>`;
  if (c === "loading") return `<span class="bd-decide__clip is-off" data-clip-card="${h.esc(card)}" data-clip-key="${h.esc(key)}" data-clip-label="${h.esc(label)}">Clip link loading</span>`;
  return `<span class="bd-decide__clip is-gone">Clip not available here</span>`;
}

// A still and a deliberate link: nothing loads the video until a person opens it.
function mediaHtml(h: AskHost, card: string, key: string, label: string, image?: ProofImage, video?: string): string {
  if (!image && !video) return "";
  const still = image ? `<figure class="bd-decide__fig">${h.shot(image, label, "sm")}<figcaption>${video ? "Clip still" : "Picture"}</figcaption></figure>` : "";
  const clip = video ? `${image ? "" : `<span class="bd-decide__cliplabel">Clip</span>`}${clipHtml(h, card, key, label)}` : "";
  return `<div class="bd-decide__media"${key ? "" : ` data-option=""`}>${still}${clip}</div>`;
}

/** Text equivalent of an explainer for screen readers, reduced motion or a failed renderer. */
function explainerText(h: AskHost, x: Explainer): string {
  const esc = h.esc;
  if (x.kind === "flow") {
    const label = (id: string) => x.nodes.find((n) => n.id === id)?.label ?? id;
    return `<ol class="bd-explain__steps">${x.nodes.map((n) => {
      const out = x.edges.filter((e) => e.from === n.id).map((e) => `${esc(label(e.to))}${e.label ? ` (${esc(e.label)})` : ""}`);
      return `<li>${esc(n.label)}${x.decisionPoint === n.id ? ` <span class="bd-explain__dp">decision point</span>` : ""}${out.length ? `, then ${out.join(" or ")}` : ""}</li>`;
    }).join("")}</ol>`;
  }
  return `<table class="bd-explain__table"><thead><tr><th scope="col">Category</th>${x.series.map((s) => `<th scope="col">${esc(s.label)}</th>`).join("")}</tr></thead><tbody>${x.labels.map((l, i) => `<tr><th scope="row">${esc(l)}</th>${x.series.map((s) => `<td>${esc(String(s.values[i]))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

/** The explainer mount point above the answer box plus the same content as text; empty when none. */
export function explainerHtml(h: AskHost, card: string, scope: "main" | "drawer", x: Explainer | undefined): string {
  if (!x) return "";
  const esc = h.esc;
  const tag = x.kind === "flow" ? "Illustrative flow" : `Example ${x.kind} chart`;
  return `<section class="bd-explain" data-explain-card="${esc(card)}" data-explain-scope="${scope}" data-explain-kind="${x.kind}" aria-label="${esc(`${tag}${x.title ? `: ${x.title}` : ""}`)}">
      <div class="bd-explain__head"><span class="bd-explain__tag">${esc(tag)}</span>${x.caption ? `<span class="bd-explain__caption">${esc(x.caption)}</span>` : ""}</div>
      <div class="bd-explain__slot"${x.kind === "flow" ? "" : ' aria-hidden="true"'}></div>
      <details class="bd-explain__text" data-explain-text="${esc(`${scope}:${card}`)}"><summary>${x.kind === "flow" ? "Read the flow as steps" : "Read the values as a table"}</summary>${explainerText(h, x)}</details>
    </section>`;
}

/** What the page can show of the decisions a proposal would replace. */
export interface ReplaceView {
  current: Array<{ id: string; text: string; scope: string[] }>;
  /** Targets this page cannot show as governing. */
  missing: string[];
  /** Changes when the question or a target changes, so a ticked agreement never carries over. */
  sig: string;
}

const scopeText = (entry: string): string => entry.replace(":", " ");

/** The proposed replacement: current records beside the change, and an unticked consent control. */
export function replacementHtml(h: AskHost, o: AskFormOpts, d: CardAsk, view: ReplaceView): string {
  const r = d.replacement;
  if (!r) return "";
  const esc = h.esc;
  const ids = r.replaces.join(", ");
  const label = d.options?.find((x) => x.id === r.choice)?.label;
  const current = view.current.map((c) => {
    const other = c.scope.filter((s) => s.split(":")[0] !== o.card);
    return `<p><b>${esc(c.id)}</b> ${h.rich(c.text)}${other.length ? ` <span class="bd-replace__scope">Also covers ${esc(other.map(scopeText).join(", "))}</span>` : ""}</p>`;
  }).join("");
  const may = !o.blocked;
  const consent = !may ? "" : view.missing.length
    ? `<p class="bd-decide__blocked">${esc(view.missing.join(", "))} no longer governs here, so this replacement cannot be applied. Ask ${esc(h.name(d.by))} to revise it.</p>`
    : `<label class="bd-replace__consent"${r.choice ? " hidden" : ""}><input type="checkbox" class="bd-decide__consent" data-card="${esc(o.card)}" data-sig="${esc(view.sig)}"> I agree: ${esc(ids)} is replaced by this change. It stays in the history.</label>`;
  return `<section class="bd-replace" data-replace-choice="${esc(r.choice ?? "")}" aria-label="Proposed change to a decision in force">
      <h5 class="bd-replace__h">Proposed change to a decision in force</h5>
      <div class="bd-dc__compare">
        <div class="bd-dc__current"><span class="bd-dc__cmph">In force now</span>${current || `<p>Not shown on this page.</p>`}</div>
        <div class="bd-dc__proposed"><span class="bd-dc__cmph">Proposed instead</span><p>${h.rich(r.detail)}</p></div>
      </div>
      <p class="bd-replace__applies">${label ? `Applies if you choose "${esc(label)}".` : "Applies to your written answer."} ${label ? `Any other choice, or a written alternative, leaves ${esc(ids)} in force.` : `It is only saved with your agreement.`}</p>
      <p class="bd-replace__stays" hidden>This choice leaves ${esc(ids)} in force.</p>
      ${consent}
    </section>`;
}

export interface AskFormOpts {
  card: string;
  ask: CardAsk;
  /** Keeps the radio groups of the Decisions view and the ticket apart. */
  scope: "main" | "drawer";
  /** Why this person cannot answer; empty when they can. */
  blocked: string;
  /** Offer the name prompt next to the reason. */
  nameButton?: boolean;
  /** The question asks to drop the ticket: Drop it or Keep it. */
  drop?: boolean;
  /** Drawer header (trusted html) and question text, when not under an inbox title. */
  heading?: string;
  path: string;
  status?: AskStatus;
  /** The question changed under a draft answer. */
  changed: boolean;
  busy: boolean;
  replace?: ReplaceView;
}

export function askFormHtml(h: AskHost, o: AskFormOpts): string {
  const d = o.ask, ref = askRef(d), esc = h.esc, may = !o.blocked;
  const options = d.options?.length ? d.options : undefined;
  const card = `data-card="${esc(o.card)}"`;
  const optHtml = (opt: AskOption): string => {
    const rec = d.recommended === opt.id;
    const text = `<span class="bd-decide__opttext"><span class="bd-decide__optlabel">${esc(opt.label)}</span>${rec ? `<span class="bd-decide__rec">Recommended</span>` : ""}${opt.detail ? `<span class="bd-decide__optdetail">${esc(opt.detail)}</span>` : ""}${rec && d.recommendationReason ? `<span class="bd-decide__recwhy">Why recommended: ${esc(d.recommendationReason)}</span>` : ""}</span>`;
    const pick = may
      ? `<label class="bd-decide__pick"><input type="radio" class="bd-decide__radio" name="${esc(`ask-${o.scope}-${o.card}`)}" value="${esc(opt.id)}" ${card} data-ref="${esc(ref)}">${text}</label>`
      : `<div class="bd-decide__pick">${text}</div>`;
    return `<div class="bd-decide__opt${rec ? " is-rec" : ""}" data-option="${esc(opt.id)}">${pick}${mediaHtml(h, o.card, opt.id, opt.label, opt.image, opt.video)}</div>`;
  };
  const choices = options ? `<fieldset class="bd-decide__choices"><legend class="bd-decide__legend">${may ? "Choose one" : "The choices"}</legend><div class="bd-decide__opts">${options.map(optHtml).join("")}</div></fieldset>` : "";
  const st = o.status ?? { state: "idle" as const, text: "" };
  const statusHtml = `<span class="bd-decide__status" role="status" data-state="${st.state}">${esc(st.text)}</span>`;
  const answer = !may ? "" : o.drop
    ? `<div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--danger bd-btn--small bd-decide__drop" ${card}>Drop it</button><button type="button" class="bd-btn bd-btn--small bd-decide__keep" ${card}>Keep it</button>${statusHtml}</div><p class="bd-decide__hint">Keep it and an agent may take the ticket again.</p>`
    : `<label class="bd-decide__notel"><span>${options ? `Add a note <span class="bd-decide__opt-hint">(optional)</span>` : "Your answer"}</span><textarea class="bd-decide__answer" ${card} rows="2" maxlength="4000" placeholder="${esc(options ? `Anything ${h.name(d.by)} should know with your choice` : `It goes to ${h.name(d.by)} and is kept as a decision record`)}"></textarea></label>
      ${noteMediaFields(`${card} data-ref="${esc(ref)}"`)}
      <label class="bd-decide__changes"><input type="checkbox" class="bd-decide__req" ${card}> Changes what must be built</label>
      <div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small bd-decide__go" ${card}${o.busy ? ` disabled aria-busy="true"` : ""}>${options ? "Save decision" : "Send answer"}</button>${statusHtml}</div>
      <p class="bd-decide__hint">If requirements change, earlier proof needs another look. Saving a choice does not approve the work.</p>`;
  const blocked = may ? "" : `<p class="bd-decide__blocked">${esc(o.blocked)}${o.nameButton ? ` <button type="button" class="bd-btn bd-btn--small bd-decide__name">Add your name</button>` : ""}</p>`;
  const changed = o.changed ? `<p class="bd-decide__changed" tabindex="-1">${options ? "The question changed while you were choosing, so your earlier choice was cleared. Read it again and choose." : "The question changed while you were answering. Read it again; your text is kept."}</p>` : "";
  return `<section class="bd-decide bd-decide--ask" data-ask-card="${esc(o.card)}" data-ask-ref="${esc(ref)}" aria-label="Your call">
    ${o.heading ? `${o.heading}<div class="bd-decide__ask">${h.rich(d.ask)}</div>` : ""}
    ${d.context ? `<p class="bd-decide__why">${h.rich(d.context)}</p>` : ""}
    ${d.showStatusPath === false ? "" : o.path}
    ${mediaHtml(h, o.card, "", "The question", d.image, d.video)}
    ${changed}${choices}${o.drop || !o.replace ? "" : replacementHtml(h, o, d, o.replace)}${o.drop ? "" : explainerHtml(h, o.card, o.scope, d.explainer)}${answer}${blocked}
  </section>`;
}

/** The decision in force next to the one reported to replace it. */
export function compareHtml(h: AskHost, current: Array<{ id: string; text: string }>, proposed: { id: string; text: string }): string {
  return `<div class="bd-dc__compare">
    <div class="bd-dc__current"><span class="bd-dc__cmph">In force now</span>${current.length ? current.map((c) => `<p><b>${h.esc(c.id)}</b> ${h.rich(c.text)}</p>`).join("") : `<p>Not loaded on this page.</p>`}</div>
    <div class="bd-dc__proposed"><span class="bd-dc__cmph">Reported instead</span><p class="bd-decide__ask"><b>${h.esc(proposed.id)}</b> ${h.rich(proposed.text)}</p></div>
  </div>`;
}

export interface ReportOpts { id: string; card: string; current?: Array<{ id: string; text: string }>; proposed: string; blocked: string; status?: AskStatus; busy: boolean }

export function reportHtml(h: AskHost, o: ReportOpts): string {
  const esc = h.esc;
  const st = o.status ?? { state: "idle" as const, text: "" };
  const attrs = `data-decision-id="${esc(o.id)}" data-card="${esc(o.card)}"${o.busy ? ` disabled aria-busy="true"` : ""}`;
  return `${o.current ? compareHtml(h, o.current, { id: o.id, text: o.proposed }) : ""}
    ${o.blocked ? `<p class="bd-decide__blocked">${esc(o.blocked)}</p>` : `<div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small" data-decision-act="confirm" ${attrs}>Confirm</button><button type="button" class="bd-btn bd-btn--small" data-decision-act="reject" ${attrs}>Reject report</button><span class="bd-decide__status" role="status" data-state="${st.state}">${esc(st.text)}</span></div>
    <p class="bd-decide__hint">${o.current ? "Confirm puts it in force in place of the current choice; Reject report keeps the current choice." : "Confirm makes it a decision in force; Reject report records that it was not accepted."} Neither approves the work.</p>`}`;
}

export interface RequestOpts { id: string; blocked: string; status?: AskStatus; busy: boolean }

export function requestHtml(h: AskHost, o: RequestOpts): string {
  const esc = h.esc;
  if (o.blocked) return `<p class="bd-decide__blocked">${esc(o.blocked)}</p>`;
  const st = o.status ?? { state: "idle" as const, text: "" };
  return `<label class="bd-decide__notel">Your answer<textarea class="bd-decide__answer bd-dc__reqtext" data-req="${esc(o.id)}" rows="2" maxlength="500" placeholder="The AI reads it the next time it looks at the board"></textarea></label>
    <div class="bd-decide__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small bd-dc__reqgo" data-req="${esc(o.id)}"${o.busy ? ` disabled aria-busy="true"` : ""}>Send answer</button><span class="bd-decide__status" role="status" data-state="${st.state}">${esc(st.text)}</span></div>`;
}

export type ItemKind = "question" | "drop" | "report" | "request";
export interface InboxItem { key: string; kind: ItemKind; title: string; meta: string; body: string }
export interface DoneEntry { key: string; tone: "saved" | "taken"; text: string; card?: string; path?: string; fresh: boolean }

export interface InboxOpts {
  items: InboxItem[];
  /** How many wait on this person; 0 when they cannot act. */
  count: number;
  /** Work waiting for approval in the review flow. */
  review: number;
  /** Why this person cannot act here (trusted html), shown once above the list. */
  note: string;
  done: DoneEntry[];
}

const GROUPS: Array<{ kinds: ItemKind[]; title: string }> = [
  { kinds: ["question", "drop"], title: "Questions on tickets" },
  { kinds: ["report"], title: "Reported decisions to confirm" },
  { kinds: ["request"], title: "Questions for anyone on the board" },
];

export function inboxHtml(h: AskHost, o: InboxOpts): string {
  const esc = h.esc;
  const n = o.items.length;
  const countText = o.count ? `${o.count} waiting for you` : n ? `${n} waiting for a person` : "Nothing is waiting";
  const itemHtml = (it: InboxItem) => `<li class="bd-dc__item" data-dc-key="${esc(it.key)}" data-dc-kind="${it.kind}">
      <div class="bd-dc__top"><h4 class="bd-dc__title" tabindex="-1" data-dc-title="${esc(it.key)}">${it.title}</h4><div class="bd-dc__meta">${it.meta}</div></div>
      ${it.body}
    </li>`;
  const groups = GROUPS.map((g, i) => {
    const list = o.items.filter((it) => g.kinds.includes(it.kind));
    return list.length ? `<section class="bd-dc__group" aria-labelledby="bd-dc-g${i}"><h3 class="bd-dc__gh" id="bd-dc-g${i}">${g.title} <span class="bd-dc__gn">${list.length}</span></h3><ol class="bd-dc__list">${list.map(itemHtml).join("")}</ol></section>` : "";
  }).join("");
  const done = o.done.length ? `<section class="bd-dc__saved" aria-label="Just decided"><ul class="bd-dc__donelist">${o.done.map((d) => `<li class="bd-dc__done is-${d.tone}${d.fresh ? " is-new" : ""}" data-dc-key="${esc(d.key)}"><span class="bd-dc__donemark" aria-hidden="true"></span><div class="bd-dc__donebody"><span class="bd-dc__donetext">${esc(d.text)}</span>${d.card ? ` <span class="bd-req__card" data-card-open="${esc(d.card)}">Open ${esc(d.card)}</span>` : ""}${d.path ?? ""}</div><button type="button" class="bd-dc__dismiss" data-dc-dismiss="${esc(d.key)}" aria-label="Dismiss">×</button></li>`).join("")}</ul></section>` : "";
  return `<div class="bd-dc">
    <div class="bd-dc__head">
      <h2 class="bd-dc__h" tabindex="-1">Decisions</h2>
      <p class="bd-dc__count">${esc(countText)}</p>
      ${o.review ? `<button type="button" class="bd-btn bd-btn--small bd-dc__review">Work to review (${o.review})</button>` : ""}
    </div>
    ${o.note ? `<p class="bd-dc__note">${o.note}</p>` : ""}
    ${done}
    ${groups || `<p class="bd-dc__empty">No question, report or request is waiting for a decision.</p>`}
  </div>`;
}
