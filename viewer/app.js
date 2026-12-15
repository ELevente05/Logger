"use strict";

const $ = id => document.getElementById(id);
const {modules, temps, signals, parseMap, decode, lineReader} = Telemetry;
const metrics = signals.slice(0, 3);
const values = new Map(), frames = new Map(), traces = new Map();
const staleMs = 2000;
let vehicleMap = new Map(), mapName = "No signal map";
let status, lastStatus, port, reader, demo, busy = false;
let lastSample = 0;
for (const name of metrics) traces.set(name, []);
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

function clearValues() {
  values.clear();
  traces.forEach(trace => { trace.length = 0; });
}

function reset() {
  clearValues();
  frames.clear();
  status = null;
  lastStatus = 0;
}

function accept(packet, map = vehicleMap) {
  const now = performance.now();
  if (packet.state) {
    if (status && packet.ms < status.ms) reset();
    status = packet;
    lastStatus = now;
    return;
  }
  const old = frames.get(packet.key);
  frames.delete(packet.key);
  if (frames.size >= 512) frames.delete(frames.keys().next().value);
  frames.set(packet.key, {packet, now, count: (old?.count || 0) + 1});
  decode(map, packet, (name, value) => values.set(name, {value, now}));
}

function error(text = "") {
  $("error").textContent = text;
  $("error").hidden = !text;
}

$("load").onclick = () => $("map").click();
$("map").onchange = async () => {
  const file = $("map").files[0];
  if (!file) return;
  try {
    if (file.size > 65536) throw Error("Signal map is too large.");
    vehicleMap = parseMap(await file.text());
    mapName = file.name;
    if (!demo) clearValues();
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
    clearInterval(demo);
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

for (const tab of ["overview", "monitor"]) {
  $(tab).onclick = () => {
    $("overview").setAttribute("aria-pressed", tab === "overview");
    $("monitor").setAttribute("aria-pressed", tab === "monitor");
    $("raw").hidden = tab !== "monitor";
    $("dashboard").hidden = tab === "monitor";
    render();
  };
}

function pill(id, text, tone = "") {
  $(id).textContent = text;
  $(id).className = "pill " + tone;
}

function renderStatus(now) {
  const live = status && now - lastStatus < staleMs ? status : null;
  $("demo").disabled = !!port || busy;
  $("demo").textContent = demo ? "Exit demo" : "Try demo";
  $("connect").disabled = !!demo || busy;
  $("connect").querySelector("span").textContent = port ? "Disconnect" : "Connect USB";
  $("mapName").textContent = demo ? "Demo map" : mapName;
  $("load").disabled = !!demo;
  $("bitrate").textContent = live?.kbps ?? 500;
  $("count").textContent = frames.size;
  if (demo) pill("link", "Demo", "warning");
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
  const notice = demo ? "Demo mode · Synthetic readings. USB is disconnected." :
    port && !live ? "Waiting for logger status. Check the port and firmware if this persists." :
    !vehicleMap.size && !$("dashboard").hidden ?
      "Load a signal map to decode the vehicle, or open Raw CAN to inspect frames without a map." : "";
  $("notice").textContent = notice;
  $("notice").hidden = !notice;
  for (const id of ["received", "errors", "canLost", "sdLost", "usbLost"]) {
    $(id).textContent = live ? live[id].toLocaleString("en-US") : "—";
    $(id).classList.toggle("warning", id !== "received" && !!live?.[id]);
  }
}

function plot(card, trace, now) {
  const canvas = card.querySelector("canvas");
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const color = getComputedStyle(card).getPropertyValue("--accent").trim();
  const points = trace.filter(p => p.value != null).map(p => p.value);
  if (!points.length) return;
  const min = Math.min(...points), max = Math.max(...points);
  const fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, color + "50");
  fill.addColorStop(1, color + "00");
  ctx.strokeStyle = color;
  ctx.fillStyle = fill;
  ctx.lineWidth = 2;
  let start, end;
  function flush() {
    if (start == null) return;
    ctx.stroke();
    ctx.lineTo(end, h);
    ctx.lineTo(start, h);
    ctx.fill();
    start = null;
  }
  for (const {time, value} of trace) {
    if (value == null) { flush(); continue; }
    const x = w * (1 - (now - time) / 30000);
    const y = max === min ? h / 2 : h - 9 - (h - 17) * (value - min) / (max - min);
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
  const precision = voltage ? 2 : 1;
  for (const name of ids) {
    const value = current(name);
    const tile = $(name);
    tile.querySelector("span").textContent = value?.toFixed(precision) ?? "—";
    const level = low === high ? 0.5 : (value - low) / (high - low);
    if (voltage) tile.style.setProperty("--fill", value == null ? "0%" : (35 + 60 * level) + "%");
    else tile.style.background = value == null ? "" :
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

function renderFrames(now) {
  const filter = $("filter").value.trim().toUpperCase().replace(/^0X/, "");
  const rows = [];
  for (const key of [...frames.keys()].sort()) {
    if (!key.includes(filter)) continue;
    const {packet, count, now: seen} = frames.get(key);
    const row = document.createElement("tr");
    row.className = now - seen >= staleMs ? "stale" : "";
    const payload = packet.remote ? "RTR" : packet.hex.match(/../g)?.join(" ") || "—";
    for (const value of [key, packet.extended ? "EXT" : "STD", packet.dlc, payload,
                         count, ((now - seen) / 1000).toFixed(1) + " s", packet.time]) {
      const cell = row.insertCell();
      cell.textContent = value;
    }
    rows.push(row);
  }
  $("frames").replaceChildren(...rows);
  $("empty").hidden = !!rows.length;
  $("empty").textContent = frames.size ? "No matching IDs" : "Waiting for CAN frames";
}

function render() {
  const now = performance.now();
  const current = name => {
    const sample = values.get(name);
    if (sample && now - sample.now < staleMs) return sample.value;
  };
  renderStatus(now);
  for (const name of metrics) {
    const value = current(name);
    const trace = traces.get(name);
    if (now - lastSample >= 150) trace.push({time: now, value});
    while (trace.length && trace[0].time < now - 30000) trace.shift();
    if ($("dashboard").hidden) continue;
    const card = $(name);
    card.querySelector("strong").textContent = value == null ? "—" :
      name === "motor_rpm" ? Math.round(value).toLocaleString("en-US") : value.toFixed(2);
    plot(card, trace, now);
  }
  if (now - lastSample >= 150) lastSample = now;
  if (!$("raw").hidden) return renderFrames(now);
  renderGroup(modules, current, true);
  renderGroup(temps, current, false);
}

render();
setInterval(render, 200);
