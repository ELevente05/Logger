"""Headless dashboard smoke test. No physical serial port required."""
import functools
import http.server
from pathlib import Path
import shutil
import threading

from playwright.sync_api import sync_playwright, expect

VIEWER = Path(__file__).resolve().parents[1] / "viewer"
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(VIEWER))
with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.add_init_script("""
        Object.defineProperty(navigator, "serial", {value: {
          requestPort: async () => ({
            open: async opts => { window.baud = opts.baudRate; },
            readable: new ReadableStream({
              start(controller) {
                window.send = s => controller.enqueue(new TextEncoder().encode(s));
              }
            }),
            setSignals: async flags => { window.flags = flags; },
            close: async () => { window.closedPort = true; }
          })
        }});
    """)
    page.goto(f"http://127.0.0.1:{server.server_port}/")
    find = page.locator
    expect(find("#motor_rpm strong")).to_have_text("—")
    page.click("#demo")
    expect(find("#connect")).to_be_disabled()
    expect(find("#count")).to_have_text("8")
    fields = find(".metrics strong, #modules div span, #temps div span").all_text_contents()
    assert len(fields) == 29 and "—" not in fields
    page.click("#demo")
    expect(find("#motor_rpm strong")).to_have_text("—")
    page.click("#connect")
    expect(find("#connect")).to_have_text("Disconnect")
    assert page.evaluate("baud === 921600 && !flags.dataTerminalReady && !flags.requestToSend")
    page.evaluate("send('@1,1000,RECORDING,9,500,40,0,0,3,0\\n1000,123,0,0,2,34')")
    page.evaluate("send('12\\n')")
    expect(find("#sd")).to_have_text("RECORDING")
    expect(find("#file")).to_have_text("LOG00009.CSV")
    expect(find("#usbLost")).to_have_text("3")
    expect(find("#motor_rpm strong")).to_have_text("—")
    page.click("#monitor")
    expect(find("#frames")).to_contain_text("34 12")
    page.fill("#filter", "456")
    expect(find("#empty")).to_be_visible()
    page.click("#overview")
    template = (VIEWER / "signal-map.csv").read_text()
    csv = template.replace("motor_rpm,,,,,,,,,,", "motor_rpm,123,0,0,16,intel,0,1,0,,")
    find("#map").set_input_files({"name": "test.csv", "mimeType": "text/csv", "buffer": csv.encode()})
    expect(find("#mapName")).to_have_text("test.csv")
    page.evaluate("send('2000,123,0,0,2,3412\\n')")
    expect(find("#motor_rpm strong")).to_have_text("4,660")
    expect(find("#motor_rpm strong")).to_have_text("—", timeout=3500)
    expect(find("#link")).to_have_text("No status")
    page.click("#connect")
    expect(find("#link")).to_have_text("Offline")
    assert page.evaluate("closedPort")
    assert not errors, errors
    browser.close()
    server.shutdown()
    print("Viewer smoke test passed")
