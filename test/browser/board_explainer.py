"""Decision explainers and the status-path switch through the human page and a concurrent MCP writer."""
import base64
import re
import sys
from urllib.parse import urlsplit

from playwright.sync_api import Error as PlaywrightError, expect, sync_playwright
from board_ui_smoke import (OUT, become_owner, check, open_board, post,
                            read_state, results, shot, start_harness, wait_toast)


def item(main, card):
    return main.locator(f'.bd-dc__item[data-dc-key="q:{card}"]')


def chart_paint(entry):
    """Canvas width and count of non-transparent pixels of the entry's chart."""
    return entry.locator(".bd-explain canvas").evaluate("""(c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let painted = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) painted += 1;
      return { width: c.width, painted }; }""")


def sign_in(page, env, board):
    become_owner(page, env, board, "Morgan")
    assert wait_toast(page, r"owner of this board"), "owner setup failed"
    quiet = page.locator(".bd-banner.is-quiet .bd-banner__later")
    if quiet.count() and quiet.is_visible():
        quiet.click()
    page.locator('[data-view="decisions"]').first.click()
    return page.get_by_role("main")


def test_inbox(browser, env):
    b = env["boards"]["explain"]
    ctx, page, errors = open_board(browser, b)
    try:
        requests = []
        page.on("request", lambda r: requests.append(r.url))
        main = sign_in(page, env, b)
        base_host = urlsplit(b["link"]).netloc
        expect(item(main, "E-1")).to_be_visible()

        # Omission: old asks render no slot and keep their strip.
        e3 = item(main, "E-3")
        check(e3.locator(".bd-explain").count() == 0 and e3.locator(".bd-dpath").count() == 1, "a plain ask renders no explainer slot and keeps its status path")

        # Flow: above the answer box, labelled, rendered by the registry, no auto-play, no chat controls.
        e1 = item(main, "E-1")
        flow = e1.locator('.bd-explain[data-explain-kind="flow"]')
        expect(flow).to_have_count(1)
        expect(flow.locator(".fc-node")).to_have_count(4, timeout=10000)
        check("Illustrative flow" in flow.locator(".bd-explain__tag").inner_text(), "the flow is labelled illustrative")
        above = page.evaluate("""(sel) => { const it = document.querySelector(sel); const x = it.querySelector('.bd-explain'); const n = it.querySelector('.bd-decide__notel');
          return !!(x.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING); }""", '.bd-dc__item[data-dc-key="q:E-1"]')
        check(above, "the explainer sits directly above the note box")
        legible = page.evaluate("""() => {
          const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
          const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
          const out = {};
          for (const [name, sel] of [['title', '.bd-explain[data-explain-kind=flow] .chart-card__title'], ['node', '.bd-explain[data-explain-kind=flow] .fc-node__name']]) {
            const el = document.querySelector(sel); let bg = el; let b = 'rgba(0, 0, 0, 0)';
            while (bg && /rgba\\(0, 0, 0, 0\\)|transparent/.test(b)) { b = getComputedStyle(bg).backgroundColor; bg = bg.parentElement; }
            out[name] = { ratio: ratio(getComputedStyle(el).color, b), color: getComputedStyle(el).color, bg: b };
          }
          return out; }""")
        check(all(v["ratio"] >= 3 for v in legible.values()), "flow title and step text are legible against their background", legible)
        check(flow.locator(".fc-ctrl--sync, .fc-ctrl--ai, .export-btn").count() == 0, "no sync, AI-layout or export control is offered in the slot")
        page.wait_for_timeout(1800)
        check(flow.locator(".fc-playback--open").count() == 0 and flow.locator(".fc-node--running").count() == 0, "the flow does not play by itself")
        playback = flow.get_by_role("button", name="Playback", exact=True)
        expect(playback).to_be_visible()
        playback.press("Enter")
        expect(flow.locator(".fc-playback--open")).to_have_count(1)
        playback.press("Space")
        expect(flow.locator(".fc-playback--open")).to_have_count(0)
        check(playback.evaluate("el => el === document.activeElement"), "keyboard playback keeps focus on its named button")
        playback.click()
        expect(flow.locator(".fc-playback--open")).to_have_count(1)
        page.wait_for_timeout(1500)
        shot(page, "44-explainer-flow-playing-1440")
        page.emulate_media(color_scheme="dark")
        page.wait_for_timeout(400)
        shot(page, "45-explainer-flow-playing-1440-dark")
        page.emulate_media(color_scheme="light")
        page.wait_for_timeout(2500)
        shot(page, "46-explainer-flow-playing-1440-light-late")
        flow.locator(".fc-ctrl--play").click()
        steps = flow.locator(".bd-explain__text")
        steps.locator("summary").click()
        check("Amount over 100?" in steps.inner_text() and "decision point" in steps.inner_text(), "the flow has a text equivalent that names the decision point", steps.inner_text())
        steps.locator("summary").click()
        shot(page, "40-explainer-flow-1440")

        # Bar with the status path hidden; pie keeps the path.
        e2 = item(main, "E-2")
        expect(e2.locator(".bd-explain canvas")).to_have_count(1, timeout=10000)
        check(e2.locator(".bd-dpath").count() == 0, "showStatusPath false hides the strip beside an explainer")
        e2.locator(".bd-explain__text summary").click()
        table = e2.locator(".bd-explain__table")
        check(table.count() == 1 and "1.2" in table.inner_text() and "Swipe" in table.inner_text(), "chart values are available as a table", table.inner_text())
        e4 = item(main, "E-4")
        check(e4.locator(".bd-explain").count() == 0 and e4.locator(".bd-dpath").count() == 0, "showStatusPath false hides the strip with no explainer")
        e5 = item(main, "E-5")
        expect(e5.locator(".bd-explain canvas")).to_have_count(1, timeout=10000)
        check(e5.locator(".bd-dpath").count() == 1, "a pie explainer keeps the status path by default")
        shot(page, "41-explainer-charts-1440")

        page.evaluate("""() => { const c = document.querySelector('.bd-dc__item[data-dc-key="q:E-2"] .bd-explain canvas'); window.__canvasClicked = false; c.addEventListener('click', () => { window.__canvasClicked = true; }); }""")
        e2.locator(".bd-explain canvas").click()
        check(page.evaluate("() => window.__canvasClicked") is False, "a click on a chart never reaches the chart's own click handler (no chat selection)")

        # A slow draft and a mounted visual survive a poll with another writer.
        page.evaluate("""() => { const el = document.querySelector('.bd-dc__item[data-dc-key="q:E-1"] .bd-explain__mount'); window.__mount = el; }""")
        area = e1.locator(".bd-decide__answer")
        draft = "Managers sign anything over one hundred."
        for i, part in enumerate((draft[:14], draft[14:28], draft[28:])):
            area.type(part, delay=70)
            r = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [{"op": "comment", "id": "E-6", "text": f"Unrelated note {i + 1}."}]})
            assert r.get("ok"), r
        page.wait_for_timeout(2400)
        check(area.input_value() == draft, "the draft survives polls from another writer", area.input_value())
        same = page.evaluate("() => window.__mount === document.querySelector('.bd-dc__item[data-dc-key=\"q:E-1\"] .bd-explain__mount')")
        check(same, "an unrelated poll keeps the mounted visual in place")
        check(e1.locator(".bd-explain").count() == 1 and e1.locator(".fc-node").count() == 4, "no duplicate mount after the polls")

        # Drawer: its own slot, torn down on close; Chart.js canvases do not pile up.
        canvases_main = page.locator(".bd-main canvas").count()
        e2.locator("[data-card-open]").first.click()
        drawer = page.locator(".bd-drawer")
        expect(drawer.locator(".bd-explain canvas")).to_have_count(1, timeout=10000)
        check(drawer.locator(".bd-dpath").count() == 0, "the ticket drawer also hides the status path")
        shot(page, "42-explainer-drawer-1440")
        page.keyboard.press("Escape")
        expect(drawer).to_be_hidden()
        check(page.locator("canvas").count() == canvases_main, "closing the drawer removes its chart", page.locator("canvas").count())
        page.locator('[data-view="board"]').first.click()
        expect(page.locator(".bd-explain")).to_have_count(0)
        check(page.locator("canvas").count() == 0, "leaving the inbox removes every explainer canvas")
        page.locator('[data-view="decisions"]').first.click()
        expect(item(main, "E-2").locator(".bd-explain canvas")).to_have_count(1, timeout=10000)

        # Answer: the saved strip follows the same switch, and other open charts stay drawn.
        e2 = item(main, "E-2")
        e5 = item(main, "E-5")
        page.wait_for_timeout(1500)
        before = chart_paint(e5)
        check(before["painted"] > 1000, "an open question's chart is drawn", before)
        e2.get_by_role("radio", name=re.compile("Swipe the cards")).check()
        e2.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        saved = main.locator('.bd-dc__done[data-dc-key^="s:E-2"]')
        expect(saved).to_have_count(1, timeout=10000)
        check(saved.locator(".bd-dpath").count() == 0, "the saved strip stays hidden when the status path is off")
        page.wait_for_timeout(1500)
        after = chart_paint(e5)
        check(after["width"] == before["width"] and after["painted"] > before["painted"] * 0.9, "saving one decision keeps another question's chart drawn", {"before": before, "after": after})
        e1 = item(main, "E-1")
        e1.get_by_role("radio", name=re.compile("A manager")).check()
        e1.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        saved1 = main.locator('.bd-dc__done[data-dc-key^="s:E-1"]')
        expect(saved1).to_have_count(1, timeout=10000)
        check(saved1.locator(".bd-dpath").count() == 1, "the saved strip shows for a question that keeps its status path")
        state = read_state(b)
        ledger = str(state["decisions"])
        check("Customer asks" not in ledger and "explainer" not in ledger, "the decision history holds no explainer data")
        offsite = [u for u in requests if u.startswith("http") and urlsplit(u).netloc != base_host]
        check(not offsite, "the slot made no request outside the board", offsite[:3])
        check(not errors, "the inbox has no browser page errors", errors)
    finally:
        ctx.close()


def test_phone_and_motion(browser, env):
    b = env["boards"]["explain"]
    ctx, page, errors = open_board(browser, b, width=390, height=844, query="?view=readonly")
    try:
        page.emulate_media(color_scheme="dark", reduced_motion="reduce")
        page.locator('[data-view="decisions"]').first.click()
        main = page.get_by_role("main")
        e5 = item(main, "E-5")
        expect(e5.locator(".bd-explain canvas")).to_have_count(1, timeout=10000)
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: the explainer inbox has no sideways scroll")
        check(e5.locator(".bd-explain__text").evaluate("el => el.open"), "reduced motion shows the table without a click")
        e1 = item(main, "E-1")
        expect(e1.locator(".fc-node")).to_have_count(4, timeout=10000)
        check(e1.locator(".fc-ctrl--play").count() == 0 or not e1.locator(".fc-ctrl--play").is_visible(), "reduced motion offers no flow playback")
        check(e1.locator(".bd-explain__text").evaluate("el => el.open"), "reduced motion shows the flow steps without a click")
        shot(page, "43-explainer-flow-390-dark")
        check(not errors, "390: the dark reduced-motion explainers have no browser page errors", errors)
    finally:
        ctx.close()


def decision(state, did):
    return state["decisions"][did]


def test_replacement(browser, env):
    b = env["boards"]["replace"]
    ctx, page, errors = open_board(browser, b)
    try:
        main = sign_in(page, env, b)
        r1 = item(main, "R-1")
        expect(r1).to_be_visible()
        panel = r1.locator(".bd-replace")
        check(panel.count() == 1 and "Use a carousel on every page." in panel.inner_text() and "Also covers R-2 solution" in panel.inner_text(),
              "the current record shows beside the proposal with its scope beyond this ticket", panel.inner_text())
        check(r1.locator(".bd-decide__consent").is_checked() is False and not r1.locator(".bd-replace__consent").is_visible(),
              "the agreement starts unticked and hidden until the replacing choice is picked")
        check(item(main, "R-5").count() == 0 and item(main, "R-2").locator(".bd-replace__consent").is_visible(), "a free-text proposal shows its agreement at once")
        shot(page, "50-replacement-inbox-1440")

        # The replacing choice needs the agreement; changing the choice clears it.
        r1.get_by_role("radio", name=re.compile("Use the new way")).check()
        expect(r1.locator(".bd-replace__consent")).to_be_visible()
        expect(page.locator(".bd-toast__text")).to_have_count(0, timeout=12000)
        for width, height in [(390, 844), (1440, 900)]:
            page.set_viewport_size({"width": width, "height": height})
            for theme in ("dark", "light"):
                page.emulate_media(color_scheme=theme)
                expect(panel.locator(".bd-decide__consent")).to_be_visible()
                for attempt in range(3):
                    try:
                        panel.screenshot(path=str(OUT / f"53-consent-{width}-{theme}.png"))
                        break
                    except PlaywrightError as e:
                        if "not attached" not in str(e) or attempt == 2:
                            raise
                check(panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1"),
                      f"{width} {theme}: the replacement and consent fit without horizontal scroll")
        r1.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        expect(r1.locator(".bd-decide__status")).to_contain_text("Agree to the replacement")
        check(decision(read_state(b), "D1")["status"] == "governing" and "D5" not in read_state(b)["decisions"], "saving without the agreement changes nothing")
        r1.locator(".bd-decide__consent").check()
        r1.get_by_role("radio", name=re.compile("Keep it as it is")).check()
        expect(r1.locator(".bd-replace__consent")).to_be_hidden()
        expect(r1.locator(".bd-replace__stays")).to_be_visible()
        r1.get_by_role("radio", name=re.compile("Use the new way")).check()
        check(not r1.locator(".bd-decide__consent").is_checked(), "changing the option clears the agreement")

        # A poll from another writer keeps the note, attachments and consent.
        r1.locator(".bd-decide__consent").check()
        area = r1.locator(".bd-decide__answer")
        area.type("Agreed after reading both.", delay=60)
        seen = []
        page.on("request", lambda req: seen.append(req.url))
        video = "https://example.com/reference.mp4"
        png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
        media = r1.locator(".bd-decide__attachments")
        media.get_by_text("Attach an image or video link").click()
        picker = media.locator("input[type=file]")
        picker.set_input_files([{"name": name, "mimeType": "image/png", "buffer": png} for name in ("Reply.png", "Remove me.png")])
        media.get_by_role("button", name="Remove Remove me.png").click()
        expect(media.locator(".bd-decide__note-files-list > li")).to_have_count(1)
        media.get_by_role("textbox", name="Video link").fill(video)
        shot(page, "52-note-attachments-1440")
        post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [{"op": "comment", "id": "R-5", "text": "Unrelated note."}]})
        page.wait_for_timeout(2400)
        check(area.input_value() == "Agreed after reading both." and r1.locator(".bd-decide__consent").is_checked(), "a poll keeps the note and the agreement")
        check(media.get_by_role("textbox", name="Video link").input_value() == video and media.get_by_text("Reply.png", exact=True).is_visible(), "a poll keeps the image and video draft")

        # Stale target: a concurrent writer replaces D4 under R-3 before the person answers.
        r3 = item(main, "R-3")
        r3.get_by_role("radio", name=re.compile("Use the new way")).check()
        r3.locator(".bd-decide__consent").check()
        r = post(env["bridge"], "/supersede-decision", {"boardId": b["boardId"], "id": "D4"})
        assert r.get("ok"), r
        expect(r3.locator(".bd-replace .bd-decide__blocked")).to_be_visible(timeout=10000)
        check(r3.locator(".bd-decide__consent").count() == 0, "a stale target removes the agreement control")
        r3.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        expect(r3.locator(".bd-decide__status")).to_contain_text("no longer applies")
        st = read_state(b)
        check("D5" not in st["decisions"], "the stale answer saved no decision")
        check(bool(read_state(b)["cards"]["R-3"].get("decision")), "the question stays open for the asker to revise")
        shot(page, "51-replacement-stale-1440")

        # Keep: other choice leaves the decision in force.
        r4 = item(main, "R-4")
        r4.get_by_role("radio", name=re.compile("Keep it as it is")).check()
        expect(r4.locator(".bd-replace__stays")).to_be_visible()
        r4.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        expect(main.locator('.bd-dc__done[data-dc-key^="s:R-4"]')).to_have_count(1, timeout=10000)
        st = read_state(b)
        check(decision(st, "D3")["status"] == "governing" and not decision(st, "D3").get("replacedBy"), "the other choice leaves the decision in force")

        # Free text without the agreement is refused in the page.
        r2 = item(main, "R-2")
        r2.locator(".bd-decide__answer").fill("Rename them.")
        r2.get_by_role("button", name=re.compile(r"^Send answer$")).click()
        expect(r2.locator(".bd-decide__status")).to_contain_text("Agree to the replacement")
        check(decision(read_state(b), "D2")["status"] == "governing", "a written answer is not saved without the agreement")

        # Accept: the replacing choice with agreement replaces D1 and keeps it in the history.
        r1 = item(main, "R-1")
        r1.get_by_role("button", name=re.compile(r"^Save decision$")).click()
        expect(main.locator('.bd-dc__done[data-dc-key^="s:R-1"]')).to_contain_text("replaces D1", timeout=10000)
        st = read_state(b)
        new = next(d for d in st["decisions"].values() if d.get("replaces") == ["D1"])
        check(decision(st, "D1")["status"] == "superseded" and decision(st, "D1")["replacedBy"] == new["id"] and "carousel" in decision(st, "D1")["text"],
              "an accepted replacement keeps the old record and links to the new one", new)
        check(set(new["scope"]) == {"R-1", "R-2:solution"}, "the replacement inherits the whole scope", new["scope"])
        check(new.get("answers", {}).get("videoUrl") == video and len(new.get("images", [])) == 1, "the answer ledger retains only the remaining image and video link")
        main.locator('.bd-dc__done[data-dc-key^="s:R-1"]').get_by_text("Open R-1").click()
        rec = page.locator(f'.bd-decision__rec[data-decision="{new["id"]}"]')
        expect(rec.get_by_role("link", name="Open video reference")).to_have_attribute("href", video)
        expect(rec.locator("img").first).to_be_visible()
        rec.locator(".bd-shot").first.click()
        photo = page.locator(".bd-lightbox img")
        expect(photo).to_be_visible()
        check(photo.evaluate("el => el.naturalWidth > 0"), "the saved note image opens in the picture viewer")
        page.keyboard.press("Escape")
        expect(photo).to_have_count(0)
        check(not any(urlsplit(url).netloc == "example.com" for url in seen), "showing the saved answer never fetches the video reference")
        check(not errors, "the replacement inbox has no browser page errors", errors)
    finally:
        ctx.close()


def test_embedded(browser, env):
    b = env["boards"]["choices"]
    ask = {"ask": "Which layout?", "options": [{"id": "keep", "label": "Keep"}, {"id": "stack", "label": "Stack"}],
           "replacement": {"replaces": ["D1"], "choice": "stack", "detail": "Use stacked cards."},
           "explainer": {"kind": "flow", "nodes": [{"id": "a", "label": "Read"}, {"id": "b", "label": "Compare"}],
                         "edges": [{"from": "a", "to": "b"}]}}
    line = {"kind": "line", "labels": ["First", "Second"], "series": [{"label": "Count", "values": [2, 5]}]}
    for op in [{"op": "decide", "id": "T-1", "text": "Keep the carousel."},
               {"op": "upsert", "card": {"id": "T-1", "decision": ask}},
               {"op": "upsert", "card": {"id": "T-2", "decision": {"ask": "Which trend?", "explainer": line}}}]:
        assert post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [op]}).get("ok"), "embedded fixture rejected"
    app = post(env["bridge"], "/embedded", {"boardId": b["boardId"], "token": b["token"]})
    assert "sdk" in app and not app["result"].get("isError"), "embedded host could not load the board resource"
    ctx = browser.new_context()
    try:
        page = ctx.new_page()
        errors, calls = [], []
        page.on("pageerror", lambda e: errors.append(type(e).__name__))
        page.route("**/*", lambda route: route.abort())

        def forward(params):
            args = params["arguments"]
            assert params["name"] == "board_op" and args["boardId"] == b["boardId"]
            calls.append([op["op"] for op in args["ops"]])
            return post(env["bridge"], "/embedded-op", args)

        page.expose_function("callBoard", forward)
        page.set_content('<iframe name="app" width="1100" height="800" sandbox="allow-scripts"></iframe>')
        page.add_script_tag(content=app.pop("sdk"))
        page.evaluate("""async ({args, result, html}) => {
          const frame = document.querySelector('iframe');
          const bridge = new HostSDK.AppBridge(null, {name: 'Fixture host', version: '1.0.0'}, {serverTools: {}});
          bridge.oncalltool = params => window.callBoard(params);
          bridge.oninitialized = async () => {
            await bridge.sendToolInput({arguments: args});
            await bridge.sendToolResult(result);
          };
          await bridge.connect(new HostSDK.PostMessageTransport(frame.contentWindow, frame.contentWindow));
          frame.srcdoc = html;
        }""", app)
        frame = page.frame(name="app")
        frame.wait_for_selector(".bd-card", timeout=10000)
        main = sign_in(frame, env, b)
        first = item(main, "T-1")
        expect(first.get_by_role("button", name="Playback", exact=True)).to_be_visible()
        expect(item(main, "T-2").locator(".bd-explain canvas")).to_be_visible()
        check([] in calls and ["join"] in calls, "embedded flow and line chart load and owner setup uses MCP without HTTP")
        first.get_by_role("radio", name="Stack").check()
        first.locator(".bd-decide__consent").check()
        media = first.locator(".bd-decide__attachments")
        media.locator("summary").click()
        image = first.locator(".bd-replace").screenshot()
        media.locator("input[type=file]").set_input_files({"name": "layout.png", "mimeType": "image/png", "buffer": image})
        media.get_by_role("textbox", name="Video link").type("https://example.com/layout", delay=60)
        first.get_by_role("button", name="Save decision", exact=True).click()
        expect(main.locator('.bd-dc__done[data-dc-key^="s:T-1"]')).to_contain_text("replaces D1", timeout=10000)
        records = read_state(b)["decisions"]
        saved = records[records["D1"]["replacedBy"]]
        check(["decide"] in calls and saved["answers"]["videoUrl"] == "https://example.com/layout" and len(saved["images"]) == 1,
              "embedded consent, image and video reference persist through board_op")
        main.locator('.bd-dc__done[data-dc-key^="s:T-1"]').get_by_text("Open T-1").click()
        rec = frame.locator(f'.bd-decision__rec[data-decision="{saved["id"]}"]')
        expect(rec.get_by_role("link", name="Open video reference")).to_have_attribute("href", "https://example.com/layout")
        expect(rec.get_by_text("Open the board in your browser to see this picture.")).to_be_visible()
        check(not errors, "embedded host and board have no page errors", errors)
    finally:
        ctx.close()


def main():
    proc, env = start_harness()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for journey in (test_phone_and_motion, test_inbox, test_replacement, test_embedded):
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
