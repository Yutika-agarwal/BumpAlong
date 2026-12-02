"""Browser smoke test for the web app, using the pilot build and a fake shared backend.

    node web/build.mjs && python3 web/test/smoke.py

Needs Python Playwright with Chromium. Two neighbors in two tabs: Gina gives a bundle of onesies,
Ann claims it, accepts, picks a time, chats and confirms. Checks that points move on both sides,
the safety check blocks a banned item, reports work, and nothing logs an error.
"""
import http.server, socketserver, threading, pathlib, sys, functools
from playwright.sync_api import sync_playwright, expect

WEB = pathlib.Path(__file__).resolve().parents[1]
page_html = (
    "<!doctype html><html lang='en'><head><meta charset='utf-8'></head><body>"
    "<script src='/test/fake-claude.js'></script>"
    + (WEB / "dist/pilot.html").read_text()
    + "</body></html>"
)

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.startswith("/app"):
            body = page_html.encode()
            self.send_response(200); self.send_header("content-type", "text/html"); self.end_headers(); self.wfile.write(body)
        else:
            super().do_GET()

srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(WEB)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_address[1]}/app"
errors = []

def person(ctx, uid, name):
    p = ctx.new_page()
    p.on("console", lambda m: m.type == "error" and "fonts." not in (m.location or {}).get("url", "") + m.text and errors.append(f"{name}: {m.text}"))
    p.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
    p.route("**/fonts.googleapis.com/**", lambda r: r.abort())
    p.goto(URL + "#blank")
    p.evaluate(f"sessionStorage.setItem('fake-user','{uid}');sessionStorage.setItem('fake-name','{name}')")
    p.reload()
    expect(p.locator("#joinForm")).to_be_visible()
    p.click("button:has-text('Join')")
    expect(p.locator("#j-msg")).to_contain_text("18 or older")
    p.check("#j-agree")
    p.click("button:has-text('Join')")
    expect(p.locator(".hero")).to_be_visible()
    return p

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={"width": 1200, "height": 900})
    g = person(ctx, "gina", "Gina Giver")
    a = person(ctx, "ann", "Ann Asker")

    # Gina: a banned item is refused, then a real listing goes up.
    g.click("[data-nav=give]")
    g.fill("#g-title", "Crib bumper set")
    g.select_option("#g-cat", "Clothing (preemie to 5T)")
    g.click("button:has-text('Check and publish')")
    expect(g.locator("#g-msg")).to_contain_text("Crib bumpers")
    g.fill("#g-title", "Onesies bundle")
    g.select_option("#g-mode", "First come")
    g.click("button:has-text('Check and publish')")
    expect(g.locator("main h1")).to_contain_text("Onesies bundle")  # the new listing opens after publishing

    # Ann claims it.
    a.click("[data-nav=feed]")
    a.locator(".card", has_text="Onesies bundle").click()
    a.click("button:has-text('Claim it now')")
    expect(a.locator(".panel", has_text="Onesies bundle")).to_contain_text("Accept")
    a.click("[data-act=accept]")
    a.locator("[data-act=slot]").first.click()
    a.fill("input[id^=msg-]", "Text me at 555-123-4567")
    a.press("input[id^=msg-]", "Enter")
    expect(a.locator(".chat")).to_contain_text("[number hidden]")
    a.click("[data-act=gotit]")
    expect(a.locator(".panel", has_text="Onesies bundle")).to_contain_text("Handoff confirmed")
    a.click("[data-nav=wallet]")
    expect(a.locator(".stat").first).to_contain_text("250")

    g.click("[data-nav=wallet]")
    expect(g.locator(".stat").first).to_contain_text("350")
    expect(g.locator("tbody").first).to_contain_text("Gave: Onesies bundle")

    # Ann reports a request from Gina.
    g.click("[data-nav=requests]")
    g.fill("#r-what", "Baby carrier")
    g.click("button:has-text('Post request')")
    a.click("[data-nav=requests]")
    a.locator("details.report summary").first.click()
    a.click("button:has-text('Send report')")
    expect(a.locator("text=You reported this.")).to_be_visible()

    # Profile edit; the pilot has no account deletion.
    a.click("[data-nav=wallet]")
    a.fill("#p-name", "Ann A.")
    a.click("#profileForm button:has-text('Save')")
    expect(a.locator("#walletMini")).to_be_visible()
    assert a.locator("text=Delete your account").count() == 0
    expect(a.locator("footer.foot")).to_contain_text("Privacy")

    # Phone layout renders without sideways scrolling.
    m = ctx.new_page(); m.set_viewport_size({"width": 390, "height": 844})
    m.route("**/fonts.googleapis.com/**", lambda r: r.abort())
    m.goto(URL); m.evaluate("sessionStorage.setItem('fake-user','ann')"); m.reload()
    expect(m.locator(".hero")).to_be_visible()
    m.screenshot(path="/tmp/bumpalong-phone.png", full_page=False)
    assert m.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "phone layout scrolls sideways"
    a.screenshot(path="/tmp/bumpalong-desktop.png")
    browser.close()

srv.shutdown()
if errors:
    print("console errors:\n  " + "\n  ".join(errors)); sys.exit(1)
print("smoke test passed")
