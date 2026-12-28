import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { features } from '../lib/features';
import { supabaseConfigured } from '../lib/supabase';
import { GeoPanel, errorMessage, timedSignal } from '../components/geo/GeoGate';
import { invalidateGeoAccess } from '../components/geo/useGeoAccess';
import { acceptInvitation, readInvitationToken } from '../services/geoService';

/** Accepting an invitation binds it to the signed-in account. The server checks token, expiry, use and bans. */
export default function GeoInvite() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => readInvitationToken(location.hash));
  const [state, setState] = useState<{ status: 'idle' | 'sending' } | { status: 'error'; message: string } | { status: 'done'; already: boolean }>({ status: 'idle' });

  if (!features.geoChallenge || !supabaseConfigured) {
    return <GeoPanel title="Einladung"><p className="text-slate-400">Geo Challenge ist in dieser Version nicht verfügbar.</p></GeoPanel>;
  }
  if (!token) {
    return <GeoPanel title="Einladung"><p role="alert" className="text-red-200">Dieser Einladungslink ist unvollständig oder ungültig.</p><Link to="/" className="btn btn-ghost">Zur Startseite</Link></GeoPanel>;
  }
  if (loading) return <p role="status" className="text-sm text-slate-400">Konto wird geladen …</p>;
  if (!user || user.is_anonymous) {
    return (
      <GeoPanel title="Einladung zu Geo Challenge" icon={<MailCheck size={22} />}>
        <p className="text-slate-400">
          Du wurdest zu Geo Challenge eingeladen. Melde dich mit einem regulären Konto an und öffne den Link danach erneut. Die Einladung wird an dein Konto gebunden.
        </p>
        <Link to="/auth" className="btn btn-primary">Anmelden</Link>
      </GeoPanel>
    );
  }

  const accept = async () => {
    setState({ status: 'sending' });
    const { signal, done } = timedSignal();
    try {
      const result = await acceptInvitation(user.id, token, signal);
      invalidateGeoAccess(user.id);
      // Remove the token from the address bar and history.
      navigate({ pathname: location.pathname, hash: '' }, { replace: true });
      setState({ status: 'done', already: result === 'already_member' });
    } catch (error) {
      setState({ status: 'error', message: errorMessage(error) });
    } finally {
      done();
    }
  };

  if (state.status === 'done') {
    return (
      <GeoPanel title={state.already ? 'Bereits freigeschaltet' : 'Willkommen bei Geo Challenge'} icon={<MailCheck size={22} />}>
        <p className="text-slate-400">{state.already ? 'Dein Konto hat bereits Zugang. Die Einladung bleibt für jemand anderen gültig.' : 'Dein Konto ist jetzt freigeschaltet.'}</p>
        <Link to="/geo" className="btn btn-primary">Zur Geo Challenge</Link>
      </GeoPanel>
    );
  }

  return (
    <GeoPanel title="Einladung zu Geo Challenge" icon={<MailCheck size={22} />}>
      <p className="text-slate-400">
        Nimm die Einladung an, um Geo Challenge mit deinem angemeldeten Konto zu nutzen. Jeder Link funktioniert nur einmal.
      </p>
      {state.status === 'error' && <p role="alert" className="text-sm text-red-200">{state.message}</p>}
      <button type="button" className="btn btn-primary" disabled={state.status === 'sending'} onClick={() => void accept()}>
        {state.status === 'sending' ? 'Wird geprüft …' : 'Einladung annehmen'}
      </button>
    </GeoPanel>
  );
}
