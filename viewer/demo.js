"use strict";

// No demo IDs or scaling are active on a USB connection.
function simulation(accept) {
  const {signals, header, parseMap, lineReader} = Telemetry;
  const rows = signals.map((name, i) => {
    const factor = i === 2 ? 1 : i >= 13 ? 0.1 : 0.01;
    return [name, (0x600 + (i >> 2)).toString(16), 0, (i % 4) * 16, 16, "intel",
            +(i === 1), factor, 0, "", ""].join(",");
  });
  const map = parseMap([header, ...rows].join("\n"));
  const receive = lineReader(packet => accept(packet, map));
  let frames = 0;
  const origin = performance.now();
  function tick() {
    const t = (performance.now() - origin) / 1000;
    const drive = Math.sin(t * 0.95) + 0.3 * Math.sin(t * 2.8);
    const current = 44 + 61 * drive;
    const volts = Telemetry.modules.map((_, i) =>
      Math.round(2420 - current * 0.43 + 4 * Math.sin(i * 5 + t * 0.3)));
    const values = [volts.reduce((a, b) => a + b, 0), Math.round(current * 100),
      Math.round(6500 + 3300 * Math.sin(t * 0.95 - 0.7) + 230 * Math.cos(t * 5)),
      ...volts, ...Telemetry.temps.map((_, i) => Math.round(352 + 32 * Math.sin(i * 0.8 + t * 0.2) + i * 4))];
    for (let i = 0; i < values.length; i += 4) {
      const bytes = values.slice(i, i + 4).flatMap(x => [x & 255, (x >> 8) & 255]);
      const hex = bytes.map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
      receive([Math.floor(t * 1e6), (0x600 + i / 4).toString(16), 0, 0, bytes.length, hex].join(",") + "\n");
      frames++;
    }
    receive(["@1", Math.floor(t * 1000), "READY", 0, 500, frames, 0, 0, 0, 0].join(",") + "\n");
  }
  tick();
  return setInterval(tick, 100);
}
