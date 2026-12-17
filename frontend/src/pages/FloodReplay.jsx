import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Pause, Play, RotateCcw } from 'lucide-react';
import { Button } from '../components/ui';
import FieldMap from '../components/shared/FieldMap';
import { interval, locateReplay, original, positionAt, preview, replayFrame, trackAt } from '../utils/floodReplay';
import { formatFeet } from '../utils/feet';
import { FLOOD_CM } from '../utils/floodMotion';
import styles from './FloodReplay.module.css';

const clock = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const layers = { aircraft: false };

export default function FloodReplay() {
    const [locations, setLocations] = useState(null);
    const [track, setTrack] = useState(original);
    const { duration, points: route } = track;
    const request = useRef(0);
    const [message, setMessage] = useState('');
    const [time, setTime] = useState(preview);
    const [intro, setIntro] = useState(true);
    const [held, setHeld] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [rate, setRate] = useState(8);
    const [peak, setPeak] = useState(5);
    const [spatial, setSpatial] = useState(true);
    const [follow, setFollow] = useState(true);
    const stopFollowing = useCallback(() => setFollow(false), []);
    const tick = Math.floor(time / interval) * interval;
    const frame = useMemo(() => locations && replayFrame(held ? [] : locations, tick, peak), [locations, tick, peak, held]);
    const done = time >= duration;
    useEffect(() => {
        let active = true;
        locateReplay().then(points => { if (active) setLocations(points); })
            .catch(() => { if (active) setLocations(false); });
        return () => { active = false; };
    }, []);
    useEffect(() => {
        if (!playing || done) return;
        let last = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            const delta = Math.min(250, now - last) * rate / 1000;
            last = now;
            setTime(t => Math.min(duration, t + delta));
        }, 66);
        return () => clearInterval(timer);
    }, [playing, rate, done, duration]);

    async function chooseStreet(point) {
        const id = ++request.current;
        setMessage('Loading street…');
        setPlaying(false);
        try {
            const next = point ? await trackAt(point) : original;
            const samples = await locateReplay(undefined, next);
            if (id !== request.current) return;
            setTrack(next);
            setLocations(samples);
            setMessage('');
            setIntro(true);
            setFollow(true);
            setTime(held ? 0 : point ? Math.ceil(next.duration / (2 * interval)) * interval : preview);
        } catch (error) {
            if (id === request.current) setMessage(error.message);
        }
    }
    function seek(value) {
        setIntro(false);
        setPlaying(false);
        setFollow(true);
        setTime(value);
    }
    function play() {
        if (intro || done) seek(0);
        setPlaying(intro || done || !playing);
    }

    if (!frame) return <p role="status">{locations === false ?
        'Cannot load the local street archive. Check manila.pmtiles and reload.' : 'Matching the route to downloaded streets…'}</p>;
    const sample = frame.readings.at(-1);
    const road = frame.analysis.latest.get(sample?.node);
    const flow = frame.analysis.flows[0];
    const streets = new Map();
    for (const s of frame.analysis.streets) if (!streets.has(s.name)) streets.set(s.name, s);
    const running = playing && !done;
    return <div className={styles.card}>
        <div className={styles.header}>
            <h2>Flood simulation</h2>
            <span>Tap a street to move the replay · Sample data only</span>
        </div>
        <div className={styles.layout}>
            <div className={styles.stage}>
                <div className={styles.map}>
                    <FieldMap inspect replay={frame} route={route} position={positionAt(time, track)} onPick={chooseStreet}
                        spatial={spatial} setSpatial={setSpatial} follow={follow} stopFollowing={stopFollowing} layers={layers} />
                    <div className={styles.badge}>SIM · {held ? 'Awaiting drop' : intro ? 'Preview' : done ? 'Complete' : running ? 'Playing' : 'Paused'}</div>
                    {message && <span className={styles.message} role="status">{message}</span>}
                    {!follow && <Button size="sm" className={styles.follow} onClick={() => setFollow(true)}>
                        <LocateFixed /> Follow float
                    </Button>}
                </div>
                <div className={styles.controls}>
                    {held ? <>
                        <Button size="sm" variant="primary" onClick={() => {
                            setHeld(false);
                            seek(0);
                            setPlaying(true);
                        }}>Confirm simulated drop</Button>
                        <Button size="sm" onClick={() => {
                            setHeld(false);
                            setIntro(true);
                            setTime(track === original ? preview : Math.floor(duration / 2));
                        }}>Cancel</Button>
                    </> : <>
                        <input className={styles.timeline} type="range" aria-label="Replay time" min="0" max={duration}
                            step="1" value={Math.floor(time)} onChange={e => seek(Number(e.target.value))} />
                        <Button variant="primary" size="sm" onClick={play}>
                            {running ? <Pause /> : <Play />}
                            {intro ? 'Start replay' : done ? 'Replay' : running ? 'Pause' : time ? 'Resume' : 'Play'}
                        </Button>
                        <Button size="sm" onClick={() => seek(0)} aria-label="Reset replay" title="Reset replay"><RotateCcw /></Button>
                        <span>{clock(time)} / {clock(duration)}</span>
                    </>}
                    <select aria-label="Replay speed" value={rate} onChange={e => setRate(Number(e.target.value))}>
                        {[1, 4, 8, 16].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
                    </select>
                </div>
            </div>
            <aside className={styles.info}>
                <div>
                    {held ? <>
                        <strong>Float attached to drone</strong>
                        <p>Readings are on hold. Confirm the simulated drop after water entry to start the replay.</p>
                    </> : <>
                        <strong>{track.name || road?.name || road?.reason}</strong>
                        {track.name && <p>Custom route · {road?.reason ?? 'Simulated direction follows the mapped road.'}</p>}
                        <div className={styles.metrics}>
                            <div>Depth<b>{formatFeet(sample.measuredCm)}</b></div>
                            <div>Drift<b>{flow?.direction ?? 'Gathering fixes'}</b></div>
                            <div>Speed<b>{flow ? flow.speed.toFixed(2) + ' m/s' : '—'}</b></div>
                        </div>
                        <Button size="sm" onClick={() => { seek(0); setHeld(true); }}>Practice drop</Button>
                    </>}
                </div>
                <div>
                    {track.name && <div className={styles.zoneTitle}>
                        <Button size="sm" onClick={() => chooseStreet(null)}>Original route</Button>
                    </div>}
                    <label>Peak depth <b>{peak.toFixed(1)} ft</b>
                        <input type="range" min="1" max="8" step="0.5" value={peak}
                            onChange={e => setPeak(Number(e.target.value))} />
                    </label>
                    <p>Two readings at or above {formatFeet(FLOOD_CM)} flag a street. GPS updates every {interval} simulated seconds.</p>
                </div>
                <div>
                    <strong>Likely flooded streets ({streets.size})</strong>
                    {[...streets.values()].map(s => <div className={styles.street} key={s.name}>
                        <span>{s.name}</span><b>{formatFeet(s.height)}</b>
                    </div>)}
                    {!streets.size && <p>No matching readings yet.</p>}
                </div>
                <div>
                    <div className={styles.legend}><i /> Estimated water <i /> Drift</div>
                    <p>{spatial ? 'Zoom in or right-drag to tilt. Water follows the sampled depth across an assumed 7 m width. Building heights are approximate.' :
                        'The dashed line shows the route. Select 3D to see estimated water height.'}</p>
                </div>
            </aside>
        </div>
    </div>;
}
