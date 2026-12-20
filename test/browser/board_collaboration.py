"""Collaboration permission and active work through the human page."""
import sys
from playwright.sync_api import sync_playwright
from board_ui_smoke import (OUT, become_owner, check, open_board, post,
                            read_state, results, shot, start_harness, wait_toast)


def test_collaboration(browser, env):
    b = env["boards"]["setup"]
    created = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "owner-agent", "ops": [
        {"op": "upsert", "card": {"title": "Shared implementation", "owner": "owner-agent",
         "sections": {"problem": "Coordinate shared work.", "solution": "Keep responsibility separate from pickup.",
                      "alternatives": "Use subtasks for parallel work.", "value": "Avoid conflicting implementations."}}}
    ]})
    assert created.get("ok"), created
    ticket = next(c["id"] for c in read_state(b)["cards"].values() if c["title"] == "Shared implementation")
    ctx, page, errors = open_board(browser, b)
    become_owner(page, env, b, "Morgan")
    assert wait_toast(page, r"owner of this board"), "owner setup failed"
    page.locator(f'.bd-card[data-id="{ticket}"]').click()
    page.locator(f'.bd-drawer [data-people="{ticket}"]').first.click()
    shot(page, "collaboration-before-1440")
    if not check(page.locator('input[name="collaborator"]').count() > 0,
                 "People separates collaboration permission from active work"):
        ctx.close()
        return
    check(page.locator('input[name="worker"]').count() == 0,
          "People does not treat a manual working checkbox as collaborator permission")
    field = page.locator('.bd-people__add input')
    field.type("helper-", delay=100)
    changed = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "owner-agent", "ops": [
        {"op": "comment", "id": ticket, "text": "The agreed approach is documented on this ticket."}
    ]})
    assert changed.get("ok"), changed
    page.wait_for_timeout(2200)
    field.type("agent", delay=100)
    check(field.input_value() == "helper-agent", "collaborator input survives polls and another writer")
    field.press("Enter")
    page.locator('input[name="collaborator"][value="helper-agent"]').check()
    page.locator('.bd-people__apply').click()
    page.wait_for_function("() => !document.querySelector('.bd-pop--people')")
    page.wait_for_function("() => document.querySelector('.bd-drawer')?.textContent.includes('helper-agent')")
    state = read_state(b)["cards"][ticket]
    check(state.get("collaborators") == ["helper-agent"] and state.get("owner") == "owner-agent",
          "Apply grants permission while keeping the responsible owner", state)
    check(not state.get("claim") and not state.get("workers"), "granting permission starts nobody")
    shot(page, "collaboration-permission-1440")
    claimed = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "helper-agent", "ops": [
        {"op": "claim", "id": ticket}, {"op": "progress", "id": ticket, "note": "Checking the agreed outcome."}
    ]})
    check(claimed.get("ok"), "the authorised collaborator picks up through the transport", claimed)
    page.wait_for_function("() => document.querySelector('.bd-drawer')?.textContent.includes('Checking the agreed outcome.')")
    state = read_state(b)["cards"][ticket]
    check(state.get("claim", {}).get("by") == "helper-agent" and state.get("owner") == "owner-agent",
          "active pickup does not replace the owner")
    shot(page, "collaboration-active-1440")
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator(f'.bd-drawer [data-people="{ticket}"]').first.click()
    check("Currently working" in page.locator('.bd-pop--people').inner_text(),
          "People names active workers separately from permission")
    check(page.locator('input[name="collaborator"][value="helper-agent"]').is_checked(),
          "390: collaborator permission remains visible during active work")
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"),
          "390: collaboration controls have no sideways page scroll")
    shot(page, "collaboration-people-390")
    page.keyboard.press("Escape")
    check(not errors, "collaboration page has no runtime errors", errors)
    ctx.close()


def main():
    proc, env = start_harness()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            try:
                test_collaboration(browser, env)
            except Exception as exc:
                check(False, "collaboration journey raised", repr(exc))
            browser.close()
    finally:
        try:
            proc.stdin.close()
            proc.wait(timeout=15)
        except Exception:
            proc.kill()
    failed = [r for r in results if not r[0]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed; screenshots in {OUT}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
