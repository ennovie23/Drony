import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PMTiles } from 'pmtiles';
import { duration, interval, locateReplay, positionAt, preview, replayFrame, route } from '../src/utils/floodReplay.js';
import { heading, overlays, sceneStyle, waterVolume } from '../src/utils/floodScene.js';
import { metresBetween } from '../src/utils/floodSensor.js';

const bytes = readFileSync(new URL('../public/manila.pmtiles', import.meta.url));
const archive = new PMTiles({
    getKey: () => 'replay-test',
    getBytes: async (p, n) => ({ data: bytes.buffer.slice(bytes.byteOffset + p, bytes.byteOffset + p + n) }),
});
const locations = await locateReplay(archive);
const at = (seconds, peak = 5) => replayFrame(locations, seconds, peak);

test('the replay uses the downloaded roads, gathers GPS fixes and turns north', () => {
    const start = at(0);
    assert.equal(start.readings.length, 1);
    assert.equal(start.analysis.flows.length, 0);
    assert.equal(start.analysis.streets.length, 0);
    assert.equal(at(2 * interval).analysis.flows.length, 0);
    const early = at(3 * interval);
    assert.equal(early.analysis.streets[0].name, 'Sampaguita Street');
    assert.ok(Math.abs(heading(early.analysis.flows[0]) - 270) < 5);
    const end = at(duration);
    assert.ok(heading(end.analysis.flows[0]) < 30);
    assert.deepEqual([...new Set(end.analysis.streets.map(s => s.name))], [
        'Sapphire Street', 'Ruby Street', 'Sampaguita Street',
    ]);
    assert.ok(end.readings.every(r => r.node === 'SIM'));
    assert.ok(metresBetween(positionAt(duration), route.at(-1)) < .01);
    assert.ok(metresBetween(positionAt(0), positionAt(1)) < 2);
});

test('seeking backward and changing peak depth discard old reports without changing drift', () => {
    const wet = at(preview);
    const low = at(preview, 1);
    assert.ok(wet.analysis.streets.length);
    assert.equal(low.analysis.streets.length, 0);
    assert.deepEqual(wet.analysis.flows, low.analysis.flows);
    assert.equal(at(0).analysis.streets.length, 0);
    assert.equal(at(0).readings.length, 1);
    assert.ok(at(preview, 8).analysis.streets[0].height > wet.analysis.streets[0].height);
});

test('3D water respects the sampled length, assumed width and calibrated height', () => {
    const section = at(preview).analysis.streets[0];
    const volume = waterVolume(section);
    const ring = volume.geometry.coordinates[0].map(([lng, lat]) => ({ lat, lng }));
    assert.deepEqual(ring[0], ring.at(-1));
    assert.ok(Math.abs(metresBetween(ring[0], ring[1]) - 7) < .01);
    assert.ok(metresBetween(ring[1], ring[2]) <= 24.1);
    assert.equal(volume.properties.metres, section.height / 100);
    assert.match(volume.properties.label, /ft/);
    assert.equal(waterVolume({ points: [route[0],route[0]] }), null);
});

test('only visible observations are added to the offline 3D scene', () => {
    const sensor = at(preview);
    const layers = { aircraft: false, street: false, flow: false, sensors: false };
    const scene = overlays({ sensor, layers });
    assert.equal(scene.features.length, 0);
    const all = overlays({ sensor, layers: { aircraft: false }, route }).features;
    assert.equal(all.filter(f => f.properties.kind === 'flood').length, sensor.analysis.streets.length);
    assert.equal(all.filter(f => f.properties.kind === 'flow').length, 1);
    assert.ok(sceneStyle().sources.city.tiles[0].startsWith('manila://'));
});
