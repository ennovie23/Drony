import { useState } from 'react';
import { contextLabel } from '../../utils/fireVerification';
import { Button, Card } from '../ui';
import styles from '../../pages/FireAssessment.module.css';

function maskLabel(value) {
    if (value == null) return 'Segmentation unavailable';
    if (value === 0) return 'No matching mask · Verify visually';
    return 'Flame mask · ' + (value < .01 ? '<0.01' : value.toFixed(2)) + '% of image';
}

export default function SceneReview({ streamUrl, source, ready }) {
    const [sample, setSample] = useState(null);
    const [busy, setBusy] = useState(false);
    async function review() {
        setBusy(true);
        setSample(null);
        try {
            const response = await fetch(new URL('/review', streamUrl), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                signal: AbortSignal.timeout(30000),
            });
            const data = await response.json();
            if (data.error) setSample({ error: data.error });
            else if (!response.ok || data.source !== source) setSample({ error: 'Source changed. Try again.' });
            else setSample(data);
        } catch {
            setSample({ error: 'Review unavailable. Check the local detector and optional models.' });
        } finally {
            setBusy(false);
        }
    }

    return <Card title="Single-frame review">
        <div className={styles.review}>
            <Button onClick={review} disabled={!ready || !streamUrl || busy}>
                {busy ? 'Checking frame…' : 'Analyze latest fire'}
            </Button>
            {!sample && !busy && <span className="muted">{ready ?
                'Review the strongest box in a frozen frame.' :
                'Available when a current fire box is visible.'}</span>}
            {sample?.error ? <span role="alert">{sample.error}</span> : sample && <>
                <strong>Frozen frame {sample.frameIndex} · {new Date(sample.timestamp).toLocaleTimeString()}</strong>
                {sample.jpeg && <img src={'data:image/jpeg;base64,' + sample.jpeg} alt="Sampled frame with cyan detector box and any matching mask outlined in yellow" />}
                <strong>{contextLabel(sample)}</strong>
                <span>Visual severity · {sample.severity || 'Unrated'}</span>
                <span>{maskLabel(sample.framePercent)}</span>
                <span>Nearby in image · {sample.objects?.join(', ') ||
                    (sample.objects ? 'No nearby objects recognized' : 'Context unavailable')}</span>
                <span className="muted">Yellow marks the mask inside the cyan box. Image overlap cannot establish ground area, exposure or safety. Review took {sample.elapsedMs} ms.</span>
                <Button size="sm" onClick={() => setSample(null)}>Dismiss</Button>
            </>}
        </div>
    </Card>;
}
