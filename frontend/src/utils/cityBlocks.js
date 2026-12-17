import ClipperLib from 'clipper-lib';
import { inside, inCoverage, manila, nearbyTiles, nearestSegment } from './streetMap.js';
import { buildingsAt, roofAnchor } from './testZone.js';
import { bearing } from './observations.js';
import { windTo } from './fireExposure.js';
import { metresBetween } from './floodSensor.js';

export const exampleBlock = { lat: 14.64454, lng: 120.96025 };
const { Clipper, ClipperOffset, PolyTree, PolyType, ClipType, PolyFillType, JoinType, EndType } = ClipperLib;
const extent = 28000; // local coordinates in centimetres
const contains = (rings, p) => inside(p, rings[0]) && !rings.slice(1).some(r => inside(p, r));

// Subtract corridors around mapped road centrelines and mapped water. Reject
// open regions at the search window so a missing road never becomes a fake edge.
export function enclosedBlocks(point, tiles) {
    const north = 11119500;
    const east = north * Math.cos(point.lat * Math.PI / 180);
    const xy = p => ({ X: Math.round((p.lng - point.lng) * east), Y: Math.round((p.lat - point.lat) * north) });
    const coord = ({ X, Y }) => ({ lat: point.lat + Y / north, lng: point.lng + X / east });
    const lines = tiles.flatMap(t => t.lines).filter(l => !l.excluded);
    const paths = new ClipperOffset(2, 15);
    for (const line of lines) {
        const points = line.points.map(xy);
        if (['X','Y'].some(k => points.every(p => p[k] < -extent - 400) || points.every(p => p[k] > extent + 400))) continue;
        paths.AddPath(points, JoinType.jtRound, EndType.etOpenRound);
    }
    const roads = [];
    paths.Execute(roads, 285);
    const clip = new Clipper();
    clip.AddPath([[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => ({ X: extent*x, Y: extent*y })), PolyType.ptSubject, true);
    clip.AddPaths(roads, PolyType.ptClip, true);
    for (const rings of tiles.flatMap(t => t.polygons)) {
        rings.forEach((ring, i) => {
            const path = ring.map(xy);
            if (Clipper.Orientation(path) !== (i === 0)) path.reverse();
            clip.AddPath(path, PolyType.ptClip, true);
        });
    }
    const result = new PolyTree();
    clip.Execute(ClipType.ctDifference, result, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
    const blocks = [];
    for (let node = result.GetFirst(); node; node = node.GetNext()) {
        if (node.IsHole()) continue;
        const path = node.Contour();
        if (path.some(p => Math.abs(p.X) >= extent || Math.abs(p.Y) >= extent)) continue;
        const contours = [path, ...node.Childs().map(h => h.Contour())];
        const area = Math.round(contours.reduce((sum, r) => sum + Clipper.Area(r), 0) / 10000);
        if (area < 140) continue;
        const rings = contours.map(r => [...r, r[0]].map(coord));
        const xs = path.map(p => p.X), ys = path.map(p => p.Y);
        const center = coord({ X: (Math.min(...xs)+Math.max(...xs))/2, Y: (Math.min(...ys)+Math.max(...ys))/2 });
        // A block can appear in multiple search windows as the aircraft moves.
        blocks.push({ rings, center, area, id: 'block-' + center.lat.toFixed(5) + ':' + center.lng.toFixed(5) });
    }
    return blocks;
}

function touches(a, b) {
    return a.some(p => b.some((q, i) => i && nearestSegment(p, b[i-1], q, 14)));
}

async function neighborhood(clicked, archive) {
    const [maps, buildings] = await Promise.all([
        nearbyTiles(clicked, .003, archive), nearbyTiles(clicked, .003, archive, buildingsAt),
    ]);
    const roofs = [...new Map(buildings.flat().map(b => [b.id,b])).values()];
    return { maps, roofs, blocks: enclosedBlocks(clicked, maps), center: clicked };
}

function describeBlock(selected, { blocks, maps, roofs }) {
    const adjacent = blocks.filter(b => b !== selected &&
        (touches(b.rings[0], selected.rings[0]) || touches(selected.rings[0], b.rings[0])));
    const names = new Set();
    for (const line of maps.flatMap(t => t.lines)) {
        if (!line.name || line.excluded) continue;
        if (selected.rings[0].some(p => line.points.some((q,i) => i && nearestSegment(p,line.points[i-1],q,3.2)))) names.add(line.name);
    }
    const group = [selected, ...adjacent].map(block => ({
        ...block, roofs: roofs.filter(b => contains(block.rings, b.center)),
    }));
    return { group, name: [...names].slice(0,3).join(' · ') ||
        selected.center.lat.toFixed(5) + ', ' + selected.center.lng.toFixed(5) };
}

// Cache geometry only. No observations or fire status are stored in the map.
export function createBlockLookup(archive = manila) {
    const sites = new Map();
    let area;
    return async point => {
        if (!inCoverage(point)) return null;
        for (const site of sites.values()) {
            if (contains(site.group[0].rings, point)) return site;
        }
        if (!area || metresBetween(area.center, point) > 70) area = await neighborhood(point, archive);
        const selected = area.blocks.find(b => contains(b.rings, point));
        if (!selected) return null;
        const site = describeBlock(selected, area);
        if (sites.size >= 24) sites.delete(sites.keys().next().value);
        sites.set(selected.id, site);
        return site;
    };
}

export async function selectBlock(clicked, hitId, archive = manila) {
    if (!inCoverage(clicked)) throw new Error('Select a block in the downloaded Manila map.');
    const area = await neighborhood(clicked, archive);
    const roof = hitId != null && area.roofs.find(b => b.id === hitId || b.osm === hitId);
    const point = roof?.center ?? clicked;
    const selected = area.blocks.find(b => contains(b.rings, point));
    if (!selected) throw new Error('Choose land inside a closed street block.');
    const site = describeBlock(selected, area);
    const origins = site.group[0].roofs.sort((a,b) => metresBetween(a.center,point)-metresBetween(b.center,point))
        .slice(0, 16).map(b => ({ ...b, anchor: roofAnchor(b) })).filter(b =>
            b.anchor && b.anchor.radius > 1 && contains(selected.rings, b.anchor));
    return { ...site, point, origins };
}

export const blockColors = {
    clear: '#8ba5b5', smoke: '#9680bf', minor: '#fa806b', moderate: '#ed4651', severe: '#b51039',
    downwind: '#ff962e', nearby: '#ffde79', unrated: '#d83631',
};

export function isDownwind(source, target, wind) {
    const heading = bearing(source.center, target.center);
    return wind != null && Math.cos((heading - wind) * Math.PI / 180) >= .707;
}

export function blockFrame(site, stage, percent, conditions) {
    const wind = windTo(conditions);
    const status = percent ? stage.title.toLowerCase() : stage.smoke && !stage.fire ? 'smoke' : 'clear';
    const zones = [], roofs = [], fires = [];
    for (const [i, b] of site.group.entries()) {
        if (i && !percent) continue;
        const downwind = isDownwind(site.group[0], b, wind);
        const level = i ? downwind ? 'downwind' : 'nearby' : status;
        const color = blockColors[level];
        const label = i ? downwind ? 'Downwind block' : 'Nearby block' : stage.title + ' · ' + percent + '% simulated';
        zones.push({ id: b.id, rings: b.rings, color, label, level, selected: !i });
        for (const roof of b.roofs) roofs.push({ ...roof, color, label, level });
    }
    if (percent) {
        const origins = site.origins.length ? site.origins : [{ id: 'origin', anchor: { ...site.point, radius: 3 }, height: 0 }];
        const order = [...origins].sort((a,b) => {
            const distance = p => metresBetween(p.anchor, site.point) * (1 - (wind == null ? 0 :
                .45 * Math.cos((bearing(site.point, p.anchor) - wind) * Math.PI / 180)));
            return distance(a) - distance(b);
        });
        for (const b of order.slice(0, Math.ceil(percent / 20))) {
            fires.push({ ...b.anchor, id: b.id, roof: b.height + .2, size: Math.min(3.6, b.anchor.radius * .7),
                label: 'Simulated fire', severity: stage.title, wind, speed: conditions.wind });
        }
    }
    return { zones, roofs, fires, percent, conditions };
}
