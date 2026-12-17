import { useEffect, useEffectEvent, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { roofFlames } from './roofFlames';
import { manila, inCoverage, streetAt } from '../../utils/streetMap';
import { heading, overlays, sceneStyle, xy } from '../../utils/floodScene';
import { formatFeet } from '../../utils/feet';
import { staleAfter, floodHeight, metresBetween } from '../../utils/floodSensor';

maplibregl.addProtocol('manila', async ({ url }, controller) => {
    const [z, x, y] = url.split('/').slice(-3).map(Number);
    const tile = await manila.getZxy(z, x, y, controller.signal);
    return { data: tile?.data ?? new ArrayBuffer(0) };
});

// Project the compass heading onto the pitched screen.
function pointArrow(pin, map) {
    const radians = (pin.heading - map.getBearing()) * Math.PI / 180;
    const angle = Math.atan2(Math.sin(radians), Math.cos(radians) * Math.cos(map.getPitch() * Math.PI / 180));
    pin.arrow.style.setProperty('--heading', angle + 'rad');
}

function createPin(map, p) {
    const el = document.createElement('div');
    el.className = 'floatPin';
    const label = document.createElement('span');
    const arrow = document.createElement('i');
    el.append(label, arrow);
    const marker = new maplibregl.Marker({ element: el }).setLngLat(xy(p)).addTo(map);
    return { marker, el, arrow, label, heading: 0 };
}

export default function FloodScene({ initial, data, sensors, now, follow, position, focus, onMove, onDrag, onPick, onFailure }) {
    const host = useRef(null);
    const flames = useRef(null);
    const firePopup = useRef(null);
    const pins = useRef(new Map());
    const [map, setMap] = useState(null);
    const [notice, setNotice] = useState('Loading 3D map…');
    const [start] = useState(initial);
    const [navigating, setNavigating] = useState(false);
    const { sensor, layers, route } = data;
    const pick = useEffectEvent((gl, e) => {
        if (!onPick) return false;
        const feature = gl.queryRenderedFeatures(e.point, { layers: ['flame', 'zoneRoof', 'buildings'] })[0];
        onPick(e.lngLat, feature?.properties.roofId ?? feature?.id);
        return true;
    });

    useEffect(() => {
        let gl;
        try {
            gl = new maplibregl.Map({
                container: host.current, style: sceneStyle(), center: xy(start.center), zoom: start.zoom - 1,
                pitch: 44, bearing: 9, minZoom: 10, maxZoom: 20, maxPitch: 73, attributionControl: false,
                canvasContextAttributes: { antialias: true },
            });
        } catch {
            onFailure();
            return;
        }
        const markers = pins.current;
        const resize = new ResizeObserver(() => gl.resize());
        resize.observe(host.current);
        const update = () => {
            const { lat, lng } = gl.getCenter();
            onMove({ center: { lat, lng }, zoom: gl.getZoom() + 1 });
            setNotice(!inCoverage({ lat, lng }) ? 'Outside 3D coverage · Metro Manila only' :
                gl.getZoom() < 15.5 ? 'Zoom in for buildings and hazard detail' : '');
        };
        gl.on('moveend', update);
        gl.on('dragstart', onDrag);
        gl.on('zoomstart', () => setNavigating(true));
        gl.on('zoomend', () => setNavigating(false));
        gl.on('rotatestart', onDrag);
        const orient = () => {
            for (const pin of markers.values()) pointArrow(pin, gl);
        };
        gl.on('rotate', orient);
        gl.on('pitch', orient);
        gl.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');
        gl.addControl(new maplibregl.AttributionControl({ compact: true }));
        gl.addControl(new maplibregl.ScaleControl({ maxWidth: 85 }), 'bottom-left');
        let active = true;
        let click = 0;
        const popup = new maplibregl.Popup({ maxWidth: '260px' });
        gl.on('click', async e => {
            if (pick(gl, e)) return;
            const id = ++click;
            const hit = gl.queryRenderedFeatures(e.point, { layers: ['fireLabel','firePin','flame','zoneRoof','fireBlock','flood','report','area','position'] })[0];
            firePopup.current = ['flame','firePin','zoneRoof','fireBlock'].includes(hit?.properties.kind) ?
                { popup, roofId: hit.properties.roofId, blockId: hit.properties.blockId, label: hit.properties.label } : null;
            let text = hit?.properties.label;
            if (!text) {
                const road = await streetAt(e.lngLat).catch(() => ({ reason: 'Street data unavailable' }));
                text = road.name ?? road.reason;
            }
            if (active && id === click) popup.setLngLat(e.lngLat).setText(text).addTo(gl);
        });
        gl.on('error', e => {
            if (active && e.sourceId === 'city') setNotice('Local map tiles unavailable');
        });
        gl.once('load', () => {
            if (!active) return;
            update();
            flames.current = roofFlames();
            gl.addLayer(flames.current, 'labels');
            setMap(gl);
        });
        gl.on('webglcontextlost', onFailure);
        return () => {
            active = false;
            resize.disconnect();
            for (const pin of markers.values()) pin.marker.remove();
            markers.clear();
            gl.remove();
        };
    }, [start, onMove, onDrag, onFailure]);

    useEffect(() => {
        if (map) {
            map.getSource('reports').setData(overlays(data));
            flames.current.setFires(data.fires);
        }
        const selected = firePopup.current;
        if (selected && !(selected.blockId ? data.zones.some(b => b.id === selected.blockId && b.label === selected.label) :
            selected.roofId ? data.roofs.some(b => b.id === selected.roofId &&
            selected.label.startsWith(b.label)) : data.fires.some(p => !p.roof &&
            selected.popup.getLngLat().distanceTo(new maplibregl.LngLat(p.lng, p.lat)) < p.size * 2))) {
            selected.popup.remove();
            firePopup.current = null;
        }
    }, [map, data]);

    useEffect(() => {
        if (!map) return;
        const seen = new Set();
        for (const s of sensors) {
            const show = layers.sensors !== false;
            const flow = layers.flow !== false && sensor.analysis.flows.find(f => f.node === s.node);
            if (!show && !flow) continue;
            seen.add(s.node);
            if (!pins.current.has(s.node)) pins.current.set(s.node, createPin(map, s.fix));
            const { marker, el, arrow, label } = pins.current.get(s.node);
            const reading = sensor.readings.findLast(r => r.node === s.node);
            const fresh = sensor.status === 'connected' && s.current && now - s.fix.timestamp < staleAfter(reading);
            const level = formatFeet(floodHeight(reading.distanceCm, sensor.settings));
            el.classList.toggle('stale', !fresh);
            el.classList.toggle('arrowOnly', !show);
            label.textContent = s.node + ' · ' + (fresh ? level : 'Last fix');
            arrow.hidden = !flow;
            if (flow) {
                const pin = pins.current.get(s.node);
                pin.heading = heading(flow);
                pointArrow(pin, map);
            }
            const p = position ?? s.fix;
            marker.setLngLat(xy(p));
            if (follow && !navigating && s === sensors[0] && !data.fires.length && metresBetween(map.getCenter(), p) > .01) {
                map.setCenter(xy(p));
            }
        }
        for (const [node, pin] of pins.current) {
            if (!seen.has(node)) {
                pin.marker.remove();
                pins.current.delete(node);
            }
        }
    }, [map, sensors, sensor, layers, now, position, follow, navigating, data.fires.length]);

    useEffect(() => {
        const point = data.fires[0];
        if (map && follow && !navigating && point && !map.getBounds().contains(xy(point))) {
            map.setCenter(xy(point));
        }
    }, [map, follow, navigating, data.fires]);

    useEffect(() => {
        if (!map || !focus) return;
        const box = new maplibregl.LngLatBounds();
        for (const p of focus.points) box.extend(xy(p));
        map.fitBounds(box, {
            padding: focus.test ? { top: 54, left: 38, bottom: 32, right: 38 } : 55,
            maxZoom: 18.5, pitch: 44, bearing: map.getBearing(), duration: focus.test ? 250 : 500,
        });
    }, [map, focus]);

    return <>
        <div className="sceneCanvas" ref={host} />
        {notice && <span className="tileWarning">{notice}</span>}
        {!route && !sensor.fires && !data.roofs.length && <span className="sceneKey">{data.fires?.length ? 'Estimated fire · Symbolic size' :
            sensor.analysis.streets.length ? 'Offline 3D · Estimated heights · 7 m water width' : 'Offline 3D · Estimated building heights'}</span>}
    </>;
}
