import { cameraDefaults, recordedObservation } from './fireMap.js';
import { exampleBlock } from './cityBlocks.js';
import { matchBlocks, trackBlocks, recentBlocks, blockOverlays } from './liveBlocks.js';

export async function readRecording(video, file) {
    if (!video || !file) throw Error('Select a video and its .drony.json file together.');
    if (file.size > 64 * 1024 * 1024) throw Error('Split this recording into shorter clips.');
    const log = JSON.parse(await file.text());
    const bytes = await new Blob([video.slice(0, 65536), video.slice(-65536)]).arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const signature = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    if (log.format !== 'drony-replay-1' || log.bytes !== video.size || signature !== log.signature)
        throw Error('The analysis does not match this video. Check the file pair.');
    if (!Number.isFinite(log.width / log.height) || !Array.isArray(log.poses) ||
        !log.poses.every((p,i) => Number.isFinite(p?.at) && (!i || p.at > log.poses[i-1].at)) ||
        !Array.isArray(log.frames) || !log.frames.length || !log.frames.every((f,i) =>
            Number.isFinite(f?.at) && Number.isFinite(f.ready) && f.ready >= f.at &&
            (!i || (f.at > log.frames[i-1].at && f.ready >= log.frames[i-1].ready)) &&
            typeof f.fireDetected === 'boolean' && Array.isArray(f.boxes) &&
            f.boxes.every(b => b && ['fire','smoke'].includes(b.label) &&
                [b.bboxX1,b.bboxX2,b.bboxY1,b.bboxY2].every(v => Number.isFinite(v) && v >= 0 && v <= 100))))
        throw Error('Invalid recording data. Export the analysis again.');
    return log;
}

function lastBefore(items, field, ms) {
    let lo = 0, hi = items.length;
    while (lo < hi) {
        const mid = Math.floor((lo+hi)/2);
        if (items[mid][field] <= ms) lo = mid+1;
        else hi = mid;
    }
    return lo-1;
}

export function replayStep(log, now, simulate, horizontal) {
    const frame = log.frames[lastBefore(log.frames, 'ready', now)];
    const at = frame?.at ?? now;
    const index = lastBefore(log.poses, 'at', at);
    const poses = simulate ? [{
        at, cameraAt: at, flying: true, latitude: exampleBlock.lat, longitude: exampleBlock.lng,
        gpsLevel: 5, altitudeM: 45, cameraYawDeg: 0, cameraRollDeg: 0, cameraPitchDeg: -90,
    }] : log.poses.slice(Math.max(0,index-1), index+2);
    const camera = { ...cameraDefaults, horizontal, aspect: log.width / log.height };
    const observation = recordedObservation(frame, now, poses, camera);
    const fix = poses.filter(p => Math.abs(now-p.at) <= 1100 && Number.isFinite(p.latitude) &&
        Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 85 && Math.abs(p.longitude) <= 180)
        .sort((a,b) => Math.abs(now-a.at)-Math.abs(now-b.at))[0];
    const aircraft = fix && { lat: fix.latitude, lng: fix.longitude };
    return { ...observation, aircraft, frame: observation.result && frame };
}

export async function replayBlocks(step, previous, lookup) {
    if (!step.points.length) return null;
    const matches = await matchBlocks(step.points, lookup);
    const clear = step.blocked && step.blocked !== previous?.blocked;
    const state = trackBlocks(clear ? null : previous?.state, step.at, matches);
    const blocks = recentBlocks(state, step.at);
    const overlays = blockOverlays(blocks);
    for (const {point,site,label} of matches) {
        if (!site || !blocks.some(b => b.id === site.group[0].id)) overlays.fires.push({ ...point, label });
    }
    return { at: step.at, blocked: step.blocked, state, blocks, overlays };
}
