import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PMTiles } from 'pmtiles';
import { selectZone, zoneFrame, defaultHouse } from '../src/utils/testZone.js';
import { fireObservation, offsetMetres } from '../src/utils/fireMap.js';
import { matchFrame, recentHits, trackFrame } from '../src/utils/fireTracker.js';
import { assessRoofs, spreadOrder, weatherOutlook } from '../src/utils/fireExposure.js';
import { selectBlock, exampleBlock, blockFrame, blockColors } from '../src/utils/cityBlocks.js';
import { inside } from '../src/utils/streetMap.js';
import { overlays } from '../src/utils/floodScene.js';
import { trackAt, locateReplay, replayFrame, positionAt } from '../src/utils/floodReplay.js';

const bytes = readFileSync(new URL('../public/manila.pmtiles', import.meta.url));
const archive = new PMTiles({
    getKey: () => 'test-zone',
    getBytes: async (p, n) => ({ data: bytes.buffer.slice(bytes.byteOffset + p, bytes.byteOffset + p + n) }),
});
const zone = await selectZone(defaultHouse, null, archive);
const fire = { severity: 'Severe', size: 9 };
const road = { lat: 14.738899, lng: 121.019207 };

test('a road click cannot ignite a house, while a roof hit selects its actual building', async () => {
    await assert.rejects(selectZone(road, null, archive), /roof/);
    await assert.rejects(selectZone({ lat: 14.738588, lng: 121.018964 }, null, archive), /roof/);
    assert.ok(inside(defaultHouse, zone[0].rings[0]));
    const changed = await selectZone(defaultHouse, zone[3].osm, archive);
    assert.equal(changed[0].id, zone[3].id);
});

test('coverage follows roof count and replay stage for a house, block or larger zone', () => {
    const half = zoneFrame(zone, 'block', 50, fire, 1);
    assert.ok(half.roofs.length > 4 && half.roofs.length < zone.length);
    assert.equal(half.fires.length, Math.round(half.roofs.length / 2));
    assert.equal(zoneFrame(zone, 'house', 50, fire, 1).fires.length, 1);
    assert.equal(zoneFrame(zone, 'zone', 100, fire, 1).fires.length, zone.length);
    assert.equal(zoneFrame(zone, 'block', 50, null, 1).fires.length, 0);
    assert.equal(zoneFrame(zone, 'block', 0, fire, 1).fires.length, 0);
    assert.ok(zoneFrame(zone, 'block', 50, fire, .2).fires.length < half.fires.length);
});

test('3D flames start above their roofs and stay within the mapped footprint', () => {
    const { roofs, fires } = zoneFrame(zone, 'zone', 100, fire, 1);
    const scene = overlays({ sensor: { roofs }, fires, layers: { street: false, sensors: false, flow: false, aircraft: false } });
    const flames = scene.features.filter(f => f.properties.kind === 'flame');
    assert.equal(new Set(flames.map(f => f.properties.roofId)).size, roofs.length);
    for (const item of flames) {
        const roof = roofs.find(r => r.id === item.properties.roofId);
        assert.ok(item.properties.bottom >= roof.height);
        for (const [lng, lat] of item.geometry.coordinates[0]) {
            assert.ok(inside({lat,lng}, roof.rings[0]));
        }
    }
});

test('the clicked road creates a new float route with genuine local street matches', async () => {
    const track = await trackAt(road, archive);
    assert.equal(track.name, 'Orchids Street');
    const samples = await locateReplay(archive, track);
    const frame = replayFrame(samples, track.duration, 5);
    assert.ok(frame.analysis.streets.length > 0);
    assert.equal(frame.analysis.streets[0].name, track.name);
    assert.ok(frame.analysis.flows.length);
    assert.deepEqual(positionAt(0, track), track.points[0]);
    assert.equal(frame.readings.at(-1).timestamp, track.duration * 1000);
    await assert.rejects(trackAt({ lat: 0, lng: 0 }, archive), /downloaded/);
});

test('two airborne frames match one Manila building, never the adjacent road or duplicate boxes', async () => {
    const pose = { latitude: defaultHouse.lat, longitude: defaultHouse.lng, altitudeM: 40,
        flying: true, gpsLevel: 5, cameraPitchDeg: -90, cameraYawDeg: 0, cameraRollDeg: 0 };
    const box = { verification: { state: 'corroborated', reason: 'match', checks: 2, ageMs: 250, objects: [], screen: null },
        label: 'fire', confidence: .95, bboxX1: 45, bboxX2: 55, bboxY1: 35, bboxY2: 50 };
    const observation = at => fireObservation({
        source: 'dji', running: true, fresh: true, now: at, poses: [{ ...pose, at, cameraAt: at }],
        frame: { source: 'dji', timestamp: new Date(at).toISOString(), fireDetected: true, fireConfidence: 95,
            fireSeverity: 'Moderate', boxes: [box, box] },
    });
    const results = await matchFrame([...observation(1000).points, road], archive);
    assert.deepEqual(results.map(r => r.roofId), [zone[0].id, zone[0].id, undefined]);
    const first = trackFrame(null, 1000, results);
    assert.equal(recentHits(first, 1000).size, 0);
    assert.equal(trackFrame(first, 1000, results), first);
    const second = trackFrame(first, 2000, await matchFrame(observation(2000).points, archive));
    const hits = recentHits(second, 2000);
    assert.equal(hits.size, 1);
    const summary = assessRoofs(zone, hits);
    assert.equal(summary.fires.length, 1);
    assert.equal(summary.fires[0].id, zone[0].id);
    assert.equal(summary.percent, Math.round(100 / zone.length));
    assert.equal(recentHits(second, 32001).size, 0);
    assert.equal(recentHits(trackFrame(first, 7000, results), 7000).size, 0);
});

test('weather changes downwind exposure and simulated spread without adding live matches', () => {
    const roofs = [0, 12, -12, 28, 55].map((x,id) => ({ id, rings: zone[id].rings, anchor: { ...offsetMetres(defaultHouse,x,0), radius: 3 }, height: 4 }));
    const hits = new Map([[0,fire]]);
    const east = { wind: 5, windDirection: 270 }, west = { wind: 5, windDirection: 90 };
    const result = assessRoofs(roofs, hits, east);
    assert.deepEqual(result.counts, { fire: 1, downwind: 2, near: 1, other: 1 });
    assert.equal(result.percent, 20);
    assert.equal(assessRoofs(roofs, hits, west).roofs[2].level, 'downwind');
    assert.equal(assessRoofs(roofs, hits, west).percent, 20);
    assert.equal(assessRoofs(roofs, hits).counts.downwind, 0);
    assert.equal(assessRoofs(roofs, hits, { wind: 0, windDirection: 90 }).counts.downwind, 0);
    assert.equal(spreadOrder(roofs, east)[1], roofs[1]);
    assert.equal(spreadOrder(roofs, west)[1], roofs[2]);
    const reversed = assessRoofs(roofs, new Map([[2,fire]]), west);
    assert.equal(reversed.roofs[2].level, 'fire');
    assert.equal(reversed.fires[0].name, 'B03');
    const scene = overlays({ sensor: {}, ...reversed, layers: { street: false, sensors: false, flow: false, aircraft: false } });
    const surface = scene.features.find(f => f.properties.kind === 'zoneRoof' && f.properties.roofId === 2);
    assert.equal(surface.properties.color, reversed.roofs[2].color);
});

test('no stale wind, expired data or missing current readings enter the outlook', () => {
    const weather = { current: { wind: 1 }, fetchedAt: new Date(0).toISOString(), time: '2026-12-14T14:15',
        hours: [{ time: '2026-12-14T14:00' }, { time: '2026-12-14T15:00' }] };
    assert.equal(weatherOutlook(weather, 30000).next, weather.hours[1]);
    assert.equal(weatherOutlook(weather, 16 * 60000), null);
    assert.equal(weatherOutlook({ ...weather, stale: true }, 30000), null);
    assert.equal(weatherOutlook(null, 0), null);
});

const block = await selectBlock(exampleBlock, null, archive);
const severe = { title: 'Severe', fire: 95 };
const east = { wind: 5, windDirection: 270 };

test('Kitang and Kanduli enclose the example block, including land with no building data', async () => {
    assert.match(block.name, /Kitang/);
    assert.match(block.name, /Kanduli/);
    assert.ok(inside(exampleBlock, block.group[0].rings[0]));
    assert.ok(block.group[0].area > 1500);
    const empty = block.group.find(b => !b.roofs.length);
    const site = await selectBlock(empty.center, null, archive);
    assert.equal(site.group[0].roofs.length, 0);
    const frame = blockFrame(site, severe, 50, east);
    assert.equal(frame.zones[0].color, blockColors.severe);
    assert.equal(frame.fires.length, 1);
    await assert.rejects(selectBlock({lat:14.64462022, lng:120.95992595}, null, archive), /closed street block/);
});

test('the entire block gets one severity color regardless of coverage, including the 3D ground polygon', () => {
    const half = blockFrame(block, severe, 50, east);
    const full = blockFrame(block, severe, 100, east);
    assert.equal(half.percent, 50);
    assert.deepEqual(half.zones[0].rings, full.zones[0].rings);
    assert.equal(half.zones[0].color, blockColors.severe);
    assert.ok(half.zones.slice(1).every(z => ['nearby', 'downwind'].includes(z.level)));
    assert.ok(half.zones.length > 1);
    const scene = fire => overlays({ sensor: half, fires: half.fires,
        layers: { fire, street: false, sensors: false, flow: false, aircraft: false } }).features;
    const selected = scene(true).find(f => f.properties.kind === 'fireBlock' && f.properties.selected);
    assert.equal(selected.properties.color, blockColors.severe);
    assert.deepEqual(selected.geometry.coordinates[0], block.group[0].rings[0].map(p => [p.lng, p.lat]));
    assert.equal(scene(false).length, 0);
});

test('smoke and clear stages leave neighboring blocks unmarked', () => {
    const smoke = blockFrame(block, { title: 'Smoke only', smoke: 82 }, 0, east);
    assert.equal(smoke.zones.length, 1);
    assert.equal(smoke.zones[0].color, blockColors.smoke);
    assert.equal(smoke.fires.length, 0);
    const clear = blockFrame(block, { title: 'No detection' }, 0, east);
    assert.equal(clear.zones[0].color, blockColors.clear);
    assert.equal(clear.fires.length, 0);
});
