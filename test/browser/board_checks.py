"""Stable check editing through the human page."""
import sys
from playwright.sync_api import sync_playwright
from board_ui_smoke import (OUT, become_owner, check, open_board, post,
                            read_state, results, shot, start_harness, wait_toast)


def test_checks(browser, env):
    b = env["boards"]["checks"]
    ctx, page, errors = open_board(browser, b)
    become_owner(page, env, b, "Morgan")
    assert wait_toast(page, r"owner of this board"), "owner setup failed"
    page.locator('.bd-card[data-id="K-1"]').click()
    page.locator(".bd-doc__edit").click()
    shot(page, "28-check-editor-before-1440")
    if not check(page.locator(".bd-checkedit__row").count() == 2,
                 "Edit offers keyed requirement rows rather than a free-text list"):
        ctx.close()
        return
    row = page.locator('.bd-checkedit__row[data-check-id="K1"]')
    row.scroll_into_view_if_needed()
    shot(page, "31-keyed-check-rows-1440")
    field = row.locator(".bd-checkedit__text")
    field.fill("")
    wording = "The download includes a readable heading"
    for i, part in enumerate((wording[:17], wording[17:])):
        field.type(part, delay=100)
        r = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [
            {"op": "comment", "id": "K-1", "text": f"Inspecting the download, note {i + 1}."}
        ]})
        assert r.get("ok"), r
    page.wait_for_timeout(2200)
    check(field.input_value() == wording, "a keyed requirement draft survives polls and concurrent comments")
    row.locator(".bd-checkedit__picture").check()
    page.locator('.bd-checkedit__row[data-check-id="K2"] .bd-checkedit__remove').click()
    page.locator(".bd-checkedit__add").click()
    added = page.locator('.bd-checkedit__row:not([data-check-id]) .bd-checkedit__text')
    added.type("The download includes a row count", delay=70)
    page.wait_for_timeout(2200)
    check(page.locator(".bd-checkedit__row").count() == 2 and added.input_value() == "The download includes a row count",
          "adding and removing rows survives polling without resurrecting a removed check")
    page.locator('.bd-form__actions button[type="submit"]').click()
    assert wait_toast(page, r"Saved K-1"), "keyed edit did not save"
    state = read_state(b)
    checks = state["cards"]["K-1"]["checks"]
    first = next(k for k in checks if k["id"] == "K1")
    check(first["text"] == wording and first.get("revision") == 2 and first.get("picture") is True,
          "editing wording and picture keeps K1 and advances its revision once", first)
    check(not first.get("evidence"), "changed requirements never inherit the old proof as current")
    check([k["id"] for k in checks] == ["K1", "K3"], "removed K2 is not recycled for a new requirement", checks)
    check("needs proof" in page.locator(".bd-drawer").inner_text().lower(), "the page makes the new revision's missing proof explicit")
    check("needs alignment" in page.locator('.bd-card[data-id="K-1"]').inner_text().lower(),
          "the card face flags revised proof even without a decision record")
    shot(page, "29-check-editor-after-1440")
    page.locator("[data-check-history]").click()
    check("heading check: pass" in page.locator('[data-check-version="K1@1"]').inner_text(),
          "the earlier requirement and its proof remain readable after revision")
    check("Removed check" in page.locator('[data-check-version="K2@1"]').inner_text(),
          "a removed check remains explicitly labelled in history")
    page.locator('[data-check-version="K1@1"]').scroll_into_view_if_needed()
    shot(page, "32-check-history-1440")
    page.locator('[data-check="K1"]').click()
    page.locator(".bd-proof__text").type("Opened the download and read the heading at normal zoom.", delay=45)
    page.locator(".bd-proof__go").click()
    assert wait_toast(page, r"K1 proven"), "current revision proof did not save"
    current = next(k for k in read_state(b)["cards"]["K-1"]["checks"] if k["id"] == "K1")
    check(current.get("evidence", {}).get("revision") == 2, "the page submits proof for the revision it actually opened", current)
    page.set_viewport_size({"width": 390, "height": 844})
    page.locator(".bd-doc__edit").click()
    page.locator('.bd-checkedit__row[data-check-id="K1"]').scroll_into_view_if_needed()
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: the keyed editor has no sideways page scroll")
    page.locator('.bd-checkedit__row[data-check-id="K1"] .bd-checkedit__text').click()
    page.keyboard.press("Tab")
    check(page.evaluate("document.activeElement.classList.contains('bd-checkedit__picture')"), "390: keyboard navigation reaches the picture control after its requirement")
    shot(page, "33-keyed-check-editor-mobile-390")
    check(not errors, "keyed edits and revised proof have no page errors", errors)
    ctx.close()
    ctx, page, errors = open_board(browser, b, width=390, height=844, query="?view=readonly")
    page.locator('.bd-card[data-id="K-1"]').click()
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: revised checks have no sideways page scroll")
    shot(page, "30-check-revisions-mobile-390")
    check(not errors, "390: revised checks have no page errors", errors)
    ctx.close()


def main():
    proc, env = start_harness()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            try:
                test_checks(browser, env)
            except Exception as exc:
                check(False, "check revision journey raised", repr(exc))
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
