import { API_BASE_URL } from '../../config';
import FrameStage from './FrameStage';
import { useEffect, useState } from 'react';
import styles from './CameraFeed.module.css';
import { VideoOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import useLiveDetections from '../../hooks/useLiveDetections';
import { useAppData } from '../../context/AppDataContext';

// The stream can briefly fail while detect.py (re)starts, so keep retrying
const STREAM_RETRY_MS = 3000;
export default function CameraFeed({ live, mode, showDetections, cameraOn, paused }) {
    const { aircraft, streamUrl, videoSource: source } = useAppData();
    const dji = source === 'dji';
    const direct = dji && aircraft.previewFresh;
    const previewUrl = direct ? API_BASE_URL + '/internal/bridge-preview.mjpg' : streamUrl;
    const detections = useLiveDetections(live && showDetections && cameraOn && !paused);

    const [streamError, setStreamError] = useState(false);
    const [streamAttempt, setStreamAttempt] = useState(0);

    useEffect(() => {
        if (!streamError) return;
        const id = setTimeout(() => {
            setStreamError(false);
            setStreamAttempt((n) => n + 1);
        }, STREAM_RETRY_MS);
        return () => clearTimeout(id);
    }, [streamError]);

    const boxes =
        showDetections &&
        detections.map((d) => (
            <div
                key={d.id}
                className={styles.box}
                style={{ left: `${d.box.x}%`, top: `${d.box.y}%`, width: `${d.box.w}%`, height: `${d.box.h}%` }}>
                <span className={`${styles.boxLabel} mono`}>
                    {d.label} {d.confidence.toFixed(2)}
                </span>
            </div>
        ));

    let media;
    if (!previewUrl || !cameraOn || streamError) {
        media = <div className={styles.placeholder}>
            <VideoOff size={36} strokeWidth={1.5} />
            <strong>{streamError ? 'Reconnecting to video' : 'Waiting for video'}</strong>
            <span>{dji ? 'Connect the Phantom 4 bridge to the station.' :
                source === 'webcam' ? 'Connect a camera to the station.' : 'Waiting for test playback.'}</span>
            <Link to="/settings/camera">Camera setup</Link>
        </div>;
    } else {
        media = (
            <FrameStage className={styles.stage}>
                <img
                    key={streamAttempt}
                    className={styles.stream}
                    src={`${previewUrl}?attempt=${streamAttempt}`}
                    alt=""
                    onError={() => setStreamError(true)}
                />
                {boxes}
            </FrameStage>
        );
    }

    return (
        <div className={`${styles.feed} ${mode === 'thermal' ? styles.thermal : ''}`}>
            {media}

        </div>
    );
}
