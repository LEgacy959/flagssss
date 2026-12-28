# Geo Challenge – Solo-Modus

Stand: 28.12.2026 · Branch `feature/geo-challenge-solo` · Migration **nicht angewendet**, nichts deployt

Ein Mitglied spielt allein gegen den Standortpool der Geo Challenge. Zugang, Anbieter und Grenzen beim Schummeln wie im
Duell, siehe [geo-challenge.md](geo-challenge.md).

## Aufbau

| Schicht | Inhalt |
|---|---|
| Datenbank | `supabase/migrations/20261228150000_geo_solo.sql`: Tabellen `geo_solo_games`, `geo_solo_rounds` und acht Funktionen `geo_solo_*`. RLS ohne Policies, keine Client-Rechte, Zugriff nur über sieben RPCs. |
| Service | `src/services/geoSoloService.ts` |
| UI | `/geo` Auswahl (`GeoMenu.tsx`), `/geo/solo` (`GeoSolo.tsx`), `/geo/solo/:id` (`GeoSoloGame.tsx`). Das Duell liegt jetzt unter `/geo/duel`; Lobby-Links `/geo/game/:id` und Einladungslinks bleiben gleich. |

Eigene Tabellen, weil alle Duell-Funktionen zwei Spieler voraussetzen und sich die Statistiken nicht mischen dürfen.
Wiederverwendet werden Mitgliederprüfung (`geo_actor`), Rate-Limit-Zähler, Punkteformel (`geo_points`), Distanz und
`geo_locations`. Die Migration ändert kein bestehendes Objekt.

## Regeln

- 3, 5, 10, 15 oder 25 Runden (keine eigene Zahl), Modi, Kontinente und Ratezeiten wie im Duell, keine Nachfrist.
- Die nächste Runde startet erst mit „Nächste Runde“ (3 s Countdown). Bei Verbindungsabbruch läuft nur die aktuelle Runde
  weiter; danach wartet das Spiel. Ohne Tipp bis zur Frist: 0 Punkte. Bei unbegrenzter Zeit endet eine Runde nur durch den Tipp.
- Der Server prüft die Ankunftszeit des Tipps. Zielkoordinaten kommen erst nach der Wertung, die Szene erst zum Rundenstart.
- Ein laufendes Solo-Spiel pro Konto, unabhängig von Duellen. Vorzeitig beendete Spiele zählen nicht in der Statistik.
- Runden ohne Tipp zählen mit 0 Punkten im Durchschnitt, aber nicht in den Entfernungen.
- Dauer: Start der ersten Runde bis Ende der letzten, einschließlich Pausen zwischen den Runden.
- Konto-Löschung löscht alle Solo-Spiele. Entfernte oder gesperrte Mitglieder verlieren sofort den Zugriff.
- Rate-Limits (eigene Zähler): Erstellen 30/h, Tipps 30/min, Weiter/Beenden 60/min, Spielstand 120/min.

## Veröffentlichung (jeder Schritt braucht eine eigene Freigabe)

Reihenfolge: **erst Migration, dann Frontend**. `geoChallenge` ist bereits `true`; ein Merge nach `main` macht den Solo-Modus
sofort sichtbar. Ohne Migration zeigt er „noch nicht eingerichtet“, Duelle funktionieren trotzdem weiter.

1. Nur lesend prüfen: `select to_regclass('public.geo_locations') is not null, to_regclass('public.geo_solo_games') is null;`
   (beide `true`) und die letzte Version in `supabase_migrations.schema_migrations`. Aktuelles Backup sicherstellen.
2. Im SQL-Editor als `postgres` in einem Lauf, **nicht** mit `supabase db push`
   (Grund: [geo-challenge-deployment.md](geo-challenge-deployment.md)):

```sql
begin;
set local lock_timeout = '5s';
-- >>> vollständigen Inhalt von 20261228150000_geo_solo.sql einfügen <<<
insert into supabase_migrations.schema_migrations (version, name) values ('20261228150000', 'geo_solo');
commit;
```

3. Ergebnis prüfen (nur lesend):

```sql
select
  (select count(*) from pg_class where relkind = 'r' and relname like 'geo\_solo\_%' and relrowsecurity) as tables_with_rls, -- 2
  (select count(*) from pg_proc where proname like 'geo\_solo\_%' and has_function_privilege('anon', oid, 'execute')) as anon_functions, -- 0
  (select count(*) from pg_proc where proname like 'geo\_solo\_%' and has_function_privilege('authenticated', oid, 'execute')) as member_functions; -- 7
```

4. Genug Google-Standorte: Pro Spiel werden so viele aktive Standorte gebraucht, wie Runden gewählt sind (bis 25 in den
   gewählten Kontinenten). Sonst startet das Spiel mit einem Hinweis nicht.
5. PR mergen, Frontend deployen, ein Solo-Spiel und ein Duell ausprobieren.

**Rollback:** Frontend zurücksetzen, dann bei Bedarf `supabase/rollback/20261228150000_geo_solo.rollback.sql` (löscht alle
Solo-Daten, Duelle bleiben) und den Historieneintrag `20261228150000` entfernen. Das Rollback der Geo Challenge selbst
läuft nur, wenn vorher der Solo-Modus entfernt wurde.

## Tests und Grenzen

`supabase/tests/geoSolo.test.ts` (SQL), `src/pages/GeoSolo.test.tsx` (UI), `src/lib/geo/config.test.ts`. Die Duell-Tests
laufen mit installierter Solo-Migration. PGlite beweist keine echte Nebenläufigkeit, kein JWT-/Gateway-Verhalten und keine
Production-Rechte. Google Street View wurde im Solo-Modus nicht mit echtem Schlüssel geprüft.
