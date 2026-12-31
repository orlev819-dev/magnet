# Tesla Sound

Virtual engine sound for the Tesla in-car browser. A simulated combustion drivetrain
(gears, RPM, shifts, rev limiter, overrun pops) drives a synthesized engine voice, and
the inputs come from the car: speed from GPS, and the **real accelerator pedal** from
Tesla Fleet Telemetry when a telemetry link is configured.

No hardware, no install. Open the page in the car.

## Use it in the car

1. Open the GitHub Pages URL of this repo in the Tesla browser (HTTPS is required for location).
2. While parked: pick an engine, set the volume, press **START ENGINE**, allow location.
3. Drive. The chips at the top show what the sound is running on:
   - `GPS` – fix quality.
   - `LINK` – telemetry WebSocket and its message rate.
   - `PEDAL` – `REAL` (from the car) or `EST` (estimated from acceleration).

**DEMO** mode works anywhere, including a desktop browser: hold GAS / BRAKE, `N` for
free revving, keyboard `W` / `S`. Add `?debug=1` to the URL for a diagnostics overlay.

Without a telemetry link the app runs on GPS alone and estimates the pedal from
acceleration. That works, but the sound reacts after the car has already started to
move. The real pedal fixes that part.

## How it works

```
GPS (local, ~1 Hz) ───────────────┐
                                  ├─► estimator ─► virtual drivetrain ─► synth ─► speakers
car ─► Fleet Telemetry ─► bridge ─┘   (60 Hz)       (gears, RPM, load)
        (real pedal, gear, speed)  WebSocket
```

- **Estimator** (`js/fusion.js`): alpha-beta filter on speed with dead reckoning between
  samples, so RPM moves smoothly at 60 Hz instead of stepping once a second. A fresh
  real pedal is used directly as throttle and also pulls the predicted acceleration
  toward what the car is about to do, so the sound leads the speed signal. GPS speed is
  preferred; telemetry speed is the fallback when GPS drops (tunnels). In Park with a
  real pedal, the engine free-revs.
- **Drivetrain** (`js/drivetrain.js`): automatic gearbox with throttle-dependent shift
  points, kickdown, launch slip, shift torque cut, downshift blips, rev limiter, overrun pops.
- **Sound** (`js/physical.js`, `js/dsp.js`): a physical model, not a tone generator and not
  samples. Each cylinder pushes combustion and pumping pulses through intake, exhaust and
  header waveguides into a collector, a straight pipe and a muffler. Pipe lengths are fixed,
  so their resonances stay put while the firing rate sweeps through them, as in a real
  exhaust. Throttle changes how hard the cylinders fire and how much intake roar gets
  through; lifting off at speed cuts the fuel and leaves only pumping. Eleven engines with
  their own pipe layouts are in `js/profiles.js`. The volume slider goes to 400%; above
  100% is boost.

## Real pedal: telemetry link

The page cannot read the car directly; the Tesla browser is sandboxed. The pedal has to
travel car → Tesla Fleet Telemetry → your server → WebSocket → page.

You need:

1. A Tesla developer app with Fleet Telemetry access, your domain registered as a
   partner, and the app's virtual key added to the car.
2. Tesla's [fleet-telemetry](https://github.com/teslamotors/fleet-telemetry) server with
   the **MQTT** dispatcher enabled (`"records": {"V": ["mqtt"]}`), plus an MQTT broker.
3. The bridge in `server/`, which subscribes to `<topic_base>/<VIN>/v/<field>` and
   forwards `VehicleSpeed`, `PedalPosition`, `BrakePedal` and `Gear`:

   ```sh
   cd server && npm install
   TOKEN=choose-a-secret MQTT_URL=mqtt://localhost:1883 TOPIC_BASE=telemetry node bridge.js
   ```

4. TLS in front of the bridge (Caddy, nginx, Cloudflare Tunnel): an HTTPS page can only
   open `wss://` connections.
5. A telemetry config for the car requesting those fields:
   `server/telemetry-config.example.json`.
6. In the app: ⚙ → Telemetry WebSocket → `wss://your-host/?token=choose-a-secret`.
   Or open the page once with `?ws=wss%3A%2F%2Fyour-host%2F%3Ftoken%3D…`; it is remembered.

Bridge settings: `PORT` (8787), `TOKEN`, `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`,
`TOPIC_BASE`, `VIN`, `SPEED_UNIT` (`mph` default, or `kmh`).

Message format, if you want to feed the page from another source (for example a CAN
dongle): JSON with any of `speed` (m/s), `pedal` (0–1), `brake` (bool), `gear` (`P/R/N/D`).

### Try the link without a Tesla account

```sh
cd server && npm install && node bridge.js --mock     # simulated drive on ws://localhost:8787
cd .. && python3 -m http.server 8080
# open http://localhost:8080/?ws=ws%3A%2F%2Flocalhost%3A8787
```

## Status

Tested: drivetrain, estimator and synth (`npm test`), the page in headless Chrome, and the
bridge end to end in mock mode.

Not yet tested: a real car. The MQTT topic and field names come from Tesla's
fleet-telemetry source, but value formats vary by firmware, so expect to adjust
`mapField()` in `server/bridge.js` after the first real drive. Telemetry latency sets how
quickly the pedal reaches the sound; the estimator hides most of it, not all.

## Notes

Set it up while parked and keep your eyes on the road. The sound comes from the cabin
speakers only. Not affiliated with Tesla.

## Credits

The engine model in `js/physical.js` is a JavaScript port of the generator in
[DasEtwas/enginesound](https://github.com/DasEtwas/enginesound) (MIT License, Copyright (c)
2020 DasEtwas), which follows Baldan, Lachambre, Delle Monache and Boussard, "Physically
informed car engine sound synthesis for virtual and augmented environments" (2015). Load,
ignition cut, levelling and all engine layouts were added here.

No recorded samples are used. The multi-RPM engine recordings that circulate in open
repositories are mostly extracted from commercial games and are not licensed for reuse.

Ideas borrowed from other open GPS-driven Tesla sound projects (virtual gearbox, demo
pedals, tap-to-resume). MIT license.
