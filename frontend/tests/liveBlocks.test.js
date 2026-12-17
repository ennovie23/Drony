import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PMTiles } from 'pmtiles';
import { fireObservation, projectFire } from '../src/utils/fireMap.js';
import { blockColors, createBlockLookup, exampleBlock } from '../src/utils/cityBlocks.js';
import { blockOverlays, coverageLabel, matchBlocks, recentBlocks, trackBlocks } from '../src/utils/liveBlocks.js';
import { overlays } from '../src/utils/floodScene.js';

const pose = { latitude: exampleBlock.lat, longitude: exampleBlock.lng, altitudeM: 40, flying: true,
    gpsLevel: 5, cameraPitchDeg: -90, cameraYawDeg: 0, cameraRollDeg: 0 };
const box = { verification: { state: 'corroborated', reason: 'match', checks: 2, ageMs: 250, objects: [], screen: null },
    label: 'fire', confidence: .94, bboxX1: 43, bboxX2: 57, bboxY1: 34, bboxY2: 50 };
const point = (x, y) => ({ lng: x / 1e5, lat: y / 1e5 });
const rect = (x1, y1, x2, y2) => [point(x1,y1), point(x1,y2), point(x2,y2), point(x2,y1)];
const site = { name: 'Test', group: [{ id: 'one', center: point(5,5), roofs: [], rings: [rect(0,0,10,10)] }] };
const match = (footprint, target = site) => ({ point: { ...point(4,4), footprint, severity: 'Minor', size: 2 }, site: target });
const left = match(rect(-5,-5,5,15));
const right = match(rect(4,0,10,15));

test('coverage counts repeated ground area once, clips to the block and tracks new areas independently', () => {
    const first = trackBlocks(null, 1000, [left,left]);
    assert.equal(recentBlocks(first, 1000).length, 0);
    assert.equal(trackBlocks(first, 1000, [left]), first);
    const second = trackBlocks(first, 2000, [left, left, right]);
    assert.equal(recentBlocks(second, 2000)[0].percent, 50);
    const third = trackBlocks(second, 3000, [right]);
    assert.equal(recentBlocks(third, 3000)[0].percent, 100);
    assert.equal(recentBlocks(third, 32001)[0].percent, 60);
    assert.equal(recentBlocks(third, 33001).length, 0);
});

test('a courtyard is removed from both the numerator and denominator', () => {
    const target = { ...site, group: [{ ...site.group[0], rings: [...site.group[0].rings, rect(1,1,3,6)] }] };
    const hits = [match(left.point.footprint, target)];
    const frame = trackBlocks(trackBlocks(null, 1000, hits), 2000, hits);
    assert.ok(Math.abs(recentBlocks(frame, 2000)[0].percent - 100 * 40 / 90) < .001);
});

test('block matches without repeated area give no percentage, and delayed evidence cannot confirm itself', () => {
    const first = trackBlocks(null, 1000, [left]);
    const late = trackBlocks(first, 6001, [left]);
    assert.equal(recentBlocks(late, 6001).length, 0);
    const separated = trackBlocks(late, 7000, [match(rect(6,0,10,10))]);
    assert.equal(recentBlocks(separated, 7000)[0].percent, null);
    assert.equal(coverageLabel(null), 'Area unavailable');
    assert.equal(coverageLabel(.09), '<1% est.');
    assert.equal(projectFire(box, { ...pose, cameraPitchDeg: -45 }).footprint, null);
    assert.equal(projectFire({ ...box, bboxX1: 0 }, pose).footprint, null);
    assert.equal(projectFire({ ...box, held: true }, pose), null);
    assert.equal(projectFire({ ...box, label: 'smoke' }, pose), null);
});

test('drone frames identify Kitang and Kanduli plus a second block without roofs on the offline map', async () => {
    const bytes = readFileSync(new URL('../public/manila.pmtiles', import.meta.url));
    const lookup = createBlockLookup(new PMTiles({
        getKey: () => 'live-blocks',
        getBytes: async (p,n) => ({ data: bytes.buffer.slice(bytes.byteOffset+p, bytes.byteOffset+p+n) }),
    }));
    const obs = at => fireObservation({ source: 'dji', running: true, fresh: true, now: at,
        poses: [{ ...pose, at, cameraAt: at }], frame: { source: 'dji', timestamp: new Date(at).toISOString(),
            fireDetected: true, fireConfidence: 94, fireSeverity: 'Severe', boxes: [box, box] } });
    const first = await matchBlocks(obs(1000).points, lookup);
    const second = await matchBlocks(obs(2000).points, lookup);
    const empty = first[0].site.group.find(b => !b.roofs.length);
    const bare = await matchBlocks([{ ...obs(1000).points[0], ...empty.center, footprint: null }], lookup);
    const frame = trackBlocks(trackBlocks(null, 1000, [...first, ...bare]), 2000, [...second, ...bare]);
    const blocks = recentBlocks(frame, 2000);
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].name, /Kitang/);
    assert.match(blocks[0].name, /Kanduli/);
    assert.ok(blocks[0].percent > 0 && blocks[0].percent < 10);
    assert.equal(blocks[1].percent, null);
    const overlay = blockOverlays(blocks, { wind: 6, windDirection: 270 });
    assert.equal(new Set(overlay.zones.map(z => z.id)).size, overlay.zones.length);
    assert.equal(overlay.zones.filter(z => z.color === blockColors.severe).length, 2);
    const layers = { aircraft: false, flow: false, sensors: false, street: false };
    const data = overlays({ ...overlay, sensor: {}, layers });
    assert.equal(data.features.filter(f => f.properties.kind === 'fireBlock' && f.properties.selected).length, 2);
    const unassigned = await matchBlocks([{lat:14.64462022,lng:120.95992595}, point(0,0)], lookup);
    assert.deepEqual(unassigned.map(r => r.label), ['No closed block','Outside offline map']);
    assert.equal(recentBlocks(trackBlocks(trackBlocks(null, 1000, unassigned), 2000, unassigned), 2000).length, 0);
});
