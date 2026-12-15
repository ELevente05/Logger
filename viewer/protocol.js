"use strict";

// Shared between the offline viewer and the protocol tests.
const Telemetry = (() => {
  const numbered = (prefix, n) =>
    Array.from({length: n}, (_, i) => prefix + String(i + 1).padStart(2, "0"));
  const modules = numbered("module_", 10);
  const temps = numbered("temp_", 16);
  const signals = ["pack_voltage", "pack_current", "motor_rpm", ...modules, ...temps];
  const header = "signal,id_hex,extended,start_bit,bits,order,signed,factor,offset,mux_byte,mux_value";
  const states = ["BOOT", "READY", "STARTING", "RECORDING", "STOPPING", "SD_ERROR", "CAN_ERROR"];

  function frameKey(id, extended) {
    return id.toString(16).toUpperCase().padStart(extended ? 8 : 3, "0");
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
      const [name, id, ext, start, width, order, signed, factor, offset, mux, value] = fields;
      const check = (ok, reason) => {
        if (!ok) throw Error("Row " + (i + 2) + " · " + reason);
      };
      check(signals.includes(name) && !seen.has(name), "Unknown or duplicate signal.");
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
    if (!fields || packet.remote) return;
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

  return {modules, temps, signals, header, parseLine, lineReader, parseMap, decode};
})();
if (typeof module !== "undefined") module.exports = Telemetry;
