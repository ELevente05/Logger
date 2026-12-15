"use strict";

// Shared between the offline viewer and the protocol tests.
const Telemetry = (() => {
  const numbered = (prefix, n) =>
    Array.from({length: n}, (_, i) => prefix + String(i + 1).padStart(2, "0"));
  const modules = numbered("module_", 10);
  const temps = numbered("temp_", 16);
  const drives = [1, 2].map(n => ({
    speed: "motor_" + n + "_rpm",
    current: "motor_" + n + "_current",
    motorTemp: "motor_" + n + "_temp",
    controllerTemp: "controller_" + n + "_temp"
  }));
  const critical = {
    fan_rpm: "Fan speed", sdc: "SDC", contactor: "Contactor",
    precharge: "Precharge", charge_relay: "Charge relay", bms_status: "BMS status"
  };
  const signals = ["pack_voltage", "pack_current", ...drives.flatMap(Object.values),
                   ...modules, ...temps, ...Object.keys(critical)];
  const isFlag = name => name.startsWith("fault_");
  const isStatus = name => Object.hasOwn(critical, name) || name.startsWith("status_");
  const header = "signal,id_hex,extended,start_bit,bits,order,signed,factor,offset,mux_byte,mux_value";
  const states = ["BOOT", "READY", "STARTING", "RECORDING", "STOPPING", "SD_ERROR", "CAN_ERROR"];

  function frameKey(id, extended) {
    return id.toString(16).toUpperCase().padStart(extended ? 8 : 3, "0");
  }

  // Optional native VESC extended frames, conditional on firmware/settings.
  // STATUS (0x09) carries eRPM and motor current. STATUS_4 (0x10) carries
  // MOSFET and motor temperatures. No controller IDs are assumed.
  function vescTemplate(nodes) {
    if (nodes.length !== 2 || nodes[0].id === nodes[1].id)
      throw Error("Enter two distinct controller IDs.");
    const definitions = new Map();
    nodes.forEach(({id, pairs}, i) => {
      if (!Number.isInteger(id) || id < 0 || id > 254 ||
          !Number.isInteger(pairs) || pairs < 1)
        throw Error("Check the controller IDs and motor pole pairs.");
      const motor = drives[i];
      function add(name, packet, bit, width, factor) {
        const key = frameKey((packet << 8) | id, true);
        definitions.set(name, [key, 1, bit, width, "motorola", 1, factor, 0, "", ""].join(","));
      }
      add(motor.speed, 0x09, 7, 32, 1 / pairs);
      add(motor.current, 0x09, 39, 16, 0.1);
      add(motor.controllerTemp, 0x10, 7, 16, 0.1);
      add(motor.motorTemp, 0x10, 23, 16, 0.1);
    });
    const rows = signals.map(name => name + "," + (definitions.get(name) ?? ",".repeat(9)));
    return [header, ...rows, ""].join("\n");
  }

  // Layout defined in SZEN-HCU 5ee02a0, src/main.cpp:593–687. The supplied
  // revision does not schedule those senders. Use only on the matching bus.
  function hcuMap({scale = 0.0001, pairs = 1, ampsPerCount = 1} = {}) {
    const rows = [header];
    function add(name, id, bit, bits, factor = 1, offset = 0, signed = 0) {
      rows.push([name, id.toString(16), 0, bit, bits, "intel", signed, factor, offset, "", ""].join(","));
    }
    modules.forEach((name, i) => add(name, 0x610 + (i >> 2), 16 * (i % 4), 16, scale || 1));
    temps.forEach((name, i) => {
      // The fourth 0x602 word is prechg_t, never assigned in this revision.
      if (i !== 11) add(name, 0x600 + (i >> 2), 16 * (i % 4), 16, 0.1);
      add("fault_sensor_" + name.slice(-2), 0x620, i, 1);
    });
    add("status_hsc_raw", 0x612, 32, 16);
    // Sender assigns float amps to a uint16_t. Signed whole amps assumes
    // negative values arrive wrapped. Confirm against a charge capture.
    add("pack_current", 0x612, 48, 16, ampsPerCount, 0, 1);
    ["sensor_errors", "bms_voltage_timeouts", "bms_current_timeouts", "bms_state_timeouts"]
      .forEach((name, i) => add("status_" + name, 0x620, 16 + 8 * i, 8));
    add("status_fan_pwm", 0x620, 48, 8, 100 / 255);
    add("fault_temperature_check", 0x620, 56, 1, -1, 1);
    add("fault_bms_check", 0x620, 57, 1, -1, 1);
    add("status_contactor_enable", 0x620, 58, 1);
    add("status_bms_ignition", 0x620, 59, 1);
    add("status_engine_running", 0x620, 60, 1);
    const vesc = vescTemplate([79, 108].map(id => ({id, pairs: pairs || 1})));
    const motorRows = vesc.split("\n").filter(row => /^(motor|controller)_/.test(row));
    const map = parseMap([...rows, ...motorRows].join("\n"));
    map.hcu = {scale, pairs, ampsPerCount};
    return map;
  }

  function parseLine(line) {
    const parts = line.split(",");
    if (parts[0] === "@1") {
      if (parts.length !== 10 || !states.includes(parts[2]) ||
          !parts.every((x, i) => i === 0 || i === 2 || /^\d{1,10}$/.test(x))) return;
      const [, ms, , file, kbps, received, canLost, sdLost, usbLost, errors] = parts.map(Number);
      return {state: parts[2], ms, file, kbps, received, canLost, sdLost, usbLost, errors};
    }
    const [time, key, extended, rtr, dlc, hex] = parts;
    if (parts.length !== 6 || !/^\d{1,20}$/.test(time) ||
        !/^[01]$/.test(extended) || !/^[01]$/.test(rtr) ||
        !/^(?:[0-9]|1[0-5])$/.test(dlc) || !/^[A-F0-9]*$/.test(hex) ||
        hex.length !== (rtr === "1" ? 0 : Math.min(+dlc, 8) * 2) ||
        !(extended === "1" ? /^[01][A-F0-9]{7}$/ : /^[0-7][A-F0-9]{2}$/).test(key)) return;
    return {time, key, extended: +extended, remote: +rtr, dlc: +dlc, hex};
  }

  function lineReader(onPacket) {
    let pending = "";
    return chunk => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      if (pending.length > 256) pending = "!"; // ignore noise until newline
      for (const line of lines) {
        const packet = parseLine(line.trim());
        if (packet) onPacket(packet);
      }
    };
  }

  function parseMap(csv) {
    const [first, ...lines] = csv.trim().split(/\r?\n/);
    if (first.trim() !== header) throw Error("Use the header in signal-map.csv.");
    const byId = new Map(), seen = new Set();
    lines.forEach((row, i) => {
      if (!row.trim()) return;
      const fields = row.split(",").map(s => s.trim());
      const [signal, id, ext, start, width, order, signed, factor, offset, mux, value] = fields;
      const check = (ok, reason) => {
        if (!ok) throw Error("Row " + (i + 2) + " · " + reason);
      };
      // Phase 1 maps had only one speed field.
      const name = signal === "motor_rpm" ? drives[0].speed : signal;
      const extra = /^(fault|status)_[a-z0-9][a-z0-9_]{0,62}$/.test(name);
      check((signals.includes(name) || extra) && !seen.has(name), "Unknown or duplicate signal.");
      seen.add(name);
      if (fields.slice(1).every(s => !s)) return;
      check(fields.length === 11, "Expected 11 columns.");
      check(/^[01]$/.test(ext) && /^(0x)?[\da-f]{1,8}$/i.test(id) &&
            parseInt(id, 16) <= (+ext ? 0x1fffffff : 0x7ff), "Invalid ID or extended flag.");
      check(/^\d+$/.test(start) && /^\d+$/.test(width) && +width >= 1 && +width <= 32 &&
            ["intel", "motorola"].includes(order), "Check bit position, width and order.");
      check(/^[01]$/.test(signed) && Number.isFinite(+factor) && +factor !== 0 &&
            offset && Number.isFinite(+offset), "Check signed, factor and offset.");
      check((!mux && !value) || (/^[0-7]$/.test(mux) && /^\d+$/.test(value) && +value < 256),
            "Set both mux_byte and mux_value or leave both empty.");
      // DBC bit numbering. Store positions in most-significant-bit first order.
      const positions = [];
      let bit = +start;
      for (let b = 0; b < +width; b++) {
        check(bit < 64, "Field runs past byte 7.");
        positions.push(bit);
        bit = order === "intel" ? bit + 1 : (bit % 8 ? bit - 1 : bit + 15);
      }
      if (order === "intel") positions.reverse();
      const key = frameKey(parseInt(id, 16), +ext);
      if (!byId.has(key)) byId.set(key, []);
      byId.get(key).push({name, positions, signed: +signed, factor: +factor, offset: +offset,
                          mux: mux ? +mux : null, value: +value});
    });
    if (!byId.size) throw Error("Fill in at least one signal before loading the map.");
    return byId;
  }

  function decode(map, packet, update) {
    const fields = map.get(packet.key);
    if (!fields || packet.remote || (map.hcu && packet.dlc !== 8)) return;
    const bytes = [];
    for (let i = 0; i < packet.hex.length; i += 2)
      bytes.push(parseInt(packet.hex.slice(i, i + 2), 16));
    for (const field of fields) {
      if (field.mux !== null && bytes[field.mux] !== field.value) continue;
      if (field.positions.some(bit => bit >= bytes.length * 8)) continue;
      let raw = 0;
      for (const bit of field.positions)
        raw = raw * 2 + ((bytes[bit >> 3] >> (bit % 8)) & 1);
      const range = 2 ** field.positions.length;
      if (field.signed && raw >= range / 2) raw -= range;
      const result = raw * field.factor + field.offset;
      if (Number.isFinite(result)) update(field.name, result);
    }
  }

  return {modules, temps, signals, drives, critical, isFlag, isStatus, header,
          parseLine, lineReader, parseMap, decode, vescTemplate, hcuMap};
})();
if (typeof module !== "undefined") module.exports = Telemetry;
