import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import './App.css';
import { lazy, Suspense, useLayoutEffect, useRef } from 'react';
import SideBar from "./components/shared/Sidebar";
import Live from "./pages/Live";

const Settings = lazy(() => import('./pages/Settings'));
const FireAssessment = lazy(() => import('./pages/FireAssessment'));
const FloodAssessment = lazy(() => import('./pages/FloodAssessment'));
const Flight = lazy(() => import('./pages/Flight'));
const MapPage = lazy(() => import('./pages/MapPage'));
const History = lazy(() => import('./pages/History'));

function App() {
  const main = useRef(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    main.current.scrollTop = 0;
  }, [pathname]);
  return (
    <div className="appShell">
      <SideBar />
      <main ref={main}>
        <Suspense fallback={<p className="workspace">Loading…</p>}>
          <Routes>
            <Route path="/live" element={<Live />} />
            <Route path="/fire" element={<FireAssessment />} />
            <Route path="/flood" element={<FloodAssessment />} />
            <Route path="/flight" element={<Flight />} />
            <Route path="/map" element={<MapPage />} />
            <Route path="/history" element={<History />} />
            <Route path="/settings/:section?" element={<Settings />} />
            <Route path="*" element={<Navigate to="/live" replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export default App;
