import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config';

const OFFLINE = { connected: false, flight: null, battery: null };
const NO_VIDEO = { fresh: false, paused: false };

// One request in flight per channel. A stalled camera must not stall telemetry.
function usePoll(url, fallback) {
    const [result, setResult] = useState(fallback);
    // Dropping a subscription also drops its last sample, even if the next URL is identical.
    const [previousUrl, setPreviousUrl] = useState(url);
    if (previousUrl !== url) {
        setPreviousUrl(url);
        setResult(fallback);
    }
    useEffect(() => {
        if (!url) return;
        let active = true;
        let timer;
        const controller = new AbortController();
        async function poll() {
            try {
                const res = await fetch(url, {
                    cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1200)]),
                });
                if (!res.ok) throw new Error(String(res.status));
                const data = await res.json();
                if (!active) return;
                if (fallback !== OFFLINE || !data.connected || !data.flight) {
                    setResult(data);
                    return;
                }
                // Keep a short history to match each detector timestamp to the nearest GPS fix.
                const received = Date.now();
                const f = data.flight;
                const pose = { ...f, at: received - f.ageMs,
                    cameraAt: Number.isFinite(f.cameraAgeMs) ? received - f.cameraAgeMs : null };
                setResult(prev => ({ ...data, poses: [...(prev.poses ?? []).slice(-9), pose] }));
            } catch {
                if (active) setResult(fallback);
            } finally {
                if (active) timer = setTimeout(poll, 500);
            }
        }
        poll();
        return () => { active = false; controller.abort(); clearTimeout(timer); };
    }, [url, fallback]);
    return url ? result : fallback;
}

export function useAircraft(source, streamUrl) {
    const aircraft = usePoll(source === 'dji' ? API_BASE_URL + '/api/aircraft/latest' : null, OFFLINE);
    const video = usePoll(streamUrl ? new URL('/feed', streamUrl).href : null, NO_VIDEO);
    return { aircraft, video: video.source === source ? video : NO_VIDEO };
}
