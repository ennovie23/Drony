import { metresBetween } from './floodSensor.js';
import { bearing } from './observations.js';

export const levels = {
    fire: { label: 'Fire estimate', color: '#ed3044', stroke: '#98102a' },
    downwind: { label: 'Downwind', color: '#ff8728', stroke: '#b24a04' },
    near: { label: 'Nearby', color: '#ffe274', stroke: '#a17a12' },
    other: { label: 'Other roofs', color: '#95acbf', stroke: '#567083' },
};

export function windTo(c) {
    if (!(Number.isFinite(c?.wind) && c.wind >= 1 && Number.isFinite(c.windDirection) &&
        c.windDirection >= 0 && c.windDirection <= 360)) return null;
    return (c.windDirection + 180) % 360;
}

// Illustrative screening distances and angles, never an ignition probability.
// The wind field is regional. Gusts do not supply a separate direction.
function relation(source, target, conditions) {
    const distance = metresBetween(source.anchor, target.anchor);
    const direction = windTo(conditions);
    const alignment = direction == null ? 0 :
        Math.cos((bearing(source.anchor, target.anchor) - direction) * Math.PI / 180);
    const reach = Math.min(60, 18 + 3 * (conditions?.wind || 0));
    return { distance, alignment, downwind: alignment >= .7071 && distance <= reach };
}

// Expand a reproducible scenario from the ignition roof along neighbouring
// buildings. The live tracker never calls this scenario generator.
export function spreadOrder(roofs, conditions) {
    if (roofs.length < 2) return roofs;
    const order = [roofs[0]];
    const costs = new Map(roofs.slice(1).map(b => [b, Infinity]));
    while (costs.size) {
        let best;
        for (const [b, old] of costs) {
            const { distance, alignment } = relation(order.at(-1), b, conditions);
            const bias = Math.min(.5, (conditions?.wind || 0) * .08);
            const cost = Math.min(old, distance * (1 - alignment * bias));
            costs.set(b, cost);
            const score = cost + metresBetween(roofs[0].anchor, b.anchor) * .24;
            if (!best || score < best.score) best = { b, score };
        }
        order.push(best.b);
        costs.delete(best.b);
    }
    return order;
}

export function assessRoofs(roofs, hits, conditions, simulated = false) {
    const sources = roofs.filter(b => hits.has(b.id));
    const counts = { fire: 0, downwind: 0, near: 0, other: 0 };
    const fires = [];
    const buildings = roofs.map((b, i) => {
        const point = hits.get(b.id);
        const neighbours = point ? [] : sources.map(s => relation(s, b, conditions));
        const level = point ? 'fire' : neighbours.some(n => n.downwind) ? 'downwind' :
            neighbours.some(n => n.distance <= 20) ? 'near' : 'other';
        counts[level]++;
        const name = 'B' + String(b.number ?? i + 1).padStart(2, '0');
        const label = name + ' · ' + (point && simulated ? 'Simulated fire' : levels[level].label) +
            (Number.isFinite(point?.confidence) ? ' · ' + point.confidence + '%' : '');
        if (point) fires.push({
            ...point, id: b.id, lat: b.anchor.lat, lng: b.anchor.lng, roof: b.height + .2,
            size: Math.min(point.size * .48, b.anchor.radius * .7, 3.5), name, label,
            wind: windTo(conditions), speed: conditions?.wind ?? 0,
        });
        return { ...b, name, level, label, color: levels[level].color, stroke: levels[level].stroke };
    });
    return { roofs: buildings, fires, counts, percent: roofs.length ? Math.round(100 * counts.fire / roofs.length) : null };
}

export function weatherOutlook(weather, now) {
    const age = now - Date.parse(weather?.fetchedAt);
    if (!weather?.current || weather.stale || !(age >= -60000 && age <= 15 * 60000)) return null;
    // Local timestamps from the API omit the offset. Advance the local clock
    // by cache age so the selected forecast cannot fall behind at the hour.
    const currentHour = new Date(Date.parse(weather.time + 'Z') + Math.max(age, 0));
    if (!Number.isFinite(currentHour.getTime())) return null;
    const next = weather.hours?.find(h => h.time > currentHour.toISOString().slice(0, 16));
    return { current: weather.current, next, time: weather.time, location: weather.location };
}
