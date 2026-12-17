import { waterMode } from './floodMotion.js';

export const sensorId = item => item.node ?? 'USB sensor';

// Keep the admission decision synchronous with serial callbacks. Nothing
// received on the aircraft can be replayed when the operator confirms a drop.
export function acceptsSample(item, settings, drops, previous) {
    if (!waterMode(settings)) return true;
    const start = drops.get(sensorId(item));
    return start != null && item.timestamp > start.at &&
        (item.seq == null || item.seq > Math.max(start.seq ?? 0, previous?.seq ?? 0));
}

export function sequenceRestarted(previous, item) {
    return previous?.seq != null && item.seq != null && item.seq < previous.seq;
}

export function missionPanels(mode, fire, flood) {
    return {
        fire: mode === 'auto' ? fire : mode === 'fire' || mode === 'both',
        flood: mode === 'auto' ? flood : mode === 'flood' || mode === 'both',
    };
}
