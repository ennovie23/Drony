import { metresBetween } from './floodSensor.js';
import { formatFeet } from './feet.js';
import { offsetMetres } from './fireMap.js';
import { bearing } from './observations.js';

export const xy = p => [p.lng, p.lat];
export const collection = features => ({ type: 'FeatureCollection', features });
const feature = (type, coordinates, properties) => ({ type: 'Feature', geometry: { type, coordinates }, properties });

// Use an illustrative 7 m roadway. Only extend across each matched segment,
// never connect samples across a junction or invent a surrounding floodplain.
export function waterVolume(section) {
    const [a, b] = section.points;
    const length = metresBetween(a, b);
    if (!length) return null;
    const cosine = Math.cos(a.lat * Math.PI / 180);
    const dx = (a.lat - b.lat) * 3.5 / (length * cosine);
    const dy = (b.lng - a.lng) * 3.5 * cosine / length;
    const edge = (p, side) => [p.lng + side * dx, p.lat + side * dy];
    const ring = [edge(a, 1), edge(a, -1), edge(b, -1), edge(b, 1), edge(a, 1)];
    return feature('Polygon', [ring], {
        kind: 'flood', metres: section.height / 100,
        label: section.name + ' · ' + formatFeet(section.height) + ' · ' + section.node,
    });
}

// Surface highlights are confined to the sampled footprint, above the top face.
function surface(volume) {
    const [a, b, c] = volume.geometry.coordinates[0];
    const at = (t, w) => a.map((v, i) => v + (b[i] - v) * w + (c[i] - b[i]) * t);
    const strips = [];
    for (let i = 0; i < 12; i++) {
        const t = .04 + i * .08;
        const w = .12 + (i * .37) % .61;
        const p = at(t, w);
        strips.push([[p, at(t + .006, w + .04), at(t + .01, w + .2), at(t + .003, w + .14), p]]);
    }
    return feature('MultiPolygon', strips, { kind: 'ripples', metres: volume.properties.metres + .025 });
}

// A low ember bed remains on the roof even without animated WebGL support.
// Unmatched projections retain only a point symbol on the map.
function fireSymbol(p) {
    const label = p.blockId ? p.label : p.label + ' · ' + p.severity;
    const ring = Array.from({ length: 16 }, (_, i) => {
        const angle = i * Math.PI / 8;
        return xy(offsetMetres(p, p.size * Math.cos(angle), p.size * Math.sin(angle)));
    });
    ring.push(ring[0]);
    const base = p.roof ?? 0;
    const glow = feature('Polygon', [ring], { kind: 'flame', label, color: p.roof ? '#ff9d31' : '#cf4930',
        roofId: p.roof ? p.id : undefined, blockId: p.blockId, bottom: base, top: base + .12 });
    return p.roof ? [glow] : [glow, feature('Point', xy(p), { kind: 'firePin', label, color: '#be3617' })];
}

export function overlays({ sensor, layers, drone, flightPath, incident, rows, route, fires = [], sightlines = [], roofs = sensor.roofs ?? [], zones = sensor.zones ?? [] }) {
    const features = [];
    function line(points, kind, label) {
        if (points.length > 1) features.push(feature('LineString', points.map(xy), { kind, label }));
    }
    if (layers.fire !== false) {
        for (const z of zones) {
            features.push(feature('Polygon', z.rings.map(r => r.map(xy)), {
                kind: 'fireBlock', blockId: z.id, label: z.label, color: z.color, selected: z.selected,
            }));
        }
        for (const b of roofs) {
            features.push(feature('Polygon', b.rings.map(r => r.map(xy)), {
                kind: 'zoneRoof', roofId: b.id, height: b.height + .14,
                color: b.color, label: b.label,
            }));
        }
        for (const point of sightlines) line([point.origin, point], 'sightline', 'Estimated ground offset');
        for (const point of fires) features.push(...fireSymbol(point));
    }
    if (route) line(route, 'route', 'Simulated route');
    if (layers.street !== false) {
        for (const s of sensor.analysis.streets) {
            const volume = waterVolume(s);
            if (volume) features.push(volume, surface(volume));
        }
    }
    if (layers.sensors !== false && !route) {
        const tracks = new Map();
        for (const r of sensor.readings) {
            if (!r.gps?.fix) continue;
            if (!tracks.has(r.node)) tracks.set(r.node, []);
            tracks.get(r.node).push(r.gps);
        }
        for (const [node, track] of tracks) line(track, 'track', node);
    }
    if (layers.flow !== false) {
        for (const flow of sensor.analysis.flows) {
            line(flow.points, 'flow', flow.node + ' · ' + flow.direction + ' · ' + flow.speed.toFixed(2) + ' m/s');
        }
    }
    if (sensor.aircraft) features.push(feature('Point', xy(sensor.aircraft), { kind: 'position', label: 'Replay aircraft' }));
    if (layers.aircraft !== false) {
        line(flightPath, 'flight', 'Flight path');
        if (drone) features.push(feature('Point', xy(drone), { kind: 'position', label: 'Phantom 4' }));
    }
    if (incident) features.push(feature('Point', xy(incident), { kind: 'position', label: 'History · ' + incident.label }));
    if (layers.reports) {
        for (const row of rows) {
            const label = 'Manual · ' + row.label;
            if (row.kind === 'area' && row.points.length >= 3) {
                features.push(feature('Polygon', [[...row.points, row.points[0]].map(xy)], { kind: 'area', label }));
            } else line(row.points, 'report', label);
        }
    }
    return collection(features);
}

export function heading(flow) {
    return bearing(flow.points[0], flow.points.at(-1));
}

const filter = kind => ['==', ['get', 'kind'], kind];
const color = ['interpolate', ['linear'], ['get', 'metres'], .5, '#4dcce6', 1, '#0c9df1', 1.5, '#1161d5', 2.4, '#133694'];
const size = (z, a, b) => ['interpolate', ['exponential', 2], ['zoom'], z, a, z + 4, b];
const labels = { 'text-color': '#304351', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 };

export function sceneStyle() {
    const tile = (id, name, type, paint, extra) => ({
        id, source: 'city', 'source-layer': name, type, paint, ...extra,
    });
    const layer = (kind, type, paint, extra) => ({
        id: kind, source: 'reports', filter: filter(kind), type, paint, ...extra,
    });
    const stroke = (kind, width, color, dash) => layer(kind, 'line', {
        'line-color': color, 'line-width': width, ...(dash ? { 'line-dasharray': dash } : {}),
    });
    return {
        version: 8,
        light: { anchor: 'viewport', position: [1.15, 205, 39], intensity: .49 },
        sources: {
            city: {
                type: 'vector', tiles: ['manila://tiles/{z}/{x}/{y}'], minzoom: 0, maxzoom: 15,
                bounds: [120.89, 14.35, 121.16, 14.82],
                attribution: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
            },
            reports: { type: 'geojson', data: collection([]), maxzoom: 19, tolerance: 0 },
        },
        layers: [
            { id: 'base', type: 'background', paint: { 'background-color': '#e2e9e7' } },
            tile('parks', 'landuse', 'fill', { 'fill-color': '#b4d8bc' },
                { filter: ['in', 'kind', 'park', 'grass', 'wood', 'forest', 'recreation_ground', 'garden', 'cemetery'] }),
            tile('water', 'water', 'fill', { 'fill-color': '#8ecbd8' }, { filter: ['==', '$type', 'Polygon'] }),
            tile('streams', 'water', 'line', { 'line-color': '#84bece', 'line-width': size(15, 1, 12) }),
            tile('curbs', 'roads', 'line', { 'line-color': '#b5c3c6', 'line-width': size(15, 3.7, 50) }),
            tile('streets', 'roads', 'line', { 'line-color': '#fefcf6', 'line-width': size(15, 2.7, 46) }),
            tile('highways', 'roads', 'line', { 'line-color': '#ffe4ad', 'line-width': size(15, 4, 68) },
                { filter: ['in', 'kind', 'major_road', 'highway'] }),
            layer('fireBlock', 'fill', { 'fill-color': ['get','color'],
                'fill-opacity': ['case', ['==',['get','selected'],true], .69, .43] }),
            layer('fireBlock', 'line', { 'line-color': ['get','color'],
                'line-width': ['case', ['==',['get','selected'],true], 3, 1.5] }, { id: 'blockEdge' }),
            tile('shade', 'buildings', 'fill', {
                'fill-color': '#425665', 'fill-opacity': .17, 'fill-translate-anchor': 'viewport',
                'fill-translate': ['interpolate', ['linear'], ['zoom'], 15, [ 'literal', [0, 0] ], 19, [ 'literal', [9, 6] ]],
            }, { minzoom: 15 }),
            tile('buildings', 'buildings', 'fill-extrusion', {
                'fill-extrusion-color': '#e0e6eb', 'fill-extrusion-vertical-gradient': true,
                'fill-extrusion-opacity': .87,
                'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 15, 0, 17, ['to-number', ['coalesce', ['get', 'height'], 4], 4]],
            }, { minzoom: 15 }),
            layer('area', 'fill', { 'fill-color': '#187e99', 'fill-opacity': .3 }),
            layer('flood', 'fill-extrusion', { 'fill-extrusion-color': color,
                'fill-extrusion-height': ['get', 'metres'], 'fill-extrusion-opacity': .94 }),
            layer('ripples', 'fill-extrusion', { 'fill-extrusion-color': '#c7faff',
                'fill-extrusion-base': ['-', ['get', 'metres'], .025],
                'fill-extrusion-height': ['get', 'metres'], 'fill-extrusion-opacity': .6 }, { minzoom: 17 }),
            layer('zoneRoof', 'fill-extrusion', {
                'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': ['-', ['get', 'height'], .8],
            }),
            layer('flame', 'fill-extrusion', {
                'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'bottom'],
                'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-vertical-gradient': false,
            }, { minzoom: 15 }),
            layer('firePin', 'circle', { 'circle-radius': 7, 'circle-color': ['get', 'color'],
                'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }),
            stroke('report', 3, '#236991', [3, 2]), stroke('track', 2, '#31586a', [1, 3]),
            stroke('route', 2, '#426679', [3, 3]), stroke('flight', 3, '#0d776a', [3, 2]),
            stroke('sightline', 2, '#b7451a', [3, 3]),
            stroke('flow', 4, '#7c28c4'),
            tile('labels', 'roads', 'symbol', labels, {
                minzoom: 13, layout: { 'symbol-placement': 'line', 'symbol-spacing': 300,
                    'text-field': ['get', 'name'], 'text-font': ['Arial'], 'text-size': 12 },
            }),
            layer('firePin', 'symbol', { ...labels, 'text-color': '#9b260d', 'text-halo-width': 2.2 }, {
                id: 'fireLabel', layout: { 'text-field': ['get', 'label'], 'text-font': ['Arial Bold'],
                    'text-allow-overlap': true, 'text-max-width': 30, 'text-size': 13, 'text-offset': [0, 2.9] },
            }),
            layer('position', 'circle', { 'circle-radius': 7, 'circle-color': '#0d776a', 'circle-stroke-width': 2, 'circle-stroke-color': 'white' }),
            layer('position', 'symbol', labels, { id: 'positionText',
                layout: { 'text-field': ['get', 'label'], 'text-font': ['Arial'], 'text-size': 13, 'text-offset': [0, 1.6] } }),
        ],
    };
}
