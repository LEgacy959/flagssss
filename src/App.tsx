import { lazy, ReactNode, Suspense } from 'react';
import { Route, Routes, Navigate, useLocation } from 'react-router-dom';
import { motion, MotionConfig } from 'framer-motion';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import Play from './pages/Play';
import Game from './pages/Game';
import { useStore } from './store/StoreContext';

const Stats = lazy(() => import('./pages/Stats'));
const Learn = lazy(() => import('./pages/Learn'));
const Ranking = lazy(() => import('./pages/Ranking'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));

function Loader() {
  return (
    <div className="grid min-h-[50vh] place-items-center">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/10 border-t-neon-violet" aria-label="Lade …" />
    </div>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
      {children}
    </motion.div>
  );
}

export default function App() {
  const location = useLocation();
  const { settings, loading, syncStatus, syncMessage, retrySync } = useStore();
  if (loading) {
    return <div role="status" className="grid min-h-screen place-items-center text-sm text-slate-400">Kontospielstand wird geladen …</div>;
  }

  return (
    <MotionConfig reducedMotion={settings.animations ? 'user' : 'always'}>
      <Suspense fallback={<Loader />}>
        {(syncStatus === 'failed' || syncStatus === 'conflict') && (
          <div role="alert" className="mx-auto mt-4 flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3 text-sm text-amber-100">
            <span>{syncMessage ?? 'Der Kontospielstand konnte nicht synchronisiert werden.'}</span>
            {syncStatus === 'failed' && <button className="btn btn-ghost shrink-0" onClick={retrySync}>Erneut versuchen</button>}
          </div>
        )}
        <Routes location={location}>
          <Route element={<Layout />}>
            <Route path="/" element={<Page><Home /></Page>} />
            <Route path="/play" element={<Page><Play /></Page>} />
            <Route path="/game" element={<Game />} />
            <Route path="/learn" element={<Page><Learn /></Page>} />
            <Route path="/stats" element={<Page><Stats /></Page>} />
            <Route path="/ranking" element={<Page><Ranking /></Page>} />
            <Route path="/auth" element={<Page><AuthPage /></Page>} />
            <Route path="/profile" element={<Page><ProfilePage /></Page>} />
            <Route path="/players/:userId" element={<Page><ProfilePage /></Page>} />
            <Route path="/settings" element={<Page><SettingsPage /></Page>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </MotionConfig>
  );
}
