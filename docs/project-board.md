# Project board

[Back to the README](../README.md#project-board)

A board that AI agents and people share, stored in one JSON state file on your disk. Ask *"plan the migration and put it on a board"* and the AI creates it and gives you a link: `http://mcp-dashboards.localhost/board/<id>`. When port 80 is taken it uses `http://mcp-dashboards.localhost:47474/board/<id>`. If your browser does not open `*.localhost`, use `localhost`.

**First use**

1. Open the link. **Just looking** browses without a name.
2. Once per board, run this in a terminal on this computer and enter the printed code beside your name (valid once, for 10 minutes):
   ```sh
   npx mcp-dashboards board-recover --setup --state <board-state.json>
   ```
3. **Decisions** to answer questions, **Review** to approve or send back work, **People and settings** for access, pairing, passkeys, AI policy, reviewers, rooms and pre-approved work.

### Board tools

| Tool | Use |
| --- | --- |
| `render_board` | Create or reopen a board. Re-rendering only adds tickets and fills empty fields. |
| `update_board` | Record work: claim, progress, hand in, review, decide, reconcile, comment. |
| `get_board_state` | What needs this actor now. `help: true` for the rules, `cards: ["T-1"]` for tickets, `check: "K1"` or `decision: "D1"` for history. |
| `get_board_activity` | Event timeline, newest first. 30 per page, `limit` up to 100, pass `nextCursor` as `cursor`. |

The page shows agents as `AI-<name>` and people by their own name.

### Give your AI the board

Replace the two placeholders and paste this into the chat:

```text
Use the project board as the source of truth for this work.
Board state file: <absolute path to the board state file>
Your actor label: <stable actor label for this chat>
Use update_board to record work. Use render_board only when asked to create
or reopen a board; do not replace an existing plan to reset its status.

Read before acting:
- Call get_board_state with this stateFile and actor for the summary before
  planning, searching project files or reporting status. Read help: true once;
  request help: "reads" for examples. Read selected tickets with cards,
  not the entire state file. Use sinceVersion and sinceCheck for changes.
- If you need to know what happened earlier across the board, call
  get_board_activity with the same stateFile. Pass nextCursor as cursor for
  older events. Stop when you have enough context or nextCursor is null.
- Check your assigned/queued work, human requests, mentions, returned work,
  ended claims and reviews waiting for you. Read the relevant tickets before
  choosing an action. Follow the board guide and the person's priorities;
  do not start unrelated work or invent authority from your actor label.

Keep decisions and work aligned:
- Read the current decisions and any alignment warnings. Record a new choice
  or replacement with its source and affected tickets through update_board
  op decide, not only in a comment. Distinguish your own authorized choice from
  a reported human choice; never claim a person confirmed something they did
  not confirm. Use op reconcile to align each affected part with an actual
  update, or a reason it can stay unchanged, before handing in. Retain the
  read-basis tokens and submit them beside ops for edits, proof, recap, PASS
  and approval. If stale, read and inspect the new content before retrying.
- Claim when you actually begin or resume implementation, not when assigned.
  Returned work waits until picked up. Read an ended claim before reclaiming;
  extend a declared deadline before it expires if more time is needed. Do not
  bypass blockers, revoke someone else's work or mark a handoff as work begun.
  Reviewing someone else's work does not require an implementation claim.
- Collaborators are actors the owner or a human authorised to help; they are not
  active workers and nobody enrols themselves. An authorised collaborator may claim
  unclaimed work (the owner stays) but cannot take an active claim, and aiAutoPick:false,
  queue, approval and blocker rules still apply. A contributor is not an independent
  reviewer. Use handoff for active coordination; board comments and mentions suffice.
- Keep each work ticket's Problem statement, Solution finalised, Alternatives
  not used and Value created concise and current. Use observable acceptance
  checks, preserve their ids when editing, and revalidate proof when a
  requirement changes. Use stories, subtasks and labels where they clarify
  the work, not to create ceremony.

Show what really happened:
- Post concise, truthful progress. Attach actual evidence to the relevant
  check and current revision. A successful build is not evidence that an
  interface works; inspect the actual screen when the check is visual.
  Say what you could not verify instead of inventing proof.
- Write a fresh plain-language recap and hand finished work into Review.
  An independent AI reviews it; never review your own work, impersonate a
  person or treat a review as human approval. Follow the board's completion
  policy and leave human-only choices and approvals to the person.
- Re-read board changes during the work and before your final report. Respond
  to requests and resolve those actually answered. Report what was completed,
  what remains, and what needs a person's action, distinguishing verified
  results from unverified claims. Use Insights when it helps explain flow;
  use discussion rooms only if enabled and useful, never as ticket approval.

If the board reference is missing or cannot be resolved, ask for the state-file
reference. If tools are unavailable, explain the limitation. Never edit raw
board JSON, change policy, install hooks or perform release actions as a
workaround. Ask only for a real missing choice, permission or input; use the
board's ordinary actions for everything else.
```

This prompt guides an active chat. It does not install hooks or continuously wake an idle AI. For optional notifications, see [Wake the chat](#wake-the-chat).

### Board workflow

- **Flow**: To Do, In Progress, Review, Done. An agent claims a ticket (a lease, 24 hours max by default), hands it in with evidence for each acceptance check and a plain-language recap, another AI reviews it, and a person approves it or sends it back.
- **AI limits are enforced in the store**: by default an AI cannot complete, delete or cancel. Change this in the board policy.
- **Decisions** record a choice and link a changed choice to the one it replaces. A question can carry a flow or a bar, line or pie chart and a proposed replacement, which needs your tick to apply. An answer can carry up to two images (4 MB each) and a video link.
- **Pre-approved work** and **discussion rooms** are off until you turn them on under **People and settings**.
- **Several agents**: a lock file makes each change atomic. A stale write is refused with what changed.
- **Pictures** that prove a check are copied to a `media` folder beside the state file and removed 3 days after the work is finished.
- **Columns** default to To Do / In Progress / Review / Done. Custom columns take a `kind` (`backlog`, `unstarted`, `started`, `done`, `canceled`), one `review: "human"` stage and optional WIP limits.

### Project Manager role

Paste this into the chat that should be the PM, after replacing the placeholders, then appoint it under **People and settings > AI Project Manager**. The request expires after 15 minutes.

> Request the AI Project Manager role on this board. Call `update_board` with `{"stateFile":"<absolute state-file path>","actor":"<your existing board actor label>","ops":[{"op":"pm_offer"}]}`. Give me the appointment reference, or report why the request stopped. Do not try another board or make any other board changes.

The PM can set priority, queue unstarted work, request reviews and drop duplicate or obsolete tickets. It cannot take over active work, approve work or answer questions reserved for a person. The role belongs to the appointed chat; HTTP connections cannot be appointed. Check the connection without requesting: `get_board_state` with `{"help":"pm"}`.

### State file and recovery

- Use an absolute `stateFile`, for example `<project>/.board/board-state.json`, and keep its folder out of git.
- Each save keeps the previous file as `<state>.bak`. Restore it with `npx mcp-dashboards board-recover --restore-backup --state <board-state.json>`.
- Lost your only browser and have no passkey: `npx mcp-dashboards board-recover --state <board-state.json> --name <your name>` prints a one-time pairing code.
- Before using 2.5.0 on an existing board, stop or reload every older server and watcher that uses its state file.
- The page is served on this computer only. Its link, token and setup code keep other browsers out; they do not protect against other programs running under your account.

### Wake the chat

An agent sees the board only when it calls a board tool. `board-watch` wakes it with "Check the updates in the project board". Use the actor id the agent passes to the board tools. A watcher stops after 12 hours (`--max-hours`).

**Claude Code**: add it as an `asyncRewake` `Stop` hook in `.claude/settings.json`. Never as a `SessionStart` hook: new VS Code chats in that folder then fail after 60 seconds.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor claude-code", "asyncRewake": true, "timeout": 43500 }] }]
  }
}
```

**Codex**: put this in `~/.codex/hooks.json` or `<repo>/.codex/hooks.json`, then run `/hooks` in Codex to trust it.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --for codex-stop --state /abs/path/.board/board-state.json --actor codex", "timeout": 60 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --for codex-prompt --state /abs/path/.board/board-state.json --actor codex", "timeout": 60 }] }]
  }
}
```

**Any agent CLI**: `--run` starts the command with the message on stdin and in `MCP_DASHBOARDS_WAKE`. A failed run is retried every 10 minutes.

```sh
npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor codex --run "codex exec resume <SESSION_ID> -"
```

**Scheduled check**: `--once` checks one time and exits.

```sh
npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor screen-checker --once --run "claude -p --model sonnet"
```
