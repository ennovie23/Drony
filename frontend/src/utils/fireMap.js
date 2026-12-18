import { corroborated } from './fireVerification.js';
import { toModelResult } from './snapshots.js';
import { bearing } from './observations.js';
import { metresBetween } from './floodSensor.js';

const rad = Math.PI / 180;
const maxAge = 3000;
const valid = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
export const cameraDefaults = { horizontal: 81, aspect: 16 / 9, groundOffset: 0, delayMs: 0 };

function usableCamera(f) {
    return valid(f.cameraPitchDeg, -90, 30) && valid(f.cameraRollDeg, -45, 45) &&
        valid(f.cameraYawDeg, -180, 360);
}

export function offsetMetres(point, east, north) {
    return {
        lat: point.lat + north / (6371000 * rad),
        lng: point.lng + east / (6371000 * rad * Math.cos(point.lat * rad)),
    };
}

// Image x is right, y is down. Gimbal yaw is earth-relative, clockwise.
function projectPixel(x, y, f, camera) {
    const height = f.altitudeM - camera.groundOffset;
    if (!valid(height, 2, 500) || !valid(camera.horizontal, 20, 120) || !valid(camera.aspect, 1, 2.5)) return null;
    const pitch = -f.cameraPitchDeg * rad;
    const yaw = f.cameraYawDeg * rad;
    const roll = f.cameraRollDeg * rad;
    const scale = Math.tan(camera.horizontal * rad / 2);
    const u = (x / 50 - 1) * scale;
    const v = (y / 50 - 1) * scale / camera.aspect;
    const right = u * Math.cos(roll) - v * Math.sin(roll);
    const down = v * Math.cos(roll) + u * Math.sin(roll);
    const vertical = Math.sin(pitch) + down * Math.cos(pitch);
    const forward = Math.cos(pitch) - down * Math.sin(pitch);
    // Near the horizon a tiny angular error creates a very large location error.
    if (vertical < .3 * Math.hypot(right, forward, vertical)) return null;
    const distance = height / vertical;
    const east = distance * (forward * Math.sin(yaw) + right * Math.cos(yaw));
    const north = distance * (forward * Math.cos(yaw) - right * Math.sin(yaw));
    if (!Number.isFinite(east + north) || Math.hypot(east, north) > 500) return null;
    return { ...offsetMetres({ lat: f.latitude, lng: f.longitude }, east, north), scale: distance * scale };
}

export function projectFire(box, f, camera = cameraDefaults) {
    const { bboxX1: x1, bboxX2: x2, bboxY1: y1, bboxY2: y2 } = box;
    if (box.held || box.label !== 'fire' || ![x1,x2,y1,y2].every(n => valid(n,0,100)) ||
        x1 >= x2 || y1 >= y2 || y2 >= 99.9 || !valid(box.confidence, 0, 1)) return null;
    if (!f || !usableCamera(f) || !valid(f.latitude, -85, 85) || !valid(f.longitude, -180, 180) ||
        !Number.isFinite(f.altitudeM) || !valid(camera.groundOffset, -500, 500)) return null;
    const base = projectPixel((x1 + x2) / 2, y2, f, camera);
    if (!base || !valid(base.lng, -180, 180)) return null;
    const origin = { lat: f.latitude, lng: f.longitude };
    const rangeM = metresBetween(origin, base);
    const left = x1 > .1 && projectPixel(x1, y2, f, camera);
    const right = x2 < 99.9 && projectPixel(x2, y2, f, camera);
    // A flame base can be located even when perspective or cropping makes
    // the projected rectangle unsuitable for estimating coverage.
    const corners = f.cameraPitchDeg <= -65 && x1 > .1 && x2 < 99.9 && y1 > .1 ?
        [[x1,y1],[x2,y1],[x2,y2],[x1,y2]].map(([x,y]) => projectPixel(x, y, f, camera)) : null;
    return {
        lat: base.lat, lng: base.lng, origin, rangeM, primary: box.primary, trackId: box.trackId,
        objects: box.verification?.objects ?? [],
        bearingDeg: rangeM < 1 ? null : bearing(origin, base),
        spanM: left && right ? metresBetween(left, right) : null,
        footprint: corners?.every(Boolean) ? corners.map(({ lat, lng }) => ({ lat, lng })) : null,
        confidence: Math.round(box.confidence * 100),
        size: Math.max(2, Math.min(9, base.scale * (x2 - x1) / 100)),
    };
}

export function fireObservation({ source, running, fresh, frame, poses, now, camera }) {
    const idle = status => ({ status, points: [], result: null });
    if (source !== 'dji') return idle('Select Phantom 4 for live mapping');
    if (!running) return idle('Fire analysis inactive');
    const at = Date.parse(frame?.timestamp);
    if (!fresh || frame?.stale || frame?.source !== source || !valid(now - at, -600, maxAge)) return idle('Waiting for a current drone frame');
    return locateFrame(frame, at, now, poses, camera);
}

// Uses video time exclusively. A recording cannot pass the live source check above.
export function recordedObservation(frame, now, poses, camera) {
    if (!frame || !valid(now - frame.at, 0, maxAge) || now < frame.ready) {
        return { status: 'Waiting for a recorded assessment', points: [], result: null };
    }
    return locateFrame(frame, frame.at, now, poses, camera);
}

function locateFrame(frame, at, now, poses, camera) {
    const result = toModelResult(frame);
    const report = (status, points = []) => ({ status, points, result, at });
    if (!result.fire) return report(result.smoke ? 'Smoke detected · Source unknown' : 'No fire or smoke in frame');
    const fires = Array.isArray(frame.boxes) ? frame.boxes.filter(b => b?.label === 'fire') : [];
    const eligible = fires.filter(b => corroborated(b, now - at));
    if (!eligible.length) return report('Map withheld · ' +
        (result.verification.verified ? 'Context check expired' : result.verification.detail));
    const missing = reason => report('Fire detected · ' + reason);
    const delay = camera?.delayMs ?? 0;
    const target = at - delay;
    if (!valid(delay, 0, 2500) || now - target > maxAge) return missing('Video too delayed to locate');
    const fixes = poses.filter(p => p.flying === true && valid(p.latitude, -85, 85) && valid(p.longitude, -180, 180) &&
        valid(p.gpsLevel, 2, 5) && valid(p.altitudeM, -500, 500) &&
        Number.isFinite(p.at) && Math.abs(target - p.at) <= 1100);
    if (!fixes.length) return missing('Waiting for airborne GPS and altitude');
    const skew = p => Math.max(Math.abs(target - p.at), Math.abs(target - p.cameraAt));
    const f = fixes.filter(p => usableCamera(p) && Number.isFinite(p.cameraAt) && skew(p) <= 1100)
        .sort((a, b) => skew(a) - skew(b))[0];
    if (!f) return missing('Waiting for synchronized camera angles');
    const points = eligible.map(b => projectFire(b, f, camera)).filter(Boolean)
        .sort((a,b) => b.confidence - a.confidence);
    if (!points.length) return missing('Ground position unavailable');
    const severity = String(result.fire.severity || 'Unrated');
    const withheld = fires.length - points.length;
    const status = withheld ? 'Estimated position · ' + withheld + ' withheld' : 'Fire detected · Estimated position';
    const blocked = fires.filter(b => !eligible.includes(b)).map(b => b.trackId ?? b.id ?? 'unknown').sort().join(',');
    const projected = points.map((p, i) => ({
        ...p, id: i, poseSkewMs: Math.round(skew(f)),
        severity: (p.primary ?? (i === 0 && p.confidence === Math.round(Number(result.fire.confidence)))) ? severity : 'Unrated',
        label: 'Est. fire · ' + p.confidence + '%',
    }));
    return { ...report(status, projected), blocked };
}
