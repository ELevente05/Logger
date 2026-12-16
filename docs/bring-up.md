# SZEngine CAN1 logger bring-up plan and function checklist

Phase 1 | ESP32-S3-WROOM-1U-N16 | Classic CAN1 at 500 kbit/s | Listen-only

Use one copy per board and configuration. Mark P (pass), F (fail), B (blocked) or N/A with a reason. Blank means untested. Record actual measurements and evidence by check ID. A blocked check never counts as a pass.

[Board setup and wiring](../README.md#board-setup) · [Vehicle definitions](../README.md#szengine-can-signals) · [Sample log](Synthetic-HCU.csv) · [Printable checklist](bring-up.pdf) · [Editable test record](checklist.xlsx)

## 01 / Board and recorder

Start on an isolated bench with the vehicle disconnected. Gather the schematic and assembly BOM, multimeter, current-limited supply, FAT32 test card, reader, USB data cable and a PC with PlatformIO and Chrome or Edge.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| A1 | Record board revision, fitted options, supply input, polarity, rail tolerances and current limit from approved board documents. | Electrical lead confirms limits and power route. The 42 V pack figure describes telemetry only. | |
| A2 | With power off, inspect orientation, solder bridges, connector pins and rail resistance. Check R27/R28, R29/R30, R11 and R15 against the build. | No unexpected short. CP2102 route selected. Termination matches harness. R15 absent for pure red and green. | |
| A3 | Apply approved bench power with current limiting. Measure rails at test points and note idle current. Check USB backfeed risk before attaching J3. | Rails and current within agreed limits. No heating, current limiting or repeated resets. | |
| A4 | Power down, fit the FAT32 card at J1. Connect J3 using the verified power arrangement. Build and upload per README. | PlatformIO upload verifies. CP2102 enumerates. After reboot LED3 settles to steady green. | |
| A5 | Close serial monitors. Open viewer/index.html locally and select Connect USB. Select the CP2102. | USB live, READY, 500 kbit/s. Status continues at about 2 Hz. Zero traffic is expected on a silent bus. | |
| A6 | Tap S3 for under one second. Then hold for four seconds, release and wait. | Tap has no effect. Long hold starts once at about two seconds. Steady red, RECORDING and LOGxxxxx.CSV appear. | |
| A7 | Hold S3 again for two seconds and release. Wait for steady green before disconnecting or powering down. Inspect the card. | Red persists through final writes. READY follows close. A silent run has a CSV header and no frame rows. | |
| A8 | Boot without the card. Observe the error, then insert a verified card while idle and hold S3 for two seconds. Stop normally. | SD_ERROR and one green interruption per second. Retry opens a new log. Previous file remains intact. | |

**Stop rule** — Remove bench power for abnormal current, heat or rail readings. Four green flashes per second indicate initialization failure. Resolve failures before CAN tests. Opening or closing USB can reset the board, so change connections only while stopped.

**Record** — Board / operator / date | Firmware and viewer commits | Supply limit / measured rails / idle current | SD card and filenames

## 02 / CAN capture and data integrity

Use an isolated, correctly terminated Classic CAN bus. Provide a transmitter and a second active node to acknowledge frames. The logger cannot acknowledge traffic. Use a reference capture with known sequence numbers. Keep all generated traffic off the vehicle.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| B1 | With nodes unpowered, check U3 pin 4 CAN H, pin 6 CAN L and pin 1 GND. Measure H to L and verify both bus ends. | Correct polarity and ground. About 60 ohms for two 120 ohm terminators in parallel. No extra termination. | |
| B2 | Set the fixture to 500 kbit/s. Compare its error counters before and after attaching the logger with power off between configurations. | Stable traffic. No new bus errors, extra transmitted IDs or changes in source behavior. | |
| B3 | Start recording on a quiet bus. Send 100 standard 0x321 and 100 extended 0x00000321 data frames, each ID at 10 Hz. Use DLC 8 with byte 0 counting 0 to 99 and seven zero bytes. | Raw CAN shows two distinct rows, STD and EXT, each near 10 Hz. Verify DLC, leading zeros and changing payload. | |
| B4 | End transmission before stopping. Watch the rows age, then stop and copy the closed CSV with power off. | Both rows become Stale after two seconds. Exactly 200 data rows plus the header. Each ID has sequence 0 to 99 once in order. | |
| B5 | Compare CSV with the reference. Check time_us, id_hex, extended, rtr, dlc and data_hex. Open with Open SD log. | Timestamps never decrease. Per-ID intervals average about 100 ms. Payloads match. Zero invalid rows skipped. | |
| B6 | Repeat B3 without USB after a power cycle. Check the old files and compare the new recording with the reference. | Standalone start and stop work. New filename, same 200 rows and no overwritten files. | |
| B7 | Replay the planned peak bus mix on the fixture for at least the longest planned run, first standalone and then with USB. Check free space and keep each file below 4 GiB. | Both SD files match reference counts and sequences with no gaps or duplicates. No resets, write errors or unexplained time gaps. | |
| B8 | For the connected run, record start and end counters. Compare live Seen counts on test IDs against the fixture using a fresh session. | No increase in CAN errors, CAN lost or SD dropped. For complete live capture, USB dropped also stays flat and live counts match. | |

**Decision** — Require complete reference agreement for SD acceptance. USB loss alone limits live use. CAN loss affects both paths. Investigate rising counters before repeating. The 921600 baud link carries about 92 kB/s including CSV overhead.

**Record** — Fixture / reference file | Peak rate / duration / SD size | Expected and observed frames | Counter deltas / run IDs

## 03 / Viewer and analysis

Use desktop Chrome or Edge. Exit demo and disconnect the stopped logger before opening docs/Synthetic-HCU.csv. Use Vehicle to select 0.1 mV/count, signed 1 A/count, positive discharge and one pole pair. Clear any saved test limits.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| C1 | Open Try demo and inspect the three tabs. Watch the overview through a negative-current interval. Exit demo. | Synthetic source clearly indicated. Values sit beside pack titles. Graphs scroll, with regeneration below the dashed 0 A line. USB is available again after exit. | |
| C2 | Open the synthetic SD log and pause at the start. Inspect the pack and temperature panels. | 20 s, 2,412 frames, 12 IDs. Ten 4.000 V modules, 40.00 V pack, +90 A and 3.60 kW. Bars about 88% on the 2.5 to 4.2 V scale. T12 shows N/A. | |
| C3 | At the first frame group check left and right drives, fan and BMS status. Seek to 3 s. | Both start at 4,000 rpm, 32 A, 67 C motor and 41 C controller. Fan PWM 60%, BMS check passed, contactor enabled. At 3 s net energy is 3.00 Wh. | |
| C4 | Play past 11 s. Open Status & faults and inspect the T01 event using Freeze frame. Compare before, trigger and after. | T01 activates at elapsed 6.0 s and clears at 6.5 s. Event table uses boot times 7.0 and 7.5 s. Trigger ID 620. Samples cover both sides. | |
| C5 | Set a temporary motor temperature maximum of 70 C under Limits. Seek past 10 s and review history. Clear fields and apply afterwards. | Both motors warn at 9 s and return to range at 10 s. Reprocessing removes the test warnings after clearing. T01 history remains. | |
| C6 | Try pause, 0.25x and 16x playback. Seek to 14 s and back to 3 s. Restart after reaching the end. | Pause holds values. At 14 s current is -45 A, power -1.80 kW and returned energy rises. Back at 3 s net returns to 3.00 Wh without double counting. | |
| C7 | In Raw CAN filter for 094F. Check frequency. Clear filter, then try Load map with the unmodified blank signal-map.csv. | Only the left STATUS row matches at about 10 Hz. Blank map is rejected and the active map stays intact. | |
| C8 | In Vehicle select VESC map. Generate and load a CSV for nodes 79 and 108 with one pole pair each. Restore Use HCU map. | Motor data decodes with the VESC map. Pack fields clear and return after restoring the built-in profile. | |

**Decision** — Use this page to verify software behavior independently of car wiring. Synthetic readings cannot validate a real sensor, bus connection or calibration. Restore the agreed profile and limits before vehicle use.

**Record** — Browser / viewer commit | Map and settings | Sample file | Event screenshots / discrepancies

## 04 / Vehicle validation and release

Only observe traffic during team-approved tests. Obtain electrical sign-off for the harness, supply, common USB ground and isolation. Use the team's vehicle safety procedure. Never inject test frames or induce faults on the car. Keep the logger independent of vehicle protection.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| D1 | Record deployed HCU and VESC versions. Identify which physical bus reaches CAN1. Compare a short passive log with a reference capture. | Actual IDs, formats and rates documented. HCU dashboard and VESC buses may be separate. Mark inaccessible signals blocked. | |
| D2 | Check standard 610 to 612 against simultaneous TinyBMS readings. Compare all ten channels and their sum. | Channel order and 0.1 mV/count verified within agreed measurement tolerances. Full-charge reference is 4.2 V per channel, 42 V total. | |
| D3 | Compare 612 bytes 6 and 7 with reference pack current at rest and during approved discharge and regeneration. Compare Wh over the same interval. | Scale, sign and resolution confirmed. Discharge positive, regeneration negative. Integrated time and energy agree within recorded tolerances. | |
| D4 | Check 600 to 603 temperatures and 620 diagnostic bits against independent readings and available historical fault records. | Fifteen mapped temperatures agree. T12 unavailable in supplied layout. Sensor flags, timeout counts, BMS check and fan PWM match sources. | |
| D5 | Compare extended 094F / 096C and 104F / 106C with VESC Tool for nodes 79 left and 108 right. | Side, direction, current, shaft speed and both temperatures match. Two poles give 1 eRPM per shaft rpm. Verify sensors and STATUS_4 availability. | |
| D6 | Review all critical states and stale indicators with the electrical lead. Identify any missing source or unverified definition. | Contactor enable labelled as a command. Missing SDC, precharge, charge relay and full BMS state stay unknown. No inferred contact closure or fan rpm. | |
| D7 | Record a short approved run. Confirm steady red, stop with S3 and wait for green. Copy the file and replay from start to finish. | Run ID and file match. Required IDs present, no unexplained gaps or invalid rows. Archive original CSV, reference, settings, counters and test notes. | |

**Release** — Sign off raw SD capture, live USB and decoded signals separately. Hold each use with failed or blocked required checks. Record exclusions, owner and retest date. The supplied HCU revision 5ee02a0 prints serial telemetry without scheduling dashboard CAN sends. Confirm deployed traffic before approving decoding.

**Record** — Vehicle / physical bus / reference instruments | Tolerances and deviations | SD / USB / decoding decisions | Reviewer / date / retest owner
