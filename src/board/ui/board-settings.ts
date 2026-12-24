// The People and settings screen: board members, roles, AI permissions, the agents' guide and board settings; changes go through the host's actions.
import { escapeHtml } from "../../charts/shared.js";
import type { ActorKind, BoardState, EstimateUnit, Op, OpResult, Policy, Role } from "./board.js";

/** Someone the screen lists, with what they own and work on now. */
export interface SettingsPerson { id: string; kind: ActorKind | "unknown"; owns: number; working: number; }

/** What the screen reads from the board page and the actions it may take. */
export interface SettingsHost {
  readonly state: BoardState;
  /** The name typed in this browser; empty until someone joins. */
  readonly me: string;
  readonly readOnly: boolean;
  readonly admin: boolean;
  readonly role: Role;
  /** Whether this browser can save a passkey. */
  readonly passkeys: boolean;
  /** Open collapsible boxes, kept across redraws. */
  readonly details: Record<string, boolean>;
  readonly kinds: ReadonlyArray<{ id: string; label: string }>;
  readonly pastWorkerCount: number;
  people(): SettingsPerson[];
  avatar(id: string, size: number, live?: boolean): string;
  /** The name people see for an actor. */
  name(id: string): string;
  ago(iso: string | undefined, nowMs?: number): string;
  unitName(unit: EstimateUnit): string;
  send(ops: Op[], opts?: { silent?: boolean }): Promise<OpResult>;
  toast(message: string, isError?: boolean): void;
  confirm(anchor: HTMLElement, message: string, okLabel: string, danger?: boolean): Promise<boolean>;
  popover(anchor: HTMLElement, html: string, cls: string): void;
  savePasskey(): void;
  wireNameInput(input: HTMLInputElement): void;
}

/** Draws the screen into root and wires its controls. */
export function renderSettings(root: HTMLElement, host: SettingsHost): void {
  const { state, me: actor, readOnly, admin } = host;
  const nowMs = Date.now();
  // The request and appointment drawn on screen: the buttons act on these, never on newer ones.
  const shownOffer = state.pmOffer && Date.parse(state.pmOffer.expiresAt) > nowMs ? { ...state.pmOffer } : null;
  const shownPm = state.projectManager?.actor ?? null;
  const people = host.people();
  const ais = people.filter((x) => x.kind === "ai").map((x) => x.id);
  const roleOf = (id: string, kind: SettingsPerson["kind"]): string => {
    if (state.roles[id] === "blocked") return "blocked";
    if (kind === "ai") return "ai";
    if (state.mode === "personal") return "admin";
    return state.roles[id] ?? (state.admin === id ? "admin" : "viewer");
  };
  const activityCount = (id: string) => state.activity.filter((a) => a.actor === id).length;
  const rows = people.map(({ id, kind, owns, working }) => {
    const a = state.actors[id];
    const role = roleOf(id, kind);
    const bound = state.mode === "shared" && kind === "human" && (state.boundNames ?? []).includes(id);
    const reused = kind === "ai" && (a?.chatChanges ?? 0) > 0
      ? `<span class="bd-access__prov" title="${escapeHtml(`Work under this name came from a different chat ${a!.chatChanges} time${a!.chatChanges === 1 ? "" : "s"}. An AI name is a label any chat can use: it does not prove which AI wrote.`)}">name used from more than one chat</span>` : "";
    const control = kind === "unknown" ? `<span class="bd-access__role">has not joined yet</span>` : admin && id !== actor
      ? (kind === "ai"
        ? `<select data-role="${escapeHtml(id)}"><option value="" ${role !== "blocked" ? "selected" : ""}>allowed</option><option value="blocked" ${role === "blocked" ? "selected" : ""}>blocked</option></select>`
        : `<select data-role="${escapeHtml(id)}" ${state.mode === "personal" ? "disabled title=\"Roles apply on shared boards\"" : ""}><option value="viewer" ${role === "viewer" ? "selected" : ""}>viewer</option><option value="editor" ${role === "editor" ? "selected" : ""}>editor</option><option value="admin" ${role === "admin" ? "selected" : ""}>admin</option><option value="blocked" ${role === "blocked" ? "selected" : ""}>blocked</option></select>`)
      : `<span class="bd-access__role bd-access__role--${role}">${role}${id === actor ? " (you)" : ""}</span>`;
    return `
      <tr class="${role === "blocked" ? "is-blocked" : ""}">
        <td>${host.avatar(id, 22, true)} <span class="bd-access__name">${escapeHtml(host.name(id))}</span>${id === state.admin ? ` <span class="bd-access__tag">board admin</span>` : ""}${bound ? ` <span class="bd-access__tag" title="This name is tied to the browser that first used it">tied to a browser</span>${admin && id !== actor ? ` <button type="button" class="bd-btn bd-btn--small" data-release="${escapeHtml(id)}" title="Let this name be used from another browser (e.g. a new computer)">Release</button>` : ""}` : ""}${reused}</td>
        <td><span class="bd-access__kind bd-access__kind--${kind}">${kind === "ai" ? "AI" : kind === "human" ? "human" : "not yet written"}</span></td>
        <td>${control}</td>
        <td class="bd-access__num">${owns}</td>
        <td class="bd-access__num">${working}</td>
        <td class="bd-access__num">${activityCount(id)}</td>
        <td class="bd-access__when">${a ? host.ago(a.lastSeen, nowMs) : "never wrote"}</td>
      </tr>`;
  }).join("");
  const p = state.policy;
  const pol = (key: keyof Policy, label: string) => `<label><input type="checkbox" data-pol="${key}" ${p[key] ? "checked" : ""} ${admin ? "" : "disabled"}> ${label}</label>`;
  const lc = state.lifecycle;
  // Focused Project Manager control before this redraw, to restore it or move focus to the heading.
  const pmFocusCls = (["bd-pm-appoint", "bd-pm-dismiss", "bd-pm-revoke"] as const).find((c) => document.activeElement instanceof HTMLElement && root.contains(document.activeElement) && document.activeElement.classList.contains(c)) ?? null;
  const pmTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const pmPrompt = "Request the Project Manager role on this board and show me the reference.";
  const pmExpired = !!state.pmOffer && !shownOffer;
  const pmAsk = `<p class="bd-access__text">To appoint one, paste this to the AI in its chat: <q class="bd-pm-prompt">${escapeHtml(pmPrompt)}</q></p>`;
  const pmBody = (shownOffer
    ? `<div class="bd-pm-offer"><p class="bd-pm-offer__who"><strong>${escapeHtml(host.name(shownOffer.actor))}</strong> has asked ${shownPm === shownOffer.actor ? "to keep the role from a new or reloaded chat" : "to be appointed"}.</p><p class="bd-pm-offer__ref"><span class="bd-pm-offer__label">Request reference</span><code class="bd-pm-ref">${escapeHtml(shownOffer.id.slice(0, 8))}</code></p><p class="bd-access__text">Compare it with the reference in the AI chat and appoint only if they match. This is not the one-time setup code that starts a board. The request lapses at <strong>${escapeHtml(pmTime(shownOffer.expiresAt))}</strong>.</p></div>`
    : "")
    + (shownPm ? `<p class="bd-pm-current"><strong>${escapeHtml(host.name(shownPm))}</strong> is the Project Manager.</p>` : "")
    + (!shownOffer && admin && (pmExpired || !shownPm) ? `${pmExpired ? `<p class="bd-pm-expired" role="status">The request${state.pmOffer ? ` from <strong>${escapeHtml(host.name(state.pmOffer.actor))}</strong>` : ""} expired at ${escapeHtml(pmTime(state.pmOffer!.expiresAt))}. Nothing was appointed.</p>` : `<p class="bd-access__text">No Project Manager appointed.</p>`}${pmAsk}` : "")
    + (!shownOffer && !admin && !shownPm ? `<p class="bd-access__text">No Project Manager appointed. The board owner can ask an AI to request the role.</p>` : "")
    + (admin && (shownOffer || shownPm) ? `<p class="bd-pm-actions">${shownOffer ? `<button type="button" class="bd-btn bd-btn--small bd-pm-appoint">Appoint Project Manager</button> <button type="button" class="bd-btn bd-btn--small bd-pm-dismiss">Dismiss request</button>` : ""}${shownPm ? `<button type="button" class="bd-btn bd-btn--small bd-pm-revoke">Revoke appointment</button>` : ""}</p>` : "");
  root.innerHTML = `
    <div class="bd-access">
      <section class="bd-access__sec">
        <h3>You</h3>
        <div class="bd-access__you">${actor ? host.avatar(actor, 30) : ""}<input class="bd-access__name-input" value="${escapeHtml(actor)}" placeholder="Your name" maxlength="40" spellcheck="false">${actor && (state.boundNames ?? []).includes(actor) ? `<button type="button" class="bd-btn bd-btn--small bd-access__pair">Add another browser</button>${host.passkeys ? ` <button type="button" class="bd-btn bd-btn--small bd-access__passkey" title="With a passkey (Windows Hello, your phone or a password manager) you get your name back in any browser, even without this one">${(state.passkeyNames ?? []).includes(actor) ? "Add another passkey" : "Add a passkey"}</button>` : ""}` : ""}</div>
        ${actor ? `<p class="bd-access__text">You are ${host.role} on this ${state.mode} board. Your name belongs to this browser; Add another browser pairs it with a second one.</p>` : readOnly ? `<p class="bd-access__text">This link only shows the board; nothing can be changed from it.</p>`
          : state.setupRequired ? `<p class="bd-access__text">This board has no owner yet. Use Start the board at the top of the page: the first person to join owns it, with a one-time setup code from the computer the board runs on.</p>`
          : `<p class="bd-access__text">Type your name and press Enter to take part. Until then you can look around; nothing you do is saved.</p>`}
        ${actor && host.passkeys && (state.boundNames ?? []).includes(actor) && !(state.passkeyNames ?? []).includes(actor) ? `<p class="bd-access__text bd-access__nopk">No passkey yet: if this browser forgets you, you will need another paired browser or recovery from this computer.</p>` : ""}
      </section>
      <section class="bd-access__sec">
        <h3>People and AIs on this board</h3>
        <details data-keep="join" ${host.details.join ? "open" : ""}><summary>How people and AIs join</summary><p class="bd-access__text">The first person to join a new board owns it, with a one-time setup code made on the computer the board runs on. After that, humans join by opening the board page and typing a name; on a shared board they start as viewers until the admin promotes them, and a name stays tied to the browser that used it first. The page is served on this computer only (localhost): someone on another computer joins by running mcp-dashboards against the same state file, for example in a shared network folder. AIs join the first time they write through the MCP tools; their kind is decided by that channel, never by the name. Blocked means every write is refused.</p></details>
        <table class="bd-access__table">
          <thead><tr><th>Who</th><th>Kind</th><th>Role</th><th class="bd-access__num">Owns</th><th class="bd-access__num">Working on</th><th class="bd-access__num">Changes</th><th>Last seen</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="bd-empty">Nobody yet.</td></tr>`}</tbody>
        </table>
        ${host.pastWorkerCount ? `<p class="bd-access__text">${host.pastWorkerCount} past ${host.pastWorkerCount === 1 ? "worker" : "workers"} hidden. Their work stays in ticket history.</p>` : ""}
      </section>
      <section class="bd-access__sec bd-pm-sec">
        <h3 class="bd-pm-title" tabindex="-1">AI Project Manager</h3>
        <p class="bd-access__text">The Project Manager can organize unstarted work, drop tickets without deleting their history, correct unprotected dependencies, and request independent reviews. It can rearrange To Do cards on screen; that does not start any work or change what agents pick up next. It cannot approve work on your behalf.</p>
        ${pmBody}
      </section>
      <section class="bd-access__sec">
        <h3>Board mode</h3>
        <div class="bd-access__mode">
          <label><input type="radio" name="bd-mode" value="personal" ${state.mode === "personal" ? "checked" : ""} ${admin ? "" : "disabled"}><span><b>Personal</b>: one human (the admin) and any number of AIs</span></label>
          <label><input type="radio" name="bd-mode" value="shared" ${state.mode === "shared" ? "checked" : ""} ${admin ? "" : "disabled"}><span><b>Shared</b>: many humans with roles; the admin marks the tickets the AI may work on${state.admin ? ` (admin: ${escapeHtml(state.admin)})` : ""}</span></label>
        </div>
      </section>
      <section class="bd-access__sec">
        <h3>What the AI may do</h3>
        <div class="bd-policy">
          ${pol("aiNeedsApproval", "Tickets need an \"AI may work on this\" mark before the AI touches them")}
          ${pol("aiCanComplete", "The AI may complete tickets itself (otherwise it hands them to Review and a human approves)")}
          ${pol("aiCanDelete", "The AI may delete tickets and stories")}
          ${pol("requireDescription", "The AI must write all four description sections before starting or handing in a ticket")}
          ${pol("humanReviewForBugs", "A bug needs a human review before it can be completed")}
          ${pol("aiPeerReview", "AI review: an AI that did not do the work reviews every ticket in Review and says how closely you need to look; work an AI did needs its pass before you approve")}
          ${pol("aiAutoPick", "The AI may take unowned To Do tickets on its own (otherwise only the ones you give it)")}
          <div class="bd-policy__row">Reviewer agents: ${ais.map((id) => `<label><input type="checkbox" data-pollist="aiReviewers" value="${escapeHtml(id)}" ${(p.aiReviewers ?? []).includes(id) ? "checked" : ""} ${admin ? "" : "disabled"}> ${escapeHtml(host.name(id))}</label>`).join(" ") || "no agent yet"}</div>
          <p class="bd-access__text">A reviewer agent is given every ticket that waits for an AI review, never its own work, and its board watcher wakes its chat for them. Agents that hand work in then leave the review to it. With none, the agent handing in starts a reviewer of its own.</p>
          <div class="bd-policy__row">Screen checker agents: ${ais.map((id) => `<label><input type="checkbox" data-pollist="screenCheckers" value="${escapeHtml(id)}" ${(p.screenCheckers ?? []).includes(id) ? "checked" : ""} ${admin ? "" : "disabled"}> ${escapeHtml(host.name(id))}</label>`).join(" ") || "no agent yet"}</div>
          <p class="bd-access__text">A screen checker agent opens the screens nobody saw (a screen check proven in words only, or a check not proven) on work in Review, never its own, and takes its own new picture. If the screen does not match, the work goes back to the agent. Its board watcher wakes it; add --once to the watcher for a daily sweep.</p>
          <details class="bd-policy__autobox" data-keep="auto" ${host.details.auto ?? p.autoComplete ? "open" : ""}>
          <summary>Advanced: let pre-approved work complete without you <span class="bd-policy__state">${p.autoComplete ? "on" : "off"}</span></summary>
          <div class="bd-policy__auto">
            ${pol("autoComplete", "Pre-approved work completes without me: when a trusted reviewer passes it with high confidence and advises only a quick look, its owner AI may complete it, and the board does after the wait below")}
            <div class="bd-policy__row">Pre-approved kinds: ${host.kinds.map(({ id: k, label }) => `<label><input type="checkbox" data-pollist="autoCompleteKinds" value="${k}" ${p.autoCompleteKinds.includes(k) ? "checked" : ""} ${admin ? "" : "disabled"}> ${label}</label>`).join(" ")}</div>
            <div class="bd-policy__grid">
              <label for="bd-pol-maxest">Largest ticket it covers (${escapeHtml(host.unitName(state.estimateUnit))})</label><input id="bd-pol-maxest" type="number" data-pol="autoCompleteMaxEstimate" value="${p.autoCompleteMaxEstimate}" min="0" max="100" step="0.5" ${admin ? "" : "disabled"}>
              <label for="bd-pol-after">The board completes it after (hours)</label><input id="bd-pol-after" type="number" data-pol="autoCompleteAfterHours" value="${p.autoCompleteAfterHours}" min="1" max="168" ${admin ? "" : "disabled"}>
              <label for="bd-pol-sample">Still show me every nth one (0: none)</label><input id="bd-pol-sample" type="number" data-pol="autoCompleteSampleEvery" value="${p.autoCompleteSampleEvery}" min="0" max="100" ${admin ? "" : "disabled"}>
            </div>
            <div class="bd-policy__row">Trusted reviewers: ${ais.map((id) => `<label><input type="checkbox" data-pollist="trustedReviewers" value="${escapeHtml(id)}" ${p.trustedReviewers.includes(id) ? "checked" : ""} ${admin ? "" : "disabled"}> ${escapeHtml(host.name(id))}</label>`).join(" ") || "no agent yet"}</div>
            <p class="bd-access__text">Trust only reviewers you run yourself, each in its own session: a pass from the session that did the work (a helper agent it started) never counts, and an agent could still brief a reviewer it launches elsewhere. Reopening work that completed without you takes its reviewer off this list.</p>
          </div>
          </details>
          <div class="bd-policy__grid">
            <label for="bd-pol-silence">A claim with no declared hours ends after this many hours without a write from its agent</label><input id="bd-pol-silence" type="number" data-pol="claimSilenceHours" value="${p.claimSilenceHours}" min="0.25" max="72" step="0.25" ${admin ? "" : "disabled"}>
            <label for="bd-pol-max">… or after this many hours at most</label><input id="bd-pol-max" type="number" data-pol="claimMaxHours" value="${p.claimMaxHours}" min="1" max="168" ${admin ? "" : "disabled"}>
            <label for="bd-pol-reviewwait">A person may approve without an AI review after this many hours</label><input id="bd-pol-reviewwait" type="number" data-pol="aiReviewWaitHours" value="${p.aiReviewWaitHours ?? 24}" min="0" max="168" ${admin ? "" : "disabled"}>
            <label for="bd-pol-words">Description word limit</label><input id="bd-pol-words" type="number" data-pol="maxDescriptionWords" value="${p.maxDescriptionWords}" min="50" max="5000" ${admin ? "" : "disabled"}>
          </div>
          <p class="bd-access__text">A claim with declared hours lasts those hours. When a claim ends, the ticket is free again and the agent's work stays on it; you can still roll a claim back from the ticket's ⋯ menu while it runs.</p>
        </div>
        <p class="bd-access__text">Per ticket: the empty owner circle (or the A key) gives a ticket to the AI; right-click for "AI may work on this" and "Hide from the AI". These rules bind the AI; a human can still approve, send back or move anything.</p>
      </section>
      <section class="bd-access__sec">
        <h3>Guide for the agents</h3>
        <p class="bd-access__text">Your working agreement with every AI on this board, shown at the top of its digest whenever it changes. For example: run the tests before handing in, link the pull request, ask before touching the billing code.</p>
        <textarea class="bd-access__guide" rows="4" maxlength="2000" placeholder="How agents should work on this board" ${admin ? "" : "readonly"}>${escapeHtml(state.guide?.text ?? "")}</textarea>
        ${admin ? `<div class="bd-pop__actions"><button type="button" class="bd-btn bd-btn--primary bd-btn--small bd-access__guide-save">Save guide</button>${state.guide ? `<span class="bd-pop__hint">Last set by ${escapeHtml(state.guide.by)} ${host.ago(state.guide.at, nowMs)}</span>` : ""}</div>` : ""}
      </section>
      <section class="bd-access__sec">
        <h3>Board settings</h3>
        <label class="bd-access__setting">Board name <input class="bd-access__title" value="${escapeHtml(state.title)}" maxlength="300" ${admin ? "" : "disabled"}></label>
        <label class="bd-access__setting">Estimates count <select data-setting="estimateUnit" ${admin ? "" : "disabled"}>${(["points", "hours", "days"] as EstimateUnit[]).map((u) => `<option value="${u}" ${state.estimateUnit === u ? "selected" : ""}>${host.unitName(u)}</option>`).join("")}</select></label>
        <p class="bd-access__text">Story points are relative effort (a 2 is about twice a 1); hours and days are time. Every card shows the unit.</p>
        <div class="bd-policy bd-access__rooms">${pol("roomsEnabled", "Discussion rooms: AIs can debate one question in a room you can read and join (the Rooms tab)")}</div>
        <p class="bd-access__text">${p.roomsEnabled ? "Off hides the Rooms tab once no room is left; rooms that already exist stay readable." : Object.keys(state.rooms ?? {}).length ? "Off: existing rooms remain available in the Rooms tab." : "Off: the Rooms tab is hidden and no room can be opened."}</p>
      </section>
      <section class="bd-access__sec">
        <h3>Board lifecycle</h3>
        <div class="bd-lifecycle">
          <button type="button" class="bd-btn ${lc.status === "hot" ? "is-active" : ""}" data-lc="hot" ${admin ? "" : "disabled"}>Keep open</button>
          <button type="button" class="bd-btn ${lc.status === "cold" ? "is-active" : ""}" data-lc="cold" ${admin ? "" : "disabled"}>Close</button>
          <button type="button" class="bd-btn bd-btn--danger ${lc.status === "archived" ? "is-active" : ""}" data-lc="archived" ${admin ? "" : "disabled"}>Archive</button>
        </div>
        <p class="bd-access__text">Open: live. Closed: kept and read-only, reopen any time. Archived: read-only; automatic deletion after 14 days unopened is planned and not built yet, so nothing is deleted today. The page link stays the same across restarts and Claude sessions. Board id <code>${escapeHtml(state.boardId)}</code>, v${state.version}.</p>
      </section>
    </div>`;
  // A re-render removes focused inputs and fires "change" with half-typed text: only act on inputs still on the page.
  const nameInput = root.querySelector<HTMLInputElement>(".bd-access__name-input")!;
  host.wireNameInput(nameInput);
  if (readOnly) nameInput.disabled = true;
  // Redraws the screen to put a declined change back.
  const redraw = () => {
    const top = root.querySelector<HTMLElement>(".bd-access")?.scrollTop ?? 0;
    renderSettings(root, host);
    const view = root.querySelector<HTMLElement>(".bd-access");
    if (view) view.scrollTop = top;
  };
  // After a redraw: a surviving focused Project Manager control regains focus; a removed one hands it to the heading.
  const pmHeading = () => root.querySelector<HTMLElement>(".bd-pm-title");
  if (pmFocusCls) (root.querySelector<HTMLElement>(`.${pmFocusCls}`) ?? pmHeading())?.focus({ preventScroll: true });
  // After an action: focus goes to the heading only if nothing else holds it and this screen is still shown.
  const settleFocus = (cancelledOpener?: HTMLElement) => {
    const h = pmHeading();
    const a = document.activeElement;
    if (!h || !h.isConnected || !root.isConnected) return;
    if (!a || a === document.body || !a.isConnected) {
      (cancelledOpener?.isConnected ? cancelledOpener : h).focus({ preventScroll: true });
    }
  };
  root.querySelector<HTMLButtonElement>(".bd-pm-appoint")?.addEventListener("click", async (e) => {
    if (!shownOffer) return;
    const opener = e.currentTarget as HTMLElement;
    if (!(await host.confirm(opener, `Let ${host.name(shownOffer.actor)} manage routine work on this board? Appoint only if its chat shows reference ${shownOffer.id.slice(0, 8)}.`, "Appoint"))) {
      settleFocus(opener);
      return;
    }
    await host.send([{ op: "pm_appoint", offer: shownOffer.id }]);
    settleFocus();
  });
  root.querySelector<HTMLButtonElement>(".bd-pm-dismiss")?.addEventListener("click", async () => {
    if (shownOffer) await host.send([{ op: "pm_dismiss", offer: shownOffer.id }]);
    settleFocus();
  });
  root.querySelector<HTMLButtonElement>(".bd-pm-revoke")?.addEventListener("click", async (e) => {
    if (!shownPm) return;
    const opener = e.currentTarget as HTMLElement;
    if (!(await host.confirm(opener, `Revoke ${shownPm}'s Project Manager appointment?`, "Revoke"))) {
      settleFocus(opener);
      return;
    }
    await host.send([{ op: "pm_revoke", actor: shownPm }]);
    settleFocus();
  });
  root.querySelectorAll<HTMLDetailsElement>("details[data-keep]").forEach((d) => d.addEventListener("toggle", () => { host.details[d.dataset.keep!] = d.open; }));
  root.querySelector<HTMLButtonElement>(".bd-access__pair")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLElement;
    const r = await host.send([{ op: "pair_start" }], { silent: true });
    const code = r.notes?.find((n) => n.startsWith("pairing code "))?.slice(13);
    if (!r.ok || !code) { host.toast(r.message ?? "Could not make a pairing code", true); return; }
    host.popover(btn, `<div class="bd-pop__title">Pairing code for ${escapeHtml(actor)}</div><div class="bd-pair__code">${escapeHtml(code.split(" ")[0])}</div><div class="bd-pop__hint">In the other browser, open this board, type your name, and enter this code when asked. It works once, for 10 minutes.</div>`, "bd-pop--pair");
  });
  root.querySelector<HTMLButtonElement>(".bd-access__passkey")?.addEventListener("click", () => { host.savePasskey(); });
  root.querySelectorAll<HTMLButtonElement>("[data-release]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await host.confirm(b, `Release the name "${b.dataset.release}"? Whoever types it next, in any browser, gets it.`, "Release", true))) return;
    await host.send([{ op: "release_name", actor: b.dataset.release! }]);
  }));
  root.querySelector<HTMLButtonElement>(".bd-access__guide-save")?.addEventListener("click", async () => {
    const ta = root.querySelector<HTMLTextAreaElement>(".bd-access__guide");
    if (!ta) return;
    const r = await host.send([{ op: "guide", text: ta.value.trim() || null }]);
    if (r.ok) host.toast("Guide saved; every agent sees it on its next read");
  });
  root.querySelectorAll<HTMLSelectElement>("[data-role]").forEach((s) => s.addEventListener("change", async () => {
    const value = s.value;
    const who = s.dataset.role!;
    const shown = host.name(who);
    const refocus = () => root.querySelector<HTMLElement>(`select[data-role="${CSS.escape(who)}"]`)?.focus();
    const msg = value === "blocked" ? `Block ${shown}? Every change ${shown} tries is refused until you unblock them.`
      : value === "admin" ? `Make ${shown} the board admin? You stay on as an editor.`
      : `Make ${shown} ${value ? `an ${value === "editor" ? "editor" : value}` : "allowed again"}?`;
    if (!(await host.confirm(s, msg, value === "blocked" ? "Block" : value === "admin" ? "Hand over" : "Change", value === "blocked" || value === "admin"))) { redraw();refocus(); return; }
    await host.send([{ op: "role", actor: who, role: (value || null) as Role | null }]);
    refocus();
  }));
  root.querySelectorAll<HTMLInputElement>('input[name="bd-mode"]').forEach((r) => r.addEventListener("change", async () => {
    if (!r.checked) return;
    const msg = r.value === "shared" ? "Make this board shared? Others who join start as viewers, and the AI only works on tickets marked for it." : "Make this board personal? Only you (the admin) can change it; other people can no longer write.";
    if (!(await host.confirm(r, msg, "Switch"))) { redraw();root.querySelector<HTMLElement>('input[name="bd-mode"]:checked')?.focus(); return; }
    await host.send([{ op: "set_mode", mode: r.value as "personal" | "shared" }]);
  }));
  root.querySelectorAll<HTMLInputElement>("[data-pollist]").forEach((i) => i.addEventListener("change", async () => {
    if (!i.isConnected) return;
    const key = i.dataset.pollist!;
    const values = [...root.querySelectorAll<HTMLInputElement>(`[data-pollist="${key}"]`)].filter((x) => x.checked).map((x) => x.value);
    await host.send([{ op: "set_policy", policy: { [key]: values } as Partial<Policy> }]);
  }));
  root.querySelectorAll<HTMLInputElement>("[data-pol]").forEach((i) => i.addEventListener("change", async () => {
    if (!i.isConnected) return;
    const key = i.dataset.pol!;
    const value = i.type === "checkbox" ? i.checked : Number(i.value);
    const r = await host.send([{ op: "set_policy", policy: { [key]: value } as Partial<Policy> }]);
    if (!r.ok && i.type === "checkbox") {
      const now = root.querySelector<HTMLInputElement>(`input[data-pol="${key}"]`);
      if (now) now.checked = now.defaultChecked;
    }
  }));
  const titleInput = root.querySelector<HTMLInputElement>(".bd-access__title");
  titleInput?.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const v = titleInput.value.trim();
    if (v && v !== host.state.title) { const r = await host.send([{ op: "settings", title: v }]); if (r.ok) host.toast("Board renamed"); }
  });
  root.querySelector<HTMLSelectElement>('[data-setting="estimateUnit"]')?.addEventListener("change", async (e) => {
    const sel = e.currentTarget as HTMLSelectElement;
    const unit = sel.value as EstimateUnit;
    const refocus = () => root.querySelector<HTMLElement>('[data-setting="estimateUnit"]')?.focus();
    if (!(await host.confirm(sel, `Count estimates in ${host.unitName(unit)}? Every card's number stays, only its unit changes.`, "Change"))) { redraw();refocus(); return; }
    await host.send([{ op: "settings", estimateUnit: unit }]);
    refocus();
  });
  root.querySelectorAll<HTMLButtonElement>("[data-lc]").forEach((b) => b.addEventListener("click", async () => {
    const status = b.dataset.lc as "hot" | "cold" | "archived";
    if (status === "archived" && !(await host.confirm(b, "Archive this board? It becomes read-only until someone reopens it.", "Archive", true))) return;
    await host.send([{ op: "lifecycle", status }]);
  }));
}
