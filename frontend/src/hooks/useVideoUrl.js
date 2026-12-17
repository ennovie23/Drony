import { useState, useEffect } from 'react';
import { API_BASE_URL } from '../config';

// All sources share the detector's MJPEG preview. A successful switch refreshes
// the provider, which supplies the same source to the HUD, overlays and telemetry.
const SOURCE_CHANGED = 'drony:video-source-changed';

// Change the supervised detector's input and refresh the dashboard on success.
export async function switchVideoSource(source) {
    try {
        const res = await fetch(`${API_BASE_URL}/api/config/video`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        window.dispatchEvent(new Event(SOURCE_CHANGED));
        return true;
    } catch (err) {
        console.error('[useVideoUrl] Could not switch video source:', err.message);
        return false;
    }
}

export default function useVideoUrl(fallbackFilename = 'smoke.mp4') {
    const [videoUrl, setVideoUrl] = useState('');
    const [streamUrl, setStreamUrl] = useState(null);
    const [source, setSource] = useState('file');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        const onChange = () => setVersion((v) => v + 1);
        window.addEventListener(SOURCE_CHANGED, onChange);
        return () => window.removeEventListener(SOURCE_CHANGED, onChange);
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        let retry;
        fetch(`${API_BASE_URL}/api/config/video`, { signal: controller.signal })
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                if (controller.signal.aborted) return;
                setError(false);
                setVideoUrl(data.videoUrl);
                setStreamUrl(data.streamUrl ?? null);
                setSource(data.source);
                setLoading(false);
            })
            .catch((err) => {
                if (controller.signal.aborted) return;
                console.error('[useVideoUrl] Backend unreachable, using fallback:', err.message);
                // Fall back to the static path directly so the video still loads
                setVideoUrl(`${API_BASE_URL}/videos/${fallbackFilename}`);
                setStreamUrl(null);
                setError(true);
                retry = setTimeout(() => setVersion(v => v + 1), 4000);
                setLoading(false);
            });
        return () => {
            clearTimeout(retry);
            controller.abort();
        };
    }, [fallbackFilename, version]);

    return { videoUrl, streamUrl, source, loading, error };
}
