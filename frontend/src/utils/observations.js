const key = 'drony.observations.v1';
export const kinds = { street: 'Flooded street', area: 'Flooded area', flow: 'Observed flow' };

export function readObservations() {
    try {
        const rows = JSON.parse(localStorage.getItem(key) || '[]');
        return rows.filter(row => Object.hasOwn(kinds, row.kind) && typeof row.label === 'string'
            && Array.isArray(row.points) && row.points.length >= 2
            && row.points.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lng)));
    } catch {
        return [];
    }
}


// Heading clockwise from north, using the local east-west scale.
export function bearing(a, b) {
    const east = (b.lng - a.lng) * Math.cos((a.lat + b.lat) * Math.PI / 360);
    return (Math.atan2(east, b.lat - a.lat) * 180 / Math.PI + 360) % 360;
}

export function flowLabel(points) {
    const angle = bearing(points[0], points.at(-1));
    const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return compass[Math.round(angle / 45) % 8] + ' · ' + Math.round(angle) % 360 + '°';
}
