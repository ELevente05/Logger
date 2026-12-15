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
    expect(find("#motor_1_rpm strong")).to_have_text("—")
    page.click("#demo")
    expect(find("#connect")).to_be_disabled()
    expect(find("#count")).to_have_text("12")
    fields = find(".metrics strong, .drive dd, #critical b, #modules div span, #temps div span").all_text_contents()
    assert len(fields) == 42 and "—" not in fields
    assert page.evaluate("""async () => {
        const image = new Image();
        image.src = document.querySelector("link[rel=icon]").href;
        await image.decode();
        return image.naturalWidth > 0;
    }""")
    for width in [390, 768, 1366]:
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("""() => [...document.querySelectorAll(".pack article")].every(card => {
            const rect = tag => card.querySelector(tag).getBoundingClientRect();
            const title = rect("h2"), value = rect("strong"), graph = rect("canvas");
            return title.right <= value.left && title.top < value.bottom && title.bottom > value.top &&
              graph.height >= 68 && graph.top >= value.bottom &&
              Math.abs(card.getBoundingClientRect().bottom - graph.bottom) <= 2 &&
              card.scrollWidth <= card.clientWidth;
        })""")
    page.click("#diagnostics")
    expect(find("#states")).to_contain_text("Discharging")
    expect(find("#coverage")).to_have_text("4/4 fresh")
    page.click("#overview")
    page.click("#demo")
    expect(find("#motor_1_rpm strong")).to_have_text("—")
    page.click("#profile")
    page.click("#vesc")
    for field, number in {"node1": 10, "node2": 10, "pairs1": 7, "pairs2": 4}.items():
        page.fill("#" + field, str(number))
    page.click("#vescDialog .primary")
    expect(find("#vescError")).to_contain_text("distinct")
    page.fill("#node2", "42")
    with page.expect_download() as downloaded:
        page.click("#vescDialog .primary")
    generated = downloaded.value.path().read_text()
    assert "motor_1_rpm,0000090A,1,7,32,motorola" in generated
    assert "motor_2_temp,0000102A,1,23,16,motorola" in generated
    page.click("#connect")
    expect(find("#connect")).to_have_text("Disconnect")
    assert page.evaluate("baud === 921600 && !flags.dataTerminalReady && !flags.requestToSend")
    page.evaluate("send('@1,1000,RECORDING,9,500,40,0,0,3,0\\n1000,123,0,0,2,34')")
    page.evaluate("send('12\\n')")
    expect(find("#sd")).to_have_text("RECORDING")
    expect(find("#file")).to_have_text("LOG00009.CSV")
    expect(find("#usbLost")).to_have_text("3")
    expect(find("#motor_1_rpm strong")).to_have_text("—")
    page.click("#monitor")
    expect(find("#frames")).to_contain_text("34 12")
    page.fill("#filter", "456")
    expect(find("#empty")).to_be_visible()
    page.click("#overview")
    template = (VIEWER / "signal-map.csv").read_text()
    csv = "\n".join([
        template.splitlines()[0],
        "motor_rpm,123,0,0,16,intel,0,1,0,,",  # Legacy name on motor 1
        "motor_2_rpm,123,1,0,16,intel,0,1,0,,",
        "motor_2_current,123,1,16,16,intel,1,0.1,0,,",
        "motor_2_temp,123,1,32,8,intel,0,1,0,,",
        "controller_2_temp,123,1,40,8,intel,0,1,0,,",
        "sdc,444,0,0,1,intel,0,1,0,,",
        "fault_hcu_timeout,444,0,1,1,intel,0,1,0,,",
        "status_hcu,444,0,2,2,intel,0,1,0,,",
    ])
    find("#map").set_input_files({"name": "test.csv", "mimeType": "text/csv", "buffer": csv.encode()})
    expect(find("#mapName")).to_have_text("test.csv")
    page.evaluate("send('2000,123,0,0,2,3412\\n')")
    expect(find("#motor_1_rpm strong")).to_have_text("4,660")
    expect(find("#motor_2_rpm strong")).to_have_text("—")
    page.evaluate(r"send('2100,00000123,1,0,6,D2049CFF4024\n2200,444,0,0,1,0D\n')")
    expect(find("#motor_2_rpm strong")).to_have_text("1,234")
    expect(find("#motor_2_current")).to_have_text("-10.0 A")
    expect(find("#motor_2_temp")).to_have_text("64.0 °C")
    expect(find("#controller_2_temp")).to_have_text("36.0 °C")
    expect(find("#sdc")).to_have_text("Closed")
    page.click("#diagnostics")
    expect(find("#faults")).to_contain_text("Clear")
    expect(find("#states")).to_contain_text("Unmapped")
    page.evaluate(r"send('2300,444,0,0,1,0F\n2400,444,0,0,1,0D\n')")
    expect(find("#events tr")).to_have_count(2)
    expect(find("#events tr").last).to_contain_text("Active")
    page.evaluate(r"send('2500,444,0,0,1,0F\n')")
    expect(find("#faultCount")).to_have_text("1")
    expect(find("#faults")).to_contain_text("Stale", timeout=3500)
    expect(find("#coverage")).to_have_text("0/1 fresh")
    expect(find("#events tr")).to_have_count(3)
    expect(find("#faultCount")).to_be_hidden()
    page.click("#overview")
    expect(find("#motor_1_rpm strong")).to_have_text("—")
    expect(find("#sdc")).to_have_text("—")
    expect(find("#link")).to_have_text("No status")
    page.click("#connect")
    expect(find("#link")).to_have_text("Offline")
    assert page.evaluate("closedPort")
    # Playback uses the frame time, including while paused or after a seek.
    page.click("#profile")
    page.select_option("#scale", "0.0001")
    page.fill("#poles", "1")
    page.click("#vehicleForm .primary")
    rows = ["time_us,id_hex,extended,rtr,dlc,data_hex"]
    for i in range(121):
        for key, data in [("610", "409C"*4), ("611", "409C"*4), ("612", "409C409C00005A00"),
                          ("620", "010001000000FF07" if i == 60 else "000000000000FF07"),
                          ("0000094F", "00001B5801900000")]:
            rows.append(f"{1000000+i*100000},{key},{int(len(key)>3)},0,8,{data}")
    find("#logInput").set_input_files({
        "name":"LOG00002.CSV", "mimeType":"text/csv", "buffer":"\n".join(rows).encode()
    })
    expect(find("#link")).to_have_text("Playback")
    expect(find("#power")).to_have_text("3.60")
    expect(find("#pack_voltage strong")).to_have_text("40.00")
    expect(find("#motor_1_rpm strong")).to_have_text("7,000")
    expect(find("#motor_1_rpm em")).to_have_text("rpm")
    expect(find("#contactor")).to_have_text("Enabled")
    expect(find("#fan_rpm")).to_have_text("100.0 %")
    expect(find("#connect")).to_be_disabled()
    page.click("#play")
    expect(find("#play")).to_have_text("Pause")
    expect(find("#net")).not_to_have_text("—")
    page.click("#play")
    expect(find("#play")).to_have_text("Play")
    page.select_option("#speed", "16")
    page.click("#play")
    expect(find("#play")).to_have_text("Restart")
    expect(find("#net")).to_have_text("12.00")
    page.click("#monitor")
    expect(find("#frames")).to_contain_text("10.0")
    page.click("#diagnostics")
    expect(find("#events tr")).to_have_count(2)
    find("#events button").last.click()
    expect(find("#trigger")).to_contain_text("T01 sensor error")
    expect(find("#snapshot tr").first).to_contain_text("Active")
    page.click("#nextPoint")
    expect(find("#snapshot tr").first).to_contain_text("Clear")
    page.click("#previousPoint")
    page.click("#previousPoint")
    expect(find("#offset")).to_contain_text("-0.200")
    page.click("#closeFreeze")
    page.click("#overview")
    page.eval_on_selector("#seek", "e=>{ e.value='3000'; e.dispatchEvent(new Event('change')); }")
    expect(find("#net")).to_have_text("3.00")
    page.click("#limits")
    page.fill("#pack_currentMin", "100")
    page.fill("#pack_currentMax", "50")
    page.click("#limitForm .primary")
    expect(find("#limitError")).to_contain_text("Check limits")
    page.fill("#pack_currentMin", "")
    page.click("#limitForm .primary")
    expect(find("#alerts")).to_contain_text("Pack current high")
    expect(find("#net")).to_have_text("3.00")
    page.click("#diagnostics")
    expect(find("#events tr")).to_have_count(1)
    expect(find("#events")).to_contain_text("High")
    page.click("#overview")
    page.click("#profile")
    page.select_option("#ampsPerCount", "-0.1")
    page.fill("#poles", "")
    page.click("#vehicleForm .primary")
    expect(find("#net")).to_have_text("-0.30")
    expect(find("#returned")).to_have_text("0.30")
    expect(find("#motor_1_rpm em")).to_have_text("eRPM")
    expect(find("#alerts")).to_be_hidden()
    page.click("#closeLog")
    page.click("#diagnostics")
    expect(find("#events tr")).to_have_count(0)
    expect(find("#link")).to_have_text("Offline")
    assert not errors, errors
    browser.close()
    server.shutdown()
    print("Viewer smoke test passed")
