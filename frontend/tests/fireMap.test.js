import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraDefaults, fireObservation, projectFire } from '../src/utils/fireMap.js';
import { metresBetween } from '../src/utils/floodSensor.js';
import { overlays } from '../src/utils/floodScene.js';

const base = { lat: 14.74, lng: 121.02 };
const pose = {
    latitude: base.lat, longitude: base.lng, altitudeM: 40, flying: true, gpsLevel: 5,
    cameraPitchDeg: -45, cameraYawDeg: 0, cameraRollDeg: 0, at: 10000, cameraAt: 10000,
};
const verification = { state: 'corroborated', reason: 'match', checks: 2, ageMs: 250, objects: [], screen: null };
const box = { verification, label: 'fire', bboxX1: 40, bboxX2: 60, bboxY1: 28, bboxY2: 50, confidence: .92 };
const frame = {
    source: 'dji',
    timestamp: new Date(10000).toISOString(), fireDetected: true, fireConfidence: 92,
    fireSeverity: 'Moderate', fireTrend: 'Growing', boxes: [box], threatScore: 65,
};
const observe = (options = {}) => fireObservation({
    source: 'dji', fresh: true, running: true, now: 10400, poses: [pose], frame, ...options,
});

test('no map points without current, repeated visual evidence for this box', () => {
    for (const patch of [{ verification: undefined }, { confidence: .69 }, { held: true },
        ...[{ state: 'suspected' }, { state: 'unverified' }, { reason: 'noMask' }, { checks: 1 },
            { ageMs: 3300 }, { ageMs: null }, { screen: 'cell phone' }, { objects: null }]
            .map(v => ({ verification: { ...verification, ...v } }))]) {
        const result = observe({ frame: { ...frame, boxes: [{ ...box, ...patch }] } });
        assert.equal(result.points.length, 0);
        assert.match(result.status, /withheld/);
        assert.ok(result.result.fire);
    }
    assert.equal(observe({ frame: { ...frame, source: undefined } }).points.length, 0);
});

test('screen detections never borrow permission or pass severity to a valid neighbor', () => {
    const screen = { ...box, primary: true, verification: { ...verification, state: 'screen',
        reason: 'screen', screen: 'cell phone' } };
    const second = { ...box, primary: false, bboxX1: 70, bboxX2: 75 };
    const report = observe({ frame: { ...frame, boxes: [screen, second] } });
    assert.equal(report.points.length, 1);
    assert.equal(report.points[0].severity, 'Unrated');
    assert.equal(report.result.verification.verified, false);
    assert.match(report.status, /1 withheld/);
});

test('a downward camera projects under the drone and a tilted camera projects ahead', () => {
    const down = projectFire(box, { ...pose, cameraPitchDeg: -90 });
    assert.ok(metresBetween(base, down) < .01);
    const ahead = projectFire(box, pose);
    assert.ok(Math.abs(metresBetween(base, ahead) - 40) < .01);
    assert.ok(ahead.lat > base.lat);
    const east = projectFire(box, { ...pose, cameraYawDeg: 90 });
    assert.ok(east.lng > base.lng);
    assert.equal(east.lat, base.lat);
    const roof = projectFire(box, pose, { ...cameraDefaults, groundOffset: 12 });
    assert.ok(Math.abs(metresBetween(base, roof) - 28) < .01);
});

test('associates the closest valid telemetry time and keeps individual confidences', () => {
    const second = { ...box, bboxX1: 65, bboxX2: 72, confidence: .74 };
    const report = observe({ frame: { ...frame, boxes: [second,box] },
        poses: [{ ...pose, at: 10600, cameraYawDeg: 90 }, pose] });
    assert.equal(report.points.length, 2);
    assert.equal(report.points[0].lng, base.lng);
    assert.equal(report.points[0].severity, 'Moderate');
    assert.equal(report.points[1].severity, 'Unrated');
    assert.equal(report.points[1].confidence, 74);
    assert.equal(report.result.fire.trend, 'Growing');
});

test('missing telemetry suppresses location while retaining the detection status', () => {
    for (const patch of [{ cameraYawDeg: null }, { cameraPitchDeg: 0 }, { gpsLevel: 1 },
        { cameraAt: 5000 }, { at: 5000 }, { flying: false }, { altitudeM: null }, { longitude: null }]) {
        const report = observe({ poses: [{ ...pose, ...patch }] });
        assert.equal(report.points.length, 0);
        assert.equal(report.result.primaryHazard, 'fire');
    }
});

test('paused, delayed, simulated and non-drone feeds never produce live fire locations', () => {
    for (const options of [{ source: 'file' }, { source: 'webcam' }, { fresh: false },
        { now: 15000 }, { running: false }, { frame: { ...frame, stale: true } },
        { frame: { ...frame, source: 'file' } }]) {
        assert.equal(observe(options).points.length, 0);
    }
});

test('smoke, retained boxes, cropped flames and malformed detections are never projected', () => {
    for (const patch of [{ held: true }, { label: 'smoke' }, { bboxY2: 100 }, { bboxX1: 70 }, { bboxY1: null }]) {
        assert.equal(observe({ frame: { ...frame, boxes: [{ ...box, ...patch }] } }).points.length, 0);
    }
    const smoke = observe({ frame: { ...frame, fireDetected: false, smokeDetected: true } });
    assert.equal(smoke.result.primaryHazard, 'smoke');
    assert.equal(smoke.points.length, 0);
    assert.equal(observe({ frame: { ...frame, fireDetected: false } }).points.length, 0);
});

test('video delay aligns both sample clocks and never uses null camera time', () => {
    const delayed = { ...pose, at: 8500, cameraAt: 8400, cameraYawDeg: 90 };
    const stale = { ...pose, at: 8500, cameraAt: null };
    const camera = { ...cameraDefaults, delayMs: 1500 };
    assert.equal(observe({ poses: [delayed] }).points.length, 0);
    assert.equal(observe({ poses: [stale], camera }).points.length, 0);
    const [p] = observe({ poses: [pose, stale, delayed], camera }).points;
    assert.equal(p.poseSkewMs, 100);
    assert.deepEqual(p.origin, base);
    assert.ok(Math.abs(p.rangeM - 40) < .01);
    assert.ok(Math.abs(p.bearingDeg - 90) < .01);
    assert.ok(p.spanM > 0);
    assert.equal(observe({ poses: [delayed], camera, now: 11600 }).points.length, 0);
    assert.equal(projectFire(box, { ...pose, cameraYawDeg: null }), null);
    assert.equal(projectFire(box, { ...pose, cameraPitchDeg: -90 }).bearingDeg, null);
    assert.equal(projectFire({ ...box, bboxX1: 0 }, pose).spanM, null);
});

test('same confidence does not transfer severity to another track', () => {
    const report = observe({ frame: { ...frame, boxes: [{ ...box, primary: false }, { ...box, primary: true }] } });
    assert.deepEqual(report.points.map(p => p.severity), ['Unrated', 'Moderate']);
});

test('fire layer adds a 3D symbol only for current projected detections', () => {
    const data = { sensor: { analysis: { flows: [], streets: [] }, readings: [] },
        flightPath: [], layers: {}, fires: observe().points };
    const scene = overlays({ ...data, sightlines: data.fires });
    const ray = scene.features.find(f => f.properties.kind === 'sightline');
    assert.deepEqual(ray.geometry.coordinates[0], [base.lng, base.lat]);
    assert.equal(overlays({ ...data, sightlines: data.fires, layers: { fire: false } }).features.length, 0);
    assert.ok(scene.features.some(f => f.properties.kind === 'flame' && f.properties.top > 0));
    assert.equal(scene.features.filter(f => f.properties.kind === 'firePin').length, 1);
    assert.equal(overlays({ ...data, layers: { fire: false } }).features.length, 0);
    assert.equal(overlays({ ...data, fires: [] }).features.length, 0);
});
