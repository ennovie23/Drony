import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { metresBetween } from './floodSensor.js';

export const manila = new PMTiles('/manila.pmtiles');
export const bounds = [[14.35, 120.89], [14.82, 121.16]];
export function inCoverage({ lat, lng }) {
    const [sw, ne] = bounds;
    return lat >= sw[0] && lat <= ne[0] && lng >= sw[1] && lng <= ne[1];
}

const zoom = 15;
const cache = new Map();
export function tileAt({ lat, lng }) {
    const scale = 2 ** zoom;
    return {
        x: Math.floor((lng + 180) / 360 * scale),
        y: Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * scale),
    };
}

function point([lng, lat]) {
    return { lat, lng };
}

export async function tileLayers(x, y, archive) {
    const tile = await archive.getZxy(zoom, x, y);
    if (!tile) throw new Error('Street tile unavailable');
    return new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers;
}

async function decodeTile(x, y, archive) {
    const layers = await tileLayers(x, y, archive);
    const lines = [];
    const polygons = [];
    for (const key of ['roads', 'water']) {
        const layer = layers[key];
        for (let i = 0; i < (layer?.length ?? 0); i++) {
            const feature = layer.feature(i);
            const props = feature.properties;
            const water = key === 'water';
            if (!water && !['major_road', 'minor_road', 'highway'].includes(props.kind)) continue;
            const { type, coordinates } = feature.toGeoJSON(x, y, zoom).geometry;
            const parts = type.startsWith('Multi') ? coordinates : [coordinates];
            for (const part of parts) {
                if (type.endsWith('Polygon') && water) polygons.push(part.map(ring => ring.map(point)));
                if (!type.endsWith('LineString')) continue;
                const name = props.name || props['name:en'];
                const excluded = water || props.is_bridge || props.is_tunnel || props.bridge || props.tunnel;
                lines.push({ points: part.map(point), name, excluded });
            }
        }
    }
    return { lines, polygons };
}

function readTile(x, y, archive) {
    if (archive !== manila) return decodeTile(x, y, archive);
    const key = x + '/' + y;
    if (!cache.has(key)) {
        if (cache.size >= 36) cache.delete(cache.keys().next().value);
        cache.set(key, decodeTile(x, y, archive).catch(error => {
            cache.delete(key);
            throw error;
        }));
    }
    return cache.get(key);
}

export function inside(p, ring) {
    let result = false;
    let a = ring.at(-1);
    for (const b of ring) {
        if ((a.lat > p.lat) !== (b.lat > p.lat) &&
            p.lng < a.lng + (p.lat - a.lat) * (b.lng - a.lng) / (b.lat - a.lat)) result = !result;
        a = b;
    }
    return result;
}

function interpolate(a, b, part) {
    return { lat: a.lat + (b.lat - a.lat) * part, lng: a.lng + (b.lng - a.lng) * part };
}

// Project onto a road in local metres. Only highlight up to 12 m either side of a fix.
export function nearestSegment(p, a, b, limit = 15, withPosition = false) {
    const cosine = Math.cos(p.lat * Math.PI / 180);
    const dx = (b.lng - a.lng) * cosine;
    const dy = b.lat - a.lat;
    const length2 = dx * dx + dy * dy;
    if (!length2) return null;
    const projection = ((p.lng - a.lng) * cosine * dx + (p.lat - a.lat) * dy) / length2;
    const t = Math.min(1, Math.max(0, projection));
    const distance = metresBetween(p, interpolate(a, b, t));
    if (distance > limit) return null;
    const delta = 12 / metresBetween(a, b);
    if (withPosition) return { distance, t };
    return { distance, points: [interpolate(a, b, Math.max(0, t - delta)), interpolate(a, b, Math.min(1, t + delta))] };
}

export function nearestStreet(p, tiles) {
    const roads = new Map();
    for (const { lines, polygons } of tiles) {
        if (polygons.some(rings => inside(p, rings[0]) && !rings.slice(1).some(hole => inside(p, hole)))) {
            return { reason: 'Mapped water body' };
        }
        for (const line of lines) {
            for (let i = 1; i < line.points.length; i++) {
                const match = nearestSegment(p, line.points[i - 1], line.points[i]);
                if (!match) continue;
                if (line.excluded) {
                    if (match.distance <= 10) return { reason: 'Near a waterway or crossing' };
                    continue;
                }
                if (!roads.has(line.name) || roads.get(line.name).distance > match.distance) {
                    roads.set(line.name, { ...match, name: line.name });
                }
            }
        }
    }
    const [best, second] = [...roads.values()].sort((a, b) => a.distance - b.distance);
    if (!best || best.distance > 10) return { reason: 'No road within 10 m' };
    if (second && second.distance - best.distance < 4) return { reason: 'Ambiguous street match' };
    if (!best.name) return { reason: 'Unnamed road' };
    return best;
}

export function nearbyTiles(p, margin, archive, read = readTile) {
    const nw = tileAt({ lat: p.lat + margin, lng: p.lng - margin });
    const se = tileAt({ lat: p.lat - margin, lng: p.lng + margin });
    const tiles = [];
    for (let x = nw.x; x <= se.x; x++) {
        for (let y = nw.y; y <= se.y; y++) tiles.push(read(x, y, archive));
    }
    return Promise.all(tiles);
}

export async function streetAt(p, archive = manila) {
    if (!inCoverage(p)) return { reason: 'Outside downloaded streets' };
    return nearestStreet(p, await nearbyTiles(p, .00016, archive));
}
