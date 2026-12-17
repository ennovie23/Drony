import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptsSample, sensorId, sequenceRestarted, missionPanels } from '../src/utils/deployment.js';
import { DEFAULT_SETTINGS } from '../src/utils/floodSensor.js';

const packet = { node: 'A', timestamp: 1100, seq: 9, distanceCm: 50 };
const water = { ...DEFAULT_SETTINGS, mount: 'float', medium: 'water' };

test('water readings start with a new packet after confirmation, independently for each float', () => {
    const drops = new Map();
    const allowed = p => acceptsSample(p, water, drops);
    assert.equal(allowed(packet), false);
    drops.set('A', { at: 1000, seq: 8 });
    assert.equal(allowed({ ...packet, timestamp: 999 }), false);
    assert.equal(allowed({ ...packet, timestamp: 1000 }), false);
    assert.equal(allowed({ ...packet, seq: 8 }), false);
    assert.equal(allowed({ ...packet, node: 'B' }), false);
    assert.equal(allowed(packet), true);
    assert.equal(acceptsSample({ ...packet, timestamp: 1200 }, water, drops, packet), false);
    assert.equal(sequenceRestarted(packet, { ...packet, seq: 1 }), true);
    assert.equal(sequenceRestarted(packet, packet), false);
    drops.delete('A');
    assert.equal(allowed({ ...packet, seq: 10 }), false);
});

test('plain serial has a separate drop gate and bench and fixed installations bypass it', () => {
    const usb = { source: 'serial', timestamp: 1100, distanceCm: 24 };
    const drops = new Map();
    assert.equal(acceptsSample(usb, water, drops), false);
    assert.equal(acceptsSample(usb, { ...water, medium: 'air' }, drops), true);
    assert.equal(acceptsSample(packet, { ...water, mount: 'fixed' }, drops), true);
    drops.set(sensorId(usb), { at: 1000 });
    assert.equal(acceptsSample(usb, water, drops), true);
    assert.equal(acceptsSample({ ...packet, node: 'USB' }, water, drops), false);
});

test('automatic mission layout follows independent inputs and operator overrides persist across activity', () => {
    for (const fire of [false, true]) for (const flood of [false, true]) {
        assert.deepEqual(missionPanels('auto', fire, flood), { fire, flood });
        assert.deepEqual(missionPanels('general', fire, flood), { fire: false, flood: false });
        assert.deepEqual(missionPanels('both', fire, flood), { fire: true, flood: true });
        assert.deepEqual(missionPanels('fire', fire, flood), { fire: true, flood: false });
        assert.deepEqual(missionPanels('flood', fire, flood), { fire: false, flood: true });
    }
});
