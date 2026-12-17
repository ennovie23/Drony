import { toModelResult } from './snapshots.js';

const rad = Math.PI / 180;
const maxAge = 3000;
const valid = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
export const cameraDefaults = { horizontal: 81, aspect: 16 / 9, groundOffset: 0 };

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
    const base = projectPixel((x1 + x2) / 2, y2, f, camera);
    if (!base) return null;
    // A flame base can be located even when perspective or cropping makes
    // the projected rectangle unsuitable for estimating coverage.
    const corners = f.cameraPitchDeg <= -65 && x1 > .1 && x2 < 99.9 && y1 > .1 ?
        [[x1,y1],[x2,y1],[x2,y2],[x1,y2]].map(([x,y]) => projectPixel(x, y, f, camera)) : null;
    return {
        lat: base.lat, lng: base.lng,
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
    if (!fresh || frame?.stale || (frame?.source && frame.source !== source) || !valid(now - at, -600, maxAge)) return idle('Waiting for a current drone frame');
    const result = toModelResult(frame);
    const report = (status, points = []) => ({ status, points, result, at });
    if (!result.fire) return report(result.smoke ? 'Smoke detected · Source unknown' : 'No fire or smoke in frame');
    const missing = reason => report('Fire detected · ' + reason);
    const f = poses.filter(p => valid(Math.abs(at - p.at), 0, 1100))
        .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    if (!f || !f.flying || !valid(f.latitude, -85, 85) || !valid(f.longitude, -180, 180) ||
        !valid(f.gpsLevel, 2, 5) || !valid(f.altitudeM, -500, 500)) return missing('Waiting for airborne GPS and altitude');
    if (!valid(f.cameraPitchDeg, -90, 30) || !valid(f.cameraRollDeg, -45, 45) ||
        !valid(f.cameraYawDeg, -180, 360) || !valid(Math.abs(at - f.cameraAt), 0, 1100)) {
        return missing('Waiting for camera angles from the bridge');
    }
    const boxes = Array.isArray(frame.boxes) ? frame.boxes : [];
    const points = boxes.filter(Boolean).map(b => projectFire(b, f, camera)).filter(Boolean)
        .sort((a,b) => b.confidence - a.confidence);
    if (!points.length) return missing('Ground position unavailable');
    const severity = String(result.fire.severity || 'Unrated');
    return report('Fire detected', points.map((p, i) => ({
        ...p, id: i, severity: p.confidence === Math.round(Number(result.fire.confidence)) ? severity : 'Unrated',
        label: 'Est. fire · ' + p.confidence + '%',
    })));
}
