import { useEffect, useSyncExternalStore } from 'react';
import { useMap } from 'react-leaflet';
import { leafletLayer } from 'protomaps-leaflet';
import { bounds, inCoverage, manila } from '../../utils/streetMap';

function subscribe(listener) {
    window.addEventListener('online', listener);
    window.addEventListener('offline', listener);
    const observer = new MutationObserver(listener);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
        observer.disconnect();
    };
}

export default function StreetLayer({ online, onStatus }) {
    const map = useMap();
    const connected = useSyncExternalStore(subscribe, () => navigator.onLine);
    const theme = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme);

    useEffect(() => {
        let active = true;
        let layer;
        let timeout;
        let ready = false;
        let stopWatching;
        function offline(reason) {
            if (!active || ready) return;
            ready = true;
            clearTimeout(timeout);
            layer?.remove();
            const update = () => onStatus(inCoverage(map.getCenter()) ? reason :
                online ? 'Outside download · Online map unavailable' : 'Outside download · Select Online for wider coverage');
            map.on('moveend', update);
            stopWatching = () => map.off('moveend', update);
            layer = leafletLayer({
                url: manila, bounds, maxDataZoom: 15, maxZoom: 20, lang: 'en',
                flavor: theme === 'dark' ? 'dark' : 'light',
            });
            layer.addTo(map);
            update();
            manila.getHeader().catch(() => {
                if (!active) return;
                stopWatching();
                onStatus('Offline archive unavailable');
            });
        }

        async function connect() {
            if (!online || !connected) {
                offline(online ? 'Offline · Using downloaded map' : '');
                return;
            }
            onStatus('Connecting to OpenFreeMap…');
            timeout = setTimeout(() => offline('Using downloaded map · Online map timed out'), 12000);
            try {
                const { maplibreGL } = await import('@maplibre/maplibre-gl-leaflet');
                if (!active || ready) return;
                layer = maplibreGL({
                    style: 'https://tiles.openfreemap.org/styles/liberty',
                    attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openmaptiles.org">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
                });
                layer.addTo(map);
                const gl = layer.getMaplibreMap();
                gl.once('load', () => {
                    if (!active || ready) return;
                    clearTimeout(timeout);
                    onStatus('');
                });
                gl.on('error', () => offline('Online map unavailable · Using downloaded map'));
            } catch {
                offline('Online map unavailable · Using downloaded map');
            }
        }
        connect();
        return () => {
            active = false;
            stopWatching?.();
            clearTimeout(timeout);
            layer?.remove();
        };
    }, [map, online, connected, theme, onStatus]);

    return null;
}
