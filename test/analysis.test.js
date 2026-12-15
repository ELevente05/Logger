"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const T = require("../viewer/protocol.js");
const {Energy, Session, rate, validateLimits} = require("../viewer/analysis.js");
const {Log, header} = require("../viewer/recording.js");
const packet = (ms, key, data) =>
  T.parseLine([ms * 1000, key, +(key.length === 8), 0, data.length / 2, data].join(","));
const map = T.hcuMap();

test("42 V pack and two-pole LMT defaults, raw mode and alternate current polarity", () => {
  const s = new Session(map, {pack_voltage:[null, 42]}, true);
  for (const id of ["610", "611"]) s.push(packet(0, id, "10A4".repeat(4)));
  s.push(packet(0, "612", "10A410A400001400"));
  s.push(packet(0, "0000096C", "FFFFE0C0007D0000"));
  assert.equal(s.current("module_10", 0), 4.2);
  assert.equal(s.current("pack_voltage", 0), 42);
  assert.equal(s.current("motor_2_rpm", 0), -8000);
  assert.equal(s.traces.get("motor_2_rpm")[0].value, -8000);
  assert.equal(s.events.length, 0);
  const raw = new Session(T.hcuMap({scale: 0, ampsPerCount: -0.1}));
  for (const id of ["610", "611"]) raw.push(packet(0, id, "10A4".repeat(4)));
  raw.push(packet(0, "612", "10A410A400001400"));
  assert.equal(raw.current("module_10", 0), 42000);
  assert.equal(raw.current("pack_current", 0), -2);
  assert.equal(raw.current("pack_power", 0), undefined);
});

test("HCU layout, sensor 12 substitution, PWM, flags and signed integer amps", () => {
  const s = new Session(map, {}, true);
  const get = name => s.current(name, 1000);
  s.push(packet(0, "600", "2C01900100003200"));
  s.push(packet(0, "602", "900190019001FFFF"));
  s.push(packet(0, "603", "900190019001C201"));
  assert.equal(get("temp_01"), 30);
  assert.equal(get("temp_12"), undefined);
  assert.equal(get("temp_16"), 45);
  s.push(packet(0, "610", "409C".repeat(4)));
  s.push(packet(0, "611", "409C".repeat(4)));
  assert.equal(get("pack_voltage"), undefined);
  s.push(packet(0, "612", "409C409C0000F6FF"));
  assert.equal(get("module_10"), 4);
  assert.equal(get("pack_voltage"), 40);
  assert.equal(get("pack_current"), -10);
  assert.equal(get("pack_power"), -0.4);
  s.push(packet(0, "620", "018002030405FF1D"));
  assert.equal(get("status_bms_current_timeouts"), 4);
  assert.equal(get("status_bms_state_timeouts"), 5);
  assert.equal(get("status_engine_running"), 1);
  assert.equal(get("status_fan_pwm"), 100);
  assert.equal(get("fault_temperature_check"), 0);
  assert.equal(get("status_contactor_enable"), 1);
  assert.equal(get("contactor"), undefined);
  assert.deepEqual(s.events.map(e => e.name), ["fault_bms_check", "fault_sensor_16", "fault_sensor_01"]);
  assert.equal(s.events[0].at.data.status_engine_running, 1);
  s.push(packet(900, "620", "0000")); // short frame
  assert.equal(get("fault_bms_check"), 1);
  s.push(packet(1000, "620", "0000000000000003"));
  assert.equal(get("fault_bms_check"), 0);
  assert.equal(s.events.length, 6);
  s.push(packet(2000, "612", "409C409C00000000"));
  assert.equal(s.current("pack_power", 2000), undefined);
  assert.equal(s.energy.seconds, 0);
});

test("power integration splits zero crossings, skips gaps and uses source timestamps", () => {
  const e = new Energy();
  e.add(0, 3600); e.add(1000, 3600);
  e.add(2000, -3600); e.add(3000, -3600);
  assert.equal(e.drawn, 1.25);
  assert.equal(e.returned, 1.25);
  e.add(6000, 3600);
  assert.equal(e.seconds, 3);
  assert.equal(e.skipped, 3);
  const s = new Session(map, {}, true);
  for (let i = 0; i <= 10; i++) {
    for (const id of ["610","611"]) s.push(packet(i*200, id, "409C".repeat(4)));
    s.push(packet(i*200, "612", "409C409C00005A00"));
  }
  assert.equal(s.energy.drawn.toFixed(3), "2.000");
  assert.equal(s.current("pack_power", 2000), 3.6);
});

test("configurable limits capture transitions and bounded before/after windows", () => {
  assert.throws(() => validateLimits({module: [4,3]}));
  const s = new Session(map, {motor_current: [-30, 30]});
  for (let i = 0; i <= 120; i++) {
    s.push(packet(100*i, "0000094F", i === 60 ? "00001B5801900000" : "00001B5800000000"));
  }
  assert.equal(s.events.length, 2);
  const [clear, warn] = s.events;
  assert.equal(warn.warning, "High");
  assert.equal(warn.before[0].ms, 1000);
  assert.equal(warn.at.data.motor_1_current, 40);
  assert.equal(warn.after.at(-1).ms, 11000);
  assert.equal(clear.warning, "In range");
  assert.equal(warn.after[0].data.motor_1_current, 0);
  const frame = s.frames.get("0000094F");
  assert.deepEqual(rate(frame, 12000), {state: "Live", hz:10});
  assert.equal(rate(frame, 12400).state, "Late");
  assert.equal(rate(frame, 14000).state, "Stale");
  assert.equal(rate(undefined, 14000).state, "Waiting");
  assert.equal(s.current("motor_1_rpm", 12000), 7000);
});

test("CSV playback crosses blocks, skips broken rows, supports rewind and rejects time reversal", async () => {
  const lines = Array.from({length: 16000}, (_, i) => (1e7 + i*500) + ",123,0,0,2,1234");
  const file = new Blob([[header, "bad row", ...lines].join("\r\n")]);
  const log = await Log.open(file);
  assert.equal(log.skipped, 1);
  assert.equal(log.count, lines.length);
  assert.equal(log.start, 10000);
  let count = 0;
  await log.advance(log.start + 20, () => count++);
  assert.equal(count, 41);
  await log.advance(log.end, () => count++);
  assert.equal(count, lines.length);
  log.rewind();
  count = 0;
  await log.advance(log.start, () => count++);
  assert.equal(count, 1);
  await assert.rejects(Log.open(new Blob([[header, lines[2], lines[1]].join("\n")])), /backwards/);
  await assert.rejects(Log.open(new Blob([header])), /No valid/);
  await assert.rejects(Log.open(new Blob([T.header])), /time_us/);
});

test("chart readings keep their own timestamps between freeze samples", () => {
  const s = new Session(map);
  const times = [0, 100, 199, 300, 401, 501];
  for (const ms of times) {
    s.push(packet(ms, "612", "409C409C00001400"));
    s.push(packet(ms + 1, "620", "0000000000000003"));
  }
  assert.deepEqual(s.traces.get("pack_current").map(p => p.time), times);
  assert.equal(s.traces.get("motor_1_rpm").length, 0);
  assert.deepEqual(s.recent.map(p => p.ms), [0, 200, 401]);
  s.push(packet(30501, "612", "409C409C00001500"));
  assert.deepEqual(s.traces.get("pack_current"), [{time:501,value:20}, {time:30501,value:21}]);
});

test("fast chart streams retain short peaks, troughs and the latest sample", () => {
  const s = new Session(map);
  for (let ms = 0; ms < 50; ms++) {
    const amps = ms === 9 ? "9CFF" : ms === 18 ? "FA00" : "1400";
    s.push(packet(ms, "612", "409C409C0000" + amps));
  }
  assert.deepEqual(s.traces.get("pack_current"), [
    {time:9,value:-100}, {time:18,value:250}, {time:49,value:20}
  ]);
  assert.equal(s.count, 50);
});
