"use strict";

// CAN timestamp timebase throughout. Rendering speed and USB batching cannot
// change the measured frequencies, energy or fault windows.
const Analysis = (() => {
  const T = typeof module === "undefined" ? Telemetry : require("./protocol.js");
  const staleMs = 2000;
  const windowMs = 5000;
  const limits = {
    module: "Module voltage (V)", pack_voltage: "Pack voltage (V)", pack_current: "Pack current (A)",
    temp: "Battery temperature (°C)", motor_current: "Motor current (A)",
    motor_temp: "Motor temperature (°C)", controller_temp: "Controller temperature (°C)",
    pack_power: "Pack power (kW)"
  };

  function group(name) {
    return name.replace(/^(module|temp)_\d+$/, "$1").replace(/_\d+_/, "_");
  }

  function validateLimits(input) {
    const result = {};
    for (const [key, label] of Object.entries(limits)) {
      const [min, max] = input[key] || [];
      if (min == null && max == null) continue;
      if ((min != null && !Number.isFinite(min)) || (max != null && !Number.isFinite(max)) ||
          (min != null && max != null && min >= max)) throw Error("Check limits for " + label);
      result[key] = [min ?? null, max ?? null];
    }
    return result;
  }

  // Piecewise linear power. Split intervals that cross zero so net energy
  // equals drawn minus returned even during a change of current direction.
  class Energy {
    constructor() {
      this.drawn = this.returned = this.seconds = this.skipped = 0;
      this.last = null;
    }
    add(ms, watts, oldest = ms) {
      if (this.last) {
        const a = this.last.watts, b = watts;
        const dt = ms - this.last.ms;
        if (dt > 0 && ms - this.last.oldest < staleMs && a != null && b != null) {
          const hours = dt / 3600000;
          this.seconds += dt / 1000;
          if (a * b < 0) {
            const k = hours / (2 * Math.abs(b - a));
            this.drawn += Math.max(a, b) ** 2 * k;
            this.returned += Math.min(a, b) ** 2 * k;
          } else {
            const wh = (a + b) * hours / 2;
            this.drawn += Math.max(wh, 0);
            this.returned += Math.max(-wh, 0);
          }
        } else if (dt > 0) this.skipped += dt / 1000;
      }
      this.last = {ms, watts, oldest};
    }
  }

  // Average over up to 32 intervals. Never report the old frequency once
  // a stream is stale. Extended and standard IDs are separate frame keys.
  function rate(frame, now) {
    if (!frame) return {state: "Waiting"};
    const age = Math.max(0, now - frame.now);
    if (age >= staleMs) return {state: "Stale", hz: 0};
    const span = frame.now - frame.times[0];
    if (!span) return {state: "Sampling"};
    const hz = (frame.times.length - 1) * 1000 / span;
    const late = frame.times.length >= 4 && age > Math.max(250, 3000 / hz);
    return {state: late ? "Late" : "Live", hz};
  }

  // Chart samples follow each signal's own CAN clock. Bound fast streams
  // to the low, high and latest reading per 50 ms, in arrival order.
  const metrics = ["pack_voltage", "pack_current", ...T.drives.map(d => d.speed)];
  const traceMs = 30000;
  function addPoint(trace, time, value) {
    while (trace.length && trace[0].time < time - traceMs) trace.shift();
    if (trace.at(-1)?.time === time) trace.pop();
    trace.push({time, value});
    const start = trace.length - 4;
    if (start < 0 || trace[start].time < Math.floor(time / 50) * 50) return;
    let low = start, high = start;
    for (let i = start + 1; i < trace.length; i++) {
      if (trace[i].value < trace[low].value) low = i;
      if (trace[i].value > trace[high].value) high = i;
    }
    for (let i = start; i < trace.length - 1; i++) {
      if (i !== low && i !== high) {
        trace.splice(i, 1);
        break;
      }
    }
  }

  class Session {
    constructor(map, thresholds = {}, sumModules = false) {
      this.map = map;
      this.thresholds = validateLimits(thresholds);
      this.sumModules = sumModules;
      this.values = new Map();
      this.frames = new Map();
      this.energy = new Energy();
      this.events = [];
      this.traces = new Map(metrics.map(name => [name, []]));
      this.recent = [];
      this.pending = [];
      this.count = 0;
    }
    current(name, ms) {
      const sample = this.values.get(name);
      if (sample && ms - sample.now < staleMs) return sample.value;
    }
    snapshot(ms) {
      const data = {};
      for (const [name, sample] of this.values) {
        if (ms - sample.now < staleMs) data[name] = sample.value;
      }
      return {ms, data};
    }
    sample(ms) {
      const point = this.snapshot(ms);
      this.recent.push(point);
      while (this.recent[0].ms < ms - windowMs) this.recent.shift();
      this.pending = this.pending.filter(event => point.ms - event.ms <= windowMs);
      for (const event of this.pending) {
        if (point.ms > event.ms) event.after.push(point);
      }
    }
    push(packet) {
      const ms = Number(packet.time) / 1000;
      this.ms = ms;
      this.count++;
      const key = packet.key;
      const old = this.frames.get(key);
      const times = old && ms - old.now < staleMs ? old.times : [];
      times.push(ms);
      if (times.length > 33) times.shift();
      this.frames.delete(key);
      if (this.frames.size >= 512) this.frames.delete(this.frames.keys().next().value);
      this.frames.set(key, {packet, now: ms, count: (old?.count || 0) + 1, times});

      // Collect all changes before freezing the triggering frame.
      const changes = [];
      let packChanged = false, moduleChanged = false, currentChanged = false;
      const save = (name, value) => {
        const prev = this.values.get(name);
        const stale = !prev || ms - prev.now >= staleMs;
        const [low, high] = this.thresholds[group(name)] || [];
        const alert = value == null ? null : low != null && value < low ? "Low" :
          high != null && value > high ? "High" : null;
        if (T.isFlag(name) && ((prev && prev.value !== value) || (value && stale))) {
          changes.push({name, value, active: value !== 0});
        }
        if (value != null && (alert || prev?.alert) && (prev?.alert !== alert || stale)) {
          changes.push({name, value, active: !!alert, warning: alert || "In range"});
        }
        this.values.set(name, {value, now: ms, alert});
        const trace = this.traces.get(name);
        if (trace) addPoint(trace, ms, value);
        if (name === "pack_voltage" || name === "pack_current") packChanged = true;
        if (name === "pack_current") currentChanged = true;
        if (name.startsWith("module_")) moduleChanged = true;
      };
      T.decode(this.map, packet, save);
      if (this.sumModules && moduleChanged) {
        const parts = T.modules.map(name => this.current(name, ms));
        if (parts.every(v => v != null && v > 0)) {
          const oldest = Math.min(...T.modules.map(name => this.values.get(name).now));
          // HCU resolution is at most four decimals. Keep a value equal to
          // a configured limit from tripping it through floating point noise.
          save("pack_voltage", +parts.reduce((a, b) => a + b, 0).toFixed(4));
          this.values.get("pack_voltage").now = oldest;
        } else {
          this.values.delete("pack_voltage");
          packChanged = true;
        }
      }
      if (packChanged) {
        const volts = this.current("pack_voltage", ms), amps = this.current("pack_current", ms);
        if (volts != null && amps != null) {
          // Anchor integration to current samples. Do not count the same
          // current three times as the module voltage packets arrive.
          if (currentChanged) this.energy.add(ms, volts * amps, this.values.get("pack_voltage").now);
          save("pack_power", volts * amps / 1000);
          this.values.get("pack_power").now = Math.min(
            this.values.get("pack_voltage").now, this.values.get("pack_current").now);
        } else {
          this.values.delete("pack_power");
          if (this.energy.last) this.energy.add(ms, null);
        }
      }
      if (changes.length) {
        const at = this.snapshot(ms);
        for (const change of changes) {
          const event = {...change, ms, key, packet, at,
            before: this.recent.filter(p => p.ms < ms && ms - p.ms <= windowMs), after: []};
          this.events.unshift(event);
          if (this.events.length > 100) this.events.pop();
        }
        this.pending = this.events.filter(event => ms - event.ms <= windowMs);
      }
      const lastSample = this.recent.at(-1);
      if (!lastSample || ms - lastSample.ms >= 200) this.sample(ms);
      else if (ms === lastSample.ms) {
        // Multiple IDs may share one timestamp. Keep the end of that batch
        // for surrounding freeze samples, preserving the exact trigger.
        lastSample.data = this.snapshot(ms).data;
      }
    }
  }

  return {Session, Energy, rate, limits, validateLimits, staleMs, windowMs, metrics, traceMs};
})();
if (typeof module !== "undefined") module.exports = Analysis;
