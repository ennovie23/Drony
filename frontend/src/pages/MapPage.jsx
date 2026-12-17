import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Flame, Navigation, Route, Waves } from 'lucide-react';
import { Button, Segmented } from '../components/ui';
import { FireOutlook, RoofLegend } from '../components/shared/FireOutlook';
import DropControl from '../components/flood/DropControl';
import FieldMap from '../components/shared/FieldMap';
import { useAppData } from '../context/AppDataContext';
import { useFloodSensorContext } from '../context/FloodSensorContext';
import { sensorPositions, floodHeight, secondsAgo, staleAfter } from '../utils/floodSensor';
import { formatFeet } from '../utils/feet';
import { coverageLabel } from '../utils/liveBlocks';
import { blockColors } from '../utils/cityBlocks';
import { readObservations } from '../utils/observations';
import { FLOOD_CM, usableFix, waterMode } from '../utils/floodMotion';
import useNow from '../hooks/useNow';
import styles from './Field.module.css';

const modes = [{ key: 'local', label: 'Offline' }, { key: 'online', label: 'Online' }];
const layers = { fire: 'Estimated fire', street: 'Likely flooding', flow: 'Estimated flow', aircraft: 'Aircraft & path', sensors: 'Sensor tracks' };

export default function MapPage() {
    const incident = useLocation().state?.incident;
    const [rows] = useState(readObservations);
    const [spatial, setSpatial] = useState(false);
    const [focus, setFocus] = useState(null);
    const [visible, setVisible] = useState({ reports: false });
    const { aircraft: { flight }, fireMap } = useAppData();
    const { observation, scope, setScope, summary, blocks, zones, outside, pending } = fireMap;
    const { result } = observation;
    const sensor = useFloodSensorContext();
    const { flows, streets, latest } = sensor.analysis;
    const sensors = sensorPositions(sensor.readings);
    const now = useNow();
    const water = waterMode(sensor.settings);
    const hasFix = sensors.some(s => s.current && now - s.lastHeard < staleAfter() &&
        usableFix(sensor.readings.findLast(r => r.node === s.node)));
    const grouped = new Map();
    for (const section of streets) {
        if (!grouped.has(section.name)) grouped.set(section.name, []);
        grouped.get(section.name).push(section);
    }
    function locate(kind, points) {
        setVisible(prev => ({ ...prev, [kind]: true }));
        setFocus({ points });
    }

    return <div className={styles.layout}>
        <FieldMap incident={incident} rows={rows} focus={focus} layers={visible} inspect spatial={spatial} setSpatial={setSpatial} />
        <aside className={styles.side}>
            <h1>Mission map</h1>
            {incident && <section>
                <h2>Historical reading</h2>
                <button className={styles.report} onClick={() => locate('incident', [incident])}>
                    {incident.label}
                    <span>Locate recorded position</span>
                </button>
                <Link to="/map" replace>Close historical view</Link>
            </section>}
            <section>
                <h2><Flame size={16} color="var(--orange)" /> Fire watch</h2>
                <strong>{observation.status}</strong>
                {!!observation.points.length && <details open={observation.points.length === 1}>
                    <summary>Estimated flame bases · {observation.points.length}</summary>
                    {observation.points.map(p => <button key={p.id} className={styles.report} onClick={() => locate('fire', [p])}>
                        {p.bearingDeg == null ? 'Below aircraft' : Math.round(p.rangeM) + ' m at ' + (Math.round(p.bearingDeg) % 360) + '°'}
                        {' · '}{pending.find(item => item.id === p.id)?.label ?? 'Show on map'}
                        <span>≈ {p.lat.toFixed(5)}, {p.lng.toFixed(5)} · {p.confidence}% detection</span>
                        {!!p.objects.length && <span>Nearby in image · {p.objects.join(', ')}</span>}
                        <span>{p.spanM == null ? 'Width unavailable' : 'Projected box width ≈ ' + p.spanM.toFixed(1) + ' m'} · Pose gap {p.poseSkewMs} ms</span>
                    </button>)}
                    <p>Dashed lines show ground offsets from the aircraft at frame time. Elevation, timing and camera calibration can shift estimates across streets. <Link to="/settings/camera">Check projection</Link></p>
                </details>}
                {result?.fire && <p>{result.fire.confidence}% primary detection · {result.verification.title}
                    {result.verification.verified && result.threatScore != null &&
                        ' · ' + result.fire.severity + ' · ' + (result.fire.trend || 'Monitoring') + ' · Threat ' + result.threatScore + '/100'}
                </p>}
                {result?.smoke && <p>Smoke confidence {result.smoke.confidence}% · {result.smoke.trend || 'Monitoring'}</p>}
                <div className={styles.coverage}>
                    <Segmented value={scope} options={[{ key: 'block', label: 'Blocks' }, { key: 'zone', label: 'Buildings' }]}
                        onChange={setScope} />
                    {scope === 'block' ? <strong>{blocks.length} matched</strong> :
                        !!summary.roofs.length && <strong>{summary.percent}% of roofs</strong>}
                </div>
                {scope === 'block' && <>
                    {blocks.map(b => <button key={b.id} className={styles.block} onClick={() => locate('fire', b.rings[0])}>
                        <strong>{b.name}</strong>
                        <span><i style={{ background: blockColors[b.level] }} />{b.severity}
                            <b>{coverageLabel(b.percent)}</b></span>
                        <small>Last match {secondsAgo(Math.max(0, now - b.at))}
                            {b.coverageAt != null && b.coverageAt !== b.at &&
                                ' · Area updated ' + secondsAgo(Math.max(0, now - b.coverageAt))} · Show block</small>
                    </button>)}
                    {!!blocks.length && <div className={styles.exposure}>
                        <i style={{ background: blockColors.downwind }} />Downwind {zones.filter(z => z.level === 'downwind').length}
                        <i style={{ background: blockColors.nearby }} />Nearby {zones.filter(z => z.level === 'nearby').length}
                    </div>}
                    <p>{blocks.length ? 'Red marks a matched block. Coverage estimates the share of its area covered by repeated fire boxes over 30 s. Unseen areas remain unknown.' :
                        'Only visually corroborated boxes can be mapped. Two projected frames within 5 s identify a street block.'}</p>
                    <details>
                        <summary>How coverage works</summary>
                        <p>Point the camera down at least 65° below horizontal. The app projects complete flame boxes onto the configured surface and counts overlapping areas once. Partial or angled views may only locate a block.</p>
                        <p>Boxes include background. Camera alignment, GPS and missing streets can shift the result. This estimate cannot establish the burned area. Verify locations against the feed.</p>
                    </details>
                </>}
                {scope === 'zone' && summary.roofs.length > 0 && <>
                    <button className={styles.report} onClick={() => locate('fire', summary.roofs.flatMap(b => b.rings[0]))}>
                        {summary.fires.length} of {summary.roofs.length} buildings · Show {scope}
                        <span>Repeated matches in the last 30 s</span>
                    </button>
                    <RoofLegend counts={summary.counts} />
                    <p>Up to 40 roofs within 65 m. Small buildings stand in for houses. Coverage counts buildings, including unobserved roofs in the total.</p>
                    <details>
                        <summary>Locate buildings ({summary.fires.length})</summary>
                    {summary.fires.map(p => <button key={p.id} className={styles.report} onClick={() => locate('fire', [p])}>
                        {p.name} · {p.confidence}% frame confidence
                        <span>{p.lat.toFixed(6)}, {p.lng.toFixed(6)} · {secondsAgo(Math.max(0, now - p.at))}</span>
                    </button>)}
                    </details>
                </>}
                {outside.map(([id, p]) => <button key={id} className={styles.report} onClick={() => {
                    fireMap.setSelection(id);
                    locate('fire', [p]);
                }}>Inspect another group · {p.confidence}%<span>{p.lat.toFixed(6)}, {p.lng.toFixed(6)}</span></button>)}
                {fireMap.issue && <p>{fireMap.issue}</p>}
                {scope === 'zone' && <p>Two frames must project onto the same roof within 5 s. Check camera elevation and verify each location visually.</p>}
                <p><Link to="/fire">Fire review</Link> · <Link to="/settings/camera">Camera setup</Link> · <Link to="/settings/testing?demo=fire">Simulation</Link></p>
            </section>
            <FireOutlook fireMap={fireMap} />
            <section>
                <div className={styles.heading}>
                    <strong>Basemap</strong>
                    <Segmented options={modes} value={!spatial && sensor.onlineMap ? 'online' : 'local'} onChange={mode => { if (mode === 'online') setSpatial(false); sensor.setOnlineMap(mode === 'online'); }} />
                </div>
                <p>{spatial ? 'Metro Manila · Offline 3D' : sensor.onlineMap ? 'OpenFreeMap · Offline fallback in Metro Manila' : 'Metro Manila · Downloaded 13 Dec 2026'}</p>
                <p>{spatial ? 'Zoom in to see estimated water on sampled streets. Right-drag to tilt or rotate. Building heights may be approximate.' : 'Tap a road to inspect it. Street matching uses the Metro Manila download in both modes.'}</p>
                <Button size="sm" onClick={() => locate('site', [{ lat: 14.7392, lng: 121.0198 }])}>Center on default site</Button>
            </section>
            <section>
                <h2><Navigation size={16} color="#9961da" /> Estimated flow</h2>
                {water && <DropControl />}
                {!water ? <p>Select <Link to="/settings/calibration">Floating and Water</Link> for automatic detection.</p> :
                    sensor.drops.size > 0 && !flows.length && <p>{sensor.status !== 'connected' ? 'Connect a floating GPS sensor.' :
                        !hasFix ? 'Waiting for a GPS fix with at least four satellites.' :
                            'Waiting for four consistent fixes spanning at least 20 s and 12 m.'}</p>}
                {flows.map(flow => <button key={flow.node} className={styles.report} onClick={() => locate('flow', flow.points)}>
                    <strong>{flow.node} · {flow.direction} · {flow.speed.toFixed(2)} m/s</strong>
                    <span>{Math.round(flow.net)} m of float drift in {Math.round(flow.seconds)} s</span>
                </button>)}
                <p>Based on GPS drift. Wind and tethering can affect direction.</p>
            </section>
            <section>
                <h2><Route size={16} color="#327bf6" /> Likely flooded streets ({grouped.size})</h2>
                <p>Last 5 min · Two consecutive readings of at least {formatFeet(FLOOD_CM)} on the same street. Blue marks only the sampled section.</p>
                {[...grouped].map(([name, samples]) => <button key={name} className={styles.report}
                    onClick={() => locate('street', samples.flatMap(s => s.points))}>
                    <strong>{name} · {formatFeet(samples[0].height)}</strong>
                    <span>{samples[0].node} · {secondsAgo(now - samples[0].timestamp)}</span>
                </button>)}
                {!streets.length && <span className="muted">No matching readings</span>}
            </section>
            <section>
                <h2><Waves size={16} /> Positions</h2>
                {!sensors.length && <p>No GPS sensors. <Link to="/flood">Connect sensor</Link></p>}
                {sensors.map(s => {
                    const reading = sensor.readings.findLast(r => r.node === s.node);
                    const live = sensor.status === 'connected' && s.current && now - s.lastHeard < staleAfter(reading);
                    const road = latest.get(s.node);
                    return <button className={styles.report} key={s.node} disabled={!s.fix}
                        onClick={() => locate('sensors', [s.fix])}>
                        {s.node} · {live ? formatFeet(floodHeight(reading.distanceCm, sensor.settings)) : s.fix ? 'Last known fix' : 'No fix'}
                        {road && <span>{road.name ?? road.reason}</span>}
                    </button>;
                })}
                <Button size="sm" disabled={flight?.latitude == null}
                    onClick={() => locate('aircraft', [{ lat: flight.latitude, lng: flight.longitude }])}>
                    {flight?.latitude == null ? 'Aircraft GPS unavailable' : 'Locate aircraft'}
                </Button>
            </section>
            <section>
                <h2>Layers</h2>
                <div className={styles.layers}>
                    {Object.entries(rows.length ? { ...layers, reports: 'Past manual reports' } : layers).map(([id, name]) => <label key={id}>
                        <input type="checkbox" checked={visible[id] !== false}
                            onChange={e => setVisible({ ...visible, [id]: e.target.checked })} />{name}
                    </label>)}
                </div>
                {visible.reports && rows.map(row => <button className={styles.report} key={row.id}
                    onClick={() => locate('reports', row.points)}>{row.label} · {new Date(row.time).toLocaleDateString()}</button>)}
            </section>
        </aside>
    </div>;
}
