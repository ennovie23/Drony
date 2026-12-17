import { Link } from 'react-router-dom';
import { TrendingDown, TrendingUp, Minus } from 'lucide-react';
import styles from './LiveSensor.module.css';
import { Card, Chip, KeyValue } from '../ui';
import LineChart from '../shared/LineChart';
import FloodGauge from './FloodGauge';
import { floodSummary, secondsAgo, sourceLabel, trueDistance } from '../../utils/floodSensor';
import { feet, feetLevels, formatFeet } from '../../utils/feet';
import { FLOOD_LEVELS, floodLevel } from '../ui/tones';

const time = (point) => new Date(point.timestamp).toLocaleTimeString('en-GB', { hour12: false });

export default function LiveSensor({ sensor, now, location }) {
    const { connected, live, last, points, height, trend } = floodSummary(sensor, now);
    const current = live && height != null;
    const level = floodLevel(current ? height : null);
    const values = points.map(p => feet(p.heightCm));
    const max = Math.max(feet(level.next?.value ?? 50), ...values) * 1.12;
    const Trend = trend?.direction === 'RISING' ? TrendingUp : trend?.direction === 'FALLING' ? TrendingDown : Minus;
    let state = 'Disconnected';
    if (connected && !last) state = 'Waiting for data';
    else if (connected && !live) state = 'Signal lost';
    else if (live) state = current ? level.label : 'No echo';
    const { settings, storage, problem } = sensor;
    const air = settings.mount === 'float' && settings.medium === 'air';

    return (
        <section className={styles.section} aria-label="Live flood sensor">
            {(problem || storage.error) && <p role="alert" className={styles.notice}>{problem || storage.error}</p>}
            {air && <p className={styles.notice}>Air test active. <Link to="/settings/calibration">Change medium</Link></p>}
            <div className={styles.top}>
                <Card title={air ? 'Air test' : 'Water level'} meta={<Chip tone={level.tone}>{state}</Chip>}>
                    <div className={styles.levelBody}>
                        <FloodGauge height={current ? height : null} />
                        <div className={styles.levelFacts}>
                            <div role="status" className={styles.height}>{current ? feet(height).toFixed(2) : '—'}<span className={styles.unit}>ft</span></div>
                            <div className={styles.heightCap}>{sourceLabel(last)} {last && ' · ' + secondsAgo(now - last.timestamp)}</div>
                            <div className={styles.rate}>
                                <Trend size={19} /> {trend ? trend.direction.toLowerCase() : 'Trend unavailable'}
                            </div>
                            {trend && trend.direction !== 'STEADY' && <span>{formatFeet(Math.abs(trend.ratePerMin), 3)}/min</span>}
                            {level.next && <p>{formatFeet(level.next.value - height)} below {level.next.label.toLowerCase()}</p>}
                            {!current && <p className="muted">A fresh echo is needed to measure the level.</p>}
                        </div>
                    </div>
                    <KeyValue rows={[
                        { label: 'Sensor distance', value: current ? formatFeet(trueDistance(last.distanceCm, settings)) : '—' },
                        { label: 'Readings saved this session', value: storage.saved },
                    ]} />
                </Card>
                <Card title="Level trend" meta={values.length + ' readings'} className={styles.chartCard}>
                    {values.length > 1 ? <LineChart
                        series={[{ id: 'height', values, color: 'var(--water)', fill: true }]}
                        thresholds={feetLevels(FLOOD_LEVELS).filter(l => l.value <= max)}
                        min={Math.min(0, ...values)} max={max} unit=" ft" height={260} width={620} fontSize={12}
                        xLabels={[time(points[0]), time(points.at(-1))]}
                    /> : <p className={styles.empty}>Waiting for two valid readings</p>}
                </Card>
            </div>
            {location}
        </section>
    );
}
