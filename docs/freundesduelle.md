# Freundesduelle

Die Migration `20261212140000_friend_duels.sql` setzt die bestehenden
Freundesfunktionen voraus und muss vor einer Aktivierung auf das Zielprojekt
angewendet werden. Einladungen verfallen nach zwei Minuten; laufende Duelle
enden serverseitig nach der gewählten Spielzeit oder bei Aufgabe. Nach einem
Verbindungsabbruch kann ein Duell erneut geöffnet werden, die Zeit läuft weiter.

Für Einladungs-Badges und Echtzeit-Benachrichtigungen muss zusätzlich
`20261212150000_duel_notifications.sql` im Supabase-Projekt angewendet werden.
Die Realtime-Tabelle enthält nur benutzergebundene Änderungssignale, keine
Flaggen oder Antworten. Beim Verbindungsverlust werden offene Einladungen
regelmäßig erneut über die bestehende Duell-API abgefragt. Geschlossene Pop-ups
bleiben in derselben Browser-Registerkarte geschlossen; die Einladung bleibt
über „Freunde“ und „Duelle“ erreichbar.

Der Server prüft Teilnehmer, Spielzeit, Fragenfolge und eingegebene Ländernamen
und berechnet die Punkte. Die Länderlisten und akzeptierten Antworten stammen
aus `src/data/countries.ts`; der Duelltest prüft ihre Übereinstimmung. Wie bei
jedem öffentlichen Flaggenquiz können automatisierte Clients sichtbare Flaggen
erkennen und Antworten senden; vollständiger Bot- oder Betrugsschutz ist damit
nicht gewährleistet. Der Flaggen-Ländercode selbst wird nicht als Antwort
akzeptiert (für die USA beispielsweise „USA“ statt „US“).

Gezielte Prüfungen: `npm exec -- tsx --test src/components/DuelNotifications.test.tsx src/pages/Duels.test.tsx supabase/tests/duelNotifications.test.ts supabase/tests/friendDuels.test.ts`.
Der PGlite-Test ersetzt keine Prüfung des tatsächlichen Supabase-Schemas und
der dortigen Berechtigungen.
