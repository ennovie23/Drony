import { inCoverage, inside, manila, nearbyTiles, nearestSegment, tileLayers } from './streetMap.js';
import { assessRoofs, spreadOrder } from './fireExposure.js';
import { metresBetween } from './floodSensor.js';

export const defaultHouse = { lat: 14.738686, lng: 121.018941 };
const cache = new Map();

async function decodeBuildings(x, y, archive) {
    const { buildings } = await tileLayers(x, y, archive);
    const result = [];
    for (let i = 0; i < (buildings?.length ?? 0); i++) {
        const f = buildings.feature(i);
        if (f.type !== 3) continue;
        const shape = f.toGeoJSON(x, y, 15).geometry;
        const parts = shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;
        for (const polygon of parts) {
            const rings = polygon.map(r => r.map(([lng, lat]) => ({ lat, lng })));
            const lats = rings[0].map(p => p.lat);
            const lngs = rings[0].map(p => p.lng);
            const south = Math.min(...lats), north = Math.max(...lats);
            const west = Math.min(...lngs), east = Math.max(...lngs);
            const center = { lat: (south + north) / 2, lng: (west + east) / 2 };
            const diagonal = metresBetween({ lat: south, lng: west }, { lat: north, lng: east });
            // Many footprints are unclassified. Use small buildings as house proxies.
            const house = diagonal >= 4 && diagonal <= 48 && !(f.properties.height > 24);
            const id = String(f.id ?? '') + ':' + center.lat.toFixed(6) + ':' + center.lng.toFixed(6);
            result.push({ id, house, osm: f.id, rings, center, height: Number(f.properties.height) || 4, south, north, west, east });
        }
    }
    return result;
}

export function buildingsAt(x, y, archive) {
    if (archive !== manila) return decodeBuildings(x, y, archive);
    const key = x + '/' + y;
    if (!cache.has(key)) {
        if (cache.size >= 8) cache.delete(cache.keys().next().value);
        cache.set(key, decodeBuildings(x, y, archive).catch(error => { cache.delete(key); throw error; }));
    }
    return cache.get(key);
}

// The projected flame base must land in exactly one mapped footprint.
export async function matchRoof(point, archive = manila) {
    if (!inCoverage(point)) return null;
    const tiles = await nearbyTiles(point, .0003, archive, buildingsAt);
    const matches = new Map();
    for (const tile of tiles) for (const b of tile) {
        if (!b.house || point.lat < b.south || point.lat > b.north || point.lng < b.west || point.lng > b.east) continue;
        if (contains(b, point)) matches.set(b.id, b);
    }
    return matches.size === 1 ? matches.values().next().value : null;
}

function contains(b, p) {
    return inside(p, b.rings[0]) && !b.rings.slice(1).some(ring => inside(p, ring));
}

// Keep a flame inside its own roof, including L-shaped buildings and courtyards.
export function roofAnchor(b) {
    let best;
    for (let i = 1; i < 8; i++) {
        for (let j = 1; j < 8; j++) {
            const p = { lat: b.south + (b.north - b.south) * i / 8, lng: b.west + (b.east - b.west) * j / 8 };
            if (!contains(b, p)) continue;
            let radius = Infinity;
            for (const ring of b.rings) {
                for (let k = 1; k < ring.length; k++) {
                    const edge = nearestSegment(p, ring[k-1], ring[k], 60);
                    if (edge) radius = Math.min(radius, edge.distance);
                }
            }
            if (radius > (best?.radius ?? 0) && Number.isFinite(radius)) best = { ...p, radius };
        }
    }
    return best;
}

function side(a, b, p) {
    return (b.lng - a.lng) * (p.lat - a.lat) - (b.lat - a.lat) * (p.lng - a.lng);
}

function separated(a, b, lines) {
    return lines.some(line => line.points.some((p, i) => {
        if (!i) return false;
        const q = line.points[i-1];
        return side(a,b,p) * side(a,b,q) < 0 && side(p,q,a) * side(p,q,b) < 0;
    }));
}

export async function selectZone(point, hitId, archive = manila) {
    if (!inCoverage(point)) throw new Error('Choose a building inside the downloaded map.');
    const [tiles, roads] = await Promise.all([
        nearbyTiles(point, .001, archive, buildingsAt), nearbyTiles(point, .001, archive),
    ]);
    const buildings = [...new Map(tiles.flat().map(b => [b.id, b])).values()]
        .filter(b => b.house && metresBetween(b.center, point) < 94);
    const selected = (hitId != null && buildings.find(b => b.osm === hitId || b.id === hitId)) ||
        buildings.find(b => contains(b, point));
    if (!selected) throw new Error('Tap a house roof. Roads and large structures are excluded.');
    const lines = roads.flatMap(tile => tile.lines);
    const nearby = buildings.filter(b => metresBetween(selected.center, b.center) <= 65)
        .sort((a,b) => metresBetween(selected.center, a.center) - metresBetween(selected.center, b.center));
    const zone = [];
    for (const b of nearby) {
        const anchor = roofAnchor(b);
        if (!anchor || anchor.radius < .65) continue;
        const block = b === selected || (!separated(selected.center, b.center, lines) &&
            zone.some(item => item.block && metresBetween(item.anchor, anchor) < 26 && !separated(item.anchor, anchor, lines)));
        zone.push({ ...b, anchor, block, number: zone.length + 1 });
        if (zone.length === 40) break;
    }
    if (zone[0]?.id !== selected.id) throw new Error('Choose a larger roof for this simulation.');
    return zone;
}

export function scopeRoofs(zone, scope) {
    return scope === 'house' ? zone.slice(0, 1) : scope === 'block' ? zone.filter(b => b.block) : zone;
}

export function zoneFrame(zone, scope, coverage, point, growth, conditions) {
    const roofs = scopeRoofs(zone, scope);
    const peak = scope === 'house' ? 1 : Math.round(roofs.length * coverage / 100);
    const count = point ? Math.ceil(peak * growth) : 0;
    const hits = new Map(spreadOrder(roofs, conditions).slice(0, count).map(b => [b.id, point]));
    return { ...assessRoofs(roofs, hits, conditions, true), peak };
}
