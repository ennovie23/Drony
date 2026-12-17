import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    ArrowUpRight, BatteryMedium, Camera, ChevronRight, Expand, Flame, Gauge, House, Map,
    MoveVertical, Navigation, Radio, Satellite, Scan, Shrink, Waves, Video,
} from 'lucide-react';
import CameraFeed from '../components/shared/CameraFeed';
import DropControl from '../components/flood/DropControl';
import { Segmented } from '../components/ui';
import { missionPanels } from '../utils/deployment';
import { coverageLabel } from '../utils/liveBlocks';
import FieldMap from '../components/shared/FieldMap';
import { useAppData } from '../context/AppDataContext';
import { useFloodSensorContext } from '../context/FloodSensorContext';
import useNow from '../hooks/useNow';
import { floodSummary, sourceLabel as sensorLabel } from '../utils/floodSensor';
import { floodLevel, FLOOD_LEVELS } from '../components/ui/tones';
import { formatFeet } from '../utils/feet';
import { sourceLabel } from '../utils/aircraft';
import styles from './Live.module.css';

const modes = ['Auto', 'General', 'Fire', 'Flood', 'Both'].map(label => ({ key: label.toLowerCase(), label }));
const preference = 'drony.missionMode';
function initialMode() {
    try {
        const mode = localStorage.getItem(preference);
        return modes.find(m => m.key === mode)?.key ?? 'auto';
    } catch { return 'auto'; }
}

function Telemetry() {
    const { aircraft: { flight, connected, battery } } = useAppData();
    const stats = [
        [BatteryMedium, 'Battery', battery, '%'],
        [MoveVertical, 'Altitude', flight?.altitudeM?.toFixed(1), 'm'],
        [Gauge, 'Speed', flight?.speedMs?.toFixed(1), 'm/s'],
        [Navigation, 'Heading', flight?.headingDeg?.toFixed(0), '°'],
        [House, 'Home', flight?.distanceHomeM?.toFixed(0), 'm'],
        [Satellite, 'Satellites', flight?.satellites, ''],
    ];
    return <Link className={styles.telemetry} to="/flight" aria-label="Open flight telemetry">
        <div className={styles.head}>
            <h2>Flight telemetry</h2>
            <span className={connected ? styles.good : ''}><Radio size={15} />{connected ? 'Connected' : 'No aircraft link'} <ChevronRight size={14} /></span>
        </div>
        <dl>{stats.map(([Icon, label, value, unit]) => <div key={label}>
            <dt><Icon size={16} />{label}</dt>
            <dd className={label === 'Battery' && battery != null && battery < 30 ? styles.danger : ''}>
                {value ?? '—'} <small>{unit}</small>
            </dd>
        </div>)}</dl>
    </Link>;
}

function DetectorSwitch({ detector }) {
    const { state, managed, busy, pause, start } = detector;
    const enabled = state === 'running';
    const canToggle = enabled || state === 'paused' || (state === 'stopped' && managed);
    return <button className={styles.toggle} role="switch" aria-label="Fire detection" aria-checked={enabled}
        onClick={enabled ? pause : start} disabled={!canToggle || !!busy}>
        {busy || state === 'unknown' ? '…' : enabled ? 'On' : canToggle ? 'Off' : state}
        <span />
    </button>;
}

function FirePanel({ detector, result, active }) {
    const { fireMap: { blocks, scope, pending, observation }, videoSource } = useAppData();
    const point = observation.points[0];
    const hazard = active && result.primaryHazard;
    let verdict = 'Waiting for assessment';
    if (detector.state === 'offline') verdict = 'Station offline';
    else if (['paused', 'stopped'].includes(detector.state)) verdict = 'Analysis off';
    else if (active) verdict = hazard ? (hazard === 'fire' ? result.verification.title : 'Smoke detected') : 'No fire or smoke';
    const uncertain = hazard === 'fire' && !result.verification.verified;
    if (!hazard && blocks.length) verdict = 'Recent fire match · Check map';
    return <section className={styles.panel}>
        <div className={styles.head}>
            <h2><Flame size={19} color="var(--orange)" /> Fire detection</h2>
            <Link className={styles.more} to="/fire">Review <ArrowUpRight size={14} /></Link>
        </div>
        <div className={uncertain ? styles.pendingFire : hazard || blocks.length ? styles.danger : active ? styles.good : styles.idle} role="status">
            {verdict}{hazard && !uncertain && result.threatScore != null && ' · Threat ' + result.threatScore}
        </div>
        {uncertain && <small>{result.verification.detail} · Primary box withheld</small>}
        {hazard === 'fire' && !!result.verification.objects.length &&
            <small>In view · {result.verification.objects.join(', ')}</small>}
        {detector.error && <p role="alert">{detector.error}</p>}
        {hazard === 'fire' && videoSource === 'dji' && (!uncertain || point) && <Link to="/map" className={styles.more}>
            {point ? 'Est. ground offset ' + Math.round(point.rangeM) + ' m' +
                (point.bearingDeg == null ? ' · Below aircraft' : ' · ' + (Math.round(point.bearingDeg) % 360) + '°') :
                observation.status.replace('Fire detected · ', '')}
        </Link>}
        {scope === 'block' && blocks.length > 0 && <Link to="/map" className={styles.block}>
            <strong>{blocks[0].name}</strong>
            <span>Block coverage · {coverageLabel(blocks[0].percent)} · 30 s
                {blocks.length > 1 && ' · +' + (blocks.length - 1) + ' more'}</span>
        </Link>}
        {scope === 'block' && !blocks.length && !!pending.length && <small>{pending[0].label}</small>}
        {['fire', 'smoke'].map(kind => {
            const value = active ? result[kind]?.confidence : null;
            return <div key={kind} className={styles.confidence}>
                {kind}<span><i style={{ width: (value ?? 0) + '%' }} /></span>
                <b>{value == null ? '—' : value + '%'}</b>
            </div>;
        })}
    </section>;
}

function FloodPanel() {
    const sensor = useFloodSensorContext();
    const { connected, live, height, trend, last } = floodSummary(sensor, useNow());
    const current = live && height != null;
    const air = sensor.settings.mount === 'float' && sensor.settings.medium === 'air';
    const level = floodLevel(current ? height : null);
    let detail = connected ? 'Waiting for reading' : 'Sensor disconnected';
    if (live) detail = current ? sensorLabel(last) : 'No echo';
    else if (connected && last) detail = 'Signal lost';
    return <section className={styles.panel}>
        <Link to="/flood" className={styles.floodLink}>
        <div className={styles.head}><h2><Waves size={19} color="var(--water)" />{air ? 'Air test' : sensor.gated && !sensor.drops.size ? 'Floating sensor' : 'Flood level'}</h2><ChevronRight size={16} /></div>
        {(!sensor.gated || sensor.drops.size > 0) && <><div className={styles.depth}>
            <strong>{current ? formatFeet(height) : '— ft'}</strong>
            {current && !air && <b style={{ color: FLOOD_LEVELS.find(l => l.label === level.label)?.labelColor ?? 'var(--ok)' }}>{level.label}</b>}
        </div>
        <span>{detail}{trend && ' · ' + trend.direction.toLowerCase()}</span></>}
        </Link>
        <DropControl />
        {sensor.status !== 'connected' && <Link className={styles.more} to="/flood">Sensor connection <ArrowUpRight size={14} /></Link>}
    </section>;
}

export default function Live() {
    const { fireMap: { summary, scope, blocks }, videoSource, aircraftVideo, aircraft, analyzing, captureSnapshot, detection: { result, live }, detector } = useAppData();
    const [boxes, setBoxes] = useState(true);
    const [thermal, setThermal] = useState(false);
    const [message, setMessage] = useState('');
    const [expanded, setExpanded] = useState(false);
    const timer = useRef(null);
    const paused = detector.state === 'paused';
    const held = videoSource === 'file' && paused;
    const receiving = aircraft.previewFresh || aircraftVideo.fresh || held || (live && videoSource !== 'dji' && !paused);
    const active = live && detector.state === 'running' && !aircraftVideo.paused && receiving;

    const sensor = useFloodSensorContext();
    const [mode, setMode] = useState(initialMode);
    const alert = !!(active && result.primaryHazard);
    const panels = missionPanels(mode, alert || blocks.length > 0 || summary.fires.length > 0, sensor.status === 'connected');
    const currentView = panels.fire ? (panels.flood ? 'Fire + flood' : 'Fire') : panels.flood ? 'Flood' : 'General';
    function changeMode(key) {
        setMode(key);
        try { localStorage.setItem(preference, key); } catch { /* Session only */ }
    }

    async function capture() {
        clearTimeout(timer.current);
        setMessage('');
        const saved = await captureSnapshot();
        setMessage(saved ? 'Snapshot saved' : 'Capture failed');
        timer.current = setTimeout(() => setMessage(''), 3500);
    }

    return <div className={styles.layout}>
        <div className={styles.missionBar}>
            <div><strong>Mission view</strong>{mode === 'auto' && <span>Auto · {currentView}</span>}</div>
            <Segmented value={mode} options={modes} onChange={changeMode} />
            {!panels.fire && alert && <button className={styles.alert} onClick={() => changeMode(panels.flood ? 'both' : 'fire')}>{result.fire ? result.verification.title : 'Smoke detected'} · Show</button>}
            {!panels.flood && sensor.status === 'connected' && sensor.gated &&
                <button className={styles.prompt} onClick={() => changeMode(panels.fire ? 'both' : 'flood')}>
                    {sensor.drops.size ? 'Float deployed' : 'Float connected'} · Show</button>}
        </div>
        <div className={styles.primary}>
            <section className={styles.viewer + (expanded ? ' ' + styles.expanded : '')}
                onKeyDown={event => { if (event.key === 'Escape') setExpanded(false); }}>
                <div className={styles.videoBar}>
                    <h1><Video size={18} /> {sourceLabel(videoSource)}</h1>
                    <span className={receiving && !held ? styles.online : ''}>
                        {held ? 'Playback paused' : receiving ? videoSource === 'file' ? 'Playback' : 'Live' : 'No signal'}
                    </span>
                    <div className={styles.quickSwitch}>
                        <span>Fire detection</span><DetectorSwitch detector={detector} />
                    </div>
                </div>
                <CameraFeed key={videoSource} cameraOn={receiving} paused={paused} live={active}
                    mode={thermal && videoSource !== 'dji' ? 'thermal' : 'rgb'} showDetections={boxes && panels.fire} />
                <div className={styles.controls}>
                    <button onClick={capture} disabled={!active || analyzing}><Camera size={17} />{analyzing ? 'Saving…' : 'Snapshot'}</button>
                    {panels.fire && <button aria-pressed={boxes} onClick={() => setBoxes(!boxes)}><Scan size={17} /> Boxes</button>}
                    {videoSource !== 'dji' && <button aria-pressed={thermal} onClick={() => setThermal(!thermal)}>Thermal filter</button>}
                    <span role="status">{message}</span>
                    <button aria-label={expanded ? 'Exit expanded view' : 'Expand feed'} onClick={() => setExpanded(!expanded)}>
                        {expanded ? <Shrink size={18} /> : <Expand size={18} />}
                    </button>
                </div>
            </section>
            <Telemetry />
        </div>
        <aside className={styles.rail}>
            <div className={styles.hazards}>
                {panels.fire && <FirePanel detector={detector} active={active} result={result} />}
                {panels.flood && <FloodPanel />}
            </div>
            <section className={styles.map}>
                <Link className={styles.head} to="/map"><h2><Map size={18} />Mission map</h2>
                    {panels.fire && scope === 'zone' && summary.fires.length > 0 && <small>{summary.percent}% of roofs</small>}
                    <ArrowUpRight size={17} /></Link>
                <FieldMap compact layers={{ fire: panels.fire, street: panels.flood, sensors: panels.flood, flow: panels.flood }} />
            </section>
        </aside>
    </div>;
}
