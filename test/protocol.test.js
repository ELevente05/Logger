"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const T = require("../viewer/protocol.js");

test("partial lines, status, noise, RTR and invalid payload lengths", () => {
  const seen = [];
  const read = T.lineReader(x => seen.push(x));
  read("boot noise\r\n@1,4001,RECORDING,7,500,40");
  read("0,1,2,3,4\n4294967297,321,0,0,8,00F01233557F80FF\n4,00000321,1,1,8,\r\n");
  read("2,800,0,0,1,AB\n2,321,0,0,2,AB\n2,321,0,1,1,AB\n2,321,0,0,1,GG\n");
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0], {state:"RECORDING", ms:4001, file:7, kbps:500,
    received:400, canLost:1, sdLost:2, usbLost:3, errors:4});
  assert.equal(seen[1].hex, "00F01233557F80FF");
  assert.equal(seen[2].remote, 1);
});

test("decode byte order, signed scale, offset, multiplex, extended and short frames", () => {
  const map = T.parseMap([T.header,
    "pack_voltage,321,0,0,16,intel,0,0.01,0,,",
    "pack_current,321,0,23,16,motorola,1,0.5,-1,,",
    "motor_rpm,321,0,32,12,intel,0,1,0,7,5",
    "module_01,321,0,32,12,intel,0,1,0,7,6",
    "module_02,321,1,7,32,motorola,0,1,0,,",
    "temp_16,321,1,35,12,motorola,1,1,0,,"
  ].join("\r\n"));
  function read(line) {
    const result = {};
    T.decode(map, T.parseLine(line), (name, value) => result[name] = value);
    return result;
  }
  assert.deepEqual(read("0,321,0,0,8,C85DFFF6BC2A0005"),
    {pack_voltage:240.08, pack_current:-6, motor_1_rpm:0xabc});
  assert.deepEqual(read("1,321,0,0,2,C85D"), {pack_voltage:240.08});
  assert.deepEqual(read("2,00000321,1,0,6,FFFFFFFF0FFE"),
    {module_02:4294967295, temp_16:-2});
  assert.deepEqual(read("3,321,0,1,8,"), {});
});

test("all 42 template names match and incomplete maps cannot fabricate data", () => {
  const template = fs.readFileSync(__dirname + "/../viewer/signal-map.csv", "utf8");
  assert.deepEqual(template.trim().split("\n").slice(1).map(s => s.split(",")[0]), T.signals);
  assert.equal(T.signals.length, 42);
  assert.throws(() => T.parseMap(template));
  const row = "pack_current,321,0,0,16,intel,1,1,0,,";
  assert.equal(T.parseMap(template.replace("pack_current,,,,,,,,,,", row)).size, 1);
  for (const bad of [row.replace("321","800"), row.replace("0,16","50,16"), row + "\n" + row,
                      row.replace("intel","other"), row.replace("0,,","0,8,7")]) {
    assert.throws(() => T.parseMap(T.header + "\n" + bad));
  }
});

test("native VESC map uses separate IDs, signed measurements and per-motor pole pairs", () => {
  assert.throws(() => T.vescTemplate([{id:1,pairs:7}, {id:1,pairs:8}]));
  assert.throws(() => T.vescTemplate([{id:1,pairs:0}, {id:2,pairs:8}]));
  const csv = T.vescTemplate([{id:10,pairs:7}, {id:42,pairs:4}]);
  const map = T.parseMap(csv);
  const values = {};
  for (const line of ["1,0000090A,1,0,8,00001B58FF9C0000", "2,0000092A,1,0,8,FFFFE0C0007D0000",
                      "3,0000100A,1,0,8,0190028A00000000", "4,0000102A,1,0,8,01C202BC00000000"]) {
    T.decode(map, T.parseLine(line), (key, value) => values[key] = value);
  }
  assert.deepEqual(values, {motor_1_rpm:1000, motor_1_current:-10, motor_2_rpm:-2000,
    motor_2_current:12.5, controller_1_temp:40, motor_1_temp:65,
    controller_2_temp:45, motor_2_temp:70});
});
