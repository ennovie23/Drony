import { NavLink } from 'react-router-dom';
import { Drone, Video, Map, Waves, BookOpen, Settings2, Moon, Sun, Flame, Activity } from 'lucide-react';
import useTheme from '../../hooks/useTheme';
import useNow from '../../hooks/useNow';
import styles from './Sidebar.module.css';

const pages = [
    ['/live', 'Mission', Video],
    ['/map', 'Map', Map],
    ['/flood', 'Flood', Waves],
    ['/fire', 'Fire review', Flame],
    ['/flight', 'Flight', Activity],
    ['/history', 'History', BookOpen],
    ['/settings', 'Setup', Settings2],
];

export default function Navigation() {
    const [theme, toggle] = useTheme();
    const now = useNow();
    return (
        <header className={styles.bar}>
            <div className={styles.brand}><Drone size={28} />Drony</div>
            <nav aria-label="Station navigation">
                {pages.map(([path, title, Icon]) => (
                    <NavLink key={path} to={path}><Icon size={17} />{title}</NavLink>
                ))}
            </nav>
            <time>{new Date(now).toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila' })} PHT</time>
            <button onClick={toggle} aria-label={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
                {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
        </header>
    );
}
