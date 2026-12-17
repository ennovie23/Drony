import { useState } from 'react';
import { Button, Card, Segmented } from '../ui';
import { useFloodSensorContext } from '../../context/FloodSensorContext';
import { serialSupported } from '../../utils/floodSerial';
import { floodSummary, sensorHealth, waterMultiplier } from '../../utils/floodSensor';
import { centimetres, feet } from '../../utils/feet';
import useNow from '../../hooks/useNow';
import StatusDot from '../shared/StatusDot';
import DropControl from './DropControl';
import WaterCalibration from './WaterCalibration';
import styles from './LiveSensor.module.css';

const mounts = [{ key: 'float', label: 'Floating' }, { key: 'fixed', label: 'Fixed above' }];
const mediums = [{ key: 'water', label: 'Water' }, { key: 'air', label: 'Air (desk test)' }];

export function SensorConnection() {
    const sensor = useFloodSensorContext();
    if (!serialSupported()) return <span>USB requires desktop Chrome or Edge.</span>;
    if (sensor.status === 'connected') return <Button onClick={sensor.disconnect}>Disconnect sensor</Button>;
    return <Button variant="primary" onClick={sensor.connect} disabled={sensor.status === 'connecting'}>Connect sensor</Button>;
}

function DistanceSetting({ label, value, onApply, min, onPending }) {
    const [draft, setDraft] = useState(String(+feet(value).toFixed(5)));
    const valid = draft !== '' && Number.isFinite(+draft) && centimetres(+draft) >= min;
    return <div className="actionsRow">
        <label className={styles.field}>
            {label} (ft)
            <span className={styles.inputWrap}>
                <input type="number" step="any" min={feet(min)} value={draft} className={styles.input}
                    onChange={e => {
                        setDraft(e.target.value);
                        onPending?.(e.target.value === '' || +e.target.value !== +feet(value).toFixed(5));
                    }} />
            </span>
        </label>
        <Button disabled={!valid || +draft === +feet(value).toFixed(5)} onClick={() => {
            onApply(centimetres(+draft));
            onPending?.(false);
        }}>Apply</Button>
    </div>;
}

export default function SensorSetup({ diagnostics = false }) {
    const sensor = useFloodSensorContext();
    const { settings, setSettings, problem } = sensor;
    const [probePending, setProbePending] = useState(false);
    const now = useNow();
    const { live, last } = floodSummary(sensor, now);
    const health = sensorHealth({ ...sensor, last: [...sensor.receivers.values()].sort((a,b) => b.timestamp - a.timestamp)[0], now });
    const factor = waterMultiplier(settings);
    const floating = settings.mount === 'float';
    return <Card title={diagnostics ? 'Flood sensor diagnostics' : 'Sensor calibration'} meta={<SensorConnection />} className={styles.settings}>
        {problem && <p className={styles.notice} role="alert">{problem}<button className={styles.dismiss} onClick={sensor.clearProblem}>Dismiss</button></p>}
        {diagnostics ? <>
            <strong>{health.verdict.text}</strong>
            <ul className={styles.checks}>{health.rows.map(row => <li className={styles.check} key={row.label}>
                <StatusDot tone={row.tone} /><span>{row.label}</span><span className="muted">{row.detail}</span>
            </li>)}</ul>
        </> : <>
            <div className={styles.field}>Sensor mount
                <Segmented options={mounts} value={settings.mount} onChange={mount => { setProbePending(false); setSettings({ mount }); }} />
            </div>
            {floating ? <>
                <div className={styles.field}>Sound travels through
                    <Segmented options={mediums} value={settings.medium} onChange={medium => setSettings({ medium })} />
                </div>
                <DistanceSetting key="probe" onPending={setProbePending} label="Probe depth below surface" min={0} value={settings.probeDepthCm}
                    onApply={probeDepthCm => setSettings({ probeDepthCm })} />
                {probePending && <span role="status">Apply the probe depth before calibrating.</span>}
                <DropControl />
                {settings.medium === 'water' ?
                    <WaterCalibration key={factor} factor={factor} probeDepthCm={settings.probeDepthCm}
                        reading={live && !probePending ? last : null} onApply={waterMultiplier => setSettings({ waterMultiplier })} /> :
                    <span>Test distance = raw reading + probe depth</span>}
            </> : <>
                <DistanceSetting key="reference" label="Height to dry ground" min={1} value={settings.referenceCm}
                    onApply={referenceCm => setSettings({ referenceCm })} />
                <span>Water level = height to dry ground − reading</span>
            </>}
        </>}
    </Card>;
}
