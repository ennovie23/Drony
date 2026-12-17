import { centimetres, formatFeet } from '../../utils/feet';
import { useState } from 'react';
import { Button } from '../ui';
import { DEFAULT_SETTINGS, multiplierFromDepth, sourceLabel, staleAfter } from '../../utils/floodSensor';
import styles from './LiveSensor.module.css';

const displayFactor = (factor) => String(Number(factor.toPrecision(8)));

export default function WaterCalibration({ factor, probeDepthCm, reading, onApply }) {
    const [draft, setDraft] = useState(displayFactor(factor));
    const [depth, setDepth] = useState('');
    const rawCm = reading?.distanceCm;
    const measuredFactor = multiplierFromDepth(centimetres(Number(depth)), probeDepthCm, rawCm);
    const manualFactor = Number(draft);
    const canApply = draft !== displayFactor(factor) && Number.isFinite(manualFactor) && manualFactor > 0;

    return (
        <fieldset className={styles.calibration}>
            <legend>Water calibration</legend>
            <p className={styles.formula}>Depth (ft) = raw reading (ft) × {displayFactor(factor)} + {formatFeet(probeDepthCm, 4)}</p>
            <p>{rawCm == null ? 'Waiting for a live echo.' : `${sourceLabel(reading)} · Raw ${formatFeet(rawCm, 4)} · Depth ${formatFeet(rawCm * factor + probeDepthCm)}`}</p>
            <div className={styles.calibrationRow}>
                <label className={styles.field}>
                    <span className={styles.fieldLabel}>Water multiplier</span>
                    <span className={styles.inputWrap}>
                        <input className={styles.input} type="number" step="any" min="0" value={draft}
                            onChange={(e) => setDraft(e.target.value)} />
                    </span>
                </label>
                <Button size="sm" disabled={!canApply} onClick={() => onApply(manualFactor)}>Apply multiplier</Button>
                <Button size="sm" disabled={factor === DEFAULT_SETTINGS.waterMultiplier && draft === displayFactor(factor)}
                    onClick={() => {
                        setDraft(displayFactor(DEFAULT_SETTINGS.waterMultiplier));
                        onApply(DEFAULT_SETTINGS.waterMultiplier);
                    }}>Restore default</Button>
            </div>
            <div className={styles.calibrationRow}>
                <label className={styles.field}>
                    <span className={styles.fieldLabel}>Measured pool depth</span>
                    <span className={styles.inputWrap}>
                        <input className={styles.input} type="number" step="any" min="0" value={depth}
                            onChange={(e) => setDepth(e.target.value)} />
                        <span className={styles.inputUnit}>ft</span>
                    </span>
                </label>
                <Button size="sm" disabled={measuredFactor == null} onClick={() => {
                    if (Date.now() - reading.timestamp < staleAfter(reading)) onApply(measuredFactor);
                }}>Calibrate from depth</Button>
            </div>
            <p className={styles.hint}>{depth && centimetres(Number(depth)) <= probeDepthCm
                ? 'Pool depth must be greater than probe depth.'
                : 'Measure from the surface to the bottom at the probe. Calibrate when the raw reading is steady.'}</p>
        </fieldset>
    );
}
