import ClipperLib from 'clipper-lib';
import { blockColors, isDownwind } from './cityBlocks.js';
import { evidenceMs, repeatMs } from './fireTracker.js';
import { windTo } from './fireExposure.js';
import { inside, inCoverage } from './streetMap.js';

const { Clipper, ClipType, PolyType, PolyFillType } = ClipperLib;

// A local linear transform preserves the ratio of areas. Use a common origin
// for all observations of a block, including frames from different viewpoints.
function path(ring, center, hole = false) {
    const points = ring.map(p => ({
        X: Math.round((p.lng - center.lng) * 1e7),
        Y: Math.round((p.lat - center.lat) * 1e7),
    }));
    if (Clipper.Orientation(points) === hole) points.reverse();
    return points;
}

function combine(subject, clip) {
    if (!subject.length || (clip && !clip.length)) return [];
    const op = new Clipper();
    op.AddPaths(subject, PolyType.ptSubject, true);
    if (clip) op.AddPaths(clip, PolyType.ptClip, true);
    const result = [];
    op.Execute(clip ? ClipType.ctIntersection : ClipType.ctUnion, result,
        PolyFillType.pftNonZero, PolyFillType.pftNonZero);
    return result;
}

const area = paths => paths.reduce((sum, p) => sum + Clipper.Area(p), 0);
const boundary = block => block.rings.map((r, i) => path(r, block.center, i > 0));

export function coverageLabel(percent) {
    if (percent == null) return 'Area unavailable';
    if (percent < 1) return '<1% est.';
    if (percent >= 99.5 && percent < 100) return '>99% est.';
    return Math.round(percent) + '% est.';
}

export async function matchBlocks(points, lookup) {
    const matches = [];
    // Reuse the first lookup's street geometry for other boxes in this frame.
    for (const point of points) {
        try {
            const site = await lookup(point);
            const label = site ? 'Awaiting repeat' : inCoverage(point) ? 'No closed block' : 'Outside offline map';
            matches.push({ point, site, label });
        } catch {
            matches.push({ point, label: 'Block map unavailable' });
        }
    }
    return matches;
}

// Confirm the block and its estimated area separately. Only overlapping
// projections in distinct frames provide evidence for a patch of ground.
export function trackBlocks(previous, at, matches) {
    if (previous && at <= previous.at) return previous;
    const tracks = new Map();
    for (const [id, track] of previous?.tracks ?? []) {
        if (at - track.at <= repeatMs || at - track.confirmed?.at <= evidenceMs) tracks.set(id, track);
    }
    const groups = new Map();
    for (const { site, point } of matches) {
        if (!site) continue;
        const id = site.group[0].id;
        if (!groups.has(id)) groups.set(id, { site, points: [] });
        groups.get(id).points.push(point);
    }
    for (const [id, group] of groups) {
        const prev = tracks.get(id);
        const site = prev?.site ?? group.site;
        const block = site.group[0];
        const recent = (prev?.recent ?? []).filter(f => at - f.at <= repeatMs);
        const patches = (prev?.patches ?? []).filter(f => at - f.at <= evidenceMs);
        const paths = group.points.filter(p => p.footprint).map(p => path(p.footprint, block.center));
        const overlap = combine(paths, recent.flatMap(f => f.paths));
        const clipped = combine(overlap, boundary(block));
        if (clipped.length) patches.push({ at, paths: clipped });
        const confirmed = recent.length ? { at, point: group.points[0] } : prev?.confirmed;
        tracks.set(id, { site, at, confirmed, patches, recent: [...recent, { at, paths }] });
    }
    return { at, matches, tracks };
}

export function recentBlocks(frame, now) {
    const blocks = [];
    for (const track of frame?.tracks.values() ?? []) {
        const { confirmed, site } = track;
        if (!confirmed || now - confirmed.at > evidenceMs) continue;
        const [block, ...neighbors] = site.group;
        const patches = track.patches.filter(p => now - p.at <= evidenceMs);
        const observed = area(combine(patches.flatMap(p => p.paths)));
        const percent = observed > 0 ? Math.min(100, 100 * observed / area(boundary(block))) : null;
        const severity = confirmed.point.severity ?? 'Unrated';
        const level = ['severe', 'moderate', 'minor'].includes(severity.toLowerCase()) ? severity.toLowerCase() : 'unrated';
        blocks.push({ ...block, ...confirmed, name: site.name, level, severity, neighbors, percent,
            coverageAt: patches.at(-1)?.at, label: site.name + ' · ' + severity + ' · ' + coverageLabel(percent) });
    }
    return blocks.sort((a,b) => b.at - a.at || b.point.confidence - a.point.confidence);
}

export function blockOverlays(blocks, conditions) {
    const wind = windTo(conditions);
    const zones = new Map();
    const fires = [];
    for (const b of blocks) {
        zones.set(b.id, { ...b, selected: true, color: blockColors[b.level] });
        const p = b.point;
        const roof = b.roofs.find(r => inside(p, r.rings[0]) && !r.rings.slice(1).some(h => inside(p, h)));
        fires.push({ ...p, id: b.id, blockId: b.id, label: b.label, roof: (roof?.height ?? 0) + .2,
            size: Math.min(3.5, p.size), wind, speed: conditions?.wind ?? 0 });
    }
    for (const b of blocks) for (const neighbor of b.neighbors) {
        const known = zones.get(neighbor.id);
        if (known?.selected || known?.level === 'downwind') continue;
        const downwind = isDownwind(b, neighbor, wind);
        const level = downwind ? 'downwind' : 'nearby';
        zones.set(neighbor.id, { ...neighbor, selected: false, level, color: blockColors[level],
            label: downwind ? 'Downwind block' : 'Nearby block' });
    }
    const list = [...zones.values()];
    const roofs = list.flatMap(z => z.roofs.map(b => ({ ...b, color: z.color, label: z.label, level: z.level })));
    return { zones: list, roofs, fires };
}
