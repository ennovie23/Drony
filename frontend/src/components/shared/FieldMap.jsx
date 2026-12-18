import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { divIcon } from 'leaflet';
import { CircleMarker, MapContainer, Marker, Polygon, Polyline, Popup, ScaleControl, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './FieldMap.css';
import StreetLayer from './StreetLayer';
import { streetAt } from '../../utils/streetMap';
import { useAppData } from '../../context/AppDataContext';
import { useFloodSensorContext } from '../../context/FloodSensorContext';
import { useLocation } from '../../context/LocationContext';
import { floodHeight, sensorPositions, staleAfter } from '../../utils/floodSensor';
import { formatFeet } from '../../utils/feet';
import { bearing, flowLabel, kinds } from '../../utils/observations';
import useNow from '../../hooks/useNow';
import { compass, hourOf } from '../../utils/flightWeather';
import { windTo } from '../../utils/fireExposure';
import { Segmented } from '../ui';

const FloodScene = lazy(() => import('./FloodScene'));
const dimensions = [{ key: 'flat', label: '2D' }, { key: 'spatial', label: '3D' }];
const empty = [];
const hiddenAircraft = { aircraft: false };

function MapEvents({ focus, compact, block, origin, onMove, onDrag, follow, restored }) {
    const map = useMap();
    const moved = useRef(restored);
    useMapEvents({
        dragstart: () => { moved.current = true; onDrag(); },
        moveend: () => onMove({ center: map.getCenter(), zoom: map.getZoom() }),
        zoomstart: () => { moved.current = true; },
    });
    useEffect(() => {
        const ro = new ResizeObserver(() => map.invalidateSize());
        ro.observe(map.getContainer());
        return () => ro.disconnect();
    }, [map]);
    const { lat, lng } = origin;
    useEffect(() => {
        if (compact && block) map.fitBounds(block, { animate: false, maxZoom: 18, padding: [20,20] });
        else if (compact) map.setView([lat, lng], 14, { animate: false });
        else if (follow || !moved.current) map.panTo([lat, lng], { animate: false });
    }, [lat, lng, map, compact, follow, block]);
    useEffect(() => {
        if (!focus) return;
        moved.current = true;
        map.fitBounds(focus.points, { maxZoom: focus.test ? 19 : 18, padding: [36, 36] });
    }, [map, focus]);
}

function InspectStreet({ onPick }) {
    const [selection, setSelection] = useState(null);
    const request = useRef(0);
    useMapEvents({
        click: async ({ latlng }) => {
            if (onPick) return onPick(latlng);
            const id = ++request.current;
            const road = await streetAt(latlng).catch(() => ({ reason: 'Street data unavailable' }));
            if (id === request.current) setSelection({ latlng, road, id });
        },
    });
    if (!selection) return null;
    const { latlng, road } = selection;
    return <Popup position={latlng} key={selection.id}>
        <strong>{road.name ?? road.reason}</strong><br />
        {latlng.lat.toFixed(6)}, {latlng.lng.toFixed(6)}
    </Popup>;
}

function Arrow({ from, to, offset = false }) {
    const angle = bearing(from, to);
    return <Marker position={to} interactive={false} icon={divIcon({
        className: 'flowArrow', iconSize: [20, 20],
        html: '<span style="transform:rotate(' + angle + 'deg) translateY(' + (offset ? -19 : 0) + 'px)"></span>',
    })} />;
}

function Observation({ row }) {
    const { kind, points } = row;
    const Shape = kind === 'area' && points.length >= 3 ? Polygon : Polyline;
    const color = { street: '#075cff', area: '#008aca', flow: '#7626bb' }[kind];
    return <>
        <Shape positions={points} pathOptions={{ color, fillOpacity: .15, weight: 3, dashArray: '7 5' }}>
            <Tooltip sticky>Manual · {kinds[kind]} · {row.label}{kind === 'flow' && ' · ' + flowLabel(points)}</Tooltip>
        </Shape>
        {kind === 'flow' && points.slice(1).map((p, i) => <Arrow key={i} from={points[i]} to={p} />)}
    </>;
}

export default function FieldMap({ compact = false, preferred, incident, rows = empty, focus, layers = {}, inspect = false, replay, onPick, position, route, follow, stopFollowing, spatial = false, setSpatial }) {
    const { aircraft, flightPath, fireMap } = useAppData();
    const { fires = empty, roofs = empty, zones = empty } = layers.fire === false ? {} : replay ?? fireMap;
    const sightlines = layers.fire === false ? empty : replay ? replay.sightlines ?? empty : fireMap.observation.points;
    const wind = windTo(replay ? replay.conditions : fireMap.conditions);
    const { device } = useLocation();
    const live = useFloodSensorContext();
    const sensor = replay ?? live;
    const clock = useNow();
    const now = replay?.now ?? clock;
    const [error, setError] = useState('');
    const lastView = useRef(null);
    const [restored, setRestored] = useState(null);
    const onMove = useCallback(view => { lastView.current = view; }, []);
    const [userMoved, setUserMoved] = useState(false);
    const onDrag = useCallback(() => {
        setUserMoved(true);
        stopFollowing?.();
    }, [stopFollowing]);
    const failure = useCallback(() => {
        setSpatial(false);
        setError('3D requires WebGL · Showing 2D');
    }, [setSpatial]);
    const switchMode = mode => {
        if ((mode === 'spatial') === spatial) return;
        setError('');
        const view = lastView.current;
        setRestored(view && mode === 'spatial' && view.zoom === 16 ? { ...view, zoom: 18 } : view);
        setSpatial(mode === 'spatial');
    };
    const [mapStatus, setMapStatus] = useState('');
    const { flows, streets } = sensor.analysis;
    const { flight } = aircraft;
    const drone = useMemo(() => !replay && flight?.latitude != null ?
        { lat: flight.latitude, lng: flight.longitude } : null, [replay, flight]);
    const sensors = layers.sensors === false && layers.flow === false ? empty : sensorPositions(sensor.readings).filter(s => s.fix);
    const air = sensor.settings.mount === 'float' && sensor.settings.medium === 'air';
    const station = device.coords && { lat: device.coords.lat, lng: device.coords.lon };
    const origin = position ?? incident ?? preferred ?? fires[0] ?? sensors[0]?.fix ?? drone ?? station ?? { lat: 14.7392, lng: 121.0198 };
    const initial = restored ?? { center: origin, zoom: replay ? 19.35 : compact ? 14 : spatial ? 18 : 16 };
    const data = useMemo(() => ({
        sensor, fires, roofs, zones, sightlines, layers: replay ? hiddenAircraft : layers, drone, flightPath, incident, rows, route,
    }), [sensor, fires, roofs, zones, sightlines, layers, drone, flightPath, incident, rows, route, replay]);
    return <div className="fieldMap">
        {!!(roofs.length || zones.length) && !compact && <span className="fireWind">
            {!replay && fireMap.future && hourOf(fireMap.conditions.time) + ' forecast · '}
            {wind == null ? 'Proximity only' : 'Wind toward ' + compass(wind)}
        </span>}
        {setSpatial && <div className="sceneSwitch">
            <Segmented value={spatial ? 'spatial' : 'flat'} options={dimensions} onChange={switchMode} />
        </div>}
        {spatial ? <Suspense fallback={<span className="tileWarning">Loading 3D map…</span>}>
            <FloodScene initial={initial} data={data} sensors={sensors} now={now} position={position}
                follow={replay ? follow : !userMoved && !focus && !restored && !incident}
                onDrag={onDrag} onMove={onMove} focus={focus} onPick={onPick} onFailure={failure} />
        </Suspense> : <>
        <MapContainer center={initial.center} zoom={Math.min(20, Math.round(initial.zoom))} zoomControl={!compact}
            scrollWheelZoom={!compact} dragging={!compact} doubleClickZoom={!compact} touchZoom={!compact}
            keyboard={!compact} minZoom={3} maxZoom={20}>
            <MapEvents focus={focus} compact={compact} block={zones[0]?.rings[0]} origin={origin} follow={follow}
                onMove={onMove} onDrag={onDrag} restored={!!restored} />
            {route && <Polyline positions={route} interactive={false} pathOptions={{ color: '#426679', dashArray: '6 5', weight: 2 }} />}
            {sightlines.map(p => <Polyline key={p.id} positions={[p.origin, p]} interactive={false}
                pathOptions={{ color: '#b7451a', dashArray: '5 5', weight: 2 }} />)}
            {inspect && <ScaleControl imperial={false} maxWidth={90} />}
            <StreetLayer online={sensor.onlineMap} onStatus={setMapStatus} />
            {inspect && <InspectStreet onPick={onPick} />}
            {layers.reports && rows.map(row => <Observation key={row.id} row={row} />)}
            {layers.street !== false && streets.map(s =>
                <Polyline key={s.node + ':' + s.timestamp} positions={s.points}
                    pathOptions={{ weight: 9, opacity: .85, color: '#065ef3' }}>
                    <Tooltip>{s.name} · {formatFeet(s.height)} · {s.node} · {replay ? 'Simulation' : new Date(s.timestamp).toLocaleTimeString()}</Tooltip>
                </Polyline>)}
            {layers.flow !== false && flows.map(flow =>
                <Fragment key={flow.node}>
                    <Polyline positions={flow.points} pathOptions={{ color: '#7626bb', weight: 4 }}>
                        <Tooltip permanent={!compact} direction="top" offset={[0,-30]}>Drift {flow.direction} · {flow.speed.toFixed(2)} m/s</Tooltip>
                    </Polyline>
                    <Arrow offset from={flow.points[0]} to={position ?? flow.points.at(-1)} />
                </Fragment>)}
            {zones.map(z => <Polygon key={z.id} positions={z.rings} interactive={!compact && !replay} bubblingMouseEvents={false}
                pathOptions={{ color: z.color, weight: z.selected ? 3 : 1.5, fillOpacity: z.selected ? .66 : .4 }}>
                {!compact && !replay && <Tooltip sticky>{z.label}</Tooltip>}
                {!compact && !replay && <Popup>{z.label}</Popup>}
            </Polygon>)}
            {!zones.length && roofs.map(b => <Polygon key={b.id + b.level} positions={b.rings} interactive={!compact} bubblingMouseEvents={false}
                eventHandlers={onPick ? { click: () => onPick(b.anchor, b.id) } : undefined}
                pathOptions={{ weight: 1.5, color: b.stroke, fillColor: b.color, fillOpacity: .88 }}>
                <Tooltip sticky>{b.label}</Tooltip>
                {!onPick && <Popup>{b.label}<br />{b.anchor.lat.toFixed(6)}, {b.anchor.lng.toFixed(6)}</Popup>}
            </Polygon>)}
            {fires.filter(p => p.roof && !compact).map(p => <Marker key={p.id} position={p} interactive={false}
                icon={divIcon({ className: 'roofFire', iconSize: [16, 20],
                    html: '<svg viewBox="0 0 24 30" fill="#fff4cf" stroke="#921328" stroke-width="1.8"><path d="M9 2C12 10 1 12 2 20a10 10 0 0020-2c0-4-2-7-4-9 1 3 0 5-2 6C17 9 13 4 9 2Z"/><path fill="#ff7817" stroke="none" d="M12 15c0 4-5 5-4 9a4.5 4.5 0 009-1c0-3-2-5-5-8Z"/></svg>' })} />)}
            {compact && fires.filter(p => p.roof).map(p => <CircleMarker key={p.id} center={p} radius={5}
                pathOptions={{ color: '#fff', weight: 1, fillColor: '#ed3044', fillOpacity: 1 }} />)}
            {fires.filter(p => !p.roof).map(p => <CircleMarker key={p.id} center={p} radius={compact ? 7 : 10}
                pathOptions={{ color: '#fff', weight: 2, fillColor: '#dc3913', fillOpacity: 1 }}>
                <Tooltip permanent direction="top" offset={[0,-9]}>{compact ? 'Est. fire' : p.label}</Tooltip>
            </CircleMarker>)}
            {incident && <CircleMarker center={incident} radius={10} interactive={false}
                pathOptions={{ color: '#fff', fillColor: '#94591d', fillOpacity: 1 }}>
                <Tooltip permanent direction="top">History · {incident.label}</Tooltip>
            </CircleMarker>}
            {replay?.aircraft && <CircleMarker center={replay.aircraft} radius={7}
                pathOptions={{ color: '#fff', fillColor: '#09765e', fillOpacity: 1 }}>
                <Tooltip>Replay aircraft</Tooltip>
            </CircleMarker>}
            {!replay && layers.aircraft !== false && <>
                {flightPath.length > 1 && <Polyline positions={flightPath} interactive={false}
                    pathOptions={{ color: '#13483f', weight: 3, dashArray: '6 5' }} />}
                {drone && <CircleMarker center={drone} radius={9}
                    pathOptions={{ color: '#fff', fillColor: '#09765e', fillOpacity: 1 }}>
                    <Tooltip permanent>Phantom 4</Tooltip>
                </CircleMarker>}
            </>}
            {layers.sensors !== false && sensors.map(s => {
                const reading = sensor.readings.findLast(r => r.node === s.node);
                const fresh = sensor.status === 'connected' && s.current && now - s.fix.timestamp < staleAfter(reading);
                const trail = sensor.readings.filter(r => r.node === s.node && r.gps.fix).map(r => r.gps);
                return <Fragment key={s.node}>
                    {trail.length > 1 && <Polyline positions={trail} interactive={false}
                        pathOptions={{ color: '#0878a7', dashArray: '3 6', weight: 3 }} />}
                    <CircleMarker center={position ?? s.fix} radius={8}
                        pathOptions={{ color: '#fff', fillColor: fresh ? '#005ace' : '#606e7d', fillOpacity: 1 }}>
                        <Tooltip permanent direction="bottom" offset={[0,10]}>{s.node} · {air && 'Air test · '}{fresh ? formatFeet(floodHeight(reading.distanceCm, sensor.settings)) : 'Last fix'}</Tooltip>
                    </CircleMarker>
                </Fragment>;
            })}
        </MapContainer>
        {!setSpatial && !fires.length && !incident && !drone && !sensors.length && !station && <span className="defaultSite">Default site</span>}
        {(error || mapStatus) && <span className="tileWarning">{error || mapStatus}</span>}
        </>}
    </div>;
}
