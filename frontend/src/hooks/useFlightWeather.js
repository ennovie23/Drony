import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config';
import { weatherCell } from '../utils/flightWeather';

const POLL_MS = 5 * 60 * 1000;

// Weather + flight recommendation from /api/weather/flight for `coords` ({ lat, lon }),
// or for the configured site while `coords` is null. Refetches when the position moves
// into another ~1 km cell, and every 5 minutes.
// `weather` is null until the first answer; `error` is set when the backend can't get one.
export default function useFlightWeather(coords, online = false) {
    const [state, setState] = useState({ weather: null, error: null });
    const cell = weatherCell(coords);
    const query = cell ? `?lat=${cell.lat}&lon=${cell.lon}` : '';
    const key = query + ':' + online;

    useEffect(() => {
        let cancelled = false;
        const poll = async () => {
            try {
                const res = await fetch(`${API_BASE_URL}/api/weather/flight${query}`, {
                    headers: online ? { 'X-Drony-Weather': 'online' } : {}, signal: AbortSignal.timeout(12000),
                });
                const body = await res.json();
                if (cancelled) return;
                if (body.success) setState({ weather: body.data, error: null, key });
                else setState({ weather: null, error: body.error, key });
            } catch {
                if (!cancelled) setState({ weather: null, error: 'Backend unreachable', key });
            }
        };

        poll();
        const id = setInterval(poll, POLL_MS);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, [query, online, key]);

    return state.key === key ? state : { weather: null, error: null };
}
