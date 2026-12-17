import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAircraftTelemetry } from '../lib/aircraftTelemetry.js';

const packet = {
  version: 1, session: '00000000-0000-4000-a000-000000000001', seq: 4, model: 'PHANTOM_4',
  flight: { ageMs: 50, latitude: -1, longitude: 0, altitudeM: -2, speedMs: 0,
    climbMs: -1, headingDeg: 0, flying: false, motorsOn: false, satellites: 9, mode: 'GPS_ATTI' },
  battery: { ageMs: 2500, percent: 0 },
};

test('aircraft fields expire independently without a new packet', () => {
  let time = 0;
  const store = createAircraftTelemetry(() => time);
  assert.equal(store.receive(packet), 204);
  assert.equal(store.read().battery, 0);
  time = 550;
  assert.equal(store.read().battery, null);
  assert.equal(store.read().flight.longitude, 0);
  time = 3100;
  assert.deepEqual(store.read(), { connected: false, flight: null, battery: null });
});

test('rejects invalid telemetry, repeats and competing active sessions', () => {
  let time = 1000;
  const store = createAircraftTelemetry(() => time);
  assert.equal(store.receive({ ...packet, model: 'OTHER' }), 400);
  assert.equal(store.receive({ ...packet, flight: { ...packet.flight, latitude: 999 } }), 400);
  assert.equal(store.receive(packet), 204);
  assert.equal(store.receive(packet), 409);
  const next = { ...packet, seq: 0, session: '00000000-0000-4000-a000-000000000002' };
  assert.equal(store.receive(next), 409);
  time += 3100;
  assert.equal(store.receive(next), 204);
});

test('gimbal angles travel with the flight fix and retain their own age', () => {
  let time = 0;
  const store = createAircraftTelemetry(() => time);
  const flight = { ...packet.flight, cameraAgeMs: 180, cameraPitchDeg: -60, cameraYawDeg: 90, cameraRollDeg: 0 };
  assert.equal(store.receive({ ...packet, flight }), 204);
  time = 400;
  assert.deepEqual(store.read().flight, { ...flight, ageMs: 450, cameraAgeMs: 580 });
});

test('rejects invalid camera measurements but accepts an absent gimbal', () => {
  const store = createAircraftTelemetry();
  for (const invalid of [{cameraAgeMs: -1}, {cameraPitchDeg: '0'}, {cameraRollDeg: Infinity}, {cameraYawDeg: 450}]) {
    assert.equal(store.receive({ ...packet, flight: { ...packet.flight, ...invalid } }), 400);
  }
  assert.equal(store.receive(packet), 204);
});

test('home distance is optional and expires with its flight fix', () => {
  let time = 0;
  const store = createAircraftTelemetry(() => time);
  const flight = { ...packet.flight, distanceHomeM: 0 };
  assert.equal(store.receive({ ...packet, flight: { ...flight, distanceHomeM: -1 } }), 400);
  assert.equal(store.receive({ ...packet, flight }), 204);
  assert.equal(store.read().flight.distanceHomeM, 0);
  time = 2950;
  assert.equal(store.read().flight, null);
});
