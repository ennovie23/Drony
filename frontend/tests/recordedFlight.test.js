import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readRecording, replayStep, replayBlocks } from '../src/utils/recordedFlight.js';
import { fireObservation } from '../src/utils/fireMap.js';

const verification = { state: 'corroborated', reason: 'match', checks: 2, ageMs: 250, objects: [], screen: null };
const box = { verification, label: 'fire', bboxX1: 40, bboxX2: 60, bboxY1: 28, bboxY2: 50, confidence: .92 };
const frame = { at: 1000, ready: 1200, fireDetected: true, fireConfidence: 92, boxes: [box] };
const log = { frames: [frame], width: 1920, height: 1080, poses: [] };
const fix = { latitude: 14.74, longitude: 121.02, altitudeM: 40, flying: true, gpsLevel: 5,
    cameraPitchDeg: -75, cameraYawDeg: 0, cameraRollDeg: 0, at: 1000, cameraAt: 1000 };

test('video pairing rejects a different movie and unordered frames', async () => {
    const video = new Blob(['movie']);
    const meta = { ...log, format: 'drony-replay-1', bytes: 5,
        signature: createHash('sha256').update('moviemovie').digest('hex') };
    const file = new Blob([JSON.stringify(meta)]);
    assert.deepEqual(await readRecording(video, file), meta);
    await assert.rejects(readRecording(new Blob(['other']), file), /does not match/);
    await assert.rejects(readRecording(video, new Blob([JSON.stringify({ ...meta, frames: [frame,frame] })])), /Invalid/);
});

test('no advance results, stale results, missing poses or replay data in live map', () => {
    assert.equal(replayStep(log, 1199, true, 81).points.length, 0);
    assert.equal(replayStep(log, 4001, true, 81).points.length, 0);
    assert.equal(replayStep(log, 1200, false, 81).points.length, 0);
    assert.equal(replayStep(log, 1200, true, 81).points.length, 1);
    assert.equal(fireObservation({source:'file', running:true, fresh:true, now:1200, frame}).points.length, 0);
});

test('recorded camera synchronization and visual checks use the live thresholds', () => {
    const points = (pose, patch={}) => replayStep({ ...log, poses: [pose], frames: [
        { ...frame, boxes: [{ ...box, ...patch }] },
    ] }, 1300, false, 81).points.length;
    assert.equal(points(fix), 1);
    assert.equal(points({ ...fix, cameraAt: 2200 }), 0);
    assert.equal(points(fix, { confidence: .69 }), 0);
    assert.equal(points(fix, { verification: { ...verification, checks: 1 } }), 0);
    assert.equal(points(fix, { verification: { ...verification, screen: 'tv' } }), 0);
    assert.equal(points(fix, { verification: { ...verification, ageMs: 3300 } }), 0);
});

test('duplicate playback ticks cannot confirm a block and revoked evidence clears it', async () => {
    const step = replayStep(log, 1200, true, 81);
    const center = step.points[0];
    const ring = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) =>
        ({ lat: center.lat+x*.001, lng: center.lng+y*.001 }));
    const lookup = async () => ({ name: 'Test', group: [{ id: 1, center, rings: [ring], roofs: [] }] });
    const first = await replayBlocks(step, null, lookup);
    const same = await replayBlocks(step, first, lookup);
    assert.equal(same.blocks.length, 0);
    const next = await replayBlocks({ ...step, at: 1500 }, same, lookup);
    assert.equal(next.blocks.length, 1);
    assert.ok(next.blocks[0].percent > 0);
    assert.equal(await replayBlocks({points:[]}, next, lookup), null);
});
