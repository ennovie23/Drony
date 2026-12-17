import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowLabel } from '../src/utils/observations.js';
import { centimetres, feet, formatFeet } from '../src/utils/feet.js';
import { floodHeight, multiplierFromDepth, DEFAULT_SETTINGS } from '../src/utils/floodSensor.js';

test('flow direction follows the order of marked points', () => {
    const start = { lat: 14, lng: 121 };
    const east = { lat: 14, lng: 121.01 };
    assert.equal(flowLabel([start, east]), 'E · 90°');
    assert.equal(flowLabel([east, start]), 'W · 270°');
    assert.equal(flowLabel([east, { ...east, lat: 13 }]), 'S · 180°');
});

test('pool calibration accepts feet while echo distances stay in sensor units', () => {
    const probeDepthCm = centimetres(0.25);
    const waterMultiplier = multiplierFromDepth(centimetres(5), probeDepthCm, 34.3);
    const height = floodHeight(34.3, { ...DEFAULT_SETTINGS, waterMultiplier, probeDepthCm });
    assert.equal(formatFeet(height), '5.00 ft');
    assert.equal(feet(null), null);
    assert.equal(formatFeet(0), '0.00 ft');
});
