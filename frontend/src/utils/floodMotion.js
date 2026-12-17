import { metresBetween, NODE_STALE_MS } from './floodSensor.js';
import { flowLabel } from './observations.js';
import { FLOOD_LEVELS } from '../components/ui/tones.js';

export const RECENT_MS = 5 * 60_000;
export const FLOOD_CM = FLOOD_LEVELS[0].value;
export const waterMode = settings => settings.mount === 'float' && settings.medium === 'water';

export function usableFix(r) {
    return r.gps?.fix && r.gps.satellites >= 4 && Number.isFinite(r.gps.lat) && Number.isFinite(r.gps.lng);
}

function continuous(a, b) {
    const seconds = (b.timestamp - a.timestamp) / 1000;
    return seconds > 0 && seconds <= NODE_STALE_MS / 1000 &&
        (b.seq == null || a.seq == null || b.seq > a.seq) && metresBetween(a.gps, b.gps) <= 5 * seconds;
}

// Use the last continuous minute. Reject jitter, reversals and single GPS jumps.
export function drift(samples) {
    const end = samples.at(-1);
    if (!end || !usableFix(end)) return null;
    const fixes = [end];
    for (let i = samples.length - 2; i >= 0; i--) {
        const r = samples[i];
        if (end.timestamp - r.timestamp > 60_000 || !usableFix(r) || !continuous(r, fixes[0])) break;
        fixes.unshift(r);
    }
    const seconds = (end.timestamp - fixes[0].timestamp) / 1000;
    if (fixes.length < 4 || seconds < 20) return null;
    const points = fixes.map(r => r.gps);
    const net = metresBetween(points[0], end.gps);
    const steps = points.slice(1).map((p, i) => metresBetween(points[i], p));
    const travelled = steps.reduce((sum, step) => sum + step, 0);
    if (net < 12 || net < .7 * travelled || Math.max(...steps) > net * .65) return null;
    const recent = points[Math.floor(points.length / 2)];
    if (metresBetween(recent, end.gps) < .2 * net || metresBetween(points[0], recent) > net) return null;
    return { points, direction: flowLabel(points), speed: net / seconds, seconds, net };
}

// The reading and its road match have the same timestamp. Require consecutive
// wet readings at the same road before marking only the sampled section.
export function streetSections(samples) {
    const sections = [];
    let previous;
    for (const sample of samples) {
        const { road, gps, timestamp, node } = sample;
        if (!road?.name || !usableFix(sample) || !(sample.distanceCm > 0) || !Number.isFinite(sample.measuredCm)) {
            previous = null;
            continue;
        }
        const height = sample.measuredCm;
        if (height < FLOOD_CM) {
            for (let i = sections.length - 1; i >= 0; i--) {
                if (sections[i].name === road.name && metresBetween(gps, sections[i].gps) < 12) sections.splice(i, 1);
            }
            previous = null;
            continue;
        }
        if (previous && previous.road.name === road.name && continuous(previous, sample)
            && metresBetween(previous.gps, gps) <= 30) {
            if (timestamp - previous.timestamp < 3000) continue;
            const nearby = sections.findIndex(s => s.name === road.name && metresBetween(gps, s.gps) < 10);
            if (nearby >= 0) sections.splice(nearby, 1);
            sections.push({ ...road, node, timestamp, gps, height });
        }
        previous = sample;
    }
    return sections;
}

// Group before evaluating sequence numbers so interleaved radios stay independent.
export function analyzeFlood(readings, matched, now, enabled, connected) {
    const flows = [];
    const streets = [];
    const latest = new Map();
    if (!enabled || !readings.length) return { flows, streets, latest };
    const groups = new Map();
    for (const r of readings) {
        if (!r.node || now - r.timestamp > RECENT_MS) continue;
        if (!groups.has(r.node) || !r.waterSample) groups.set(r.node, []);
        if (r.waterSample) groups.get(r.node).push(r);
    }
    for (const [node, samples] of groups) {
        if (!samples.length) continue;
        const last = samples.at(-1);
        const located = samples.map(sample => ({ ...sample, road: matched.get(sample) }));
        streets.push(...streetSections(located));
        if (!connected || now - last.timestamp >= NODE_STALE_MS) continue;
        latest.set(node, matched.get(last) ?? { reason: usableFix(last) ? 'Finding street…' : 'Waiting for reliable GPS' });
        const movement = drift(samples);
        if (movement) flows.push({ ...movement, node });
    }
    return { flows, streets: streets.sort((a, b) => b.timestamp - a.timestamp), latest };
}
