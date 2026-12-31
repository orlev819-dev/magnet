// Live data sources: browser geolocation and the telemetry WebSocket.

const R_EARTH = 6371000;
const rad = (d) => (d * Math.PI) / 180;

function haversine(a, b) {
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(s));
}

export class GpsSource {
  /** onSpeed(speedMs, tMs) with t on the performance.now() clock */
  constructor(onSpeed) {
    this.onSpeed = onSpeed;
    this.watchId = null;
    this.status = 'off'; // off | waiting | ok | denied | error | unsupported
    this.accuracy = null;
    this.lastAt = -Infinity;
    this.rateHz = 0;
    this.prev = null;
    this.native = false;
  }

  start() {
    if (!('geolocation' in navigator)) {
      this.status = 'unsupported';
      return;
    }
    if (this.watchId !== null) return;
    this.status = 'waiting';
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.onPosition(pos),
      (err) => {
        this.status = err.code === 1 ? 'denied' : 'error';
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }

  stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.status = 'off';
    this.prev = null;
  }

  onPosition(pos) {
    const now = performance.now();
    const c = pos.coords;
    this.accuracy = c.accuracy;
    this.status = 'ok';
    if (Number.isFinite(this.lastAt)) {
      const hz = 1000 / Math.max(1, now - this.lastAt);
      this.rateHz = this.rateHz ? this.rateHz * 0.7 + hz * 0.3 : hz;
    }
    this.lastAt = now;

    let speed = null;
    if (typeof c.speed === 'number' && Number.isFinite(c.speed) && c.speed >= 0) {
      speed = c.speed;
      this.native = true;
    } else if (this.prev) {
      // No native speed: derive it from the distance between fixes.
      const dt = (pos.timestamp - this.prev.timestamp) / 1000;
      if (dt > 0.2 && dt < 5) {
        const d = haversine(this.prev.coords, c);
        const noise = Math.max(c.accuracy || 0, this.prev.coords.accuracy || 0);
        speed = d < noise * 0.15 ? 0 : d / dt;
      }
      this.native = false;
    }
    this.prev = pos;
    if (speed !== null && (c.accuracy === undefined || c.accuracy < 60)) this.onSpeed(speed, now);
  }
}

export class TelemetrySource {
  /** onMessage({speed, pedal, brake, gear, torque}, tMs) — speed in m/s, pedal 0..1 */
  constructor(onMessage) {
    this.onMessage = onMessage;
    this.url = '';
    this.ws = null;
    this.status = 'off'; // off | connecting | open | closed | error
    this.retry = 0;
    this.timer = null;
    this.lastAt = -Infinity;
    this.rateHz = 0;
    this.wanted = false;
  }

  connect(url) {
    this.disconnect();
    this.url = (url || '').trim();
    if (!this.url) return;
    this.wanted = true;
    this.open();
  }

  open() {
    if (!this.wanted) return;
    this.status = 'connecting';
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (e) {
      this.status = 'error';
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.status = 'open';
      this.retry = 0;
    };
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      const now = performance.now();
      if (Number.isFinite(this.lastAt)) {
        const hz = 1000 / Math.max(1, now - this.lastAt);
        this.rateHz = this.rateHz ? this.rateHz * 0.8 + hz * 0.2 : hz;
      }
      this.lastAt = now;
      this.onMessage(m, now);
    };
    ws.onerror = () => {
      this.status = 'error';
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.status = this.wanted ? 'closed' : 'off';
      if (this.wanted) {
        const wait = Math.min(8000, 500 * 2 ** this.retry++);
        this.timer = setTimeout(() => this.open(), wait);
      }
    };
  }

  disconnect() {
    this.wanted = false;
    clearTimeout(this.timer);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch (_) {
        /* ignore */
      }
    }
    this.status = 'off';
    this.rateHz = 0;
    this.lastAt = -Infinity;
  }
}
