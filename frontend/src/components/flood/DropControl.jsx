import { useFloodSensorContext } from '../../context/FloodSensorContext';
import { staleAfter } from '../../utils/floodSensor';
import { Button } from '../ui';
import useNow from '../../hooks/useNow';
import styles from './DropControl.module.css';

export default function DropControl() {
    const { receivers, drops, gated, status, changeDrop, readings } = useFloodSensorContext();
    const now = useNow();
    if (!gated) return null;
    return <div className={styles.box}>
        {!receivers.size && <div className={styles.row}>
            <span><b>Awaiting drop</b>{status === 'connected' ? 'Waiting for sensor signal' : 'Connect the receiver first'}</span>
            <Button size="sm" disabled>Confirm drop</Button>
        </div>}
        {[...receivers].map(([id, last]) => {
            const active = drops.has(id);
            const fresh = now - last.timestamp < staleAfter(last);
            return <div className={styles.row} key={id}>
                <span><b>{id} · {active ? 'Deployed' : 'Awaiting drop'}</b>
                    {!fresh ? 'Signal lost' : !active ? 'Readings on hold' :
                        !readings.some(r => r.node === last.node) ? 'Waiting for next reading' : 'Monitoring water'}</span>
                <Button size="sm" variant={active ? 'default' : 'primary'} disabled={!fresh && !active}
                    onClick={() => changeDrop(id, !active)}>{active ? 'End monitoring' : 'Confirm drop'}</Button>
            </div>;
        })}
        {(!receivers.size || drops.size < receivers.size) &&
            <small>Confirm after water entry to start recording.</small>}
    </div>;
}
