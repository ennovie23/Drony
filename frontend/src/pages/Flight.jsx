import { Link } from 'react-router-dom';
import TopBar from '../components/shared/TopBar';
import AircraftReadings from '../components/shared/AircraftReadings';
import FlightWeather from '../components/shared/FlightWeather';
import { useLocation } from '../context/LocationContext';
import { useAppData } from '../context/AppDataContext';
import { Card, KeyValue, Chip } from '../components/ui';

const speed = value => value == null ? '—' : value.toFixed(1) + ' m/s';

export default function Flight() {
    const { aircraft: { flight, battery, connected }, videoSource } = useAppData();
    const { device, weather, weatherError } = useLocation();
    return <>
        <TopBar title="Flight status" subtitle={videoSource === 'dji' ? 'Phantom 4' : 'Aircraft telemetry requires the drone source'}
            actions={<Link to="/map">Aircraft map →</Link>} />
        <div className="workspace panelGrid">
            <div className="workspaceStack">
                <Card title="Flight telemetry" meta={<Chip tone={connected ? 'ok' : 'off'}>{connected ? 'Connected' : 'Disconnected'}</Chip>}>
                    <KeyValue rows={[
                        { label: 'Battery', value: battery == null ? '—' : <Chip tone={battery < 30 ? 'danger' : 'ok'}>{battery}%</Chip> },
                        { label: 'Flight mode', value: flight?.mode?.replaceAll('_', ' ') ?? '—' },
                        { label: 'Status', value: flight ? (flight.flying ? 'Flying' : 'On ground') : '—' },
                        { label: 'Motors', value: flight ? (flight.motorsOn ? 'On' : 'Off') : '—' },
                        { label: 'Ground speed', value: speed(flight?.speedMs) },
                        { label: 'Climb rate', value: speed(flight?.climbMs) },
                    ]} />
                </Card>
                <AircraftReadings />
            </div>
            <FlightWeather device={device} weather={weather} error={weatherError} />
        </div>
    </>;
}
