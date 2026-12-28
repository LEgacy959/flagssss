import { lazy, ReactNode, Suspense } from 'react';
import { Route, Routes, Navigate, useLocation } from 'react-router-dom';
import { motion, MotionConfig } from 'framer-motion';
import { Analytics } from '@vercel/analytics/react';
import { VariantHome, VariantLayout } from './components/variants/VariantRoutes';
import Play from './pages/Play';
import Game from './pages/Game';
import { useStore } from './store/StoreContext';

const Stats = lazy(() => import('./pages/Stats'));
const Learn = lazy(() => import('./pages/Learn'));
const Ranking = lazy(() => import('./pages/Ranking'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const Friends = lazy(() => import('./pages/Friends'));
const Duels = lazy(() => import('./pages/Duels'));
const GeoChallenge = lazy(() => import('./pages/GeoChallenge'));
const GeoMenu = lazy(() => import('./pages/GeoMenu'));
const GeoSolo = lazy(() => import('./pages/GeoSolo'));
const GeoSoloGame = lazy(() => import('./pages/GeoSoloGame'));
const GeoGame = lazy(() => import('./pages/GeoGame'));
const GeoInvite = lazy(() => import('./pages/GeoInvite'));
const GeoAdmin = lazy(() => import('./pages/GeoAdmin'));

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
  const { settings } = useStore();
  return (
    <MotionConfig reducedMotion={settings.animations ? 'user' : 'always'}>
      <Suspense fallback={<Loader />}>
        <Routes location={location}>
          <Route element={<VariantLayout />}>
            <Route path="/" element={<Page><VariantHome /></Page>} />
            <Route path="/play" element={<Page><Play /></Page>} />
            <Route path="/game" element={<Game />} />
            <Route path="/learn" element={<Page><Learn /></Page>} />
            <Route path="/stats" element={<Page><Stats /></Page>} />
            <Route path="/ranking" element={<Page><Ranking /></Page>} />
            <Route path="/friends" element={<Page><Friends /></Page>} />
            <Route path="/duels" element={<Page><Duels /></Page>} />
            <Route path="/duels/:duelId" element={<Page><Duels /></Page>} />
            <Route path="/geo" element={<Page><GeoMenu /></Page>} />
            <Route path="/geo/duel" element={<Page><GeoChallenge /></Page>} />
            <Route path="/geo/solo" element={<Page><GeoSolo /></Page>} />
            <Route path="/geo/invite" element={<Page><GeoInvite /></Page>} />
            <Route path="/geo/admin" element={<Page><GeoAdmin /></Page>} />
            {/* No Page wrapper: its transform would break the full-screen (position: fixed) play view. */}
            <Route path="/geo/game/:gameId" element={<GeoGame />} />
            <Route path="/geo/solo/:gameId" element={<GeoSoloGame />} />
            <Route path="/auth" element={<Page><AuthPage /></Page>} />
            <Route path="/profile" element={<Page><ProfilePage /></Page>} />
            <Route path="/players/:userId" element={<Page><ProfilePage /></Page>} />
            <Route path="/settings" element={<Page><SettingsPage /></Page>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
      <Analytics />
    </MotionConfig>
  );
}
