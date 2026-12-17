import { useAppData } from '../../context/AppDataContext';
import { Card, KeyValue } from '../ui';

import { coordinates } from '../../utils/aircraft';

const unit = (n, suffix, places = 1) => n == null ? 'Unavailable' : `${n.toFixed(places)} ${suffix}`;

export default function AircraftReadings() {
    const { aircraft } = useAppData();
    const { flight, connected } = aircraft;
    const position = [
        { label: 'Aircraft coordinates', value: coordinates(flight) },
        { label: 'Altitude above takeoff', value: unit(flight?.altitudeM, 'm') },
        { label: 'Distance from home', value: unit(flight?.distanceHomeM, 'm') },
        { label: 'Aircraft heading', value: unit(flight?.headingDeg, '°') },
        { label: 'GPS signal level', value: flight?.gpsLevel == null ? 'Unavailable' : `${flight.gpsLevel} / 5` },
        { label: 'Satellites', value: flight?.satellites ?? 'Unavailable' },
    ];
    return <Card title="Aircraft position"
        meta={connected ? (flight ? 'Receiving' : 'Waiting for flight state') : 'No recent telemetry'}>
        <KeyValue rows={position} />
    </Card>;
}
