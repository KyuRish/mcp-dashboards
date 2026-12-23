"""Check that quiet chat workers leave settings without hiding an active worker."""
from playwright.sync_api import expect, sync_playwright

from board_ui_smoke import become_owner, open_board, post, start_harness

proc, env = start_harness()
try:
    board = env["boards"]["setup"]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx, page, errors = open_board(browser, board)
        page.clock.install()
        page.reload()
        page.wait_for_selector(".bd-card", timeout=15000)
        become_owner(page, env, board, "Morgan")
        page.wait_for_selector(".bd-actor__name:has-text('Morgan')", timeout=10000)
        for actor, ops in [
            ("coordinator/quiet", [{"op": "comment", "id": "T-1", "text": "The totals are ready to check."}]),
            ("coordinator/active", [{"op": "claim", "id": "T-2", "hours": 3}]),
        ]:
            reply = post(env["bridge"], "/agent-op", {"boardId": board["boardId"], "actor": actor, "ops": ops})
            assert reply.get("ok"), reply
        page.locator(".bd-btn--settings").click()
        names = page.locator(".bd-access__table")
        expect(names.get_by_text("AI-coordinator/quiet", exact=True)).to_be_visible(timeout=10000)
        expect(names.get_by_text("AI-coordinator/active", exact=True)).to_be_visible()
        page.clock.fast_forward(61 * 60 * 1000)
        expect(page.get_by_text("1 past worker hidden.", exact=False)).to_be_visible()
        expect(names.get_by_text("AI-coordinator/quiet", exact=True)).to_have_count(0)
        expect(names.get_by_text("AI-coordinator/active", exact=True)).to_be_visible()
        expect(names.get_by_text("AI-coordinator", exact=True)).to_be_visible()
        assert not errors, errors
        ctx.close()
        browser.close()
finally:
    proc.stdin.close()
    proc.wait(timeout=20)

print("PASS: quiet worker hidden, owning chat and live worker kept, no page errors")
