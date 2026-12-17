import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw } from 'lucide-react';
import { Button, Segmented } from '../components/ui';
import { WeatherReadings } from '../components/shared/FireOutlook';
import FieldMap from '../components/shared/FieldMap';
import { blockColors, blockFrame, exampleBlock, selectBlock } from '../utils/cityBlocks';
import { DEFAULT_SETTINGS } from '../utils/floodSensor';
import styles from './FloodReplay.module.css';

const stages = [
    { title: 'Smoke only', smoke: 82, score: 24 },
    { title: 'Minor', trend: 'Growing', fire: 81, smoke: 85, score: 44 },
    { title: 'Moderate', trend: 'Growing', fire: 89, smoke: 88, score: 68 },
    { title: 'Severe', trend: 'Growing', fire: 96, smoke: 94, score: 92 },
    { title: 'Moderate', trend: 'Declining', fire: 83, smoke: 78, score: 55 },
    { title: 'No detection', score: 0 },
];
const scenarios = {
    east: { wind: 5, gust: 8, windDirection: 270, rain: 0, temp: 32 },
    west: { wind: 8, gust: 13, windDirection: 90, rain: 1.6, temp: 27 },
    calm: { wind: .2, gust: .6, rain: 0, temp: 29 },
};
const presets = [{ key: 'east', label: 'Eastward' }, { key: 'west', label: 'Westward' }, { key: 'calm', label: 'Calm' }];
const growth = [0, .18, .55, 1, .35, 0];
const emptySensor = {
    readings: [], settings: DEFAULT_SETTINGS, analysis: { flows: [], streets: [] }, onlineMap: false, now: 0,
};

export default function FireReplay() {
    const [index, setIndex] = useState(3);
    const [running, setRunning] = useState(false);
    const [spatial, setSpatial] = useState(true);
    const [intro, setIntro] = useState(true);
    const [scenario, setScenario] = useState('east');
    const [coverage, setCoverage] = useState(50);
    const [site, setSite] = useState(null);
    const [message, setMessage] = useState('');
    const focus = useMemo(() => site && ({ points: site.group[0].rings[0], test: true }), [site]);
    const request = useRef(0);
    const stage = coverage ? stages[index] : stages.at(-1);
    const replay = useMemo(() => site && ({
        ...emptySensor, ...blockFrame(site, stage, Math.round(coverage * growth[index]), scenarios[scenario]),
    }), [site, coverage, stage, index, scenario]);
    useEffect(() => {
        let active = true;
        selectBlock(exampleBlock).then(rows => {
            if (active && !request.current) setSite(rows);
        }).catch(() => { if (active) setMessage('Could not load the local street blocks.'); });
        return () => { active = false; };
    }, []);

    async function chooseBlock(point, hitId) {
        const id = ++request.current;
        try {
            const rows = await selectBlock(point, hitId);
            if (id !== request.current) return;
            setSite(rows);
            setMessage('');
            setIndex(3);
            if (!coverage) setCoverage(50);
            setIntro(true);
            setRunning(false);
        } catch (error) {
            if (id === request.current) setMessage(error.message);
        }
    }
    useEffect(() => {
        if (!message || !site) return;
        const timer = setTimeout(() => setMessage(''), 3000);
        return () => clearTimeout(timer);
    }, [message, site]);
    const done = index === stages.length - 1;
    useEffect(() => {
        if (running && !done) {
            const id = setTimeout(() => setIndex(i => i + 1), 3500);
            return () => clearTimeout(id);
        }
    }, [index, running, done]);
    function seek(i) {
        setIndex(i);
        setIntro(false);
        setRunning(false);
    }
    const playing = running && !done;
    if (!site) return <p role="status">{message || 'Loading street blocks…'}
        {message && <Button onClick={() => chooseBlock(exampleBlock)}>Retry</Button>}</p>;
    const downwind = replay.zones.filter(z => z.level === 'downwind').length;
    const nearby = replay.zones.length - 1 - downwind;
    return <div className={styles.card}>
        <div className={styles.header}>
            <h2>Fire simulation</h2><span>Tap inside any street block · Sample data only</span>
        </div>
        <div className={styles.layout + ' ' + styles.fireLayout}>
            <div className={styles.stage}>
                <div className={styles.map}>
                    <FieldMap inspect replay={replay} preferred={site.point} onPick={chooseBlock} focus={focus} spatial={spatial} setSpatial={setSpatial} />
                    <div className={styles.badge}>SIM · {stage.title} · {replay.percent}%</div>
                    {message && <span className={styles.message} role="status">{message}</span>}
                </div>
                <div className={styles.controls}>
                    <input type="range" className={styles.timeline} aria-label="Fire stage" min={0} max={stages.length - 1}
                        value={index} onChange={e => seek(Number(e.target.value))} />
                    <Button size="sm" variant="primary" onClick={() => {
                        if (intro || done) seek(0);
                        setRunning(!playing);
                    }}>
                        {playing ? <Pause /> : <Play />}{playing ? 'Pause' : intro ? 'Start replay' : done ? 'Replay' : 'Play'}
                    </Button>
                    <Button size="sm" onClick={() => seek(0)} aria-label="Reset fire replay"><RotateCcw /></Button>
                    <span>{index + 1}/{stages.length} · {stage.title}</span>
                </div>
            </div>
            <aside className={styles.info}>
                <div>
                    <div className={styles.zoneTitle}><strong>Selected block</strong><b>{replay.percent}% affected</b></div>
                    <span>{site.name}</span>
                    <label className={styles.coverage}>Peak coverage <b>{coverage}%</b>
                        <input type="range" min="0" max="100" step="5" aria-label="Peak coverage" value={coverage}
                            onChange={e => { setCoverage(Number(e.target.value)); seek(3); setIntro(true); }} />
                    </label>
                    <p>The color shows the status of the entire block. Coverage is the simulated share of its area.</p>
                </div>
                <div>
                    <div className={styles.zoneTitle}><strong>Block status</strong><span>{stage.trend}</span></div>
                    <div className={styles.blockKey}>
                        <span><i style={{ background: replay.zones[0].color }} />{stage.title}</span>
                        <span><i style={{ background: blockColors.downwind }} />Downwind <b>{downwind}</b></span>
                        <span><i style={{ background: blockColors.nearby }} />Nearby <b>{nearby}</b></span>
                    </div>
                    <p>Orange and yellow flag exposed blocks. Only the selected block has a simulated incident.</p>
                </div>
                <div>
                    <div className={styles.zoneTitle}><strong>Simulated weather</strong></div>
                    <Segmented options={presets} value={scenario} onChange={setScenario} />
                    <WeatherReadings conditions={scenarios[scenario]} />
                    <p>Wind changes which neighboring blocks are downwind. Exposure does not predict ignition.</p>
                </div>
                <div>
                    <strong>Simulated detection</strong>
                    <div className={styles.metrics}>
                        <div>Fire<b>{replay.percent ? stage.fire + '%' : '—'}</b></div>
                        <div>Smoke<b>{stage.smoke ? stage.smoke + '%' : '—'}</b></div>
                        <div>Threat<b>{stage.score}/100</b></div>
                    </div>
                    <Button size="sm" onClick={() => {
                        setScenario('east');
                        setCoverage(50);
                        chooseBlock(exampleBlock);
                    }}>Default block</Button>
                </div>
            </aside>
        </div>
    </div>;
}
