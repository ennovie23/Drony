const TTL = 3000;
const numberIn = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const optional = (n, min, max) => n == null || numberIn(n, min, max);

function validFlight(f) {
  return f == null || (
    numberIn(f.ageMs, 0, 86400000) &&
    optional(f.latitude, -90, 90) && optional(f.longitude, -180, 180) &&
    (f.latitude == null) === (f.longitude == null) &&
    optional(f.distanceHomeM, 0, 20100000) && optional(f.altitudeM, -10000, 20000) && optional(f.speedMs, 0, 200) &&
    optional(f.climbMs, -200, 200) && optional(f.headingDeg, 0, 360) &&
    optional(f.cameraAgeMs, 0, 86400000) && optional(f.cameraPitchDeg, -180, 180) &&
    optional(f.cameraYawDeg, -360, 360) && optional(f.cameraRollDeg, -180, 180) &&
    optional(f.gpsLevel, 0, 5) && optional(f.satellites, 0, 255) && typeof f.mode === 'string' && f.mode.length <= 64 &&
    typeof f.flying === 'boolean' && typeof f.motorsOn === 'boolean'
  );
}

export function createAircraftTelemetry(now = Date.now) {
  let latest;
  return {
    receive(packet) {
      const f = packet?.flight, b = packet?.battery;
      if (packet?.version !== 1 || packet.model !== 'PHANTOM_4' ||
          typeof packet.session !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(packet.session) ||
          !Number.isSafeInteger(packet.seq) || packet.seq < 0 || !validFlight(f) ||
          (b != null && !(numberIn(b.ageMs, 0, 86400000) && numberIn(b.percent, 0, 100)))) return 400;
      const at = now();
      if (latest && (latest.session === packet.session ? packet.seq <= latest.seq : at - latest.at < TTL)) return 409;
      latest = { session: packet.session, seq: packet.seq, flight: f, battery: b, at };
      return 204;
    },
    read() {
      const elapsed = latest ? Math.max(0, now() - latest.at) : Infinity;
      const flight = latest?.flight, battery = latest?.battery;
      return {
        connected: elapsed < TTL,
        flight: flight && elapsed + flight.ageMs < TTL ? {
          ...flight, ageMs: elapsed + flight.ageMs,
          ...(flight.cameraAgeMs != null && { cameraAgeMs: elapsed + flight.cameraAgeMs }),
        } : null,
        battery: battery && elapsed + battery.ageMs < TTL ? battery.percent : null,
      };
    },
  };
}
