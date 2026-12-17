import { ArrowUp, Wind } from 'lucide-react';
import { levels, windTo } from '../../utils/fireExposure';
import { compass, hourOf } from '../../utils/flightWeather';
import { Segmented } from '../ui';
import styles from './FireOutlook.module.css';

export function RoofLegend({ counts, simulated }) {
    return <div className={styles.legend}>
        {Object.entries(levels).map(([key, { label, color }]) => <span key={key}>
            <i style={{ background: color }} />{simulated && key === 'fire' ? 'On fire' : label}
            <b>{counts[key]}</b>
        </span>)}
    </div>;
}

const format = (value, unit) => Number.isFinite(value) ? value + unit : '—';

export function WeatherReadings({ conditions: c }) {
    const to = windTo(c);
    return <>
        <div className={styles.readings}>
            <span>Wind<b>{format(c.wind, ' m/s')}</b></span>
            <span>Gusts<b>{format(c.gust, ' m/s')}</b></span>
            <span>Rain rate<b>{format(c.rain, ' mm/h')}</b></span>
            <span>Temp<b>{format(c.temp, ' °C')}</b></span>
        </div>
        <div className={styles.direction}>
            {to != null ? <><ArrowUp size={16} style={{ transform: 'rotate(' + to + 'deg)' }} />
                Wind from {compass(c.windDirection)} toward {compass(to)}</> : 'Proximity only · Calm or unknown wind'}
            {c.time && Number.isFinite(c.rainChance) && <span>Rain {c.rainChance}%</span>}
        </div>
    </>;
}

export function FireOutlook({ fireMap }) {
    const { online, setOnline, conditions, outlook, weatherError, weatherArea, future, setForecast, summary } = fireMap;
    const byBlock = fireMap.scope === 'block';
    const mapped = byBlock ? fireMap.blocks.length : summary.roofs.length;
    const count = byBlock ? fireMap.zones.filter(z => z.level === 'downwind').length : summary.counts.downwind;
    const unit = byBlock ? 'block' : 'building';
    return <section>
        <h2><Wind size={16} /> Weather & exposure</h2>
        <label className={styles.toggle}><input type="checkbox" checked={online} onChange={e => {
            setOnline(e.target.checked);
            setForecast(false);
        }} />Online weather in field mode</label>
        {conditions ? <>
            <p>{weatherArea} · Open-Meteo · {future ? 'Forecast' : 'As of'} {hourOf(future ? conditions.time : outlook.time)} local</p>
            {outlook.next && mapped > 0 && <Segmented
                options={[{ key: 'current', label: 'Now' }, { key: 'future', label: hourOf(outlook.next.time) + ' outlook' }]}
                value={future ? 'future' : 'current'} onChange={key => setForecast(key === 'future')} />}
            <WeatherReadings conditions={conditions} />
            {!!mapped && windTo(conditions) !== null && <p>{count} downwind {unit}{count === 1 ? '' : 's'} {future ?
                'if forecast winds arrive and fire locations stay the same.' : 'under current winds.'} Exposure uses wind and spacing only. Ignition is uncertain.</p>}
            {!mapped && outlook.next && <p>At {hourOf(outlook.next.time)} · Wind {format(outlook.next.wind, ' m/s')} from {compass(outlook.next.windDirection)} · Rain {format(outlook.next.rain, ' mm/h')}</p>}
        </> : <p>{weatherError || 'Checking for fresh weather…'} · Proximity only</p>}
        <p>Online field mode shares a rounded location with Open-Meteo (about 1 km).</p>
    </section>;
}
