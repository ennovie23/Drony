import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNode } from '../src/utils/floodSerial.js';
import { floodHeight, toAirCalibrated } from '../src/utils/floodSensor.js';
import { PMTiles } from 'pmtiles';
import { analyzeFlood, drift, streetSections, waterMode, RECENT_MS } from '../src/utils/floodMotion.js';
import { streetAt, nearestStreet } from '../src/utils/streetMap.js';
import { DEFAULT_SETTINGS, metresBetween } from '../src/utils/floodSensor.js';

const origin = { lat: 14.740181, lng: 121.025562 };
const point = m => ({ ...origin, lng: origin.lng + m / 107500 });
const road = { name: 'Deparo Road', points: [point(-5), point(5)] };
const track = (...positions) => positions.map((m, seq) => ({
    seq, node: 'A', timestamp: seq * 10000, waterSample: true,
    gps: { ...point(m), fix: true, satellites: 7 }, distanceCm: 20, measuredCm: 86, road,
}));

test('estimates drift using GPS even if the depth echo drops out', () => {
    const samples = track(0, 5, 10, 15);
    samples[3].distanceCm = null;
    const flow = drift(samples);
    assert.equal(flow.direction, 'E · 90°');
    assert.ok(Math.abs(flow.speed - .5) < .01);
    assert.equal(drift(track(15, 10, 5, 0)).direction, 'W · 270°');
});

test('suppresses jitter, single jumps, reversals, weak fixes and discontinuities', () => {
    for (const positions of [[0, 2, -1, 3], [0, 0, 1, 18], [0, 20, 0, 15], [0, 5, 10, 120], [0, 10, 20]]) {
        assert.equal(drift(track(...positions)), null);
    }
    for (const patch of [{ timestamp: 50000 }, { seq: 1 }, { gps: { ...point(15), satellites: 3, fix: true } }]) {
        const samples = track(0, 5, 10, 15);
        Object.assign(samples[3], patch);
        assert.equal(drift(samples), null);
    }
});

test('requires repeated local depth evidence and clears a nearby section on low readings', () => {
    const [a,b,c] = track(0, 3, 6);
    assert.equal(streetSections([a]).length, 0);
    assert.equal(streetSections([a,b]).length, 1);
    for (const patch of [{ road: null }, { road: { name: 'Other road' } }, { measuredCm: 49 },
        { distanceCm: null }, { seq: 0 }, { timestamp: 26000 }]) {
        assert.equal(streetSections([a,{ ...b, ...patch }]).length, 0);
    }
    assert.equal(streetSections([a,b,{ ...c, measuredCm: 35 }]).length, 0);
    assert.equal(streetSections([a,b,{ ...c, distanceCm: null }]).length, 1);
});

test('separates nodes, air tests, stale fixes and expired evidence', () => {
    const samples = track(0, 5, 10, 15);
    samples.splice(1, 0, { ...samples[0], node: 'B' });
    const matched = new Map(samples.map(s => [s, road]));
    const read = (now, water = true, connected = true) => analyzeFlood(samples, matched, now, water, connected);
    assert.equal(waterMode(DEFAULT_SETTINGS), true);
    assert.equal(waterMode({ ...DEFAULT_SETTINGS, medium: 'air' }), false);
    assert.equal(waterMode({ ...DEFAULT_SETTINGS, mount: 'fixed' }), false);
    assert.deepEqual(read(30000).flows.map(f => f.node), ['A']);
    assert.equal(read(30000, false).streets.length, 0);
    assert.equal(read(30000, true, false).flows.length, 0);
    assert.equal(read(56000).flows.length, 0);
    assert.ok(read(56000).streets.length);
    assert.equal(read(RECENT_MS + 31000).streets.length, 0);
    samples.at(-1).waterSample = false;
    assert.equal(read(30000).streets.length, 0);
    assert.equal(read(30000).flows.length, 0);
});

test('avoids uncertain assignments at crossings, waterways, pools and distant roads', () => {
    const match = (extra = [], polygons = []) => nearestStreet(origin, [{ lines: [road, ...extra], polygons }]);
    assert.equal(match().name, road.name);
    assert.match(match([{ ...road, name: 'Cross Street' }]).reason, /Ambiguous/);
    assert.match(match([{ ...road, excluded: true }]).reason, /waterway/);
    const ring = [point(-5), point(5), point(5), point(-5)].map((p,i) =>
        ({ ...p, lat: p.lat + (i < 2 ? -.0001 : .0001) }));
    assert.match(match([], [[ring]]).reason, /water body/);
    assert.match(nearestStreet(point(25), [{ lines: [road], polygons: [] }]).reason, /No road/);
});

test('reads real streets offline from the bundled Metro Manila archive', async () => {
    const bytes = readFileSync(new URL('../public/manila.pmtiles', import.meta.url));
    const archive = new PMTiles({
        getKey: () => 'manila-test',
        getBytes: async (p,n) => ({ data: bytes.buffer.slice(bytes.byteOffset+p, bytes.byteOffset+p+n) }),
    });
    const match = await streetAt(origin, archive);
    const packets = [1, 2].map(seq => {
        const packet = toAirCalibrated(parseNode(JSON.stringify({
            type: 'node', node: 'A1', seq, medium: 'air', distanceCm: 20, rssi: -70, snr: 8, lost: 0,
            gps: { ...origin, chars: 1250, satellites: 7, fix: true },
        }), seq * 10000));
        return { ...packet, waterSample: waterMode(DEFAULT_SETTINGS), measuredCm: floodHeight(packet.distanceCm, DEFAULT_SETTINGS) };
    });
    const mapped = new Map(packets.map(p => [p, match]));
    const result = analyzeFlood(packets, mapped, 20000, true, true);
    assert.equal(result.streets.length, 1);
    assert.equal(result.streets[0].name, 'Deparo Road');
    assert.equal(result.flows.length, 0);
    assert.equal(match.name, 'Deparo Road');
    assert.ok(metresBetween(...match.points) <= 24.1);
    assert.equal((await streetAt({ lat: 14.738965, lng: 121.019207 }, archive)).name, 'Orchids Street');
    assert.match((await streetAt({ lat: 0, lng: 0 }, archive)).reason, /Outside/);
});
