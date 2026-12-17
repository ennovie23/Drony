import { useEffect, useMemo, useState } from 'react';
import { analyzeFlood, usableFix, waterMode } from '../utils/floodMotion';
import { streetAt } from '../utils/streetMap';
import useNow from './useNow';

const matches = new WeakMap();

async function matchReading(sample) {
    if (!matches.has(sample)) {
        matches.set(sample, streetAt(sample.gps).catch(() => ({ reason: 'Street data unavailable' })));
    }
    return [sample, await matches.get(sample)];
}

export default function useFloodMap({ readings, settings, status }) {
    const [matched, setMatched] = useState(() => new Map());
    const now = useNow();
    useEffect(() => {
        let current = true;
        const valid = readings.filter(r => r.node && r.waterSample && usableFix(r));
        Promise.all(valid.map(matchReading)).then(rows => {
            if (current) setMatched(new Map(rows));
        });
        return () => { current = false; };
    }, [readings]);

    // Drift continues to work even when no depth echo or street tile is available.
    return useMemo(() => analyzeFlood(readings, matched, now, waterMode(settings), status === 'connected'),
        [matched, now, readings, settings, status]);
}
