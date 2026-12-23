"""Decision actions through the human page and a concurrent MCP writer."""
import base64
import re
import sys
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright
from board_ui_smoke import (OUT, become_owner, check, open_board, post,
                            read_state, results, shot, start_harness, wait_toast)


def test_decisions(browser, env):
    b = env["boards"]["decisions"]
    ctx, page, errors = open_board(browser, b)
    become_owner(page, env, b, "Morgan")
    assert wait_toast(page, r"owner of this board"), "owner setup failed"
    quiet = page.locator(".bd-banner.is-quiet .bd-banner__later")
    if quiet.count() and quiet.is_visible():
        quiet.click()
    page.locator('.bd-card[data-id="C-1"]').click()
    drawer = page.locator(".bd-drawer")
    drawer.wait_for(state="visible")
    shot(page, "21-decision-before-1440")
    record = page.locator(".bd-record")
    record.locator("summary").first.click()
    record.locator(".bd-record__text").type("A draft decision that must not become the answer", delay=45)
    answer = page.locator(".bd-decide").filter(has=page.locator(".bd-decide__go"))
    area = answer.locator(".bd-decide__answer")
    draft = "Yes, read the public guide without changing the requirements."
    for i, part in enumerate((draft[:24], draft[24:45], draft[45:])):
        area.type(part, delay=100)
        r = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [
            {"op": "comment", "id": "C-2", "text": f"Checking the download labels, note {i + 1}."}
        ]})
        assert r.get("ok"), r
    page.wait_for_timeout(2200)
    check(area.input_value() == draft, "Answer keeps a slow draft across polls and concurrent writes", area.input_value())
    check(not answer.locator(".bd-decide__req").is_checked(), "an informational answer is the default")
    answer.locator(".bd-decide__go").click()
    assert wait_toast(page, r"Answer sent to AI-label-worker"), "Answer did not save"
    state = read_state(b)
    chosen = next(d for d in state["decisions"].values() if d.get("answers", {}).get("card") == "C-1")
    check(chosen["text"] == draft and chosen.get("info") is True,
          "Answer saves its own textarea, not the adjacent record draft", chosen)
    check(not state["cards"]["C-1"].get("decision") and not state["cards"]["C-1"].get("align"),
          "one Answer clears the question without invalidating unchanged work")
    shot(page, "22-decision-answer-1440")

    page.keyboard.press("Escape")
    page.locator('.bd-card[data-id="C-2"]').click()
    post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [
        {"op": "comment", "id": "C-2", "text": "Both views are open for a look."}
    ]})
    page.locator(".bd-drawer").get_by_text("Both views are open for a look.").wait_for()
    check(not wait_toast(page, r"C-2 while you were editing", timeout=1.5),
          "a change to an open ticket with nothing typed does not mention unsaved edits")
    record = page.locator(".bd-record")
    record.locator("summary").first.click()
    record.locator(".bd-record__text").type("Use the existing names in both download views.", delay=45)
    record.locator(".bd-record__more > summary").click()
    scope = record.locator(".bd-record__part")
    if check(scope.count() == 1, "recording can target a part of the current ticket"):
        scope.select_option("solution")
        record.locator(".bd-record__scope").type("C-1:solution", delay=60)
        check(record.locator(".bd-record__scope").bounding_box()["height"] <= 48,
              "scope stays a compact single-line control")
        shot(page, "27-decision-scope-options-1440")
        record.locator(".bd-record__go").click()
        assert wait_toast(page, r"Decision recorded"), "scoped decision did not save"
        check(page.locator(".bd-record").get_attribute("open") is None,
              "a saved decision closes its form instead of inviting a duplicate submission")
        state = read_state(b)
        scoped = next(d for d in state["decisions"].values() if d["text"] == "Use the existing names in both download views.")
        check(set(scoped["scope"]) == {"C-2:solution", "C-1:solution"},
              "the saved decision covers only the selected parts on both tickets", scoped)
        row = page.locator('.bd-align__row').filter(has=page.locator(f'[data-align-same][data-d="{scoped["id"]}"]'))
        row.locator(".bd-align__why").type("The existing solution already uses those names.", delay=35)
        row.locator("[data-align-same]").click()
        assert wait_toast(page, r"Kept as it is"), "alignment did not save"
        check(all(a.get("done") for a in read_state(b)["cards"]["C-2"]["align"] if a["d"] == scoped["id"]),
              "a reasoned unchanged disposition aligns that exact part")
        shot(page, "23-decision-alignment-1440")

    page.keyboard.press("Escape")
    page.locator('.bd-card[data-id="C-3"]').click()
    check(page.locator(".bd-record").count() == 1,
          "a person can record a decision on finished work without reopening it")
    check(read_state(b)["cards"]["C-3"]["column"] == "done", "reading finished decisions does not reopen work")
    page.keyboard.press("Escape")
    page.locator('.bd-card[data-id="C-4"]').click()
    page.locator('[data-decision-act="confirm"]').wait_for(state="visible")
    shot(page, "25-review-basis-before-1440")
    read = post(env["bridge"], "/agent-read", {"boardId": b["boardId"], "actor": "filter-checker", "cards": ["C-4"]})
    assert read.get("ok"), read
    token = re.search(r"C-4~[0-9a-z]+\.[0-9a-z]+\.[0-9a-z]+", read["text"])
    assert token, read
    page.locator('[data-decision-act="confirm"]').click()
    assert wait_toast(page, r"D1 accepted"), "report did not confirm"
    read = post(env["bridge"], "/agent-read", {"boardId": b["boardId"], "actor": "filter-checker", "cards": ["C-4"]})
    token = re.search(r"C-4~[0-9a-z]+\.[0-9a-z]+\.[0-9a-z]+", read["text"])
    r = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "filter-checker", "basis": [token.group()], "ops": [
        {"op": "review", "id": "C-4", "verdict": "pass", "summary": "The filter names follow the guide.", "note": "Read the requirements and checked the labels.", "effort": "read", "confidence": "high"}
    ]})
    assert r.get("ok"), r
    page.wait_for_function("() => !!document.querySelector('.bd-drawer__approve')")
    # Recording information must not adopt the newer review token.
    record = page.locator(".bd-record")
    record.locator("summary").first.click()
    record.locator(".bd-record__text").fill("The guide can also be read offline.")
    options = record.locator(".bd-record__more")
    options.locator("summary").click()
    previous = options.element_handle()
    changed = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [
        {"op": "comment", "id": "C-2", "text": "The download names are ready."}
    ]})
    assert changed.get("ok"), changed
    page.wait_for_function("el => !el.isConnected", arg=previous)
    assert options.get_attribute("open") is not None, "More options closed during a board refresh"
    record.locator(".bd-record__info").check()
    record.locator(".bd-record__go").click()
    assert wait_toast(page, r"Decision recorded"), "information did not save"
    page.locator(".bd-drawer__approve").click()
    refused = wait_toast(page, r"changed since|read basis|shown again", timeout=5)
    check(refused is not None and read_state(b)["cards"]["C-4"]["column"] == "review",
          "an information write never refreshes the unseen reviewed-result basis for approval")
    shot(page, "26-review-basis-after-1440")
    meta = page.locator('.bd-decision__rec[data-decision="D1"] .bd-decision__meta').inner_text()
    check("Reported by AI-reporter" not in meta and "Recorded by AI-reporter, confirmed by Morgan" in meta,
          "confirmed provenance distinguishes the AI recorder from the human confirmer", meta)
    check(not errors, "decision actions have no browser page errors", errors)
    ctx.close()

    ctx, page, errors = open_board(browser, b, width=390, height=844, query="?view=readonly")
    page.locator('.bd-card[data-id="C-1"]').click()
    check(page.locator('.bd-decision__rec').filter(has_text=draft).count() == 1, "390: the answer remains readable as a current decision")
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: decision details have no sideways page scroll")
    shot(page, "24-decision-mobile-390")
    check(not errors, "390: decisions have no page errors", errors)
    ctx.close()


def choice_assets(browser, board):
    folder = Path(board["stateFile"]).parent
    posters = [folder / "compact.png", folder / "roomy.png"]
    page = browser.new_page(viewport={"width": 360, "height": 208})
    try:
        for cols, poster in zip((3, 2), posters):
            cards = "".join(f"<article><b>Section {i}</b><span></span><span></span></article>" for i in range(1, 7))
            page.set_content(f"""<meta name="viewport" content="width=device-width">
              <style>*{{box-sizing:border-box}}body{{margin:0;padding:16px;background:#eef0fa;color:#202546;font:13px system-ui}}
              h1{{font-size:15px;margin:0 0 9px}}main{{display:grid;grid-template-columns:repeat({cols},1fr);gap:6px}}
              article{{background:white;border:1px solid #ccd2e6;border-radius:5px;padding:6px}}span{{display:block;width:70%;height:3px;background:#bac3e1;margin-top:4px}}</style>
              <h1>Contents preview</h1><main>{cards}</main>""")
            page.screenshot(path=str(poster))
    finally:
        page.close()
    clip = folder / "preview.webm"
    clip.write_bytes(base64.b64decode(
        "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHLTbuMU6uEElTDZ1OsggEY7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpSrXsYMPQkBNgIxMYXZmNjIuMy4xMDBXQYxMYXZmNjIuMy4xMDAWVK5ryK4BAAAAAAAAP9eBAXPFiIa2z9HS6V8LnIEAIrWcg3VuZIiBAIaFVl9WUDiDgQEj44OEAmJaAOCQsIEguoEYmoECVbCEVbmBARJUw2fXc3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2Mi4zLjEwMHNzsmPAi2PFiIa2z9HS6V8LZ8ihRaOHRU5DT0RFUkSHlExhdmM2Mi4xMS4xMDAgbGlidnB4H0O2ddbngQCjuoEAAIDQAgCdASogABgAAEcIhYWIhYSIAgICdaoD+AIIIQg9AP77sCv/oUP6FD+hQ/+hQ//FnIxHZeCjlYEAKACxAQAFEKwAGAAYWC/0AAhwAA=="
    ))
    return [
        {"id": "compact", "label": "Compact grid", "detail": "See more sections at once.", "image": str(posters[0])},
        {"id": "roomy", "label": "Roomy grid", "detail": "Give each section a clearer label.", "image": str(posters[1]), "video": str(clip)},
    ]


def open_decisions(page):
    entry = page.locator('[data-view="decisions"]')
    entry.first.click()
    return page.get_by_role("main")


def test_inbox(browser, env):
    board = env["boards"]["choices"]
    question = "Which layout should we use?"
    options = choice_assets(browser, board)

    def write(ops):
        result = post(env["bridge"], "/agent-op", {"boardId": board["boardId"], "actor": "planner", "ops": ops})
        assert result.get("ok"), result

    def show_choices(choices):
        write([{"op": "upsert", "card": {"id": "T-1", "decision": {
            "ask": question, "context": "The layout will set how the contents page reads on a small screen.",
            "options": choices, "recommended": "roomy", "recommendationReason": "More room for each label."
        }}}])

    show_choices(options)
    write([{"op": "upsert", "card": {"id": "T-2", "decision": "May I send the current export for review?"}}])
    ctx, page, errors = open_board(browser, board)
    try:
        become_owner(page, env, board, "Morgan")
        assert wait_toast(page, r"owner of this board"), "owner setup failed"
        quiet = page.locator(".bd-banner.is-quiet .bd-banner__later")
        if quiet.count() and quiet.is_visible():
            quiet.click()
        network = []
        page.on("request", lambda request: network.append(request.url))
        main = open_decisions(page)
        expect(page.locator('[data-view="decisions"] .bd-tab__n')).to_have_text("2")
        expect(main.get_by_text(question, exact=True)).to_be_visible()
        expect(main.locator('.bd-dpath [data-step="wait"]').first).to_have_class(re.compile(r"\bis-current\b"))
        compact = main.get_by_role("radio", name=re.compile("Compact grid"))
        roomy = main.get_by_role("radio", name=re.compile("Roomy grid"))
        expect(compact).not_to_be_checked()
        expect(roomy).not_to_be_checked()
        left = main.get_by_text("Compact grid", exact=True).bounding_box()
        right = main.get_by_text("Roomy grid", exact=True).bounding_box()
        check(abs(left["y"] - right["y"]) < 60 and right["x"] > left["x"], "desktop compares options side by side")
        posters = main.locator("img")
        expect(posters).to_have_count(2)
        page.wait_for_function("() => [...document.querySelectorAll('.bd-main img')].every(i => i.complete && i.naturalWidth > 0)")
        check(not any("/file/" in urlsplit(url).path for url in network), "the decision view never loads a clip before a person asks")
        shot(page, "28-decision-inbox-1440")
        main.locator('.bd-decide__opt[data-option="compact"] button.bd-shot').click()
        lightbox = page.locator(".bd-lightbox")
        expect(lightbox).to_be_visible()
        page.keyboard.press("Escape")
        expect(lightbox).to_have_count(0)

        clip = main.get_by_role("link", name=re.compile("Open clip", re.I))
        expect(clip).to_be_visible()
        clip_url = urljoin(board["link"], clip.get_attribute("href"))
        media = page.evaluate("""async (url) => {
            const r = await fetch(url, { headers: { Range: "bytes=0-11" } });
            return { status: r.status, type: r.headers.get("content-type"), size: (await r.arrayBuffer()).byteLength };
        }""", clip_url)
        check(media == {"status": 206, "type": "video/webm", "size": 12},
              "the comparison clip uses the board's existing signed range viewer", media)
        with ctx.expect_page() as opened:
            clip.click()
        player = opened.value
        try:
            player.wait_for_function("() => document.querySelector('video')?.videoWidth > 0")
            check(urlsplit(player.url).path == urlsplit(clip_url).path, "Open clip opens the actual local recording")
        finally:
            player.close()

        compact.focus()
        page.keyboard.press("Space")
        expect(compact).to_be_checked()
        next_question = "May I send the revised export for review?"
        write([{"op": "upsert", "card": {"id": "T-2", "decision": next_question}}])
        expect(main.get_by_text(next_question, exact=True)).to_be_visible(timeout=10000)
        expect(compact).to_be_checked()
        check(True, "a keyboard choice survives a poll with another writer")

        revised = [{**options[0], "detail": "See more sections without scrolling."}, options[1]]
        show_choices(revised)
        expect(main.get_by_text(revised[0]["detail"], exact=True)).to_be_visible(timeout=10000)
        expect(compact).not_to_be_checked()
        expect(roomy).not_to_be_checked()
        expect(main.locator(".bd-decide__changed")).to_be_visible()
        roomy.focus()
        page.keyboard.press("Space")
        expect(roomy).to_be_checked()
        main.get_by_role("button", name=re.compile(r"^Save decision$", re.I)).click()
        expect(main.locator('.bd-dc__item[data-dc-key="q:T-1"]')).to_have_count(0, timeout=10000)
        expect(page.locator('[data-view="decisions"] .bd-tab__n')).to_have_text("1")
        expect(main.locator('.bd-dc__item[data-dc-key="q:T-2"] .bd-dc__title')).to_be_focused()
        state = read_state(board)
        saved = next(item for item in state["decisions"].values() if item.get("answers", {}).get("card") == "T-1")
        check("Roomy grid" in saved["text"] and not state["cards"]["T-1"].get("decision"), "saving the updated choice records the outcome without opening a ticket")
        expect(main.get_by_text(next_question, exact=True)).to_be_visible()
        check(not errors, "decision inbox has no browser page errors", errors)
        shot(page, "29-decision-inbox-saved-1440")
        show_choices(options)
    finally:
        ctx.close()

    ctx, page, errors = open_board(browser, board, width=390, height=844, query="?view=readonly")
    try:
        page.emulate_media(color_scheme="dark", reduced_motion="reduce")
        main = open_decisions(page)
        expect(main.get_by_text(question, exact=True)).to_be_visible()
        expect(main.get_by_role("button", name=re.compile(r"^Save decision$", re.I))).to_have_count(0)
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: the read-only inbox has no sideways scroll")
        check(not errors, "390: the dark reduced-motion inbox has no browser page errors", errors)
        shot(page, "30-decision-inbox-mobile-390")
    finally:
        ctx.close()


def main():
    proc, env = start_harness()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for journey in ((test_inbox,) if "--inbox-only" in sys.argv else (test_decisions, test_inbox)):
                try:
                    journey(browser, env)
                except Exception as exc:
                    check(False, f"{journey.__name__} raised", repr(exc))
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
