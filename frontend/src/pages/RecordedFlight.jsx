import { useEffect, useMemo, useRef, useState } from 'react';
import FieldMap from '../components/shared/FieldMap';
import { createBlockLookup } from '../utils/cityBlocks';
import { DEFAULT_SETTINGS } from '../utils/floodSensor';
import { cameraDefaults } from '../utils/fireMap';
import { readRecording, replayBlocks, replayStep } from '../utils/recordedFlight';
import styles from './RecordedFlight.module.css';

const empty = { readings: [], settings: DEFAULT_SETTINGS, analysis: { flows: [], streets: [] }, onlineMap: false };

function Playback({ pair: { log, url } }) {
    const [now, setNow] = useState(0);
    const [simulate, setSimulate] = useState(false);
    const [fov, setFov] = useState(String(cameraDefaults.horizontal));
    const [spatial, setSpatial] = useState(false);
    const [blocks, setBlocks] = useState(null);
    const [error, setError] = useState('');
    const [lookup] = useState(() => createBlockLookup());
    const last = useRef(null);
    const step = useMemo(() => replayStep(log, now, simulate, Number(fov)), [log, now, simulate, fov]);
    function reset() {
        last.current = null;
        setBlocks(null);
    }
    useEffect(() => {
        let active = true;
        replayBlocks(step, last.current, lookup).then(value => {
            if (active) {
                last.current = value;
                setBlocks(value);
            }
        });
        return () => { active = false; };
    }, [step, lookup]);
    const current = blocks && blocks.at === step.at && step.points.length ? blocks : null;
    const replay = { ...empty, now, aircraft: step.aircraft, sightlines: step.points,
        fires: step.points, ...current?.overlays };
    const first = log.frames.find(f => f.fireDetected);
    const player = useRef(null);
    const mapped = simulate || log.poses.length > 0;
    return <>
        <div className={styles.head}>
            <strong>{simulate ? 'Simulated GPS · Hovering at 45 m, looking straight down' :
                mapped ? 'Recorded telemetry · Estimated locations' : 'Video only · No flight telemetry'}</strong>
            {!log.poses.length && <label><input type="checkbox" checked={simulate}
                onChange={e => { reset(); setSimulate(e.target.checked); }} /> Simulate a hover</label>}
            {mapped && <label>Horizontal field of view (°) <input type="number" min="20" max="120" value={fov}
                onChange={e => { reset(); setFov(e.target.value); }} /></label>}
        </div>
        <div className={styles.layout}>
            <div>
                <div className={styles.video}>
                    <video ref={player} controls muted playsInline src={url}
                        onTimeUpdate={e => setNow(Math.round(e.target.currentTime*1000))}
                        onSeeking={reset} onError={() => setError('Use a browser-compatible recording such as H.264 MP4.')} />
                    {step.frame?.boxes.filter(b => !b.held).map((b,i) =>
                        <span key={i} className={styles.box} style={{ left: b.bboxX1+'%', top: b.bboxY1+'%',
                            width: (b.bboxX2-b.bboxX1)+'%', height: (b.bboxY2-b.bboxY1)+'%',
                            borderColor: b.label === 'fire' ? '#ffad40' : '#8edfff' }} />)}
                </div>
                <div className={styles.head}>
                    <strong>{step.result?.verification?.title ?? (step.result?.smoke ? 'Smoke' : step.result ? 'No detection' : 'Waiting for analysis')}</strong>
                    {step.result?.fire && <span>{step.result.fire.confidence}% confidence</span>}
                    {first && <button onClick={() => { player.current.currentTime = first.ready/1000; }}>First fire candidate</button>}
                </div>
                {error && <p role="alert">{error}</p>}
                <p>{log.frames.length} sampled frames · {log.weights} · Boxes follow the latest completed analysis.</p>
            </div>
            <div>
                {mapped ? <div className={styles.map}>
                    <FieldMap replay={replay} preferred={step.aircraft} spatial={spatial} setSpatial={setSpatial} />
                </div> : <div className={styles.placeholder}>Enable a simulated hover to test the map with this recording.</div>}
                <p><strong>{step.status}</strong></p>
                {current?.blocks.map(b => <p key={b.id}>{b.label}</p>)}
                <p>Coverage estimates assume flat ground. Seeking clears block history. Replay results never enter the live map.</p>
            </div>
        </div>
    </>;
}

export default function RecordedFlight() {
    const [pair, setPair] = useState(null);
    const [error, setError] = useState('');
    const request = useRef(0);
    const selected = useRef({});
    useEffect(() => () => { if (pair) URL.revokeObjectURL(pair.url); }, [pair]);
    useEffect(() => () => { request.current++; }, []);
    async function open(event) {
        const token = ++request.current;
        selected.current[event.target.name] = event.target.files[0];
        const { video, file } = selected.current;
        setError('');
        setPair(null);
        try {
            if (!video || !file) return;
            const log = await readRecording(video, file);
            if (token === request.current) setPair({ log, url: URL.createObjectURL(video) });
        } catch (e) {
            if (token === request.current) setError(e.message);
        }
    }
    return <section className={styles.card}>
        <div className={styles.head}>
            <h2>Recorded flight</h2>
            <label className={styles.pick}>Video<input type="file" name="video" accept="video/*" onChange={open} /></label>
            <label className={styles.pick}>Analysis<input type="file" name="file" accept=".json" onChange={open} /></label>
        </div>
        {error && <p role="alert">{error}</p>}
        {pair && <Playback key={pair.url} pair={pair} />}
        <details open={!pair}>
            <summary>Prepare a recording locally</summary>
            <p>From the Drony folder, run this once with the path to your constant-frame-rate video. Analysis takes about as long as playback.</p>
            <code>python backend/ML/replay_flight.py "flight.mp4"</code>
            <p>For recorded GPS and camera angles, append <code>--poses "poses.json"</code>. Use video-relative milliseconds and altitude above ground.</p>
            <p>The analysis is saved in your working folder. To keep both files together, run the command from the video folder or use <code>--output "folder/flight.drony.json"</code>.</p>
            <p>Choose the video and the generated .drony.json above. Files stay on this device. You can test with <code>backend/ML/test_video/moderate.mp4</code>.</p>
        </details>
    </section>;
}
