import { useState } from 'react';
import { Link } from 'react-router-dom';
import TopBar from '../components/shared/TopBar';
import DropControl from '../components/flood/DropControl';
import LiveSensor from '../components/flood/LiveSensor';
import SensorLocation from '../components/flood/SensorLocation';
import { SensorConnection } from '../components/flood/SensorSetup';
import { useFloodSensorContext } from '../context/FloodSensorContext';
import { sensorId } from '../utils/deployment';
import useNow from '../hooks/useNow';

export default function FloodAssessment() {
    const sensor = useFloodSensorContext();
    const now = useNow();
    const [choice, setChoice] = useState('');
    const nodes = [...new Set(sensor.readings.map(sensorId))];
    const active = nodes.includes(choice) ? choice : nodes[0];
    const readings = sensor.readings.filter(r => sensorId(r) === active);
    return <>
        <TopBar title="Flood monitoring" actions={<>
            {nodes.length > 1 && <select aria-label="Sensor" value={active} onChange={e => setChoice(e.target.value)}>
                {nodes.map(id => <option key={id}>{id}</option>)}
            </select>}
            <Link to="/settings/calibration">Calibration</Link>
            <Link to="/settings/diagnostics">Diagnostics</Link>
            <SensorConnection />
        </>} />
        <div className="workspace">
            <DropControl />
            {sensor.gated && !sensor.drops.size && sensor.problem && <p role="alert">{sensor.problem}</p>}
            {(!sensor.gated || sensor.drops.size > 0) && <LiveSensor sensor={{ ...sensor, readings }} now={now}
                location={<SensorLocation key={active} readings={readings} connected={sensor.status === 'connected'} now={now} />} />}
        </div>
    </>;
}
