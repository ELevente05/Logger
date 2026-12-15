# SZEngine · Formula Student CAN logger

Phase 1 targets the Interface board's ESP32-S3-WROOM-1U-N16. It records
**Classic CAN1 at 500 kbit/s** in listen-only mode. There is no CAN transmission,
filtering by vehicle ID, CAN2 capture or dependency on a connected PC.

[Open the app](#open-the-app) · [Record a run](#record-a-run) · [How it works](#how-it-works) · [Signal map](#configure-vehicle-signals) · [Troubleshooting](#troubleshooting)

## Open the app

1. Download or clone this branch. If you downloaded a ZIP, extract it first.
2. Open [viewer/index.html](viewer/index.html) **from your local folder** in desktop Chrome or Edge. Keep the files in `viewer/` together. No app installation or internet connection is required.
3. Select **Try demo** to explore the dashboard without the board. Select **Exit demo** before connecting to the car.

![SZEngine dashboard showing simulated readings for all 29 signals](docs/dashboard.png)

**Try demo** runs only synthetic frames through the viewer's decoder.
Exit demo to use USB. No telemetry is sent to a server. If a browser
restricts local files, serve the viewer on this PC from the project root
with `python -m http.server 8765 --bind 127.0.0.1 --directory viewer` and
open `http://127.0.0.1:8765/` in Chrome or Edge.

### Read the dashboard

| View | What to look for |
| --- | --- |
| **Overview** | Pack voltage, pack current and motor speed with 30-second traces. The ten module bars and sixteen temperature tiles show current readings. Spread is the highest reading minus the lowest among channels with fresh data. |
| **Raw CAN** | Latest frame per identifier, even without a signal map. Enter part of the hexadecimal ID in **Filter hex ID**. The viewer keeps up to 512 identifiers. |
| **USB live** | The PC is receiving logger status. Check **CAN received** separately to confirm traffic. |
| **Recording** | The logger has opened a file. The filename appears beside the state. Only the board's S3 button controls recording. |

In **Raw CAN**, STD and EXT identify 11-bit and 29-bit IDs. DLC is the data
length code. RTR identifies a remote request with no payload. **Seen** counts
frames for that ID in the viewer. **Age** measures time since the PC last
saw it. Rows fade after two seconds without an update.

**The vehicle signal map is currently blank.** Until you fill it in, use
Raw CAN for live traffic. The overview will show dashes. You can still
record a complete run without decoding any signals.

## Record a run

For a new board, complete [board setup](#board-setup) first.

1. **Prepare.** Insert a FAT32 card and power the board. For standalone recording, skip the USB step.
2. **Monitor if needed.** Connect J3 before recording, click **Connect USB** and select the CP2102. Verify that expected IDs update in **Raw CAN**. Use **Load map** if you have the team's [signal definitions](#configure-vehicle-signals).
3. **Start.** Hold S3 for two seconds and release. Confirm steady red and, if connected, **Recording**. Note the filename and loss counters.
4. **Stop.** Hold S3 again for two seconds and release. Red stays on while queued frames are written. Wait for steady green and, if connected, **Ready**.
5. **Save the run.** Compare the loss counters with their starting values. Disconnect USB, power down and copy the new CSV from the SD card to the team's run folder. Keep the original file with the signal map version and test notes.

**Connect USB** opens live monitoring. The browser does not download the SD
files. **Load map** accepts a signal definition CSV only. Recorded CSV files
are for offline analysis and cannot be replayed in this viewer.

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
| Side button S3 | GPIO38 to GND, pull-up R34, 30 ms debounce |
| LED3 | Red GPIO42 via R13, green GPIO41 via R14 |
| USB-C J3 | CP2102 IC3 to UART0 TX GPIO43 and RX GPIO44, 921600 baud 8N1 |

Check actual assembly against the schematic. It marks R27/R28 fitted and
R29/R30 DNP for the CP2102 route, and R11 (CAN1 termination) DNP. The
production BOM lists these parts together. Verify the USB routes are not
both populated and that CAN termination is correct for the bus. A bench
transmitter needs another active node to acknowledge traffic because this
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

## Configure vehicle signals

Copy [viewer/signal-map.csv](viewer/signal-map.csv). Fill any subset of the
29 rows and leave unused rows empty after their names. Save as comma-separated
plain text and use **Load map**. Reload the map after reopening the page.
The map affects only future display updates. Raw SD logs preserve the bytes
for future analysis regardless of the map.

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

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No port or connection refused | Exit demo, use desktop Chrome or Edge, check board power and the USB data cable, then close the PlatformIO serial monitor. |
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
Python with Playwright and Chromium for the simulated USB browser check.

```sh
g++ -std=c++11 -Wall -Wextra -Werror -Iinclude test/logger.cpp -o /tmp/test-logger
/tmp/test-logger
node --test test/protocol.test.js
python test/viewer.py
```

Before a track test, use a terminated 500 kbit/s bench bus with known
sequence numbers. Confirm frame IDs and payloads, a short press doing
nothing, one start for a sustained hold, a second hold closing the file,
and a new filename after reboot. Compare SD rows with the source at the
expected peak load, both with and without USB. Check loss counters and
verify the SD fault indication at startup without a card. Do not remove
a card mid-write. These hardware checks are separate from host tests.
