"use strict";

const $ = id => document.getElementById(id);
const {modules, temps, drives, critical, isFlag, isStatus, parseMap, lineReader} = Telemetry;
const {metrics, traceMs} = Analysis;
let settings = {scale: 0.0001, pairs: 1, ampsPerCount: 1, ...readSettings("vehicle")}, thresholds;
try { thresholds = Analysis.validateLimits(readSettings("limits")); }
catch { thresholds = {}; }
let session, lastFrame;
for (const [name, label] of Object.entries(critical)) {
  const tile = document.createElement("div");
  tile.innerHTML = '<span>' + label + '</span><b id="' + name + '">—</b>';
  $("critical").append(tile);
}
drives.forEach((motor, i) => {
  const card = $("motorCard").content.firstElementChild.cloneNode(true);
  card.id = motor.speed;
  card.querySelector("h2").textContent = "Motor " + (i + 1);
  card.querySelector("canvas").setAttribute("aria-label", "Motor " + (i + 1) + " speed");
  const readings = [motor.current, motor.motorTemp, motor.controllerTemp];
  card.querySelectorAll("dd").forEach((el, index) => { el.id = readings[index]; });
  $("motorCard").parentElement.append(card);
});

const {staleMs} = Analysis;
let vehicleMap = Telemetry.hcuMap(settings), mapName = "HCU + VESC";
let status, lastStatus, port, reader, demo, busy = false;
for (const [ids, container] of [[modules, "modules"], [temps, "temps"]]) {
  for (const id of ids) {
    const tile = document.createElement("div");
    const number = id.slice(-2);
    tile.innerHTML = container === "modules"
      ? '<span>—</span><i></i><label>M' + number + '</label>'
      : '<label>T' + number + '</label><span>—</span>';
    tile.id = id;
    $(container).append(tile);
  }
}

function readSettings(key) {
  try { return JSON.parse(localStorage.getItem("szen-" + key)) || {}; }
  catch { return {}; }
}
function persist(key, data) {
  try { localStorage.setItem("szen-" + key, JSON.stringify(data)); }
  catch { error("Storage unavailable. Settings apply to this page only."); }
}

function reset(map = vehicleMap) {
  const limits = {...thresholds};
  if (map.hcu && !map.hcu.scale) delete limits.module;
  session = new Analysis.Session(map, limits, !!map.hcu?.scale);
  status = null;
  lastStatus = 0;
  lastFrame = 0;
  $("freeze").close();
}

function clock() {
  if (log) return log.time;
  return session.ms == null ? 0 : session.ms + performance.now() - lastFrame;
}

function accept(packet, map = vehicleMap) {
  if (session.map !== map) reset(map);
  if (packet.state) {
    if (status && packet.ms < status.ms) reset(map);
    status = packet;
    lastStatus = performance.now();
    return;
  }
  if (+packet.time / 1000 < session.ms) reset(map);
  session.push(packet);
  lastFrame = performance.now();
}

function clockString(ms) {
  const seconds = Math.floor(ms / 1000);
  const two = n => String(n).padStart(2, "0");
  return two(Math.floor(seconds / 3600)) + ":" + two(Math.floor(seconds / 60) % 60) +
    ":" + two(seconds % 60) + "." + Math.floor(ms % 1000 / 100);
}

let log = null, loading = false, advancing = false, playing = false, lastTick = 0;
let generation = 0, queuedSeek = null;
function showPosition() {
  if (!log) return;
  const offset = log.time - log.start;
  $("elapsed").textContent = clockString(offset);
  if (document.activeElement !== $("seek") || playing) $("seek").value = offset;
  $("play").textContent = playing ? "Pause" : log.done ? "Restart" : "Play";
  $("logInfo").textContent = (advancing && !playing ? "Seeking · " : "") +
    session.count.toLocaleString("en-US") + " / " + log.count.toLocaleString("en-US") +
    " frames" + (log.skipped ? " · " + log.skipped + " invalid rows skipped" : "");
}

function closeLog() {
  generation++;
  log = null;
  loading = advancing = playing = false;
  queuedSeek = null;
  $("transport").hidden = $("controls").hidden = true;
  reset();
  render();
}

async function goTo(target, rebuild = false) {
  if (advancing) {
    queuedSeek = {target, rebuild};
    return;
  }
  const token = generation;
  advancing = true;
  try {
    if (rebuild || target < log.time) {
      log.rewind();
      reset();
    }
    const active = session;
    await log.advance(target, packet => active.push(packet), () => {
      if (token !== generation) throw Error("Cancelled");
      showPosition();
    });
    if (token !== generation) return;
    if (log.done) playing = false;
    advancing = false;
    if (queuedSeek) {
      const queued = queuedSeek;
      queuedSeek = null;
      return goTo(queued.target, queued.rebuild);
    }
    showPosition();
    if (!playing) render();
  } catch (e) {
    if (token !== generation) return;
    closeLog();
    error(e.message);
  }
}

$("openLog").onclick = () => $("logInput").click();
$("closeLog").onclick = closeLog;
$("logInput").onchange = async () => {
  const file = $("logInput").files[0];
  $("logInput").value = "";
  if (!file || port || demo || busy) return;
  closeLog();
  $("filter").value = "";
  const token = generation;
  loading = true;
  $("transport").hidden = false;
  $("logTitle").textContent = file.name;
  $("logInfo").textContent = "Reading…";
  error();
  render();
  try {
    const fileLog = await Recording.Log.open(file, fraction => {
      if (token !== generation) throw Error("Cancelled");
      $("logInfo").textContent = "Checking log · " + Math.floor(100 * fraction) + "%";
    });
    if (token !== generation) return;
    log = fileLog;
    loading = false;
    $("duration").textContent = clockString(log.duration);
    $("seek").max = log.duration;
    $("seek").value = 0;
    $("controls").hidden = false;
    await goTo(log.start);
  } catch (e) {
    if (token !== generation) return;
    closeLog();
    error(e.message);
  }
};
$("play").onclick = async () => {
  if (!log) return;
  if (log.done) await goTo(log.start, true);
  if (!log || log.done) return;
  playing = !playing;
  lastTick = performance.now();
  showPosition();
};
$("seek").oninput = () => {
  playing = false;
  $("elapsed").textContent = clockString(+$("seek").value);
  $("play").textContent = "Play";
};
$("seek").onchange = () => {
  playing = false;
  goTo(log.start + Number($("seek").value));
};
setInterval(() => {
  if (!log || !playing || advancing) return;
  const now = performance.now();
  const target = log.time + (now - lastTick) * Number($("speed").value);
  lastTick = now;
  goTo(Math.min(log.end, target));
}, 40);

function applyMap(map, name) {
  vehicleMap = map;
  mapName = name;
  if (log) {
    playing = false;
    goTo(log.time, true);
  } else reset();
}
$("profile").onclick = () => {
  $("scale").value = settings.scale || 0;
  $("ampsPerCount").value = settings.ampsPerCount;
  $("poles").value = settings.pairs || "";
  $("vehicleDialog").showModal();
};
$("cancelVehicle").onclick = () => $("vehicleDialog").close();
$("vehicleForm").onsubmit = event => {
  event.preventDefault();
  settings = {scale: Number($("scale").value), pairs: Number($("poles").value),
              ampsPerCount: Number($("ampsPerCount").value)};
  error();
  persist("vehicle", settings);
  applyMap(Telemetry.hcuMap(settings), "HCU + VESC");
  $("vehicleDialog").close();
};

for (const [key, label] of Object.entries(Analysis.limits)) {
  const row = document.createElement("div");
  row.className = "limitRow";
  row.innerHTML = '<span>' + label + '</span>';
  for (const bound of ["Min", "Max"]) {
    const input = document.createElement("input");
    input.id = key + bound;
    input.type = "number";
    input.step = "any";
    input.placeholder = bound;
    input.setAttribute("aria-label", label + " " + bound);
    row.append(input);
  }
  $("limitFields").append(row);
}
$("limits").onclick = () => {
  $("limitError").textContent = "";
  for (const key of Object.keys(Analysis.limits)) {
    $(key + "Min").value = thresholds[key]?.[0] ?? "";
    $(key + "Max").value = thresholds[key]?.[1] ?? "";
  }
  $("limitDialog").showModal();
};
$("cancelLimits").onclick = () => $("limitDialog").close();
$("clearLimits").onclick = () => $("limitForm").reset();
$("limitForm").onsubmit = event => {
  event.preventDefault();
  try {
    const input = {};
    for (const key of Object.keys(Analysis.limits)) {
      input[key] = ["Min", "Max"].map(bound => $(key + bound).value === "" ? null : $(key + bound).valueAsNumber);
    }
    thresholds = Analysis.validateLimits(input);
    error();
    persist("limits", thresholds);
    if (log) {
      playing = false;
      goTo(log.time, true);
    } else {
      session.thresholds = {...thresholds};
      if (session.map.hcu && !session.map.hcu.scale) delete session.thresholds.module;
      for (const sample of session.values.values()) sample.alert = null;
    }
    $("limitDialog").close();
  } catch (e) {
    $("limitError").textContent = e.message;
  }
};

function error(text = "") {
  $("error").textContent = text;
  $("error").hidden = !text;
}

$("vesc").onclick = () => {
  $("vehicleDialog").close();
  $("vescError").textContent = "";
  $("vescDialog").showModal();
};
$("cancelVesc").onclick = () => $("vescDialog").close();
$("vescForm").onsubmit = event => {
  event.preventDefault();
  try {
    const csv = Telemetry.vescTemplate([1, 2].map(n => ({
      id: $("node" + n).valueAsNumber, pairs: $("pairs" + n).valueAsNumber
    })));
    const link = document.createElement("a");
    link.href = "data:text/csv;charset=utf-8," + encodeURIComponent(csv);
    link.download = "vesc-map.csv";
    link.click();
    $("vescDialog").close();
  } catch (e) {
    $("vescError").textContent = e.message;
  }
};

$("load").onclick = () => $("map").click();
$("map").onchange = async () => {
  const file = $("map").files[0];
  if (!file) return;
  try {
    if (file.size > 65536) throw Error("Signal map is too large.");
    const map = parseMap(await file.text());
    if (!demo) applyMap(map, file.name);
    error();
  } catch (e) {
    error("Map unchanged. " + e.message);
  } finally {
    $("map").value = "";
  }
};

$("demo").onclick = () => {
  error();
  reset();
  if (demo) {
    clearInterval(demo.timer);
    demo = null;
  } else {
    demo = simulation(accept);
  }
  render();
};

async function connect() {
  if (!navigator.serial) {
    error("USB requires desktop Chrome or Edge with Web Serial enabled.");
    return;
  }
  error();
  busy = true;
  render();
  let selected;
  try {
    selected = await navigator.serial.requestPort();
    await selected.open({baudRate: 921600, bufferSize: 65536, flowControl: "none"});
    port = selected;
    await port.setSignals({dataTerminalReady: false, requestToSend: false});
    reset();
    reader = port.readable.getReader();
    busy = false;
    render();
    const decoder = new TextDecoder();
    const ingest = lineReader(accept);
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      ingest(decoder.decode(value, {stream: true}));
    }
  } catch (e) {
    if (e.name !== "NotFoundError") error("USB · " + e.message);
  } finally {
    busy = true;
    if (reader) reader.releaseLock();
    reader = null;
    if (port) await port.close().catch(() => {});
    port = null;
    reset();
    busy = false;
    render();
  }
}

$("connect").onclick = async () => {
  if (busy) return;
  if (!reader) return connect();
  busy = true;
  await reader.cancel().catch(() => {});
};

const tabs = {overview: "dashboard", diagnostics: "systems", monitor: "raw"};
for (const tab of Object.keys(tabs)) {
  $(tab).onclick = () => {
    for (const [button, section] of Object.entries(tabs)) {
      $(button).setAttribute("aria-pressed", tab === button);
      $(section).hidden = tab !== button;
    }
    render();
  };
}

function pill(id, text, tone = "") {
  $(id).textContent = text;
  $(id).className = "pill " + tone;
}

function renderStatus(now) {
  const live = status && now - lastStatus < staleMs ? status : null;
  $("demo").disabled = !!port || busy || !!log || loading;
  $("openLog").disabled = !!demo || busy || !!port || loading;
  $("profile").disabled = !!demo || advancing || loading;
  $("limits").disabled = advancing || loading;
  $("demo").textContent = demo ? "Exit demo" : "Try demo";
  $("connect").disabled = !!demo || busy || !!log || loading;
  $("connect").querySelector("span").textContent = port ? "Disconnect" : "Connect USB";
  $("mapName").textContent = demo ? "Demo map" : mapName;
  $("load").disabled = !!demo || advancing || loading;
  $("bitrate").textContent = live?.kbps ?? 500;
  $("count").textContent = session.frames.size;
  if (log || loading) pill("link", "Playback", "good");
  else if (demo) pill("link", "Demo", "warning");
  else if (!port) pill("link", "Offline");
  else if (!live) pill("link", "No status", "warning");
  else pill("link", "USB live", "good");

  const state = live?.state;
  const recording = state === "RECORDING" || state === "STOPPING";
  const fault = state?.endsWith("ERROR");
  pill("sd", state ? state.replace("_", " ") : "SD unknown",
       fault || recording ? "bad" : state === "READY" ? "good" : "warning");
  const file = live?.file ? "LOG" + String(live.file).padStart(5, "0") + ".CSV" : "";
  $("file").textContent = demo ? "Simulated data only" :
    recording ? file :
    state === "SD_ERROR" ? "Check card · hold S3 for 2 s to retry" :
    state === "CAN_ERROR" ? "Check logger and restart" :
    state === "STARTING" ? "Opening log file" :
    file ? "Last file · " + file : "Hold S3 for 2 s to start or stop";
  if (log || loading) {
    pill("sd", "SD playback");
    $("file").textContent = playing ? "Playing" : loading ? "Checking" : "Paused";
  }
  const notice = demo ? "Demo mode · Synthetic readings. USB is disconnected." :
    port && !live ? "Waiting for logger status. Check the port and firmware if this persists." :
    session.map.hcu && (port || log) && $("raw").hidden && session.current("fault_bms_check", clock()) == null ?
      session.values.has("fault_bms_check") ? "HCU diagnostics (620) are stale. Check Raw CAN for missing messages." :
      "HCU diagnostics (620) not seen. The supplied HCU build only prints telemetry to serial. Check the bus and deployed firmware." : "";
  $("notice").textContent = notice;
  $("notice").hidden = !notice;
  for (const id of ["received", "errors", "canLost", "sdLost", "usbLost"]) {
    $(id).textContent = live ? live[id].toLocaleString("en-US") : log && id === "received" ? session.count.toLocaleString("en-US") : "—";
    $(id).classList.toggle("warning", id !== "received" && !!live?.[id]);
  }
}

function plot(card, trace, now) {
  const canvas = card.querySelector("canvas");
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio);
  if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const isCurrent = card.id === "pack_current";
  let min = isCurrent ? 0 : Infinity, max = isCurrent ? 0 : -Infinity;
  let first = 0;
  while (first < trace.length && trace[first].time < now - traceMs) first++;
  if (first === trace.length) return;
  for (let i = first; i < trace.length; i++) {
    min = Math.min(min, trace[i].value);
    max = Math.max(max, trace[i].value);
  }
  const color = getComputedStyle(card).getPropertyValue("--accent").trim();
  const yFor = value => max === min ? h / 2 : h - 9 - (h - 17) * (value - min) / (max - min);
  const baseline = isCurrent ? yFor(0) : h;
  if (isCurrent) {
    ctx.fillStyle = "#dddde3";
    ctx.font = "11px monospace";
    ctx.fillText("0 A", 5, baseline + 4);
    ctx.strokeStyle = "#b9b9c3";
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(30, baseline);
    ctx.lineTo(w, baseline);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, color + "50");
  fill.addColorStop(1, color + "00");
  ctx.strokeStyle = color;
  ctx.fillStyle = fill;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  let start, end;
  function flush() {
    if (start == null) return;
    ctx.stroke();
    ctx.lineTo(end, baseline);
    ctx.lineTo(start, baseline);
    ctx.fill();
    start = null;
  }
  for (let i = first; i < trace.length; i++) {
    const {time, value} = trace[i];
    if (i > first && time - trace[i - 1].time >= staleMs) flush();
    const x = w * (1 - (now - time) / traceMs);
    const y = yFor(value);
    if (start == null) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      start = x;
    } else ctx.lineTo(x, y);
    end = x;
  }
  flush();
}

function renderGroup(ids, current, voltage) {
  const readings = ids.map(current).filter(x => x != null);
  const low = Math.min(...readings), high = Math.max(...readings);
  const precision = voltage ? (moduleUnit() === "raw" ? 0 : session.map.hcu?.scale === 0.0001 ? 3 : 2) : 1;
  for (const name of ids) {
    const value = current(name);
    const tile = $(name);
    tile.classList.toggle("outOfRange", value != null && !!session.values.get(name)?.alert);
    tile.querySelector("span").textContent = session.map.hcu && name === "temp_12" ? "N/A" : value?.toFixed(precision) ?? "—";
    const level = low === high ? 0.5 : (value - low) / (high - low);
    if (voltage) {
      const percent = moduleUnit() === "raw" ? 35 + 60 * level :
        Math.max(0, Math.min(100, 100 * (value - 2.5) / (4.2 - 2.5)));
      tile.style.setProperty("--fill", value == null ? "0%" : percent + "%");
    } else tile.style.background = value == null ? "" :
      `hsl(354 ${12 + 68 * level}% ${19 + 19 * level}%)`;
  }
  const summary = $(voltage ? "voltageStats" : "tempStats");
  summary.replaceChildren();
  for (const [label, value] of [["Min", low], ["Max", high], ["Spread", high - low]]) {
    const span = document.createElement("span"), bold = document.createElement("b");
    span.textContent = label;
    bold.textContent = readings.length ? value.toFixed(precision) : "—";
    span.append(bold);
    summary.append(span);
  }
}

function signalLabel(name) {
  if (Object.hasOwn(critical, name)) return critical[name];
  if (name.startsWith("fault_sensor_")) return "T" + name.slice(-2) + " sensor error";
  if (name === "fault_temperature_check") return "Temperature check failed";
  if (name === "fault_bms_check") return "BMS check failed";
  if (name === "status_hsc_raw") return "HSC output (raw)";
  if (name === "status_fan_pwm") return "Fan PWM";
  return name.replace(/^(fault|status)_/, "").replaceAll("_", " ")
    .replace(/\b(bms|hcu|sdc|vesc|can)\b/g, s => s.toUpperCase())
    .replace(/^./, c => c.toUpperCase());
}

function stateText(name, value) {
  if (value == null) return "—";
  if (name === "status_fan_pwm") return value.toFixed(1) + " %";
  if (name === "status_contactor_enable") return value ? "Enabled" : "Disabled";
  if (name === "status_bms_ignition" || name === "status_engine_running") return value ? "On" : "Off";
  if (isFlag(name)) return value === 0 ? "Clear" : "Active · " + value;
  if (name === "fan_rpm") return Math.round(value).toLocaleString("en-US") + " rpm";
  if (name === "bms_status") return demo && value === 2 ? "Discharging" : "Code " + value;
  if (name === "status_hcu" && demo && value === 3) return "Drive";
  if (Object.hasOwn(critical, name) && (value === 0 || value === 1)) {
    if (name === "contactor" || name === "sdc") return value ? "Closed" : "Open";
    return value ? "On" : "Off";
  }
  return String(value);
}

function tableRow(cells, tone = "", index = 2) {
  const row = document.createElement("tr");
  cells.forEach((value, i) => {
    const cell = row.insertCell();
    cell.textContent = value;
    if (i === index) cell.className = tone;
  });
  return row;
}

const hcuCritical = {
  status_fan_pwm: "Fan PWM", sdc: "SDC", status_contactor_enable: "Contactor enable",
  precharge: "Precharge", charge_relay: "Charge relay", fault_bms_check: "BMS check"
};

function renderSystems(now, current) {
  const hcu = session.map.hcu;
  const statuses = new Map(Object.keys(critical).map(name => [name, null]));
  const flags = new Map();
  for (const [key, fields] of session.map) {
    for (const {name} of fields) {
      if (isFlag(name)) flags.set(name, key);
      else if (isStatus(name)) statuses.set(name, key);
    }
  }
  let fresh = 0, active = 0;
  for (const name of flags.keys()) {
    const value = current(name);
    if (value != null) fresh++;
    if (value) active++;
  }
  $("faultCount").hidden = !active;
  $("faultCount").textContent = String(active);
  Object.entries(hcu ? hcuCritical : critical).forEach(([name, label], index) => {
    const value = current(name);
    const el = $(Object.keys(critical)[index]);
    el.previousElementSibling.textContent = label;
    el.textContent = name === "fault_bms_check" && value != null ? (value ? "Failed" : "Passed") :
      value == null && hcu && !statuses.get(name) && !flags.has(name) ?
      "Unavailable" : stateText(name, value);
    el.className = value == null ? "unknown" : isFlag(name) && value ? "bad" : "";
  });
  const warnings = [];
  for (const [name, sample] of session.values) {
    if (sample.alert && current(name) != null)
      warnings.push(signalLabel(name) + " " + sample.alert.toLowerCase());
  }
  if (active) warnings.unshift(active + " active fault" + (active === 1 ? "" : "s"));
  $("alerts").hidden = !warnings.length;
  $("alerts").textContent = warnings.slice(0, 3).join("  ·  ") +
    (warnings.length > 3 ? "  ·  +" + (warnings.length - 3) : "") + "   →   Inspect events";
  if ($("systems").hidden) return;
  $("coverage").textContent = fresh + "/" + flags.size + " fresh";
  $("noFaultMap").hidden = !!flags.size;
  function rowsFor(group) {
    return [...group].map(([name, key]) => {
      const sample = session.values.get(name);
      const value = current(name);
      const age = sample ? Math.max(0, (now - sample.now) / 1000).toFixed(1) + " s" : "—";
      const text = value != null ? stateText(name, value) :
        !key ? "Unmapped" : !sample ? "Waiting" : "Stale";
      const tone = value == null ? "warning" : isFlag(name) ? (value ? "bad" : "good") : "";
      return tableRow([signalLabel(name), key ?? "—", text, age], tone);
    });
  }
  $("states").replaceChildren(...rowsFor(statuses));
  $("faults").replaceChildren(...rowsFor(flags));
  $("noEvents").hidden = !!session.events.length;
  if (lastEvent !== session.events[0]) {
    lastEvent = session.events[0];
    $("events").replaceChildren(...session.events.map(event => {
      const {ms, name, key, value, warning, active} = event;
      const text = warning ? warning + " · " + formatSample(name, value) : stateText(name, value);
      const row = tableRow([(ms / 1000).toFixed(3), signalLabel(name), key, text], active ? "bad" : "good", 3);
      const button = document.createElement("button");
      button.textContent = "Freeze frame";
      button.onclick = () => openFreeze(event);
      row.insertCell().append(button);
      return row;
    }));
  }
}
let lastEvent, selectedEvent;
$("alerts").onclick = () => {
  $("diagnostics").click();
  $("events").closest("article").scrollIntoView({block: "nearest"});
};

function formatSample(name, value) {
  if (value == null) return "—";
  if (isFlag(name) || isStatus(name)) return stateText(name, value);
  const unit = name.endsWith("_rpm") ? speedUnit() :
    name.startsWith("module_") ? moduleUnit() :
    name.endsWith("_current") ? "A" : name === "pack_power" ? "kW" :
    name === "pack_voltage" ? "V" : "°C";
  return +value.toFixed(4) + " " + unit;
}
function openFreeze(event) {
  selectedEvent = event;
  $("trigger").textContent = signalLabel(event.name) + " · " + (event.ms / 1000).toFixed(3) +
    " s · " + event.key + " [" + event.packet.hex + "]";
  $("sample").value = 0;
  renderFreeze(true);
  $("freeze").showModal();
}
function renderFreeze(trigger = false) {
  const {before, at, after} = selectedEvent;
  const points = [...before, at, ...after];
  $("sample").max = points.length - 1;
  if (trigger) $("sample").value = before.length;
  const index = Number($("sample").value);
  const point = points[index];
  $("previousPoint").disabled = index === 0;
  $("nextPoint").disabled = index === points.length - 1;
  $("offset").textContent = ((point.ms - at.ms) / 1000).toFixed(3) + " s from trigger";
  const names = new Set([selectedEvent.name, ...Object.keys(at.data), ...Object.keys(point.data)]);
  $("snapshot").replaceChildren(...[...names].map(name =>
    tableRow([signalLabel(name), formatSample(name, at.data[name]), formatSample(name, point.data[name])])));
}
$("sample").oninput = () => renderFreeze();
$("previousPoint").onclick = () => { $("sample").stepDown(); renderFreeze(); };
$("nextPoint").onclick = () => { $("sample").stepUp(); renderFreeze(); };
$("atTrigger").onclick = () => renderFreeze(true);
$("closeFreeze").onclick = () => $("freeze").close();

function renderFrames(now) {
  const filter = $("filter").value.trim().toUpperCase().replace(/^0X/, "");
  const rows = [];
  const keys = new Set([...session.frames.keys(), ...session.map.keys()]);
  for (const key of [...keys].sort()) {
    if (!key.includes(filter)) continue;
    const frame = session.frames.get(key);
    const {state, hz} = Analysis.rate(frame, now);
    const format = key.length > 3 ? "EXT" : "STD";
    if (!frame) {
      rows.push(tableRow([key, format, "—", "—", 0, "—", "Waiting", "—", "—"], "warning", 6));
      continue;
    }
    const {packet, count, now: seen} = frame;
    const payload = packet.remote ? "RTR" : packet.hex.match(/../g)?.join(" ") || "—";
    rows.push(tableRow([key, format, packet.dlc, payload, count, hz?.toFixed(1) ?? "—", state,
      (Math.max(0, now - seen) / 1000).toFixed(1) + " s", packet.time],
      state === "Stale" ? "bad" : state === "Late" ? "warning" : "", 6));
  }
  $("frames").replaceChildren(...rows);
  $("empty").hidden = !!rows.length;
  $("empty").textContent = keys.size ? "No matching IDs" : "Waiting for CAN frames";
}

const speedUnit = () => session.map.hcu && !session.map.hcu.pairs ? "eRPM" : "rpm";
const moduleUnit = () => session.map.hcu && !session.map.hcu.scale ? "raw" : "V";
$("resetEnergy").onclick = () => { session.energy = new Analysis.Energy(); };
function renderEnergy(current) {
  const energy = session.energy;
  const power = current("pack_power");
  $("power").textContent = power?.toFixed(2) ?? "—";
  $("power").className = session.values.get("pack_power")?.alert && power != null ? "warning" : "";
  $("resetEnergy").disabled = !!log || !energy.seconds;
  for (const [id, value] of Object.entries({drawn: energy.drawn, returned: energy.returned,
    net: energy.drawn - energy.returned, measured: energy.seconds})) {
    $(id).textContent = energy.seconds ? value.toFixed(2) : "—";
  }
  const note = session.map.hcu && !session.map.hcu.scale ?
    "Select the module voltage scale in Vehicle to enable pack voltage, power and energy." :
    "Positive power draws from the pack. Energy covers observed samples in this session." +
    (session.map.hcu ? " Estimate from the module sum and signed current (" +
      session.map.hcu.ampsPerCount + " A/count). Verify scaling and polarity on the car." : "");
  $("energyNote").textContent = note + (energy.skipped ? " Skipped " + energy.skipped.toFixed(1) + " s of gaps." : "");
}

function render() {
  const now = clock();
  const current = name => session.current(name, now);
  renderStatus(performance.now());
  renderSystems(now, current);
  if ($("freeze").open && +$("sample").max !== selectedEvent.before.length + selectedEvent.after.length) renderFreeze();
  if (!$("raw").hidden) return renderFrames(now);
  if ($("dashboard").hidden) return;
  renderEnergy(current);
  renderCharts(now);
  for (const [i, motor] of drives.entries()) {
    $(motor.speed).querySelector("em").textContent = speedUnit();
    $(motor.speed).querySelector("h2").textContent = session.map.hcu ?
      (i === 0 ? "Left motor · 79" : "Right motor · 108") : "Motor " + (i + 1);
    for (const name of [motor.current, motor.motorTemp, motor.controllerTemp]) {
      const value = current(name);
      $(name).textContent = value == null ? "—" : value.toFixed(1) + (name === motor.current ? " A" : " °C");
      $(name).classList.toggle("warning", value != null && !!session.values.get(name)?.alert);
    }
  }
  $("moduleUnit").textContent = moduleUnit() === "raw" ? "Raw · relative" : "2.5–4.2 V";
  renderGroup(modules, current, true);
  renderGroup(temps, current, false);
}

function renderCharts(now) {
  for (const name of metrics) {
    const value = session.current(name, now);
    const card = $(name);
    const reading = card.querySelector("strong");
    const text = value == null ? "—" :
      name.endsWith("_rpm") ? Math.round(value).toLocaleString("en-US") : value.toFixed(2);
    if (reading.textContent !== text) reading.textContent = text;
    reading.classList.toggle("warning", value != null && !!session.values.get(name)?.alert);
  }
  for (const name of metrics) plot($(name), session.traces.get(name), now);
}

// Scroll the traces independently of table updates. The logger timestamps
// determine every point, including during accelerated playback.
let nextChart = 0, nextPanel = 0;
function refresh(time) {
  const active = !$("dashboard").hidden && (playing || demo || port);
  if (time >= nextPanel) {
    render();
    nextPanel = time + (active ? 100 : 200);
    nextChart = time + 1000 / 30;
  } else if (active && time >= nextChart) {
    renderCharts(clock());
    nextChart += 1000 / 30;
  }
  requestAnimationFrame(refresh);
}

reset();
render();
requestAnimationFrame(refresh);
