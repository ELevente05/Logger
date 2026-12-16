# SZEngine · Formula Student CAN logger

Phase 1 targets the Interface board's ESP32-S3-WROOM-1U-N16. It records
**Classic CAN1 at 500 kbit/s** in listen-only mode. There is no CAN transmission,
filtering by vehicle ID, CAN2 capture or dependency on a connected PC.

[Bring-up plan and function checklist](docs/bring-up.md) · [Print PDF](docs/bring-up.pdf) · [Editable checklist](docs/checklist.xlsx)

[Open the app](#open-the-app) · [Record a run](#record-a-run) · [Replay a run](#replay-a-run) · [CAN signals](#szengine-can-signals) · [Board setup](#board-setup) · [Troubleshooting](#troubleshooting)

**Before connecting to the car**, confirm which frames reach logger CAN1.
The viewer starts with the HCU and VESC definitions. The supplied HCU
revision prints telemetry over serial and never calls its dashboard CAN
senders. Its dashboard and VESC interfaces are separate. Check **Raw CAN**
before interpreting values. The logger can record every received ID even
when a signal is missing or its meaning is unknown.

## Open the app

1. Download or clone this branch. If you downloaded a ZIP, extract it first.
2. Open [viewer/index.html](viewer/index.html) **from your local folder** in desktop Chrome or Edge. Keep the files in `viewer/` together. No app installation or internet connection is required.
3. Select **Try demo** to explore the dashboard without the board. Select **Exit demo** before connecting to the car.

![SZEngine dashboard showing simulated pack and dual-motor data](docs/dashboard.png)

**Try demo** runs only synthetic frames through the viewer's decoder.
Exit demo to use USB. No telemetry is sent to a server. If a browser
restricts local files, serve the viewer on this PC from the project root
with `python -m http.server 8765 --bind 127.0.0.1 --directory viewer` and
open `http://127.0.0.1:8765/` in Chrome or Edge.

### Read the dashboard

| View | What to look for |
| --- | --- |
| **Overview** | Pack voltage and current, power and energy, ten module voltages and sixteen temperature positions. Each motor has a speed trace, motor current, motor temperature and controller temperature. |
| **Status & faults** | Status values, fault flags, CAN IDs, age and the latest 100 observed changes. Select **Freeze frame** to inspect an event. |
| **Raw CAN** | Latest payload, frame count, frequency and age per ID. Type part of a hexadecimal ID in **Filter hex ID**. Mapped IDs appear even while waiting for the first frame. |
| **USB live** | The PC is receiving logger status. Check **CAN received** separately to confirm traffic. |
| **Recording** | The logger has opened a file. The filename appears beside the state. Only the board's S3 button controls recording. |

The graphs show 30 seconds of readings at their original timestamps. During
live monitoring and playback they redraw at about 30 frames per second.
Each signal updates at its own CAN message rate. For fast signals the graph
keeps up to three readings per 50 ms, including the minimum, maximum and
latest value. A gap of two seconds or more breaks the line. Chart sampling
does not affect the raw log, energy calculation or fault detection.

Module bars use a fixed linear scale from 2.5 V
(empty) to 4.2 V (full). Values outside this range remain visible numerically.
Raw counts and temperature colors use relative scaling. The dashed 0 A line
separates discharge above the line from regeneration below it. Spread is the highest fresh reading minus the
lowest. Use **Limits** for absolute warnings. Demo data has its own signal
map and includes states missing from the supplied HCU.

**Raw CAN** distinguishes STD (11-bit) and EXT (29-bit) IDs. DLC is the
data length code. RTR identifies a remote request with no payload. The viewer
keeps the latest 512 IDs. **Seen** counts frames for a retained ID. **Hz**
uses up to 32 intervals on the logger clock. **Late** means a gap longer
than three measured periods and 250 ms, once three intervals are available.
**Stale** means two seconds without an update. These are observed rates
and can be affected by dropped frames.

### Status and fault history

![Simulated fault and recovery in the Status and faults tab](docs/status.png)

**Unavailable** or **Unmapped** means the current map lacks that signal.
**Waiting** means no matching sample has arrived. Readings expire after
two seconds on the data timeline. The fault badge counts fresh active flags.
Check how many flags are fresh before interpreting a zero count. Stale
flags leave the badge without generating a clear event.

1. Open **Limits** and enter any minimums or maximums in the displayed units. Blank fields disable warnings. Each limit applies to every channel of that type. These are immediate viewer warnings and do not control the car.
2. Select **Apply limits**. The browser saves these settings locally when storage is available. Changes apply to new live samples and recalculate an open recording. Use **Clear fields** and then **Apply limits** to disable them.
3. Select the warning banner or open **Status & faults**. The event history includes the first observed active flag, later transitions and returns to range, including pulses between screen refreshes. Times are seconds since logger boot.
4. Choose **Freeze frame** on an event. Compare the decoded values at the exact triggering frame with nearby samples using the slider or **−** and **+**. The dialog shows the source ID and payload. It retains up to five seconds each side at roughly 200 ms intervals. Play past the event to collect later samples. Use **Trigger** to return to the event.

History resets on disconnect, logger restart, source change or map change.
For post-run analysis, prefer the SD log because USB can drop frames.

## Record a run

For a new board, complete [board setup](#board-setup) first.

1. **Prepare.** Insert a FAT32 card and power the board. For standalone recording, skip the USB step.
2. **Monitor if needed.** Connect J3 before recording, click **Connect USB** and select the CP2102. Verify that expected IDs update in **Raw CAN**. Check the [vehicle settings](#szengine-can-signals) before using the decoded values.
3. **Start.** Hold S3 for two seconds and release. Confirm steady red and, if connected, **Recording**. Note the filename and loss counters.
4. **Stop.** Hold S3 again for two seconds and release. Red stays on while queued frames are written. Wait for steady green and, if connected, **Ready**.
5. **Save the run.** Compare the loss counters with their starting values. Disconnect USB, power down and copy the new CSV from the SD card to the team's run folder. Keep the original file with the signal map version and test notes.

**Connect USB** monitors live data. Copy SD files with a card reader.
Use **Load map** for signal definitions and **Open SD log** for recordings.

## Replay a run

1. Exit demo or disconnect USB while the logger is stopped. Select **Open SD log** and choose a single, unedited `LOGxxxxx.CSV`. To practice, use [docs/Synthetic-HCU.csv](docs/Synthetic-HCU.csv) with the default **HCU + VESC** map.
2. Wait for the file check. The viewer reads in blocks and reports invalid rows it skipped. It rejects a wrong header or timestamps that move backwards.
3. Press **Play**. Pause, choose **0.25×** to **16×** or drag the timeline to seek. The elapsed time starts at the first valid frame. The fault table retains the original boot times.
4. Review the same three tabs as during USB monitoring. Seeking backwards rebuilds history and energy from the beginning. Large logs can take time. **Close log** returns to offline mode.

The synthetic recording lasts 20 seconds. At six seconds T01 reports a
sensor fault for half a second. In **Limits**, try a motor temperature
maximum of 70 °C to see both motors trigger at nine seconds. The simulated
current reverses at twelve seconds. Clear the example limit afterwards.

### Power and energy

Pack power in kW is voltage × current ÷ 1,000. Positive current means
discharge in the viewer. **Drawn** and **Returned** accumulate positive
and negative power separately in Wh. **Net energy** is drawn minus returned.
The viewer integrates between current samples on the logger clock, linearly
interpolating power and splitting intervals at zero crossings. It skips
intervals with missing or stale input. Check **Integrated** seconds against
the duration of the run. Playback speed does not affect the calculation.

Live totals cover the monitoring session, which can start before recording.
Use **Reset energy** to start a new live measurement. Replay the SD file
for the recorded interval. Validate the [voltage scale and current polarity](#szengine-can-signals)
against the BMS before using any energy estimate.

## How it works

```text
CAN1 at 500 kbit/s → SN65HVD232 transceiver → ESP32-S3 TWAI receiver
                                               │
                                      Timestamp each frame
                                               │
                    ┌──────────────────────────┴────────────────────┐
                    ▼                                               ▼
           During recording                                 While powered
           2,048-frame queue                                128-frame queue
                    │                                               │
             SPI → SD card                                 UART0 → CP2102
             Raw CSV file                                          │
                                                       USB → Raw CAN view
                                                                   │
                                                      Signal map → Overview
```

The receiver accepts standard and extended Classic CAN frames. The firmware
adds a timestamp and passes copies to independent SD and USB tasks. When a
queue fills, the logger counts drops on that path. A USB drop alone does
not imply a missing SD row. Loss at the CAN receiver affects both paths.

A debounced two-second press requests a new recording. The SD task mounts
the card, creates a new file and writes its header before confirming the
start. On stop, the firmware puts a stop marker behind the final queued
frame. The SD task processes the remaining frames, syncs and closes the
file before reporting **Ready**.

## Board setup

[Editable assembly BOM](docs/SZEngine-Logger-BOM.xlsx) · [CSV snapshot](docs/SZEngine-Logger-BOM.csv) · [Offline component locator](docs/SZEngine-Logger-Locator.html)

The [reviewed BOM](docs/SZEngine-Logger-BOM.xlsx) at `d0153ee` lists **63 fitted and 79 empty** component sites. Column B records the assembly. Photo estimates and original inspection notes are historical. The CSV and locator reflect this same build. Open the downloaded locator in a browser and select **Missing or conflict** to see C4, R42, R43 and R15.

### Before using the reviewed board

Start with [checks H1–H9](docs/bring-up.md#00--as-built-review-and-corrections). Record rework separately. Population alone cannot establish electrical operation.

| Function | Assessment and next check |
| --- | --- |
| Power | D5 is absent. Use approved external power at U3 pin 8 with ground at pin 1. USB alone has no designed board supply path. Verify isolation, polarity and no backfeed. Never apply the 42 V pack to U3. Check U5 output capacitance against its datasheet and monitor temperature and 3.3 V stability under SD load. |
| CAN1 | U1 and D26 are fitted. Install C4 (100 nF, 0603) at U1 before validation. R11 and R12 are open. Check the two bus ends for termination. |
| USB-C | R42 and R43 are empty. Fit a separate 5.1 kΩ 0603 pull-down on each CC line. A USB-C host may otherwise fail to detect the board. Test both plug orientations with a C-to-C cable and external board power. |
| Programming | CP2102 and its UART links are fitted. R27/R28 select CP2102 with R29/R30 open. Verify automatic upload because the manual reset and boot switches are absent. |
| Recording | S3 relies on the internal pull-up and 30 ms software debounce because R34/C19 are absent. Test for false triggers under load. Remove R15 for pure LED colors. |
| SD and shared SPI | The SD socket and MISO pull-up R46 are fitted. D1 is absent, reducing ESD protection. Review before field use. U4 must release MISO. Restore C5 (100 nF) for the powered CAN2 transceiver U2 even though CAN2 capture is disabled. |

### Build and upload

1. Confirm the board matches the schematic options below. Insert a FAT32 SD
   card in J1 before power-up. The logger never formats it.
2. Build and upload with PlatformIO from the repository root. Close anything
   using the CP2102 port first. Replace COM5 with the actual port.
   ```sh
   pio run -e esp32-s3-devkitm-1
   pio run -e esp32-s3-devkitm-1 -t upload --upload-port COM5
   ```
   The environment name comes from the original project. The configuration
   sets the board's 16 MB flash, Arduino 2.0.17 and UART0 serial output.
3. If the CP2102 does not appear in the port list, install the Silicon Labs CP210x VCP driver.

**Connect or disconnect only while stopped.** The DTR/RTS auto-programming
circuit can reset the board when the port opens or closes. Avoid refreshing
the page, uploading firmware or opening another serial monitor during a run.

### LED3

LED3 uses active-low red and green outputs. For pure green and red, leave
R15 unpopulated. The supplied schematic connects blue to ground through R15
with no GPIO control. If fitted, blue stays lit and shifts green to cyan
and red to magenta.

| Driven channel | Meaning |
| --- | --- |
| Steady green | Powered, initializing, ready or opening a file |
| Steady red | Recording or finishing the SD write. Wait for steady green before removing power |
| Green interrupted once per second | SD fault. Check the card and free space, then hold S3 for 2 s to retry |
| Green flashing four times per second | Initialization failure. Check the board and restart |

Check the viewer counters for frame loss. The red channel stays steady
throughout recording even if frames are dropped.

### Wiring from Interface.pdf and the KiCad project

| Function | Connection |
| --- | --- |
| CAN1 via U1 SN65HVD232 | TX GPIO4, RX GPIO5. U3 pin 4 CAN H, pin 6 CAN L, pin 1 GND |
| SD over shared SPI | CS GPIO9, MOSI GPIO11, SCK GPIO12, MISO GPIO13. MCP2515 CS GPIO10 held high |
| Side button S3 | GPIO38 to GND, internal pull-up, R34/C19 absent, 30 ms debounce |
| LED3 | Red GPIO42 via R13, green GPIO41 via R14 |
| USB-C J3 | CP2102 IC3 to UART0 TX GPIO43 and RX GPIO44, 921600 baud 8N1 |

A bench transmitter needs another active node to acknowledge traffic because this
logger is passive. The schematic shares ground between USB and the board.
Verify power and isolation with the team's electrical lead before connecting
a PC to the vehicle.

## SD files and USB protocol

Each start creates a new file from `LOG00001.CSV` through `LOG99999.CSV`
at card root, skipping existing names. Example standard and extended frames
with synthetic payloads follow.

```csv
time_us,id_hex,extended,rtr,dlc,data_hex
2012345,321,0,0,4,C85DFFF6
2012520,00000321,1,1,8,
```

Time is microseconds since boot when software dequeued the frame. It is
neither a hardware bus timestamp nor UTC. Payload bytes are in wire order.
RTR frames have no data. Import both hex columns as text to preserve zeros.
The SD task buffers writes and syncs about once per second, then drains and
closes on stop. Sudden power loss can lose buffered data or damage FAT.
Ensure sufficient card space and stop before the FAT32 file size limit
(4 GiB minus one byte). There is no automatic rollover.

USB uses the same frame lines and interleaves a status line every 500 ms
and on state changes. The status layout is
`@1,uptime_ms,state,file_number,kbit_per_s,received,can_lost,sd_dropped,usb_dropped,bus_errors`.
Counters are cumulative since boot. CAN lost covers driver overruns and
missed frames. SD and USB drops count full software queues separately. SD
I/O failure stops recording and reports SD_ERROR. A file with an error
may be incomplete. USB is best effort. A busy bus can exceed the UART's
roughly 92 kB/s capacity. PC-side losses are not counted by the board.

## SZEngine CAN signals

**Vehicle → Use HCU map** selects the built-in profile. The defaults use
ten 4.2 V channels at full charge, two two-pole LMT 3080/9 motors and VESC
nodes 79 and 108. The browser remembers the voltage scale, current scale
and pole pairs if local storage is available.

The source is [SZEN-HCU revision 5ee02a0](https://github.com/Duck-Pilot/SZEN-HCU/blob/5ee02a0b4d0b43979d2537ef9bcdf5482fd46c4c/src/main.cpp#L593-L687).
In `src/main.cpp`, lines 292–308 configure the MCP2515 dashboard CAN bus,
ESP32 VESC CAN bus (both 500 kbit/s) and TinyBMS UART. Lines 593–687 define
the dashboard packets. Lines 842–849 and 888–933 show that the scheduled
dashboard task only prints readings to serial. The CAN input, analog input
and VESC output tasks are disabled in this revision. The logger does not
enable broadcasts or bridge the two buses. Check the deployed HCU firmware
and CAN1 capture to establish which of these IDs actually arrive.

### HCU dashboard packets

These are standard eight-byte frames. Word and byte positions start at
zero. Each word is 16 bits, little-endian.

| ID (hex) | Fields | Interpretation |
| --- | --- | --- |
| 600–603 | Four words per packet | T01–T16 in 0.1 °C units. The last word of 602 is an unassigned `prechg_t` field, so T12 shows N/A. |
| 610, 611 | Four words per packet | M01–M04 and M05–M08 voltages |
| 612 | Words 0, 1, 2, 3 | M09, M10, raw HSC output and pack current. HSC has no active acquisition task in this version. |
| 620 | Bytes 0–1 | Sensor plausibility faults T01–T16, low bit first. The T12 flag exists even though its temperature is missing. |
| 620 | Bytes 2–5 | Sensor error count, then voltage, current and state timeout counters for the BMS |
| 620 | Byte 6 | Fan PWM command as a percentage of 255. No measured fan speed is provided. |
| 620 | Byte 7, bits 0–4 | Temperature OK, BMS OK, contactor enable, BMS ignition and engine running. The viewer inverts the two OK bits to show failures. |
| 621 | Placeholder | No usable diagnostic fields in this version |

Contactor enable is a command. The code forces BMS ignition on. These
packets lack physical contactor feedback, SDC state, precharge state,
charge relay feedback and the full TinyBMS state code. A passed BMS check
reports only the HCU's check. Confirm the car's condition independently.

- **Voltage** defaults to 0.1 mV/count. The HCU checks 25,000–42,000 counts. With ten channels and the team's 42 V full pack, 42,000 counts corresponds to 4.2 V. The source comments say mV, so verify this assumption against a capture. Pack voltage sums all ten fresh, positive channels. Selecting raw counts disables that sum, module voltage warnings, power and energy.
- **Current** defaults to signed whole amperes with positive discharge. The sender writes a floating-point reading into an unsigned word, which can lose fractional amperes. Check that negative readings survive with the expected two's complement representation. **Vehicle** offers 1 or 0.1 A/count and either polarity. Confirm against a known load and a charging sample.
- **Motor speed** uses shaft rpm = eRPM ÷ pole pairs. The team's two-pole specification gives one pair and a **1:1 ratio** for both motors. Wheel speed also requires the gearing. Clear the pole-pair field to see eRPM.
- **VESC traffic** uses extended IDs. The HCU receive cases at lines 804–807 identify STATUS on 094F (left, 79) and 096C (right, 108). The viewer also expects native STATUS_4 on 104F and 106C for temperatures. These latter IDs follow the VESC protocol and require controller broadcasts. Check the enabled messages and sensor configuration in VESC Tool.

## Configure vehicle signals

For a different packet layout, copy [viewer/signal-map.csv](viewer/signal-map.csv)
or use **Vehicle → CSV template**. Fill any subset of the 42 rows and leave
unused rows empty after their names. Save as comma-separated plain text
and use **Load map**. A CSV replaces the built-in profile. Include an
explicit `pack_voltage` row to calculate power from a custom map. Reload
your CSV after reopening the page. Switching maps resets live statistics
and reprocesses an open log. The original SD file stays unchanged.

| Column | Meaning |
| --- | --- |
| signal | Keep the template names. Outputs use V, A, rpm and °C |
| id_hex | Hexadecimal CAN ID, optionally prefixed with 0x |
| extended | 0 for 11-bit, 1 for 29-bit |
| start_bit | Zero-based DBC bit number, byte 0 bit 0 is its least significant bit |
| bits | Integer width 1–32 within an 8-byte payload |
| order | intel starts at the least significant bit and counts up. motorola starts at the most significant bit and counts down, jumping from 0 to 15, 8 to 23, etc. |
| signed | 0 unsigned, 1 two's complement |
| factor, offset | Physical value = raw × factor + offset. Use a decimal point |
| mux_byte, mux_value | Both blank, or a zero-based byte index and decimal value 0–255 that must match before decoding |

Example only, unrelated to the car's actual IDs. A standard frame 321
carrying C8 5D FF F6 would show 240.08 V and −6 A with these rows.

```csv
signal,id_hex,extended,start_bit,bits,order,signed,factor,offset,mux_byte,mux_value
pack_voltage,321,0,0,16,intel,0,0.01,0,,
pack_current,321,0,23,16,motorola,1,0.5,-1,,
```

Missing or stale readings show a dash after two seconds. The voltage bars,
temperature colors and traces scale to observed values. They are relative
comparisons, not vehicle safety limits. Verify the mapping against known
measurements before relying on any decoded reading.

### Motors, states and flags

- Fill `motor_1_rpm`, `motor_1_current`, `motor_1_temp`, `controller_1_temp` and the corresponding `_2_` rows. The legacy name `motor_rpm` maps to motor 1 only. Use mechanical shaft rpm, signed motor current in amperes and temperatures in °C. Confirm controller orientation and motor assignment before interpreting direction.
- Use `fan_rpm` for measured fan speed. A duty command in percent can instead use a custom `status_fan_duty_percent` row.
- Scale `sdc` and `contactor` to 0 open / 1 closed, and `precharge` and `charge_relay` to 0 off / 1 on. Use these labels only for signals with those meanings. Commanded states and physical feedback can differ.
- Use `bms_status` for the numeric BMS code. Add other numeric states as `status_<name>` and individual fault bits as `fault_<name>`. Use lowercase letters, digits and underscores. Each name must be unique.
- Map each fault so zero means clear and a nonzero value means active. For an active-low single bit use factor −1 and offset 1. Verify the polarity, update interval, invalid values and any latch behavior before use.

For example, these **synthetic** rows extract two bits from the same byte.
Append them under the existing CSV header only for bench testing.

```csv
sdc,444,0,0,1,intel,0,1,0,,
fault_hcu_timeout,444,0,1,1,intel,0,1,0,,
```

### Native VESC map

Choose **Vehicle → VESC map** if CAN1 receives native extended VESC STATUS and
STATUS_4 packets. If an HCU repackages the data, use the actual HCU layout.
Confirm both controllers' firmware versions, enabled broadcasts, node IDs
and each motor's pole-pair count. Enter decimal IDs, then download the CSV.
Load it with **Load map**, or copy its eight populated rows into the vehicle
map first. Loading a new map replaces all previous definitions.

The generator uses extended ID `(packet type << 8) | node ID`. All fields
are signed, big-endian and use zero-based payload byte positions.

| Packet type | Bytes | Quantity | Conversion |
| --- | --- | --- | --- |
| STATUS 0x09 | 0–3 | Electrical rpm | Divide by motor pole pairs for shaft rpm |
| STATUS 0x09 | 4–5 | Motor current | Divide by 10 for A |
| STATUS_4 0x10 | 0–1 | Controller MOSFET temperature | Divide by 10 for °C |
| STATUS_4 0x10 | 2–3 | Motor temperature | Divide by 10 for °C |

Compare with a known CAN capture and VESC Tool before using the values.
A controller without a motor temperature sensor may emit a placeholder.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No port or connection refused | Exit demo or close the open log, use desktop Chrome or Edge, check board power and the USB data cable, then close the PlatformIO serial monitor. |
| **No status** | No valid status arrived in the last two seconds. When stopped, check the selected port and firmware version. |
| **USB live** but no frames | Check that the bus is active, CAN1 H/L are connected correctly, termination is appropriate and the bus uses 500 kbit/s Classic CAN. |
| Raw frames arrive but a value is blank | Check the map row, ID format, payload length and multiplex condition. Verify that frames arrive at least once every two seconds. |
| A value looks wrong | Check bit order, signedness, factor and offset against a known measurement. |
| **SD_ERROR** | Treat the current file as incomplete. Check free space and FAT32 formatting. A two-second hold retries and starts a new recording if successful. |
| **CAN errors** or **CAN lost** increases | Check bus wiring, timing and load. Compare the recording against a known frame sequence. |
| **SD dropped** increases | The card could not keep up with incoming frames. Bench-test another card at peak bus load. |
| **USB dropped** increases | Live traffic exceeded the USB queue capacity. Check the SD and CAN counters separately before assessing the recording. |

## Checks

From the repository root, use a C++11 compiler, Node.js 18+ and optionally
Python with Playwright and Chromium for the simulated USB and playback checks.

```sh
g++ -std=c++11 -Wall -Wextra -Werror -Iinclude test/logger.cpp -o /tmp/test-logger
/tmp/test-logger
node --test test/protocol.test.js test/analysis.test.js
python test/viewer.py
```

Before a track test, use a terminated 500 kbit/s bench bus with known
sequence numbers. Confirm frame IDs and payloads, a short press doing
nothing, one start for a sustained hold, a second hold closing the file,
and a new filename after reboot. Compare SD rows with the source at the
expected peak load, both with and without USB. Check loss counters and
verify the SD fault indication at startup without a card. Do not remove
a card mid-write. These hardware checks are separate from host tests.
