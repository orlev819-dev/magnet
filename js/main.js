import { ENGINES, ENGINE_IDS } from './profiles.js';
import { Drivetrain } from './drivetrain.js';
import { Estimator, DemoCar } from './fusion.js';
import { EngineAudio } from './audio.js';
import { GpsSource, TelemetrySource } from './sources.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---- settings (localStorage can throw or be empty in embedded browsers) ----
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('ts.' + key);
      return v === null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('ts.' + key, value);
    } catch (_) {
      /* in-memory only */
    }
  },
};

const cfg = {
  engine: params.get('engine') || store.get('engine', 'v8'),
  volume: Number(store.get('volume2', '100')), // percent; above 100 is boost
  wsUrl: params.get('ws') || store.get('ws', ''),
  units: store.get('units', 'kmh'),
  mode: params.has('demo') ? 'demo' : store.get('mode', 'drive'),
};
if (!ENGINES[cfg.engine]) cfg.engine = 'v8';
if (params.get('ws')) store.set('ws', cfg.wsUrl);

// ---- model ----
const est = new Estimator();
const demo = new DemoCar();
const drivetrain = new Drivetrain(ENGINES[cfg.engine]);
const audio = new EngineAudio();

const gps = new GpsSource((speed, t) => est.speedSample(speed, t, 'gps'));
const tele = new TelemetrySource((m, t) => {
  if (typeof m.speed === 'number') est.speedSample(m.speed, t, 'tele');
  if (typeof m.pedal === 'number') est.pedalSample(m.pedal, t);
  if (m.brake !== undefined && m.brake !== null) est.setBrake(m.brake);
  if (m.gear !== undefined) est.setGear(m.gear);
});

let engineOn = false;
let demoGas = false;
let demoBrake = false;
let demoNeutral = false;
let demoThrottle = 0;
let view = { v: 0, a: 0, throttle: 0, pedalSource: 'none', rpm: ENGINES[cfg.engine].idle, gear: 0, revFrac: 0, stale: false };

// ---- simulation loop (timer, not rAF, so it keeps running if the tab is covered) ----
let last = performance.now();
function tick() {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (dt <= 0) return;

  let v;
  let a;
  let throttle;
  let neutral;
  let pedalSource;
  let stale = false;

  if (cfg.mode === 'demo') {
    const target = demoGas ? 1 : 0;
    const rate = demoGas ? 3.5 : 6;
    demoThrottle += Math.max(-rate * dt, Math.min(rate * dt, target - demoThrottle));
    neutral = demoNeutral;
    const car = demo.step(dt, neutral ? 0 : demoThrottle, demoBrake);
    v = car.v;
    a = car.a;
    throttle = demoThrottle;
    pedalSource = 'demo';
  } else {
    const s = est.update(dt, now);
    ({ v, a, throttle, neutral, pedalSource, stale } = s);
  }

  if (engineOn) {
    const st = drivetrain.step(dt, v, throttle, neutral);
    audio.update(st);
    view = { v, a, throttle, pedalSource, stale, rpm: st.rpm, gear: st.gear, revFrac: st.revFrac };
  } else {
    view = { v, a, throttle, pedalSource, stale, rpm: 0, gear: 0, revFrac: 0 };
  }
}
setInterval(tick, 1000 / 60);

// ---- controls ----
async function startEngine() {
  try {
    await audio.start(ENGINES[cfg.engine]);
  } catch (err) {
    setHint('Audio failed to start: ' + err.message, true);
    return;
  }
  audio.setVolume(cfg.volume / 100);
  drivetrain.setProfile(ENGINES[cfg.engine]);
  engineOn = true;
  $('app').dataset.on = '1';
  $('btnStart').textContent = 'STOP ENGINE';
  if (cfg.mode === 'drive') startSources();
  requestWakeLock();
}

async function stopEngine() {
  engineOn = false;
  $('app').dataset.on = '0';
  $('btnStart').textContent = 'START ENGINE';
  $('resume').hidden = true;
  await audio.stop();
}

function startSources() {
  gps.start();
  if (cfg.wsUrl) tele.connect(cfg.wsUrl);
}

function stopSources() {
  gps.stop();
  tele.disconnect();
  est.reset();
}

function setMode(mode) {
  cfg.mode = mode;
  store.set('mode', mode);
  $('app').dataset.mode = mode;
  $('modeDrive').dataset.active = mode === 'drive' ? '1' : '0';
  $('modeDemo').dataset.active = mode === 'demo' ? '1' : '0';
  if (mode === 'drive') {
    if (engineOn) startSources();
  } else {
    stopSources();
    demo.v = 0;
    demoThrottle = 0;
  }
}

function setEngine(id) {
  cfg.engine = id;
  store.set('engine', id);
  $('engineName').textContent = ENGINES[id].name;
  drivetrain.setProfile(ENGINES[id]);
  audio.setProfile(ENGINES[id]);
  drawTachFace();
}

function stepEngine(dir) {
  const i = ENGINE_IDS.indexOf(cfg.engine);
  setEngine(ENGINE_IDS[(i + dir + ENGINE_IDS.length) % ENGINE_IDS.length]);
}

function showVolume() {
  $('volPct').textContent = cfg.volume + '%' + (cfg.volume > 100 ? ' BOOST' : '');
  $('vol').dataset.boost = cfg.volume > 100 ? '1' : '0';
}

function setHint(text, bad = false) {
  const el = $('hint');
  if (el.textContent !== text) el.textContent = text;
  el.dataset.s = bad ? 'bad' : '';
}

let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch (_) {
    /* optional */
  }
}

$('btnStart').addEventListener('click', () => (engineOn ? stopEngine() : startEngine()));
$('enginePrev').addEventListener('click', () => stepEngine(-1));
$('engineNext').addEventListener('click', () => stepEngine(1));
$('modeDrive').addEventListener('click', () => setMode('drive'));
$('modeDemo').addEventListener('click', () => setMode('demo'));
$('vol').addEventListener('input', (e) => {
  cfg.volume = Number(e.target.value);
  store.set('volume2', String(cfg.volume));
  audio.setVolume(cfg.volume / 100);
  showVolume();
});
$('resume').addEventListener('click', async () => {
  try {
    await audio.ctx.resume();
  } catch (_) {
    /* ignore */
  }
  $('resume').hidden = true;
  requestWakeLock();
});

function hold(el, set) {
  const down = (e) => {
    e.preventDefault();
    set(true);
    el.dataset.down = '1';
  };
  const up = () => {
    set(false);
    el.dataset.down = '0';
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
hold($('pedGas'), (on) => (demoGas = on));
hold($('pedBrake'), (on) => (demoBrake = on));
$('pedNeutral').addEventListener('click', () => {
  demoNeutral = !demoNeutral;
  $('pedNeutral').dataset.active = demoNeutral ? '1' : '0';
});
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.target.tagName === 'INPUT') return;
  if (e.key === 'w' || e.key === 'ArrowUp') demoGas = true;
  if (e.key === 's' || e.key === 'ArrowDown') demoBrake = true;
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'w' || e.key === 'ArrowUp') demoGas = false;
  if (e.key === 's' || e.key === 'ArrowDown') demoBrake = false;
});

// settings dialog
const dlg = $('settings');
$('btnSettings').addEventListener('click', () => {
  $('wsUrl').value = cfg.wsUrl;
  $('units').value = cfg.units;
  if (dlg.showModal) dlg.showModal();
  else dlg.setAttribute('open', '');
});
dlg.addEventListener('close', () => {
  if (dlg.returnValue !== 'save') return;
  const url = $('wsUrl').value.trim();
  cfg.units = $('units').value;
  store.set('units', cfg.units);
  $('unit').textContent = cfg.units === 'mph' ? 'mph' : 'km/h';
  if (url !== cfg.wsUrl) {
    cfg.wsUrl = url;
    store.set('ws', url);
    tele.disconnect();
    if (engineOn && cfg.mode === 'drive' && url) tele.connect(url);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && engineOn) requestWakeLock();
});

// ---- tachometer ----
const canvas = $('tach');
const g = canvas.getContext('2d');
const face = document.createElement('canvas');
const A0 = Math.PI * 0.75;
const SWEEP = Math.PI * 1.5;
let geo = { w: 0, h: 0, cx: 0, cy: 0, r: 0, dpr: 1 };

function resize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(10, Math.round(rect.width * dpr));
  const h = Math.max(10, Math.round(rect.height * dpr));
  canvas.width = face.width = w;
  canvas.height = face.height = h;
  const r = Math.min(w, h * 1.08) * 0.46;
  geo = { w, h, cx: w / 2, cy: h / 2 + r * 0.06, r, dpr };
  drawTachFace();
}

function drawTachFace() {
  const { w, h, cx, cy, r } = geo;
  if (!w) return;
  const f = face.getContext('2d');
  const p = ENGINES[cfg.engine];
  const max = Math.ceil((p.redline + 400) / 1000) * 1000;
  face.dataset.max = String(max);
  f.clearRect(0, 0, w, h);
  f.lineCap = 'butt';

  f.strokeStyle = '#1b1e25';
  f.lineWidth = r * 0.11;
  f.beginPath();
  f.arc(cx, cy, r * 0.9, A0, A0 + SWEEP);
  f.stroke();

  f.strokeStyle = 'rgba(255,59,31,0.55)';
  f.beginPath();
  f.arc(cx, cy, r * 0.9, A0 + SWEEP * (p.redline / max), A0 + SWEEP);
  f.stroke();

  f.fillStyle = '#8a909c';
  f.textAlign = 'center';
  f.textBaseline = 'middle';
  f.font = `italic 700 ${Math.round(r * 0.1)}px "Avenir Next Condensed","Roboto Condensed","Arial Narrow",system-ui,sans-serif`;
  for (let k = 0; k <= max / 1000; k++) {
    const a = A0 + SWEEP * ((k * 1000) / max);
    const c = Math.cos(a);
    const s = Math.sin(a);
    f.strokeStyle = k * 1000 >= p.redline ? '#ff3b1f' : '#f2f3f5';
    f.lineWidth = r * 0.014;
    f.beginPath();
    f.moveTo(cx + c * r * 0.84, cy + s * r * 0.84);
    f.lineTo(cx + c * r * 0.98, cy + s * r * 0.98);
    f.stroke();
    f.fillText(String(k), cx + c * r * 0.72, cy + s * r * 0.72);
  }
}

function drawTach(rpm) {
  const { w, h, cx, cy, r } = geo;
  if (!w) return;
  const p = ENGINES[cfg.engine];
  const max = Number(face.dataset.max) || 8000;
  g.clearRect(0, 0, w, h);
  g.drawImage(face, 0, 0);
  const frac = Math.max(0, Math.min(1, rpm / max));
  const a = A0 + SWEEP * frac;

  const hot = rpm > p.redline * 0.93;
  g.strokeStyle = hot ? '#ff3b1f' : '#ffb020';
  g.lineWidth = r * 0.11;
  g.shadowColor = hot ? 'rgba(255,59,31,0.9)' : 'rgba(255,176,32,0.6)';
  g.shadowBlur = r * 0.12;
  g.beginPath();
  g.arc(cx, cy, r * 0.9, A0, a);
  g.stroke();
  g.shadowBlur = 0;

  g.strokeStyle = '#ffffff';
  g.lineWidth = r * 0.02;
  g.beginPath();
  g.moveTo(cx + Math.cos(a) * r * 0.6, cy + Math.sin(a) * r * 0.6);
  g.lineTo(cx + Math.cos(a) * r * 1.0, cy + Math.sin(a) * r * 1.0);
  g.stroke();
}

// ---- HUD ----
function chip(id, state, text) {
  const el = $(id);
  if (el.dataset.s !== state) el.dataset.s = state;
  const b = el.lastElementChild;
  if (b.textContent !== text) b.textContent = text;
}

let shownRpm = 0;
function render() {
  requestAnimationFrame(render);
  const now = performance.now();

  shownRpm += (view.rpm - shownRpm) * 0.35;
  drawTach(shownRpm);
  $('rpm').textContent = String(Math.round(shownRpm / 10) * 10);
  $('gear').textContent = engineOn ? (view.gear === 0 ? 'N' : String(view.gear)) : '–';
  const factor = cfg.units === 'mph' ? 2.23694 : 3.6;
  $('speed').textContent = String(Math.round(view.v * factor));
  $('thrFill').style.width = (view.throttle * 100).toFixed(0) + '%';
  const srcLabel = { real: 'REAL', est: 'ESTIMATED', demo: 'DEMO', none: '' }[view.pedalSource] || '';
  if ($('thrSrc').textContent !== srcLabel) $('thrSrc').textContent = srcLabel;

  if (cfg.mode === 'demo') {
    chip('chipGps', 'off', 'OFF');
    chip('chipLink', 'off', 'OFF');
    chip('chipPedal', 'warn', 'DEMO');
    setHint(engineOn ? 'Hold GAS. N = free rev. Keyboard: W / S.' : 'Demo mode: on-screen pedals, no car data.');
  } else {
    const gs = gps.status;
    if (gs === 'ok') {
      const fresh = now - gps.lastAt < 3000;
      const acc = gps.accuracy !== null ? '±' + Math.round(gps.accuracy) + 'm' : 'OK';
      chip('chipGps', fresh && gps.accuracy < 30 ? 'ok' : 'warn', fresh ? acc : 'LOST');
    } else if (gs === 'waiting') chip('chipGps', 'warn', 'WAIT');
    else if (gs === 'denied') chip('chipGps', 'bad', 'DENIED');
    else if (gs === 'error') chip('chipGps', 'bad', 'ERROR');
    else if (gs === 'unsupported') chip('chipGps', 'bad', 'N/A');
    else chip('chipGps', 'off', '—');

    const ts = tele.status;
    if (!cfg.wsUrl) chip('chipLink', 'off', 'NOT SET');
    else if (ts === 'open') {
      const live = now - tele.lastAt < 3000;
      chip('chipLink', live ? 'ok' : 'warn', live ? tele.rateHz.toFixed(1) + ' Hz' : 'IDLE');
    } else if (ts === 'connecting') chip('chipLink', 'warn', '…');
    else if (ts === 'off') chip('chipLink', 'off', '—');
    else chip('chipLink', 'bad', 'DOWN');

    if (view.pedalSource === 'real') chip('chipPedal', 'ok', 'REAL');
    else if (view.pedalSource === 'est') chip('chipPedal', 'warn', 'EST');
    else chip('chipPedal', 'off', '—');

    if (!engineOn) setHint('Set up while parked. START ENGINE, then allow location.');
    else if (gs === 'denied') setHint('Location is blocked for this page. Allow it and reload.', true);
    else if (gs === 'unsupported') setHint('This browser has no location. Use DEMO, or add a telemetry link.', true);
    else if (view.stale) setHint('No fresh speed data. Holding the last state.', true);
    else if (view.pedalSource === 'real') setHint('Real pedal from the car.');
    else setHint('GPS only: pedal is estimated from acceleration.');
  }

  if (engineOn && audio.ctx && audio.ctx.state !== 'running') $('resume').hidden = false;

  if (debugOn) {
    $('debug').textContent =
      `v ${view.v.toFixed(2)} m/s  a ${view.a.toFixed(2)}  thr ${view.throttle.toFixed(2)} (${view.pedalSource})\n` +
      `rpm ${view.rpm.toFixed(0)}  gear ${view.gear}  audio ${audio.mode}/${audio.ctx ? audio.ctx.state : '-'}\n` +
      `gps ${gps.status} ${gps.rateHz.toFixed(2)}Hz native=${gps.native} acc=${gps.accuracy}\n` +
      `link ${tele.status} ${tele.rateHz.toFixed(2)}Hz  gear=${est.gear} brake=${est.brake}`;
  }
}

const debugOn = params.has('debug');
$('debug').hidden = !debugOn;

// ---- boot ----
$('vol').value = String(cfg.volume);
showVolume();
$('unit').textContent = cfg.units === 'mph' ? 'mph' : 'km/h';
$('engineName').textContent = ENGINES[cfg.engine].name;
setMode(cfg.mode);
new ResizeObserver(resize).observe(canvas);
resize();
requestAnimationFrame(render);

// Exposed for automated tests and console poking.
window.__ts = { est, drivetrain, audio, gps, tele, cfg, get view() { return view; } };
