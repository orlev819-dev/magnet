#!/usr/bin/env node
// Bridge: Tesla Fleet Telemetry (MQTT dispatcher) -> WebSocket for the in-car page.
//
//   car --mTLS--> fleet-telemetry (Tesla's Go server) --MQTT--> this bridge --WebSocket--> browser
//
// Run with --mock to stream a simulated drive without any Tesla setup.
//
// Env:
//   PORT         WebSocket port (default 8787)
//   TOKEN        if set, clients must connect with ?token=<TOKEN>
//   MQTT_URL     default mqtt://localhost:1883
//   TOPIC_BASE   fleet-telemetry "topic_base" (default telemetry)
//   VIN          only forward this VIN (default: any)
//   SPEED_UNIT   unit of VehicleSpeed from the car: mph (default) or kmh

import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const TOKEN = process.env.TOKEN || '';
const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const TOPIC_BASE = (process.env.TOPIC_BASE || 'telemetry').replace(/\/+$/, '');
const VIN = process.env.VIN || '';
const SPEED_UNIT = (process.env.SPEED_UNIT || 'mph').toLowerCase();
const MOCK = process.argv.includes('--mock');

const TO_MS = SPEED_UNIT === 'kmh' ? 1 / 3.6 : 0.44704;

/** Field values arrive JSON encoded and may be numbers, numeric strings or wrapped objects. */
export function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const n = Number(value);
    return value.trim() !== '' && Number.isFinite(n) ? n : null;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) {
      const n = toNumber(v);
      if (n !== null) return n;
    }
  }
  return null;
}

export function toGear(value) {
  let s = value;
  if (s && typeof s === 'object') s = Object.values(s)[0];
  if (typeof s !== 'string') return null;
  s = s.replace(/^ShiftState/, '').toUpperCase();
  return ['P', 'R', 'N', 'D'].includes(s) ? s : null;
}

/** Map one telemetry field to the compact message the page understands. */
export function mapField(field, raw) {
  switch (field) {
    case 'VehicleSpeed': {
      const n = toNumber(raw);
      return n === null ? null : { speed: Math.max(0, n) * TO_MS };
    }
    case 'PedalPosition': {
      const n = toNumber(raw);
      return n === null ? null : { pedal: Math.min(1, Math.max(0, n / 100)) };
    }
    case 'BrakePedal': {
      if (typeof raw === 'boolean') return { brake: raw };
      if (raw === 'true' || raw === 'false') return { brake: raw === 'true' };
      const n = toNumber(raw);
      return n === null ? null : { brake: n > 0 };
    }
    case 'BrakePedalPos': {
      const n = toNumber(raw);
      return n === null ? null : { brake: n > 2 };
    }
    case 'Gear':
      return { gear: toGear(raw) };
    case 'DiTorqueActualR':
    case 'DiTorqueActualF': {
      const n = toNumber(raw);
      return n === null ? null : { [field === 'DiTorqueActualR' ? 'torqueR' : 'torqueF']: n };
    }
    default:
      return null;
  }
}

function main() {
  const server = http.createServer((req, res) => {
    if (req.url && req.url.startsWith('/health')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, clients: wss.clients.size, mock: MOCK, lastMessageAt }));
      return;
    }
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('WebSocket endpoint');
  });

  const wss = new WebSocketServer({ noServer: true });
  let lastMessageAt = 0;

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (TOKEN && url.searchParams.get('token') !== TOKEN) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('error', () => {});
  });

  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000).unref();

  function broadcast(obj) {
    lastMessageAt = Date.now();
    const data = JSON.stringify({ t: lastMessageAt, ...obj });
    for (const ws of wss.clients) if (ws.readyState === 1) ws.send(data);
  }

  if (MOCK) startMock(broadcast);
  else startMqtt(broadcast);

  server.listen(PORT, () => {
    console.log(`[bridge] listening on :${PORT} (${MOCK ? 'mock drive' : 'mqtt ' + MQTT_URL + ' ' + TOPIC_BASE + '/#'})`);
  });
}

async function startMqtt(broadcast) {
  const { default: mqtt } = await import('mqtt');
  const client = mqtt.connect(MQTT_URL, {
    username: process.env.MQTT_USERNAME,
    password: process.env.MQTT_PASSWORD,
    reconnectPeriod: 2000,
  });
  const topic = `${TOPIC_BASE}/${VIN || '+'}/v/+`;
  client.on('connect', () => {
    client.subscribe(topic, (err) => console.log(err ? `[mqtt] subscribe failed: ${err.message}` : `[mqtt] subscribed ${topic}`));
  });
  client.on('error', (err) => console.log(`[mqtt] ${err.message}`));
  client.on('message', (t, payload) => {
    const field = t.slice(t.lastIndexOf('/') + 1);
    let raw;
    try {
      raw = JSON.parse(payload.toString());
    } catch (_) {
      return;
    }
    const msg = mapField(field, raw);
    if (msg) broadcast(msg);
  });
}

// Simulated drive: pedal leads, speed follows. Sent twice a second with a
// 400 ms delay, which is roughly what the real pipeline looks like.
function startMock(broadcast) {
  let v = 0;
  let t = 0;
  const dt = 0.05;
  const plan = [
    [3, 0], [6, 0.35], [4, 1], [3, 0.15], [5, 0], [4, 0.6], [6, 0.25], [5, 1], [8, 0],
  ];
  const total = plan.reduce((s, p) => s + p[0], 0);
  const pedalAt = (time) => {
    let x = time % total;
    for (const [dur, pedal] of plan) {
      if (x < dur) return pedal;
      x -= dur;
    }
    return 0;
  };
  setInterval(() => {
    t += dt;
    const pedal = pedalAt(t);
    const aMax = v <= 17 ? 6.2 : (6.2 * 17) / v;
    const a = pedal * aMax - (1 - pedal) ** 2 * 2.2 * Math.min(1, v / 4) - (v < 0.3 ? 0 : 0.12 + 0.00042 * v * v);
    v = Math.max(0, v + a * dt);
  }, dt * 1000);
  setInterval(() => {
    const snap = { speed: v, pedal: pedalAt(t), gear: 'D', brake: false };
    setTimeout(() => broadcast(snap), 400);
  }, 500);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
