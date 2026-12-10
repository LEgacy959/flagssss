import { FormEvent, useState } from 'react';
import { ArrowLeft, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authErrorMessage } from '../lib/authErrors';
import { useAuth } from '../context/AuthContext';

type AuthMode = 'login' | 'signup' | 'forgot' | 'reset';

export default function AuthPage() {
  const { enabled, loading, user, error: sessionError, signIn, signUp, sendPasswordReset, updatePassword, resendVerification, signOut } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [mode, setMode] = useState<AuthMode>(searchParams.get('mode') === 'reset' ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verificationEmail, setVerificationEmail] = useState(false);

  function changeMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setNotice(null);
    setVerificationEmail(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'login') {
        await signIn(email, password);
        navigate('/profile', { replace: true });
      } else if (mode === 'signup') {
        const result = await signUp(email, password);
        if (result.emailConfirmationRequired) {
          setNotice('Fast geschafft! Bitte bestätige deine E-Mail-Adresse über den Link in deinem Postfach.');
          changeMode('login');
          setNotice('Fast geschafft! Bitte bestätige deine E-Mail-Adresse über den Link in deinem Postfach.');
        } else {
          navigate('/profile', { replace: true });
        }
      } else if (mode === 'forgot') {
        await sendPasswordReset(email);
        setNotice('Wenn ein Konto mit dieser Adresse existiert, erhältst du eine E-Mail zum Zurücksetzen des Passworts.');
      } else {
        await updatePassword(password);
        setPassword('');
        changeMode('login');
        setNotice('Dein Passwort wurde aktualisiert. Du kannst dich jetzt anmelden.');
      }
    } catch (requestError) {
      const message = authErrorMessage(requestError);
      setError(message);
      setVerificationEmail(message === 'Bitte bestätige zuerst deine E-Mail-Adresse.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResendVerification() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await resendVerification(email);
      setNotice('Eine neue Bestätigungs-E-Mail wurde angefordert.');
    } catch (requestError) {
      setError(authErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'login' ? 'Willkommen zurück' : mode === 'signup' ? 'Konto erstellen' : mode === 'forgot' ? 'Passwort zurücksetzen' : 'Neues Passwort';
  const submitLabel = mode === 'login' ? 'Anmelden' : mode === 'signup' ? 'Registrieren' : mode === 'forgot' ? 'Link anfordern' : 'Passwort speichern';

  return (
    <div className="mx-auto grid min-h-[65vh] max-w-5xl items-center gap-8 lg:grid-cols-[1fr_0.85fr]">
      <section className="hidden lg:block">
        <div className="mb-5 grid h-14 w-14 place-items-center rounded-2xl border border-sky-200/10 bg-sky-200/[0.07] text-sky-200">
          <ShieldCheck size={26} />
        </div>
        <p className="eyebrow">Dein FLAGORA-Konto</p>
        <h1 className="mt-3 max-w-lg font-display text-4xl font-semibold tracking-tight text-white xl:text-5xl">Dein Fortschritt. Überall dabei.</h1>
        <p className="mt-5 max-w-lg text-base leading-7 text-slate-400">Synchronisiere dein Profil und verifizierte Spielergebnisse geräteübergreifend. Gastspiele und lokale Statistiken bleiben weiterhin verfügbar.</p>
      </section>

      <section className="card mx-auto w-full max-w-md p-5 sm:p-7">
        <Link to="/" className="mb-6 inline-flex min-h-10 items-center gap-2 text-sm text-slate-400 transition hover:text-white">
          <ArrowLeft size={16} /> Zurück
        </Link>

        {!enabled ? (
          <div className="space-y-4">
            <p className="eyebrow">Online-Konto</p>
            <h1 className="font-display text-2xl font-semibold text-white">Noch nicht eingerichtet</h1>
            <p className="text-sm leading-6 text-slate-400">FLAGORA läuft weiterhin lokal. Für Konten und Cloud-Funktionen müssen <code className="text-sky-200">VITE_SUPABASE_URL</code> und <code className="text-sky-200">VITE_SUPABASE_ANON_KEY</code> konfiguriert werden.</p>
            <Link to="/play" className="btn btn-primary w-full">Als Gast spielen</Link>
          </div>
        ) : loading ? (
          <div className="py-12 text-center text-sm text-slate-400" role="status">Konto wird geladen …</div>
        ) : user ? (
          <div className="space-y-5">
            <p className="eyebrow">Angemeldet</p>
            <h1 className="font-display text-2xl font-semibold text-white">Schön, dass du da bist.</h1>
            <p className="text-sm text-slate-400">{user.email}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <button onClick={() => navigate('/profile')} className="btn btn-primary">Zum Profil</button>
              <button
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await signOut();
                    setNotice('Du wurdest abgemeldet.');
                  } catch (requestError) {
                    setError(authErrorMessage(requestError));
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy}
                className="btn btn-secondary"
              >
                {busy ? 'Bitte warten …' : 'Abmelden'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="eyebrow">FLAGORA online</p>
            <h1 className="mt-2 font-display text-2xl font-semibold text-white">{title}</h1>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              {mode === 'signup' ? 'Erstelle dein Konto und bestätige anschließend deine E-Mail-Adresse.' : mode === 'forgot' ? 'Wir senden dir einen sicheren Link an deine E-Mail-Adresse.' : mode === 'reset' ? 'Lege ein neues Passwort für dein Konto fest.' : 'Melde dich an, um dein Profil und deine Cloud-Ergebnisse zu öffnen.'}
            </p>

            {sessionError && !error && <div role="alert" className="mt-4 rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{sessionError}</div>}
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {mode !== 'reset' && (
                <label className="block space-y-2 text-sm font-medium text-slate-300">
                  E-Mail-Adresse
                  <span className="relative block">
                    <Mail size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      className="input w-full pl-10"
                      placeholder="name@beispiel.de"
                    />
                  </span>
                </label>
              )}
              {mode !== 'forgot' && (
                <label className="block space-y-2 text-sm font-medium text-slate-300">
                  {mode === 'reset' ? 'Neues Passwort' : 'Passwort'}
                  <span className="relative block">
                    <KeyRound size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                    <input
                      type="password"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      minLength={8}
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      className="input w-full pl-10"
                      placeholder="Mindestens 8 Zeichen"
                    />
                  </span>
                </label>
              )}

              {error && <div role="alert" className="rounded-xl border border-rose-300/15 bg-rose-300/[0.06] p-3 text-sm text-rose-200">{error}</div>}
              {notice && <div role="status" className="rounded-xl border border-emerald-300/15 bg-emerald-300/[0.06] p-3 text-sm text-emerald-200">{notice}</div>}
              {verificationEmail && (
                <button type="button" onClick={handleResendVerification} disabled={busy} className="text-sm font-medium text-sky-200 underline-offset-4 hover:underline disabled:opacity-50">
                  Bestätigungs-E-Mail erneut senden
                </button>
              )}

              <button type="submit" disabled={busy} className="btn btn-primary w-full disabled:cursor-wait disabled:opacity-60">
                {busy ? 'Einen Moment …' : submitLabel}
              </button>
            </form>

            <div className="mt-5 flex flex-wrap justify-between gap-3 text-sm">
              {mode === 'login' && (
                <>
                  <button onClick={() => changeMode('signup')} className="text-sky-200 hover:text-white">Konto erstellen</button>
                  <button onClick={() => changeMode('forgot')} className="text-slate-400 hover:text-white">Passwort vergessen?</button>
                </>
              )}
              {mode === 'signup' && <button onClick={() => changeMode('login')} className="text-sky-200 hover:text-white">Bereits registriert? Anmelden</button>}
              {mode === 'forgot' && <button onClick={() => changeMode('login')} className="text-sky-200 hover:text-white">Zur Anmeldung</button>}
              {mode === 'reset' && <button onClick={() => changeMode('login')} className="text-sky-200 hover:text-white">Zur Anmeldung</button>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
