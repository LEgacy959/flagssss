export function authErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const normalized = message.toLowerCase();

  if (normalized.includes('failed to fetch') || normalized.includes('network request failed') || normalized.includes('networkerror')) {
    return 'Die Verbindung zum Konto-Dienst ist fehlgeschlagen. Bitte prüfe deine Internetverbindung und versuche es erneut.';
  }
  if (normalized.includes('invalid login credentials')) return 'E-Mail-Adresse oder Passwort ist falsch.';
  if (normalized.includes('email not confirmed')) return 'Bitte bestätige zuerst deine E-Mail-Adresse.';
  if (normalized.includes('user already registered')) return 'Für diese E-Mail-Adresse existiert bereits ein Konto.';
  if (normalized.includes('password should be at least')) return 'Das Passwort ist zu kurz.';
  if (normalized.includes('invalid email')) return 'Bitte gib eine gültige E-Mail-Adresse ein.';
  if (normalized.includes('rate limit')) return 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.';
  if (normalized.includes('profiles_username_lower_idx') || normalized.includes('duplicate key')) return 'Dieser Nutzername ist bereits vergeben.';
  if (normalized.includes('online-funktionen sind nicht eingerichtet')) return 'Online-Funktionen sind noch nicht eingerichtet.';
  if (normalized.includes('erneut anmelden') || normalized.includes('sign in again')) return 'Bitte melde dich erneut an und versuche es noch einmal.';

  return message || 'Die Anfrage ist fehlgeschlagen. Bitte versuche es erneut.';
}
