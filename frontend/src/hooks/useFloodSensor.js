import { useCallback, useEffect, useRef, useState } from 'react';
import { SerialSensor } from '../utils/floodSerial';
import { DEFAULT_SETTINGS, floodHeight, toAirCalibrated, staleAfter } from '../utils/floodSensor';
import { shouldSave, toFloodRecord } from '../utils/floodRecord';
import { acceptsSample, sensorId, sequenceRestarted } from '../utils/deployment';
import { waterMode } from '../utils/floodMotion';
import { API_BASE_URL } from '../config';

// Readings kept in memory for the chart (the sensor sends one every ~10 s)
const MAX_READINGS = 120;
const SETTINGS_KEY = 'drony.floodSensorSettings';

function loadSettings() {
    try {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
    } catch {
        return DEFAULT_SETTINGS;
    }
}

// The raw receiver stays online while floating water sensors await release.
export default function useFloodSensor() {
    const [status, setStatus] = useState('disconnected');
    const [connectedAt, setConnectedAt] = useState(null);
    const [station, setStation] = useState(null);
    const [readings, setReadings] = useState([]);
    const [problem, setProblem] = useState('');
    const [settings, setSettingsState] = useState(loadSettings);
    const [storage, setStorage] = useState({ saved: 0, error: '' });
    const sensor = useRef(null);
    const paused = useRef(false);
    // Read from inside the sensor callbacks, which are set up once
    const settingsRef = useRef(settings);

    const lastSerialSaved = useRef(null);
    const [receivers, setReceivers] = useState(new Map());
    const [drops, setDrops] = useState(new Map());
    const dropRef = useRef(drops);
    const receiverRef = useRef(receivers);
    const resetSession = useCallback(() => {
        dropRef.current = new Map();
        setDrops(dropRef.current);
        setReadings([]);
        receiverRef.current = new Map();
        setReceivers(receiverRef.current);
        lastSerialSaved.current = null;
    }, []);

    const changeDrop = useCallback((id, deployed) => {
        const last = receiverRef.current.get(id);
        if (deployed && (!waterMode(settingsRef.current) || !last ||
            Date.now() - last.timestamp >= staleAfter(last))) return;
        const next = new Map(dropRef.current);
        if (deployed) next.set(id, { at: Date.now(), seq: last.seq });
        else next.delete(id);
        dropRef.current = next;
        setDrops(next);
        if (last?.source === 'serial') lastSerialSaved.current = null;
        setReadings(rows => rows.filter(r => sensorId(r) !== id));
    }, []);

    useEffect(() => {
        const save = async (item) => {
            if (!shouldSave(item, lastSerialSaved.current)) return;
            if (item.source === 'serial') lastSerialSaved.current = item.timestamp;
            try {
                const res = await fetch(`${API_BASE_URL}/api/flood/readings`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(toFloodRecord(item, settingsRef.current)),
                });
                const body = await res.json();
                if (!body.success) throw new Error(body.error);
                setStorage((s) => ({ saved: s.saved + 1, error: '' }));
            } catch (error) {
                setStorage((s) => ({ ...s, error: `Not saved to the database: ${error.message}` }));
            }
        };
        const add = (item) => {
            const id = sensorId(item);
            const previous = receiverRef.current.get(id);
            receiverRef.current = new Map(receiverRef.current).set(id, item);
            setReceivers(receiverRef.current);
            // A restarted node may be back on the aircraft. Require a new drop.
            if (dropRef.current.has(id) && sequenceRestarted(previous, item)) changeDrop(id, false);
            if (!acceptsSample(item, settingsRef.current, dropRef.current, previous)) return;
            const sample = {
                ...item,
                waterSample: waterMode(settingsRef.current),
                measuredCm: floodHeight(item.distanceCm, settingsRef.current),
            };
            setReadings((prev) => [...prev.slice(-(MAX_READINGS - 1)), sample]);
            save(item);
        };
        sensor.current = new SerialSensor({
            onNode: (packet) => add(toAirCalibrated(packet)),
            onStation: setStation,
            onReading: (reading) => add({ ...reading, source: 'serial' }),
            onStatus: (next) => {
                resetSession();
                setStatus(next);
                if (next === 'connected') setConnectedAt(Date.now());
            },
            onProblem: setProblem,
        });
        // Connect by itself to an ESP32 this site was already allowed to use: now, and
        // whenever one is plugged in. The first time, the browser needs Connect to be
        // clicked so the user can pick the port.
        const serial = globalThis.navigator?.serial;
        const tryAuto = async () => {
            if (paused.current) return;
            try {
                if (await sensor.current.autoConnect()) {
                    setReadings([]);
                    setStation(null);
                    setProblem('');
                }
            } catch (error) {
                setProblem(error.message);
            }
        };
        // Plugging a board back in undoes a manual Disconnect
        const onPlugIn = () => {
            paused.current = false;
            tryAuto();
        };
        // Deferred so a mount that's immediately undone (React dev mode) never opens the port
        const first = setTimeout(tryAuto, 0);
        serial?.addEventListener('connect', onPlugIn);
        return () => {
            clearTimeout(first);
            serial?.removeEventListener('connect', onPlugIn);
            sensor.current.disconnect();
        };
    }, [resetSession, changeDrop]);

    const connect = useCallback(async () => {
        paused.current = false;
        setProblem('');
        setReadings([]);
        setStation(null);
        try {
            await sensor.current.connect();
        } catch (error) {
            setProblem(error.message);
        }
    }, []);

    // Stays disconnected until Connect is clicked or the board is plugged in again
    const disconnect = useCallback(() => {
        paused.current = true;
        return sensor.current.disconnect();
    }, []);

    const setSettings = useCallback((patch) => {
        const prev = settingsRef.current;
        const next = { ...prev, ...patch };
        if (prev.mount !== next.mount || prev.medium !== next.medium) resetSession();
        settingsRef.current = next;
        setSettingsState(next);
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
        } catch { /* Session only */ }
    }, [resetSession]);

    return {
        status,
        connectedAt,
        station,
        readings,
        receivers,
        drops,
        changeDrop,
        gated: waterMode(settings),
        problem,
        storage,
        clearProblem: () => setProblem(''),
        settings,
        setSettings,
        connect,
        disconnect,
    };
}
