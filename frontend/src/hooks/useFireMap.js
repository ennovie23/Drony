import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { cameraDefaults, fireObservation } from '../utils/fireMap';
import { assessRoofs, weatherOutlook } from '../utils/fireExposure';
import { matchFrame, recentHits, trackFrame } from '../utils/fireTracker';
import { scopeRoofs, selectZone } from '../utils/testZone';
import { createBlockLookup } from '../utils/cityBlocks';
import { blockOverlays, matchBlocks, recentBlocks, trackBlocks } from '../utils/liveBlocks';
import useFlightWeather from './useFlightWeather';
import useNow from './useNow';

const empty = [];
export default function useFireMap(source, aircraft, video, detector, detection) {
    const now = useNow(500);
    const [camera, setCamera] = useState(cameraDefaults);
    const [scope, setScope] = useState('block');
    const [lookup] = useState(() => createBlockLookup());
    const [online, setOnline] = useState(false);
    const [forecast, setForecast] = useState(false);
    const [frame, setFrame] = useState(null);
    const [selection, setSelection] = useState(null);
    const [group, setGroup] = useState(null);
    const observation = useMemo(() => fireObservation({
        source, running: detector.state === 'running' && !detector.busy,
        fresh: detection.live && video.fresh && !video.paused && detection.frame?.source === source,
        frame: detection.frame, poses: aircraft.connected && aircraft.flight?.flying ? aircraft.poses ?? [] : [], now, camera,
    }), [source, aircraft, video, detector.state, detector.busy, detection, now, camera]);
    const { at, points, blocked = '' } = observation;
    const valid = at != null && aircraft.connected && aircraft.flight?.flying &&
        (!observation.result.fire || points.length > 0);
    // A withdrawn track must not keep a 30-second building or block overlay alive
    // when another track in the same frame still qualifies.
    if (frame && (!valid || frame.camera !== camera || (blocked && frame.blocked !== blocked))) {
        setFrame(null);
        setForecast(false);
        setSelection(null);
        setGroup(null);
    }
    const readFrame = useEffectEvent(() => Promise.all([
        matchFrame(points).catch(() => null), matchBlocks(points, lookup),
    ]));
    useEffect(() => {
        if (!valid) return;
        let active = true;
        readFrame().then(([matches, land]) => {
            if (active) setFrame(prev => ({
                ...trackFrame(prev, at, matches ?? []), camera, blocked,
                error: matches ? null : 'Building tiles unavailable',
                blocks: trackBlocks(prev?.blocks, at, land),
            }));
        });
        return () => { active = false; };
    }, [valid, at, camera, blocked]);

    const hits = useMemo(() => recentHits(frame, now), [frame, now]);
    const blocks = useMemo(() => recentBlocks(frame?.blocks, now), [frame, now]);
    const byBlock = scope === 'block';
    const anchorId = hits.has(selection) ? selection : hits.has(group?.id) ? group.id : hits.keys().next().value;
    const loadGroup = useEffectEvent(id => selectZone(hits.get(id), id));
    useEffect(() => {
        if (!anchorId) return;
        let active = true;
        loadGroup(anchorId).then(zone => {
            if (active) setGroup({ id: anchorId, zone });
        }).catch(() => {
            if (active) setGroup({ id: anchorId, error: 'No usable building group at this position' });
        });
        return () => { active = false; };
    }, [anchorId]);
    const zone = group?.id === anchorId ? group?.zone ?? empty : empty;
    const area = (byBlock && blocks[0]?.point) || zone[0]?.anchor || hits.get(anchorId) || points[0];
    const coords = area ? { lat: area.lat, lon: area.lng } : aircraft.connected && aircraft.flight?.latitude != null ?
        { lat: aircraft.flight.latitude, lon: aircraft.flight.longitude } : null;
    const { weather, error } = useFlightWeather(coords, online);
    const outlook = error ? null : weatherOutlook(weather, now);
    const future = forecast && !!outlook?.next && (byBlock ? blocks.length : zone.length) > 0;
    const conditions = future ? outlook.next : outlook?.current;
    const overlay = useMemo(() => blockOverlays(blocks, conditions), [blocks, conditions]);
    const summary = useMemo(() => assessRoofs(scopeRoofs(zone, scope), hits, conditions),
        [zone, scope, hits, conditions]);
    const covered = new Set(summary.fires.map(p => p.id));
    const outside = [...hits].filter(([id]) => !covered.has(id));
    const roofPending = frame?.matches && at === frame.at ? frame.matches.flatMap(({ point, roofId }) =>
        hits.has(roofId) ? [] : [{ ...point, label: roofId ? 'Awaiting repeat' : 'Unassigned fire' }]) : points;
    const blockPending = frame?.blocks && at === frame.at ? frame.blocks.matches.flatMap(({ point, site, label }) =>
        site && blocks.some(b => b.id === site.group[0].id) ? [] : [{ ...point, label }]) : points;
    const pending = byBlock ? blockPending : roofPending;
    return {
        observation, camera, setCamera, scope, setScope, summary, blocks, setSelection,
        outside: byBlock ? empty : outside,
        zones: byBlock ? overlay.zones : empty,
        roofs: byBlock ? overlay.roofs : summary.roofs,
        fires: byBlock ? [...overlay.fires, ...pending] :
            [...summary.fires, ...outside.map(([id, p]) => ({ ...p, id, label: 'Outside group' })), ...pending],
        pending, issue: !byBlock && (frame?.error ?? (group?.id === anchorId && group?.error)),
        outlook, weatherError: error || (weather && !outlook ? 'Weather out of date' : null), online, setOnline, future, setForecast, conditions,
        weatherArea: area ? 'Fire area' : coords ? 'Aircraft' : 'Default site',
    };
}
