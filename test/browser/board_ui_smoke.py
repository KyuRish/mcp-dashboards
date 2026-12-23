"""Browser checks for the board page, run against isolated fixture boards.

Starts test/browser/harness.mjs (its own board server on a random port, offline, own temp folders),
then drives fresh Chromium contexts the way a person would: no identity is preseeded, names and
codes are typed, buttons are clicked. Screenshots go to .qa/ui-quality/smoke/.

Run after `npm run build`:
  PLAYWRIGHT_BROWSERS_PATH=<browsers> python test/browser/board_ui_smoke.py
Exit code 0 when every check passes.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get("BOARD_BROWSER_OUTPUT", ROOT / ".qa" / "ui-quality" / "smoke"))
OUT.mkdir(parents=True, exist_ok=True)

results = []


def check(cond, name, detail=""):
    results.append((bool(cond), name, detail))
    print(("ok   " if cond else "FAIL ") + name + ("" if cond or not detail else f"  [{str(detail)[:400]}]"), flush=True)
    return bool(cond)


def start_harness():
    proc = subprocess.Popen(["node", "test/browser/harness.mjs", "--serve"], cwd=ROOT, stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    line = proc.stdout.readline()
    if not line:
        raise SystemExit("harness did not start: " + proc.stderr.read()[-2000:])
    return proc, json.loads(line)


def post(bridge, route, body):
    req = urllib.request.Request(bridge + route, data=json.dumps(body).encode(), headers={"content-type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read() or b"{}")


def read_state(board):
    return json.loads(Path(board["stateFile"]).read_text(encoding="utf-8"))


def open_board(browser, board, width=1440, height=900, query=""):
    ctx = browser.new_context(viewport={"width": width, "height": height})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(board["link"] + query)
    page.wait_for_selector(".bd-card", timeout=15000)
    return ctx, page, errors


def shot(page, name):
    page.evaluate("""async () => {
      await Promise.allSettled(document.getAnimations()
        .filter(a => a.effect?.getTiming().iterations !== Infinity)
        .map(a => a.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }""")
    page.screenshot(path=str(OUT / f"{name}.png"))


def become_owner(page, env, board, name):
    """The first person: name, setup code from the terminal side, Start the board."""
    code = post(env["bridge"], "/setup-code", {"boardId": board["boardId"]})
    if not code.get("ok"):
        return None
    page.locator(".bd-banner__name").fill("")
    page.locator(".bd-banner__name").type(name, delay=40)
    page.locator(".bd-banner__setup").fill("")
    grouped = "-".join(re.findall(".{1,4}", code["code"].lower()))
    page.locator(".bd-banner__setup").type(grouped, delay=15)
    page.locator(".bd-banner__start").click()
    return code["code"]


def toast_texts(page):
    return page.locator(".bd-toast__text").all_inner_texts()


def wait_toast(page, pattern, timeout=8):
    end = time.time() + timeout
    while time.time() < end:
        for t in toast_texts(page):
            if re.search(pattern, t):
                return t
        time.sleep(0.1)
    return None


def boxes_overlap(a, b):
    return not (a["x"] + a["width"] <= b["x"] or b["x"] + b["width"] <= a["x"] or a["y"] + a["height"] <= b["y"] or b["y"] + b["height"] <= a["y"])


def test_first_visit_setup(browser, env):
    b = env["boards"]["setup"]
    ctx, page, errors = open_board(browser, b)
    banner = page.locator(".bd-banner")
    check(page.locator(".bd-banner.is-setup").is_visible(), "fresh board: setup banner is shown to the first visitor")
    check("no owner yet" in banner.inner_text(), "fresh board: banner says the board has no owner yet", banner.inner_text())
    check(not re.search(r"\bop\b|board_op|get_board_state|update_board", banner.inner_text()), "fresh board: banner carries no tool or op syntax", banner.inner_text())
    shot(page, "01-setup-banner-1440")

    page.locator(".bd-banner__how").click()
    pop = page.locator(".bd-pop").last
    pop.wait_for(state="visible", timeout=3000)
    check("board-recover --setup" in pop.inner_text(), "Where do I get the code? shows the terminal command", pop.inner_text()[:300])
    shell = "PowerShell" if sys.platform == "win32" else "a terminal"
    check(f"Run this in {shell} on this computer" in pop.inner_text(), f"it names where to run it ({shell})", pop.inner_text()[:300])
    shot(page, "02-setup-help-1440")
    page.keyboard.press("Escape")

    page.locator(".bd-banner__later").click()
    check(banner.is_hidden(), "Just looking hides the banner")
    add = page.locator(".bd-actor__add")
    check(add.is_visible() and add.inner_text().strip() == "Start the board", "the header then offers Start the board", add.inner_text())
    page.locator(".bd-actor").click()
    check(page.locator(".bd-banner.is-setup").is_visible(), "Start the board brings the setup banner back")
    check(page.evaluate("document.activeElement?.classList.contains('bd-banner__name')"), "and puts the cursor in the name box")

    page.locator(".bd-banner__name").type("Riya", delay=60)
    page.locator(".bd-banner__setup").type("WRONG-CODE-1234", delay=30)
    page.locator(".bd-banner__start").click()
    err = page.locator(".bd-banner__err")
    err.wait_for(state="visible", timeout=5000)
    check(err.is_visible(), "a wrong code shows an error line in the banner", err.inner_text())
    check(page.locator(".bd-banner__setup").get_attribute("aria-invalid") == "true", "the code box is marked invalid for screen readers")
    check(page.locator(".bd-banner__name").input_value() == "Riya", "the typed name is kept after a wrong code", page.locator(".bd-banner__name").input_value())
    check("people" not in read_state(b) or not read_state(b).get("people"), "a wrong code adds nobody to the board")
    shot(page, "03-setup-wrong-code-1440")

    code = become_owner(page, env, b, "Riya")
    check(code is not None, "the harness got a setup code from the terminal side")
    t = wait_toast(page, r"owner of this board")
    check(t is not None, "a right code makes the visitor the owner, with a toast", toast_texts(page))
    page.wait_for_timeout(500)
    check(page.locator(".bd-banner.is-setup").count() == 0, "the setup banner is gone after setup")
    st = read_state(b)
    check("ownerSetup" not in st, "the setup code is consumed in the state file")
    check(code not in json.dumps(st), "the code itself is never stored")
    quiet = page.locator(".bd-banner.is-quiet")
    if quiet.count() and quiet.is_visible():
        check(quiet.locator(".bd-banner__later").inner_text().strip() == "Not now", "the passkey offer is quiet and has Not now")
        shot(page, "04-owner-passkey-offer-1440")
        quiet.locator(".bd-banner__later").click()
        check(page.locator(".bd-banner.is-quiet").count() == 0 or page.locator(".bd-banner.is-quiet").is_hidden(), "Not now hides the passkey offer")
    else:
        check(True, "passkey offer not shown in this browser (no platform passkeys)")

    rooms_tab = page.locator('.bd-tab[data-view="rooms"]')
    check(rooms_tab.is_hidden(), "the Rooms tab is hidden while discussion rooms are off and none exist")
    page.locator(".bd-btn--settings").click()
    page.wait_for_selector(".bd-policy__autobox", timeout=5000)
    check(page.locator(".bd-policy__autobox").get_attribute("open") is None, "the auto-complete settings are collapsed by default")
    focused = lambda sel: page.evaluate("(s) => !!document.activeElement && document.activeElement.matches(s)", sel)

    name_style = control_style(page, ".bd-access__name-input")
    for sel, what in ((".bd-access__title", "Board name"), ('[data-setting="estimateUnit"]', "Estimates count")):
        st_ = control_style(page, sel)
        check(st_["radius"] == name_style["radius"] and st_["border"] == name_style["border"] and st_["bg"] == name_style["bg"] and st_["padTop"] >= 3,
              f"{what} has the same box as the other settings controls", (st_, name_style))

    toggle = page.locator('input[data-pol="roomsEnabled"]')
    rooms_help = page.locator(".bd-access__rooms + .bd-access__text")
    check(toggle.count() == 1 and not toggle.is_checked(), "People and settings has a Discussion rooms switch, off")
    check(rooms_help.inner_text().startswith("Off:"), "the rooms helper says Off before the switch", rooms_help.inner_text())
    toggle.check()
    page.wait_for_timeout(2500)
    check(focused('input[data-pol="roomsEnabled"]'), "the Rooms switch still has the keyboard focus after the redraw")
    check(read_state(b)["policy"].get("roomsEnabled") is True, "the switch turns discussion rooms on in the state file")
    check(page.locator('input[data-pol="roomsEnabled"]').is_checked(), "while focused, the switch shows on")
    check(page.locator('.bd-tab[data-view="rooms"]').is_visible(), "while focused, the Rooms tab appears")
    check(rooms_help.inner_text().startswith("Off hides the Rooms tab"), "while focused, the helper explains what Off would do now, not 'Off'", rooms_help.inner_text())
    box = page.locator('input[data-pol="roomsEnabled"]').bounding_box()
    check(box is not None and 0 <= box["y"] and box["y"] + box["height"] <= 900, "the page stays on the switch after the redraw", box)
    shot(page, "05-settings-rooms-on-1440")

    page.locator(".bd-policy__autobox > summary").click()
    auto_state = page.locator(".bd-policy__autobox .bd-policy__state")
    check(auto_state.inner_text().strip() == "off", "the auto-complete summary says off", auto_state.inner_text())
    page.locator('input[data-pol="autoComplete"]').check()
    page.wait_for_timeout(2500)
    check(focused('input[data-pol="autoComplete"]'), "the auto-complete switch still has the keyboard focus after the redraw")
    check(read_state(b)["policy"].get("autoComplete") is True, "the auto-complete switch saves on in the state file")
    check(page.locator('input[data-pol="autoComplete"]').is_checked(), "while focused, the auto-complete switch shows on")
    check(auto_state.inner_text().strip() == "on", "while focused, the summary says on", auto_state.inner_text())
    check(page.locator(".bd-policy__autobox").get_attribute("open") is not None, "the auto-complete box stays open after the redraw")
    box = page.locator('input[data-pol="autoComplete"]').bounding_box()
    check(box is not None and 0 <= box["y"] and box["y"] + box["height"] <= 900, "the page stays on the auto-complete switch after the redraw", box)
    shot(page, "05b-settings-autocomplete-on-1440")
    page.locator('input[data-pol="autoComplete"]').uncheck()
    page.wait_for_timeout(2500)
    check(auto_state.inner_text().strip() == "off" and read_state(b)["policy"].get("autoComplete") is False, "unticking it while focused says off again and saves off")

    page.locator(".bd-access__title").fill("Riya's board, renamed")
    page.wait_for_timeout(2500)
    check(page.locator(".bd-access__title").input_value() == "Riya's board, renamed", "a half-typed board name survives the redraws")
    check(not errors, "no page errors on the setup board", errors)
    ctx.close()


def control_style(page, sel):
    return page.evaluate("""(s) => { const e = document.querySelector(s); const c = getComputedStyle(e);
      return { radius: c.borderTopLeftRadius, border: c.borderTopWidth + " " + c.borderTopStyle, bg: c.backgroundColor, padTop: parseFloat(c.paddingTop) }; }""", sel)


def test_anonymous_and_readonly(browser, env):
    b = env["boards"]["review"]
    for query, label in (("", "anonymous"), ("?view=readonly", "read-only")):
        ctx, page, errors = open_board(browser, b, query=query)
        chips = " | ".join(page.locator(".bd-sum").all_inner_texts())
        check(not re.search(r"(^|\|)\s*0\s*Needs you", chips), f"{label}: no '0 Needs you' chip", chips)
        check("Needs you" not in chips, f"{label}: the person chip does not say 'you' to a visitor with no name", chips)
        if label == "read-only":
            check(page.locator(".bd-banner__name, .bd-banner__setup").count() == 0, "read-only: no name or setup box", page.locator(".bd-banner").inner_text() if page.locator(".bd-banner").count() else "")
            check(page.locator(".bd-actor").is_hidden(), "read-only: no name button in the header")
        shot(page, f"06-{label}-1440")
        check(not errors, f"{label}: no page errors", errors)
        ctx.close()


def test_review_flows(browser, env):
    b = env["boards"]["review"]
    ctx, page, errors = open_board(browser, b)
    become_owner(page, env, b, "Riya")
    check(wait_toast(page, r"owner of this board") is not None, "review board: the owner joins with a setup code")
    page.wait_for_timeout(400)
    body = page.locator("body").inner_text()
    check("Safe to approve" not in body and "no human read needed" not in body, "no 'Safe to approve' or 'no human read needed' wording on the board")

    chip = page.locator('.bd-card[data-id="R-3"] .bd-chip', has_text="AI reviewed")
    check(chip.count() == 1 and "quick look advised" in chip.inner_text(), "a high glance pass reads 'AI reviewed · quick look advised'", chip.all_inner_texts())
    tip = chip.get_attribute("title") or ""
    check("same chat" in tip and "manual approval, not automatic completion" in tip and "fresh" not in tip,
          "the tooltip identifies the same chat and leaves approval to the person", tip)
    chip5 = page.locator('.bd-card[data-id="R-5"] .bd-chip', has_text="AI reviewed")
    check("cannot tell" in (chip5.get_attribute("title") or ""), "an unknown-chat review says the board cannot tell", chip5.get_attribute("title"))
    chip4 = page.locator('.bd-card[data-id="R-4"] .bd-chip', has_text="AI reviewed")
    check("read it closely" in chip4.inner_text(), "a medium read pass says 'read it closely'", chip4.all_inner_texts())

    nav = page.locator(".bd-colnav")
    check(nav.is_visible(), "1440: the column bar is shown when columns overflow")
    cols = page.locator(".bd-colnav__col")
    labels = cols.all_inner_texts()
    check(cols.count() == 6 and not any("Won't do" in x for x in labels), "1440: the column bar lists every column but the dropped one", labels)
    page.locator('.bd-colnav__col[data-colnav="live"]').click()
    page.wait_for_timeout(900)
    sc = page.locator(".bd-boardcol > .bd-columns").bounding_box()
    live = page.locator('.bd-column[data-col="live"]').bounding_box()
    check(live and sc and live["x"] >= sc["x"] - 2 and live["x"] + live["width"] <= sc["x"] + sc["width"] + 2, "1440: clicking Live scrolls the Live column fully into view", (live, sc))
    check(page.locator('.bd-colnav__col[data-colnav="live"]').get_attribute("aria-current") is not None, "1440: the bar marks Live as in view")
    check(page.locator('.bd-colnav [data-colstep="1"]').is_disabled(), "1440: the 'later columns' arrow is off at the end")
    shot(page, "07-colnav-end-1440")
    page.locator('.bd-colnav__col[data-colnav="backlog"]').click()
    page.wait_for_timeout(900)

    page.goto(b["link"] + "?filter=done")
    page.wait_for_selector(".bd-card", timeout=10000)
    done_chip = page.locator('.bd-sum[data-filter="done"]')
    n = int(done_chip.locator(".bd-sum__n").inner_text())
    st = read_state(b)
    done_cols = {c["id"] for c in st["columns"] if c.get("kind") == "done"}
    real = sum(1 for c in st["cards"].values() if c["column"] in done_cols)
    check(n == real == 4, "Done counts the cards in both done columns (Approved and Live)", (n, real))
    check("Approved" in (done_chip.get_attribute("title") or "") and "Live" in (done_chip.get_attribute("title") or ""), "the Done chip names both done columns", done_chip.get_attribute("title"))
    page.goto(b["link"])
    page.wait_for_selector(".bd-card", timeout=10000)

    def open_card(cid):
        page.locator(f'.bd-card[data-id="{cid}"]').click()
        page.wait_for_selector(".bd-drawer:not([hidden]) .bd-drawer__body, .bd-drawer:not([hidden])", timeout=5000)
        page.wait_for_timeout(300)

    open_card("R-4")
    sess = page.locator(".bd-review__session")
    check(sess.count() == 1 and "separate chat" in sess.inner_text(), "the drawer says where the review ran", sess.all_inner_texts())
    top = page.locator(".bd-review--top")
    check(top.count() == 1 and top.inner_text().strip() != "", "the review box at the top has content")
    shot(page, "08-drawer-review-passed-1440")

    step = page.locator('.bd-colnav [data-colstep="1"]').bounding_box()
    drawer = page.locator(".bd-drawer").bounding_box()
    check(step and drawer and step["x"] + step["width"] <= drawer["x"], "with a ticket open, the column bar stays left of it", (step, drawer))

    open_card("R-1")
    check(page.locator(".bd-review__wait").is_visible(), "a pending review explains the wait")
    check(page.locator(".bd-drawer__approve").is_disabled(), "Approve waits for the AI review")
    page.locator(".bd-drawer__override").click()
    box = page.locator(".bd-override__text")
    box.wait_for(state="visible", timeout=3000)
    check(page.evaluate("document.activeElement?.classList.contains('bd-override__text')"), "Approve without AI review opens a reason box with the cursor in it")
    shot(page, "09-override-box-1440")
    go = page.locator(".bd-override__go")
    check(go.inner_text().strip() == "Approve", "the reason box's button says Approve (the column is already called Approved)", go.inner_text())
    check("Live" in (go.get_attribute("title") or ""), "its tooltip says the ticket can move on to Live from there", go.get_attribute("title"))
    page.locator(".bd-override__go").click()
    check(page.locator(".bd-override__err").is_visible() and page.locator(".bd-override__err").inner_text().strip() != "", "an empty reason shows an error in the box", page.locator(".bd-override__err").all_inner_texts())
    check(read_state(b)["cards"]["R-1"]["column"] == "review", "nothing moves without a reason")
    sent = []
    page.on("request", lambda r: sent.append(r.post_data or "") if r.url.endswith("/op") and r.method == "POST" else None)
    box.type("The release goes out today and I read the change myself.", delay=10)
    page.locator(".bd-override__go").click()
    t = wait_toast(page, r"R-1 approved without an AI review")
    check(t is not None, "approving with a reason confirms it in a toast", toast_texts(page))
    check(any('"overrideReason"' in s for s in sent), "the request carries the reason", [s[:200] for s in sent])
    page.wait_for_timeout(500)
    st = read_state(b)
    check(st["cards"]["R-1"]["column"] == "approved", "R-1 is in Approved in the state file", st["cards"]["R-1"]["column"])
    check("The release goes out today" in json.dumps(st["cards"]["R-1"]), "the reason is saved on the ticket")

    open_card("R-2")
    check(not page.locator(".bd-drawer__approve").is_disabled(), "after the wait, Approve is open without a reason")
    appr = page.locator(".bd-drawer__approve")
    check(appr.inner_text().strip() == "Approve", "the drawer button says Approve", appr.inner_text())
    check("Approved" in (appr.get_attribute("title") or "") and "Live" in (appr.get_attribute("title") or ""), "its tooltip names where it goes and the later done column", appr.get_attribute("title"))
    check("pprove into" not in page.locator("body").inner_text() and "pproved into" not in page.locator("body").inner_text(), "no 'Approve into' wording on the page")
    check(page.locator(".bd-drawer__override").count() == 0, "and the reason button is not offered")

    for cid in ("R-3", "R-5", "W-1", "D-2"):
        open_card(cid)
        empty = page.evaluate("[...document.querySelectorAll('.bd-review--top')].filter(e => !e.textContent.trim()).length")
        check(empty == 0, f"{cid}: no empty review box", empty)

    # Toasts stay clear of the field being typed in.
    open_card("R-4")
    field = page.locator(".bd-drawer .bd-comment__new")
    field.scroll_into_view_if_needed()
    field.click()
    post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "builder", "ops": [{"op": "comment", "id": "W-1", "text": "The first load now waits for fewer files."}]})
    t = wait_toast(page, r"builder", timeout=8)
    check(t is not None, "another writer's change shows as a toast", toast_texts(page))
    if t is not None:
        tb = page.locator(".bd-toast").last.bounding_box()
        fb = field.bounding_box()
        check(tb and fb and not boxes_overlap(tb, fb), "the toast does not cover the focused comment box", (tb, fb))
        shot(page, "10-toast-beside-field-1440")
        end = time.time() + 12
        while time.time() < end and page.locator(".bd-toast").count():
            time.sleep(0.25)
        check(page.locator(".bd-toast").count() == 0, "the toast leaves on its own")

    # A person typing slowly across several polls while an agent keeps writing keeps every letter.
    text = "This needs a second look at the rounding rule for invoices in other currencies"
    field = page.locator(".bd-drawer .bd-comment__new")
    field.click()
    parts = [text[:25], text[25:52], text[52:]]
    for i, part in enumerate(parts):
        field.type(part, delay=110)
        post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "builder", "ops": [{"op": "comment", "id": "R-4" if i == 1 else "W-1", "text": f"Progress note number {i + 1} on the first load."}]})
    page.wait_for_timeout(2500)
    field = page.locator(".bd-drawer .bd-comment__new")
    check(field.input_value() == text, "a slow draft survives polls and another writer's changes", field.input_value())
    check(page.evaluate("document.activeElement?.classList.contains('bd-comment__new')"), "and the cursor stays in the box")

    page.keyboard.press("Escape")
    page.locator(".bd-btn--settings").click()
    page.wait_for_selector(".bd-access__name", timeout=5000)
    row = page.locator("tr", has=page.locator(".bd-access__name", has_text=re.compile(r"^AI-builder$")))
    prov = row.locator(".bd-access__prov")
    check(prov.count() == 1 and "more than one chat" in prov.inner_text(), "People: an AI name used from several chats says so", row.all_inner_texts())
    check("does not prove" in (prov.get_attribute("title") or ""), "and says a name is a label, not proof", prov.get_attribute("title"))
    chats = [a.get("lastChat") for a in read_state(b).get("actors", {}).values() if a.get("lastChat")]
    text = page.locator("body").inner_text()
    check(chats and not any(c in text for c in chats), "no chat ids are shown on the page", chats)
    shot(page, "14-people-provenance-1440")
    check(not errors, "no page errors on the review board", errors)
    ctx.close()


def test_named_completion(browser, env):
    b = env["boards"]["shipped"]
    ctx, page, errors = open_board(browser, b)
    become_owner(page, env, b, "Sam")
    check(wait_toast(page, r"owner of this board") is not None, "named completion: the owner joins through setup")
    page.locator('.bd-card[data-id="R-4"]').click()
    button = page.locator(".bd-drawer__approve")
    button.wait_for(state="visible")
    check(button.inner_text().strip() == "Approve, move to Shipped", "the approval button names a differently named finished column", button.inner_text())
    title = button.get_attribute("title") or ""
    check("Shipped" in title and "Live" in title, "the approval tooltip names the destination and later finished column", title)
    button.click()
    check(wait_toast(page, r"R-4 approved and moved to Shipped") is not None, "the approval toast names the actual destination", toast_texts(page))
    check(read_state(b)["cards"]["R-4"]["column"] == "approved", "the named completion action moves the ticket in stored state")
    shot(page, "15-named-completion-1440")
    check(not errors, "named completion: no page errors", errors)
    ctx.close()


def test_mobile(browser, env):
    b = env["boards"]["review"]
    ctx, page, errors = open_board(browser, b, width=390, height=844)
    shot(page, "11-mobile-first-view-390")
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: no sideways page scroll", page.evaluate("[document.documentElement.scrollWidth, innerWidth]"))
    check(page.locator(".bd-colnav").is_visible(), "390: the column bar is shown")
    second = page.locator(".bd-boardcol > .bd-columns > .bd-column").nth(1).bounding_box()
    sc = page.locator(".bd-boardcol > .bd-columns").bounding_box()
    check(second and sc and second["x"] <= sc["x"] + sc["width"] - 28, "390: at least 28px of the next column peeks in from the right", (second, sc))
    page.locator('.bd-colnav__col[data-colnav="live"]').click()
    page.wait_for_timeout(1000)
    live = page.locator('.bd-column[data-col="live"]').bounding_box()
    check(live and live["x"] >= -2 and live["x"] < 390, "390: the bar reaches the last column", live)
    tgt = page.locator('.bd-colnav__col[data-colnav="live"]').bounding_box()
    check(tgt and tgt["height"] >= 32, "390: column bar targets are big enough to tap", tgt)
    shot(page, "12-mobile-live-390")
    check(not errors, "390: no page errors", errors)
    ctx.close()


def test_rooms_kept(browser, env):
    b = env["boards"]["rooms"]
    ctx, page, errors = open_board(browser, b)
    tab = page.locator('.bd-tab[data-view="rooms"]')
    check(tab.is_visible(), "a board with an existing room keeps its Rooms tab while rooms are off")
    tab.click()
    page.wait_for_timeout(500)
    check("Which queue should the board use" in page.locator("body").inner_text(), "the existing room is still readable")
    page.locator('.bd-roomrow[data-room-open="RM-1"]').click()
    status = page.locator('.bd-room__status').inner_text()
    check("chair AI-lead" in status and "waiting for AI-sys, AI-prag" in status,
          "the room labels its AI chair and waiting agents", status)
    shot(page, "13-rooms-kept-1440")
    check(not errors, "rooms board: no page errors", errors)
    ctx.close()


def test_current_work_status(browser, env):
    b = env["boards"]["integrity"]
    ctx, page, errors = open_board(browser, b)
    if page.locator(".bd-banner__later").is_visible():
        page.locator(".bd-banner__later").click()

    def open_ticket(cid):
        page.keyboard.press("Escape")
        page.locator(f'.bd-card[data-id="{cid}"]').click()
        page.locator(".bd-drawer").wait_for(state="visible")
        return page.locator(".bd-drawer")

    drawer = open_ticket("P-1")
    check("Now:" in drawer.inner_text() and "Preparing the navigation legend" in drawer.inner_text(),
          "current progress is shown before a hand-in", drawer.inner_text()[:800])
    shot(page, "16-return-before-1440")
    result = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "repair-worker", "ops": [
        {"op": "recap", "id": "P-1", "result": "solved", "lookedFor": "A clear navigation legend.",
         "found": "The legend is complete.", "next": "Nothing is left to do."},
        {"op": "move", "id": "P-1", "column": "review"},
    ]})
    if not check(result.get("ok"), "the active worker hands its work in", result):
        ctx.close()
        return
    result = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "repair-checker", "ops": [
        {"op": "review", "id": "P-1", "verdict": "changes", "summary": "The legend needs clearer labels.",
         "note": "The legend labels are not clear enough."},
    ]})
    if not check(result.get("ok"), "an independent checker requests changes", result):
        ctx.close()
        return
    page.wait_for_function("() => /waiting for pickup|changes requested/i.test(document.querySelector('.bd-drawer')?.textContent || '')")
    returned = read_state(b)["cards"]["P-1"]
    check(not returned.get("claim") and "repair-worker" not in returned.get("workers", []),
          "returning work creates no claim or active worker")
    text = drawer.inner_text()
    check("Now:" not in text and "Earlier progress" in text,
          "the returned ticket labels its progress as earlier, not current", text[:1000])
    shot(page, "17-return-after-1440")

    result = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "repair-worker", "ops": [
        {"op": "claim", "id": "P-1"}, {"op": "progress", "id": "P-1", "note": "Clarifying the navigation labels"},
    ]})
    check(result.get("ok"), "the repair recipient explicitly resumes", result)
    page.wait_for_function("() => /Now:/.test(document.querySelector('.bd-drawer')?.textContent || '') && /Clarifying the navigation labels/.test(document.querySelector('.bd-drawer')?.textContent || '')")
    check("Now:" in drawer.inner_text(), "new progress becomes current after explicit pickup")

    drawer = open_ticket("P-2")
    check("Now:" in drawer.inner_text(), "the unexpired claim has current progress")
    shot(page, "18-expiry-before-1440")
    result = post(env["bridge"], "/expire-claim", {"boardId": b["boardId"], "id": "P-2"})
    check(result.get("ok") and "P-2" in result.get("ended", []), "the fixture advances past the declared deadline", result)
    page.wait_for_function("() => /claim ended|claim expired|waiting for pickup/i.test(document.querySelector('.bd-drawer')?.textContent || '')")
    expired = read_state(b)["cards"]["P-2"]
    check(expired["column"] == "in_progress" and expired.get("owner") == "download-worker" and not expired.get("claim"),
          "expiry keeps the work stage and responsibility without an active claim", {k: expired.get(k) for k in ("column", "owner", "claim")})
    check("Now:" not in drawer.inner_text() and "Earlier progress" in drawer.inner_text(),
          "expiry does not present the old work note as current", drawer.inner_text()[:1000])
    shot(page, "19-expiry-after-1440")

    drawer = open_ticket("P-3")
    check("Now:" not in drawer.inner_text(), "handed-in progress is not a current working headline")
    drawer = open_ticket("P-4")
    check("Now:" in drawer.inner_text() and "Checking the search controls" in drawer.inner_text(),
          "an unaffected active worker still has its current note")
    check(not errors, "work status transitions have no page errors", errors)
    ctx.close()

    ctx, page, errors = open_board(browser, b, width=390, height=844, query="?view=readonly")
    page.locator('.bd-card[data-id="P-2"]').click()
    page.locator(".bd-drawer").wait_for(state="visible")
    check("Now:" not in page.locator(".bd-drawer").inner_text(), "390: expired work is not labelled current")
    check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: status detail has no sideways page scroll")
    shot(page, "20-expiry-mobile-390")
    check(not errors, "390: work status has no page errors", errors)
    ctx.close()


def test_project_manager_settings(browser, env):
    b = env["boards"]["manager"]
    ctx, page, errors = open_board(browser, b)
    try:
        become_owner(page, env, b, "Board Owner")
        settings = page.locator(".bd-btn--settings")
        settings.click()
        pm = page.locator(".bd-pm-sec")
        pm.wait_for()
        prompt = "Request the Project Manager role on this board and show me the reference."
        check(prompt in pm.inner_text(), "PM settings give an exact chat prompt")
        check(re.search(r"pick up next", pm.inner_text(), re.I) and re.search(r"approv", pm.inner_text(), re.I),
              "PM settings explain that visual order does not change pickup or approval")

        def offer():
            result = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planning-agent",
                                                       "ops": [{"op": "pm_offer"}]})
            assert result.get("ok"), result
            return re.search(r"Appointment reference: ([a-f0-9]{8})", result["text"], re.I).group(1)

        appoint = pm.get_by_role("button", name="Appoint Project Manager", exact=True)
        dismiss = pm.get_by_role("button", name="Dismiss request", exact=True)
        revoke = pm.get_by_role("button", name=re.compile(r"^Revoke"))
        heading = pm.get_by_role("heading", name="AI Project Manager", exact=True)

        def focused(locator):
            return locator.count() == 1 and locator.evaluate("el => el === document.activeElement")

        first = offer()
        dismiss.wait_for()
        check(first in pm.inner_text() and re.search(r"match|compare", pm.inner_text(), re.I),
              "PM settings show the reference from the AI reply and say how to match it")
        page.get_by_role("button", name="Review request", exact=True).click()
        shot(page, "21-pm-request-desktop-1440")
        dismiss.focus()
        result = post(env["bridge"], "/agent-op", {"boardId": b["boardId"], "actor": "planner", "ops": [
            {"op": "comment", "id": "T-1", "text": "Waiting for the next planning session."},
        ]})
        assert result.get("ok"), result
        page.wait_for_timeout(2600)
        check(focused(dismiss), "an unrelated board update preserves focus on Dismiss")
        page.keyboard.press("Enter")
        dismiss.wait_for(state="hidden")
        check(focused(heading), "keyboard Dismiss returns focus to the PM heading")

        expiring = offer()
        deadline = post(env["bridge"], "/set-pm-deadline", {"boardId": b["boardId"], "offsetMs": 8000})
        assert deadline.get("ok"), deadline
        page.reload()
        settings.click()
        appoint.wait_for()
        assert expiring in pm.inner_text(), pm.inner_text()
        name_input = page.locator(".bd-access__name-input")
        name_input.focus()
        page.locator(".bd-notice--pm").wait_for(state="hidden", timeout=11000)
        check(focused(name_input), "expiry does not interrupt a focused settings field")
        page.keyboard.press("Tab")
        appoint.wait_for(state="hidden", timeout=5000)
        check(prompt in pm.inner_text() and re.search(r"expired", pm.inner_text(), re.I),
              "an open PM request expires without a board write and offers a recovery prompt")
        check(focused(page.locator(".bd-access__pair")), "tabbing within Access applies expiry without losing focus")
        check(not settings.evaluate("el => el.classList.contains('has-ask')"), "expiry clears the pending-request indicator")

        fresh = offer()
        appoint.wait_for()
        check(fresh != expiring and fresh in pm.inner_text(), "a fresh request replaces the expired reference")
        page.set_viewport_size({"width": 390, "height": 844})
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "390: PM settings have no sideways page scroll")
        page.get_by_role("button", name="Review request", exact=True).click()
        shot(page, "22-pm-request-mobile-390")
        confirm = page.locator(".bd-confirm__ok")
        appoint.press("Enter")
        page.locator(".bd-confirm__cancel").press("Enter")
        check(focused(appoint), "cancelling Appoint returns focus to its button")
        appoint.press("Enter")
        confirm.press("Enter")
        revoke.wait_for()
        check(focused(heading), "keyboard Appoint returns focus to the PM heading")
        revoke.press("Enter")
        confirm.press("Enter")
        revoke.wait_for(state="hidden")
        check(focused(heading) and prompt in pm.inner_text(), "keyboard Revoke returns to the PM heading and request prompt")
        check(not errors, "PM settings transitions have no page errors", errors)
    finally:
        ctx.close()


def main():
    proc, env = start_harness()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for t in (test_first_visit_setup, test_anonymous_and_readonly, test_review_flows, test_named_completion, test_mobile, test_rooms_kept, test_current_work_status, test_project_manager_settings):
                try:
                    t(browser, env)
                except Exception as e:
                    check(False, f"{t.__name__} raised", repr(e))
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
