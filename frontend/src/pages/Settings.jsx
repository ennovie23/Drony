import { useState } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { Button, Card, Segmented, KeyValue } from '../components/ui';
import TopBar from '../components/shared/TopBar';
import DetectorControls from '../components/fire/DetectorControls';
import SensorSetup from '../components/flood/SensorSetup';
import { switchVideoSource } from '../hooks/useVideoUrl';
import { useAppData } from '../context/AppDataContext';
import { sourceLabel } from '../utils/aircraft';
import Testing from './Testing';
import styles from './Field.module.css';

const sections = ['camera', 'calibration', 'diagnostics', 'testing'];
const sources = ['dji', 'webcam', 'file'].map(key => ({ key, label: sourceLabel(key) }));

function FireProjectionSettings() {
    const { fireMap: { camera, setCamera }, aircraft: { flight } } = useAppData();
    const [draft, setDraft] = useState(camera);
    return <Card title="Fire map projection">
        <p className="muted">The Phantom 4 bridge supplies camera tilt, yaw and roll. Fire boxes are projected onto a flat surface at the elevation you specify.</p>
        <p>{Number.isFinite(flight?.cameraPitchDeg) ? 'Camera pitch ' + flight.cameraPitchDeg.toFixed(1) + '°' :
            'Waiting for gimbal telemetry. Use the updated Android bridge.'}</p>
        <form className={styles.projection} onSubmit={e => {
            e.preventDefault();
            setCamera({ horizontal: Number(draft.horizontal), aspect: Number(draft.aspect),
                groundOffset: Number(draft.groundOffset), delayMs: Number(draft.delayMs) });
        }}>
            <label>Horizontal field of view (°)
                <input type="number" required min="20" max="120" step="any" value={draft.horizontal}
                    onChange={e => setDraft({ ...draft, horizontal: e.target.value })} />
            </label>
            <label>Feed aspect ratio
                <select value={draft.aspect} onChange={e => setDraft({ ...draft, aspect: Number(e.target.value) })}>
                    <option value={16 / 9}>16∶9</option><option value={4 / 3}>4∶3</option>
                </select>
            </label>
            <label>Surface above takeoff (m)
                <input type="number" required min="-500" max="500" step="any" value={draft.groundOffset}
                    onChange={e => setDraft({ ...draft, groundOffset: e.target.value })} />
            </label>
            <label>Video delay relative to telemetry (ms)
                <input type="number" required min="0" max="2500" value={draft.delayMs}
                    onChange={e => setDraft({ ...draft, delayMs: e.target.value })} />
            </label>
            <Button size="sm" variant="primary" type="submit">Apply for session</Button>
        </form>
        <p className="muted">Using {camera.horizontal}°, surface {camera.groundOffset} m and delay {camera.delayMs} ms. Enter measured delay only. Zoom, terrain, roofs and variable latency can shift the estimate.</p>
        <p className="muted">For block coverage, aim at least 65° below horizontal and keep the entire fire box in frame across multiple observations.</p>
    </Card>;
}

function CameraSettings() {
    const { videoSource } = useAppData();
    const [status, setStatus] = useState('');
    async function change(next) {
        if (videoSource === next) return;
        setStatus('Switching…');
        setStatus(await switchVideoSource(next) ? '' : 'Could not switch source. Check the station connection.');
    }
    return <div className="panelGrid"><Card title="Camera source">
        <Segmented disabled={status === 'Switching…'} options={sources} value={videoSource} onChange={change} />
        <p className="muted">Switching cameras restarts fire analysis. Select Phantom 4 to receive the drone video and aircraft telemetry.</p>
        {status && <p role="status">{status}</p>}
        <Link to="/live">Open mission view →</Link>
    </Card><FireProjectionSettings /></div>;
}

function Diagnostics() {
    const { detector } = useAppData();
    const { aircraft, aircraftVideo, videoSource } = useAppData();
    return <div className="panelGrid">
        <Card title="Station and camera">
            <DetectorControls detector={detector} source={sourceLabel(videoSource)} />
            <KeyValue rows={[
                { label: 'Backend', value: detector.state === 'offline' ? 'Offline' : detector.state === 'unknown' ? 'Checking' : 'Online' },
                { label: 'Camera stream', value: aircraft.previewFresh || aircraftVideo.fresh ? 'Receiving' : 'Waiting' },
                { label: 'Aircraft link', value: aircraft.connected ? 'Receiving' : 'Disconnected' },
            ]} />
        </Card>
        <SensorSetup diagnostics />
    </div>;
}

export default function Settings() {
    const { section = 'camera' } = useParams();
    return <>
        <TopBar title="Station setup" />
        <div className="workspace setupWorkspace">
            <nav className="setupTabs" aria-label="Setup sections">
                {sections.map(item => <NavLink key={item} to={'/settings/' + item}
                    aria-current={section === item ? 'page' : undefined}
                    className={section === item ? 'chosen' : ''}>{item}</NavLink>)}
            </nav>
            {section === 'camera' && <CameraSettings />}
            {section === 'calibration' && <SensorSetup />}
            {section === 'diagnostics' && <Diagnostics />}
            {section === 'testing' && <Testing />}
        </div>
    </>;
}
