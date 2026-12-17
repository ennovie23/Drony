import { centimetres } from './feet.js';
import { DEFAULT_SETTINGS, floodHeight, metresBetween } from './floodSensor.js';
import { analyzeFlood } from './floodMotion.js';
import { inCoverage, manila, nearbyTiles, nearestSegment, streetAt } from './streetMap.js';

// Follow road centrelines from the local extract. Names and flood sections are
// deliberately absent. The same spatial lookup and evidence checks run as in the field.
export const route = [
    [121.019720, 14.738631], [121.018964, 14.738588], [121.017585, 14.738490],
    [121.017365, 14.738487], [121.017239, 14.738508], [121.017103, 14.738544],
    [121.016955, 14.738606], [121.016869, 14.738692], [121.017345, 14.739825],
].map(([lng, lat]) => ({ lng, lat }));

export const interval = 8;

function measure(points) {
    const distances = [0];
    for (let i = 1; i < points.length; i++) {
        distances.push(distances.at(-1) + metresBetween(points[i-1], points[i]));
    }
    return distances;
}

function along(points, distances, metres) {
    if (metres <= 0) return points[0];
    const i = distances.findIndex(d => d >= metres);
    if (i < 1) return points.at(-1);
    const t = (metres - distances[i-1]) / (distances[i] - distances[i-1]);
    const a = points[i-1], b = points[i];
    return { lat: a.lat + t * (b.lat - a.lat), lng: a.lng + t * (b.lng - a.lng) };
}

function makeTrack(points, name) {
    const distances = measure(points);
    const total = distances.at(-1);
    const count = Math.max(5, Math.round(total / 12));
    return { points, distances, name, duration: interval * count };
}

export const original = makeTrack(route);
export const duration = original.duration;
export const preview = Math.floor(duration / interval * .9) * interval;

export function positionAt(seconds, track = original) {
    const { points, distances, duration } = track;
    return along(points, distances, distances.at(-1) * seconds / duration);
}

// A test click chooses a nearby road geometry only. The normal matcher still
// decides whether each new sample qualifies for a street report.
export async function trackAt(point, archive = manila) {
    if (!inCoverage(point)) throw new Error('Choose a street inside the downloaded map.');
    const tiles = await nearbyTiles(point, .0003, archive);
    let best;
    for (const { lines } of tiles) {
        for (const { excluded, name, points } of lines) {
            if (excluded || !name) continue;
            const distances = measure(points);
            const length = distances.at(-1);
            if (length < 24) continue;
            for (let i = 1; i < points.length; i++) {
                const a = points[i-1], b = points[i];
                const hit = nearestSegment(point, a, b, 25, true);
                if (!hit || (best && best.distance <= hit.distance)) continue;
                const middle = distances[i-1] + hit.t * (distances[i] - distances[i-1]);
                const start = Math.max(0, middle - 135);
                const end = Math.min(length, middle + 135);
                const path = [along(points, distances, start),
                    ...points.filter((_, j) => distances[j] > start && distances[j] < end),
                    along(points, distances, end)];
                best = { distance: hit.distance, track: makeTrack(path, name) };
            }
        }
    }
    if (!best) throw new Error('Tap closer to a named street to start a route.');
    return best.track;
}

export async function locateReplay(archive, track = original) {
    return Promise.all(Array.from({ length: track.duration / interval + 1 }, async (_, i) => {
        const gps = { ...positionAt(i * interval, track), fix: true, satellites: 9 };
        return { gps, road: await streetAt(gps, archive) };
    }));
}

export function replayFrame(locations, seconds, peakFeet) {
    const matched = new Map();
    const readings = locations.slice(0, 1 + Math.floor(seconds / interval)).map(({ gps, road }, i) => {
        // An initial shallow approach, rising water, then a gradual fall.
        const depth = peakFeet * (.24 + .76 * Math.sin(Math.PI * .9 * i / (locations.length - 1)));
        const distanceCm = centimetres(depth) / DEFAULT_SETTINGS.waterMultiplier;
        const sample = {
            node: 'SIM', seq: i + 1, timestamp: i * interval * 1000,
            gps, distanceCm, measuredCm: floodHeight(distanceCm, DEFAULT_SETTINGS), waterSample: true,
        };
        matched.set(sample, road);
        return sample;
    });
    const now = seconds * 1000;
    return {
        now, readings, settings: DEFAULT_SETTINGS, status: 'connected', onlineMap: false,
        analysis: analyzeFlood(readings, matched, now, true, true),
    };
}
