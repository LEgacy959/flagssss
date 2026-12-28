# Geo Challenge: Migration, Owner und Rollback

Betrifft `supabase/migrations/20261228120000_geo_challenge.sql`. Stand der Prüfung: 28.12.2026, **nicht angewendet**.
Jeder Schritt in Produktion braucht eine eigene, ausdrückliche Freigabe (`CLAUDE.md`, Abschnitt 11).

Ist zusätzlich der Solo-Modus installiert, gelten für Prüfzahlen und Rollback-Reihenfolge die Hinweise in [geo-solo.md](geo-solo.md).

## Nicht `supabase db push` verwenden

Die Produktionshistorie enthält sieben Versionen (`20261210210000` bis `20261211182600`), die in `supabase/migrations/`
bewusst fehlen (siehe `supabase/baseline/README.md`). Die CLI bricht bei so einer Abweichung ab und schlägt
`supabase migration repair` vor. **Diesen Vorschlag nicht ausführen**: Er würde die Historie der Produktion verfälschen.
Stattdessen die Datei im SQL-Editor anwenden und den Historieneintrag in derselben Transaktion setzen.

## 1. Vorher prüfen (nur lesend)

Im Supabase-Dashboard das richtige Projekt öffnen, SQL-Editor, Rolle `postgres`:

```sql
select current_user,                                             -- postgres
  to_regclass('public.geo_members') is null as geo_not_installed, -- true
  (select pg_get_userbyid(relowner) from pg_class where oid = 'public.profiles'::regclass) as profiles_owner, -- postgres
  (select max(version) from supabase_migrations.schema_migrations) as last_migration; -- 20261213150000
```

Weicht ein Wert ab: nicht fortfahren. Außerdem prüfen, dass ein aktuelles Backup existiert (Dashboard → Database → Backups).

## 2. Migration anwenden

In **einem** Lauf im SQL-Editor ausführen, am besten zu einer ruhigen Zeit:

```sql
begin;
set local lock_timeout = '5s';

-- >>> hier den vollständigen Inhalt von 20261228120000_geo_challenge.sql einfügen <<<

insert into supabase_migrations.schema_migrations (version, name)
values ('20261228120000', 'geo_challenge');
commit;
```

- Alles oder nichts: Bei einem Fehler bleibt die Datenbank unverändert. Danach `rollback;` ausführen, Ursache klären, neu starten.
- `lock timeout`: `profiles` war gerade in Benutzung. Einfach später wiederholen. Während des Laufs sind Schreibzugriffe
  auf `profiles` kurz blockiert (Registrierung, Profiländerung).
- `Geo Challenge is already installed`: Die Migration ist schon angewendet. Nichts weiter tun.

## 3. Ergebnis prüfen (nur lesend)

```sql
select
  (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
     and relname like 'geo\_%' and relrowsecurity) as tables_with_rls,                                    -- 8
  (select count(*) from pg_policies where schemaname = 'public' and tablename like 'geo\_%') as policies, -- 0
  (select count(*) from pg_class c, unnest(array['anon', 'authenticated', 'service_role']) r
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'geo\_%'
       and has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate')) as table_grants,    -- 0
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'geo\_%'
     and has_function_privilege('anon', oid, 'execute')) as anon_functions,                               -- 0
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'geo\_%'
     and has_function_privilege('authenticated', oid, 'execute')) as member_functions,                    -- 19
  (select tgenabled from pg_trigger where tgname = 'geo_forget_profile') as trigger_enabled,              -- O
  (select count(*) from public.geo_locations) as test_locations;                                          -- 216
```

Direkt danach einmal die **Konto-Löschung mit einem Wegwerf-Testkonto** in der App ausprobieren. Der neue Trigger läuft
bei jeder Löschung, auch bei Konten ohne Geo Challenge. Schlägt sie fehl, siehe Abschnitt 5.

## 4. Owner einmalig eintragen

1. Das eigene Konto muss ein reguläres Konto sein (nicht „Gast“) und ein Profil haben.
2. Dashboard → Authentication → Users → eigenes Konto öffnen → **User UID** kopieren. Die ID nicht ins Repo schreiben.
3. Im SQL-Editor als `postgres`:

```sql
select public.geo_bootstrap_owner('<User UID>');   -- Ergebnis: ok
select role, status, count(*) from public.geo_members group by role, status;   -- owner | active | 1
```

- `Geo Challenge already has an owner`: Es gibt schon einen Owner, nichts wurde geändert.
- `Owner must be a regular account with a profile`: falsche ID, Gastkonto oder fehlendes Profil.
- Falsches Konto eingetragen: `delete from public.geo_members where role = 'owner';` und Schritt 3 wiederholen.
- Wird das Owner-Konto später gelöscht, bleibt Geo Challenge ohne Owner. Dann Schritt 3 mit einem anderen Konto ausführen.

Erst danach Standorte, Google-Schlüssel, Feature-Flag und Frontend (siehe [geo-challenge.md](geo-challenge.md), Abschnitt 7).

## 5. Notfall: Konto-Löschung schlägt fehl

Ein Fehler im Trigger bricht die ganze Löschung ab: Konto und Datenbankdaten bleiben vollständig erhalten, der Nutzer
sieht eine allgemeine Fehlermeldung. `delete-account` entfernt das Profilbild aber **vorher**; es ist dann schon weg.
Einzelne Fehler durch gleichzeitige Zugriffe löst ein zweiter Versuch. Bei dauerhaften Fehlern den Trigger abschalten:

```sql
alter table public.profiles disable trigger geo_forget_profile;
```

Solange er aus ist, bleibt die Konto-ID gelöschter Mitglieder in `geo_games`, `geo_guesses` und `geo_rounds` stehen.
Nach der Korrektur daher `enable trigger geo_forget_profile` ausführen **und** die Anonymisierung nachholen: allen IDs ohne
Profil pro Spiel ein neues Zufalls-Pseudonym geben (für bereits anonymisierte Spiele unschädlich).

## 6. Rollback

Zuerst die mildeste Stufe wählen:

1. **Nur ausblenden:** `geoChallenge` auf `false`, Frontend neu deployen. Alle Daten bleiben.
2. **Server sperren:** Entzieht allen Clients den Zugriff, löscht nichts, der Lösch-Trigger arbeitet weiter:

```sql
do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname like 'geo\_%' loop
    execute format('revoke execute on function %s from authenticated, service_role', f);
  end loop;
end;
$$;
```

3. **Vollständig entfernen (löscht alle Geo-Daten unwiderruflich):** erst Stufe 1, bei Bedarf Daten sichern, dann
   `supabase/rollback/20261228120000_geo_challenge.rollback.sql` einmal im SQL-Editor ausführen. Danach den
   Historieneintrag entfernen, damit eine spätere erneute Anwendung sauber verbucht wird:

```sql
delete from supabase_migrations.schema_migrations where version = '20261228120000';
```

Das Skript läuft in einer Transaktion, verwendet kein `cascade` und stellt genau das vorherige Schema wieder her
(getestet in `supabase/tests/geoChallengeRelease.test.ts`). Andere Spielmodi, Konten und XP sind nicht betroffen.

## Was geprüft ist und was nicht

- **PGlite:** Reihenfolge Baseline → alle Migrationen, unveränderte Bestandsobjekte, Rechte, Löschung, Rollback, erneute Anwendung.
- **Lokales Postgres 17.12, mehrere Verbindungen, Rollen wie bei Supabase nachgebildet (einmalig, kein Teil von `npm test`):**
  Migration ohne Superuser, Löschung über `supabase_auth_admin`, gleichzeitige Löschung mit Spielerstellung,
  eigener Abfrage und Sperre durch den Owner, gleichzeitige Löschung beider Spieler.
- **Produktion, nur lesend:** Version, Historie, Besitzer von `profiles`, keine vorhandenen Trigger oder `geo_*`-Objekte.
- **Nicht geprüft:** Anwendung in der echten Supabase-Umgebung, `delete-account` von Ende zu Ende, JWT und Gateway, Google Maps.
- Die Baseline ist rekonstruiert. Migrationen allein (ohne Baseline) ergeben keine lauffähige frische Datenbank.
