# SZEngine CAN1 logger bring-up plan and function checklist

Phase 1 | ESP32-S3-WROOM-1U-N16 | Classic CAN1 at 500 kbit/s | Listen-only

Use one copy per board and configuration. Mark P (pass), F (fail), B (blocked) or N/A with a reason. Blank means untested. Record actual measurements and evidence by check ID. A blocked check never counts as a pass.

[Board setup and wiring](../README.md#board-setup) · [Vehicle definitions](../README.md#szengine-can-signals) · [Sample log](Synthetic-HCU.csv) · [Printable checklist](bring-up.pdf) · [Editable test record](checklist.xlsx)

[Reviewed assembly BOM](SZEngine-Logger-BOM.xlsx) · [Component locator](SZEngine-Logger-Locator.html) · [Population snapshot](SZEngine-Logger-BOM.csv)

## 00 / As-built review and corrections

BOM d0153ee has 63 fitted and 79 empty sites. The table records the original build. Mark results only after inspection, rework or testing. Log any changes against this unit. Disconnect USB and all supplies before resistance checks or rework.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| H1 | U1 and D26 fitted, C4 absent. Fit the specified 100 nF 0603 capacitor at C4 before validating CAN1. Check U1 pin 2 and D26 ground connections. | Local bypass installed, joints sound, ground continuous and no supply short. Hold CAN1 validation until corrected. | ✓ |
| H2 | R42 and R43 absent. Fit separate 5.1 kΩ 0603 pull-downs from J3 CC1 and CC2 to ground. Measure each with cables disconnected. | Each CC pin measures about 5.1 kΩ to ground. No bridge between CC pins. Require the two-orientation test in A5 for USB-C acceptance. | |
| H3 | D5 absent. USB cannot power the board through this path. Verify U3 pin 8 supply polarity and pin 1 ground. Inspect the connector area for rework. | Approved separate input supply available. Check USB ground compatibility and absence of backfeed before connecting a PC. Keep D5 open for this build. | |
| H4 | R13 and R14 fitted. R15 ties LED3 blue to ground through 1 kΩ. Remove R15 for the specified green and red indication. | R15 open. Confirm green idle and red recording in A4–A7. With R15 fitted, expect cyan and magenta hues. Hold color sign-off. | |
| H5 | S3 fitted. R34 and C19 absent. Check the switch to ground and GPIO38. The firmware uses an internal pull-up and 30 ms debounce. | Switch opens and closes reliably. Confirm stable idle and one event per hold in A6. Review external filtering if noise triggers recording. | |
| H6 | J1, C18, R8, R9 and R46 fitted. D1 SD protection array absent. Use ESD precautions. Check SPI lines for shorts. | Record the R46 MISO pull-up fitted despite CAD DNP. Fit D1 or document acceptance of reduced protection before field use. Verify actual writes in B3–B7. | |
| H7 | U2, U4 and Y2 fitted. C5 absent. Restore the 100 nF bypass for powered U2. Check C8 and R16 at U4 and inspect shared SPI routing. | U2 bypass restored or powered circuit reviewed. In bench operation GPIO10 stays high and U4 releases MISO during SD access. CAN2 capture is outside scope. | |
| H8 | Verify CP2102 path. R27/R28 fitted, R29/R30 empty. Check R21/R22 UART links, R23 VBUS sense, D3/D4/D11 protection and Q1/Q2 reset network. | Only CP2102 data path connected. S1/S2 are absent. Prove automatic boot and reset by upload in A4. | |
| H9 | Check U5 output capacitance and ESR against the regulator datasheet. C7 is 4.7 µF nominal. Include parallel capacitors and check U8/L1 for shorts. | Supply network meets U5 requirements. Test both rails in A3. Cellular, GNSS, IMU and audio are outside logger acceptance. | |

**Decision** — Do the unpowered checks first. Resolve H1 before CAN1 tests, H2 before USB-C tests and H4 before signing off LED colors. Complete powered checks during sections 01 and 02. Offline viewer tests can proceed independently.

**Record** — Board / BOM revision | Rework and measured CC resistances | Exceptions / owner / date | Bench sign-off and outstanding checks

## 01 / Board and recorder

Start on an isolated bench with the vehicle disconnected. Gather the schematic and assembly BOM, multimeter, current-limited supply, FAT32 test card, reader, USB data cable and a PC with PlatformIO and Chrome or Edge.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| A1 | Record board revision, fitted options, supply input, polarity, rail tolerances and current limit from approved board documents. | Electrical lead confirms limits and power route. The 42 V pack figure describes telemetry only. | |
| A2 | Review H1–H9. With power off, check rail resistance, connector pinout and polarity. Identify any changes since the reviewed BOM. | No unexpected short or polarity error. Record open issues and hold the affected tests. USB remains disconnected for first power. | |
| A3 | Apply approved current-limited power through U3. Measure idle current and both U5 and U8 outputs. Scope 3.3 V at U5 during startup and SD writes in B7. | 3.3 V stable within limits. No oscillation, resets, overheating or current limiting. Record U5 temperature. Check J3 for backfeed before USB use. | |
| A4 | Power down and fit the FAT32 card. Restore external power. After H2/H3, connect J3 and upload with PlatformIO using automatic reset. | CP2102 enumerates and upload verifies without S1/S2. Board restarts into READY. Check green LED3 after H4. | |
| A5 | Close serial monitors. Test both USB-C plug orientations with a USB-C host and data cable while stopped. Reconnect in the viewer each time. | Both orientations show CP2102, USB live, READY and 500 kbit/s. Status continues at about 2 Hz. USB-A success alone does not validate CC wiring. | |
| A6 | Monitor idle for one minute. Tap S3 for under a second, then hold for four seconds. Release and wait. Repeat after A7 for three cycles. | No false starts. Tap has no effect. Each long hold starts once at about two seconds. Red LED3, RECORDING and a new filename appear. | |
| A7 | Hold S3 again for two seconds and release. Wait for steady green before disconnecting or powering down. Inspect the card. | Red persists through final writes. READY follows close. A silent run has a CSV header and no frame rows. | |
| A8 | Boot without the card. Observe the error, then insert a verified card while idle and hold S3 for two seconds. Stop normally. | SD_ERROR and one green interruption per second. Retry opens a new log. Previous file remains intact. | |

**Stop rule** — Remove bench power for abnormal current, heat or rail readings. Four green flashes per second indicate initialization failure. Resolve failures before CAN tests. Opening or closing USB can reset the board, so change connections only while stopped.

**Record** — Board / operator / date | Firmware and viewer commits | Supply limit / measured rails / idle current | SD card and filenames

## 02 / CAN capture and data integrity

Use an isolated, correctly terminated Classic CAN bus. Provide a transmitter and a second active node to acknowledge frames. The logger cannot acknowledge traffic. Use a reference capture with known sequence numbers. Keep all generated traffic off the vehicle.

| ID | Procedure | Pass criteria | Result |
| --- | --- | --- | --- |
| B1 | R11 and R12 are absent. With the fixture unpowered, check U3 pin 4 CAN1 H, pin 6 CAN1 L and pin 1 GND. Measure H to L on the complete bus. | Two 120 Ω end terminators give about 60 Ω in parallel. No extra termination. Verify H1 before traffic tests. Keep CAN2 isolated. | |
| B2 | Set the fixture to 500 kbit/s. Compare its error counters before and after attaching the logger with power off between configurations. | Stable traffic. No new bus errors, extra transmitted IDs or changes in source behavior. | |
| B3 | Start recording on a quiet bus. Send 100 standard 0x321 and 100 extended 0x00000321 data frames, each ID at 10 Hz. Use DLC 8 with byte 0 counting 0 to 99 and seven zero bytes. | Raw CAN shows two distinct rows, STD and EXT, each near 10 Hz. Verify DLC, leading zeros and changing payload. | |
| B4 | End transmission before stopping. Watch the rows age, then stop and copy the closed CSV with power off. | Both rows become Stale after two seconds. Exactly 200 data rows plus the header. Each ID has sequence 0 to 99 once in order. | |
| B5 | Compare CSV with the reference. Check time_us, id_hex, extended, rtr, dlc and data_hex. Open with Open SD log. | Timestamps never decrease. Per-ID intervals average about 100 ms. Payloads match. Zero invalid rows skipped. | |
| B6 | Repeat B3 with USB disconnected after a power cycle. Supply the board through U3. Check for false S3 triggers during traffic. | One deliberate start and stop. No unintended toggles. New filename, same 200 rows and no overwritten files. | |
| B7 | Run the planned peak bus mix for the longest planned session, standalone and with USB. Monitor U5 temperature and 3.3 V during writes. Stay below 4 GiB per file. | Both SD files match reference counts and sequences with no gaps or duplicates. No resets or write errors. Rail and thermal limits met throughout. | |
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

**Release** — Resolve hardware exceptions on page 1. Sign off raw SD capture, live USB and decoded signals separately. Hold each use with failed or blocked required checks. Record exclusions, owner and retest date. The supplied HCU revision 5ee02a0 prints serial telemetry without scheduling dashboard CAN sends. Confirm deployed traffic before approving decoding.

**Record** — Vehicle / physical bus / reference instruments | Tolerances and deviations | SD / USB / decoding decisions | Reviewer / date / retest owner
