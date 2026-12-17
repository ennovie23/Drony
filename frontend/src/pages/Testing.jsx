import { useSearchParams } from 'react-router-dom';
import { Segmented } from '../components/ui';
import Instrument from './Instrument';
import DemoMap from './DemoMap';
import FireReplay from './FireReplay';
import FloodReplay from './FloodReplay';

const demos = [
    { key: 'replay', label: 'Floating sensor' },
    { key: 'fire', label: 'Fire' },
    { key: 'instruments', label: 'Aircraft' },
    { key: 'site', label: 'Site map' },
];

export default function Testing() {
    const [params, setParams] = useSearchParams();
    const demo = demos.find(d => d.key === params.get('demo'))?.key ?? 'replay';
    return <>
        <div style={{ overflowX: 'auto' }}><Segmented value={demo} options={demos} onChange={key => setParams({ demo: key }, { replace: true })} /></div>
        {demo === 'replay' ? <FloodReplay /> : demo === 'fire' ? <FireReplay /> : <>
            <strong>Simulation · Aircraft, flood modules and map positions are sample data.</strong>
            {demo === 'instruments' ? <Instrument /> : <DemoMap />}
        </>}
    </>;
}
