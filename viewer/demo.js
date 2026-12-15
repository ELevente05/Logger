"use strict";

// Synthetic messages for the dashboard only. Never used on a USB connection.
function simulation(accept) {
  const {signals, header, parseMap, lineReader, modules, temps, drives} = Telemetry;
  const names = [...signals, "status_hcu", "fault_bms", "fault_motor_1", "fault_motor_2", "fault_hcu"];
  const rows = names.map((name, i) => {
    const factor = name === "pack_voltage" || modules.includes(name) ? 0.001 :
      name === "pack_current" ? 0.01 :
      temps.includes(name) || name.endsWith("_temp") || name.endsWith("_current") ? 0.1 : 1;
    return [name, (0x600 + (i >> 2)).toString(16), 0, (i % 4) * 16, 16, "intel",
            +name.endsWith("_current"), factor, 0, "", ""].join(",");
  });
  const map = parseMap([header, ...rows].join("\n"));
  const receive = lineReader(packet => accept(packet, map));
  let frames = 0;
  const origin = performance.now();
  function tick() {
    const t = (performance.now() - origin) / 1000;
    const drive = Math.sin(t * 0.95) + 0.3 * Math.sin(t * 2.8);
    const current = 44 + 61 * drive;
    const volts = modules.map((_, i) =>
      Math.round(3980 - current * 1.8 + 30 * Math.sin(i * 5 + t * 0.3)));
    const data = {
      pack_voltage: volts.reduce((a, b) => a + b, 0), pack_current: Math.round(current * 100),
      fan_rpm: Math.round(1840 + 90 * Math.sin(t)), sdc: 1, contactor: 1,
      precharge: 0, charge_relay: 0, bms_status: 2, status_hcu: 3,
      fault_bms: 0, fault_motor_1: 0, fault_motor_2: +(t % 20 >= 15), fault_hcu: 0
    };
    modules.forEach((name, i) => { data[name] = volts[i]; });
    temps.forEach((name, i) => {
      data[name] = Math.round(352 + 32 * Math.sin(i * 0.8 + t * 0.2) + i * 4);
    });
    drives.forEach((motor, i) => {
      data[motor.speed] = Math.round(6500 + 3300 * Math.sin(t * 0.95 - 0.7) + 230 * Math.cos(t * 5 + i));
      data[motor.current] = Math.round(current * 6 + 27 * Math.sin(t * 2 + i));
      data[motor.motorTemp] = Math.round(673 + 30 * Math.sin(t / 9 + i));
      data[motor.controllerTemp] = Math.round(441 + 25 * Math.sin(t / 12 + i));
    });
    for (let i = 0; i < names.length; i += 4) {
      const bytes = names.slice(i, i + 4).flatMap(name => [data[name] & 255, (data[name] >> 8) & 255]);
      const hex = bytes.map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
      receive([Math.floor(t * 1e6), (0x600 + i / 4).toString(16).toUpperCase(), 0, 0, bytes.length, hex].join(",") + "\n");
      frames++;
    }
    receive(["@1", Math.floor(t * 1000), "READY", 0, 500, frames, 0, 0, 0, 0].join(",") + "\n");
  }
  tick();
  return {timer: setInterval(tick, 50), map};
}
