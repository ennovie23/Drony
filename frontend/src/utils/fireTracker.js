import { matchRoof } from './testZone.js';

export const evidenceMs = 30000;
export const repeatMs = 5000;

export async function matchFrame(points, archive) {
    return Promise.all(points.map(async point => {
        const roof = await matchRoof(point, archive);
        return { point, roofId: roof?.id };
    }));
}

// A box, a repeated poll or a new telemetry sample for the same image cannot
// corroborate itself. Retain a short history as the camera pans across roofs.
export function trackFrame(previous, at, matches) {
    if (previous && previous.at >= at) return previous;
    const tracks = new Map();
    for (const [id, track] of previous?.tracks ?? []) {
        if (at - track.at <= (track.repeated ? evidenceMs : repeatMs)) tracks.set(id, track);
    }
    for (const { point, roofId } of matches) {
        if (!roofId || tracks.get(roofId)?.at === at) continue;
        tracks.set(roofId, { ...point, at, repeated: tracks.has(roofId) });
    }
    return { tracks, at, matches };
}

export function recentHits(frame, now) {
    const hits = new Map();
    for (const [id, track] of frame?.tracks ?? []) {
        if (track.repeated && now - track.at <= evidenceMs) hits.set(id, track);
    }
    return hits;
}
