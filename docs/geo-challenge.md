# Geo Challenge – privater Spielmodus

Stand: 28.12.2026 · Branch `feature/private-geo-challenge` · **nicht deployt**

Geo Challenge ist ein Duell für zwei freigeschaltete Spieler: beide sehen denselben Ort (Street View), tippen auf einer
Weltkarte, und der Server wertet nach Entfernung aus. Der Modus ist vollständig von FLAGMANIA getrennt: eigene Tabellen,
eigene Statistiken, keine XP, keine Level, keine Änderungen an Runs, Ranglisten oder anderen Spielmodi.

Der Solo-Modus ist in [geo-solo.md](geo-solo.md) beschrieben.

## 1. Architektur

| Schicht | Inhalt |
|---|---|
| Datenbank | `supabase/migrations/20261228120000_geo_challenge.sql`: Tabellen `geo_*`, alle mit RLS **ohne Policies** und ohne Client-Grants (deny by default). Zugriff nur über `security definer`-RPCs mit `auth.uid()`-Prüfung. |
| Service | `src/services/geoService.ts`: einziger Supabase-Zugriff, Token des auslösenden Kontos, Konto-Wechsel-Schutz, strenge Antwortprüfung, deutsche Fehlermeldungen. |
| UI | `src/pages/GeoChallenge.tsx` (Übersicht), `GeoGame.tsx` (Lobby, Runde, Ergebnis), `GeoInvite.tsx`, `GeoAdmin.tsx`; Komponenten in `src/components/geo/`. |
| Anbieter | `src/components/geo/googleMaps.ts` (Google, nur mit Schlüssel) und `MockPanorama.tsx`/`MockGuessMap.tsx` (Testmodus ohne Kosten). |

Keine Edge Function: alle Regeln liegen in SQL und sind mit PGlite testbar. `supabase/config.toml` bleibt unverändert.
Kein Realtime: die Clients fragen den Spielstand alle 1,5 s (Lobby 2 s) und zusätzlich direkt nach jeder Server-Frist ab.
Die Datenbank ist die einzige Wahrheit; der Client zeigt nur an.

Warum keine RLS-Policies? Eine `select`-Policy auf `geo_rounds`/`geo_guesses` würde Zielkoordinaten und den gegnerischen
Tipp vor der Auswertung lesbar machen. Deshalb sind die Tabellen für `anon` und `authenticated` komplett gesperrt.

## 2. Zugriff und Einladungen

- **Owner**: wird einmalig im SQL-Editor als Datenbank-Owner gesetzt (siehe Abschnitt 7). Clients können das nicht.
- **Member**: jedes aktive Mitglied darf Einladungslinks erstellen.
- Einladungslink: `https://<seite>/geo/invite#<token>`. Der Token (2 × 122 Zufallsbits aus `gen_random_uuid()`) steht im
  URL-Fragment, das Browser nie an Server oder im Referer senden. In der Datenbank liegt nur der SHA-256-Hash.
- Einmalig, 7 Tage gültig, widerrufbar (Ersteller oder Owner), an das annehmende reguläre Konto gebunden.
  Anonyme Konten und Konten ohne Profil werden serverseitig abgelehnt.
- Nicht mehr gültig, wenn: verwendet, widerrufen, abgelaufen, Einladungen global deaktiviert oder der Einladende nicht mehr aktiv ist.
- Owner kann: Mitglieder entfernen (dürfen neu eingeladen werden), sperren (können keine Einladung mehr annehmen; auch
  vorbeugend für Konten ohne Mitgliedschaft), entsperren, alle Einladungen deaktivieren und alle offenen widerrufen.
- Entfernen/Sperren widerruft die offenen Einladungen der Person und beendet ihre offenen Spiele (laufend = Aufgabe).
- **Konto-Löschung** (`delete-account` löscht `auth.users`, das Profil folgt per Kaskade): Der Trigger
  `geo_forget_profile` auf `public.profiles` schließt offene Lobbys, wertet laufende Spiele als Aufgabe und ersetzt in
  abgeschlossenen Spielen die Konto-ID durch ein zufälliges Pseudonym **pro Spiel**. Der andere Spieler behält
  Ergebnis und Statistik; angezeigt wird „Gelöschtes Konto“. Name, Mitgliedschaft, Einladungen und Rate-Limit-Zeilen
  werden gelöscht. Es bleibt keine Spur der gelöschten Konto-ID, und die Spiele lassen sich weder dem gelöschten Konto
  noch untereinander zuordnen. Übrig bleiben nur die Tipp-Koordinaten und Punkte in den Spielen des Gegners.
  Spiele, an denen kein bestehendes Konto mehr beteiligt ist, werden gelöscht.
- Jede RPC prüft die aktive Mitgliedschaft (`geo_actor()`). Ein entferntes Mitglied kann weder Spiele starten noch
  Spielstände, Statistiken oder Einladungen abrufen. Das Ausblenden des Menüpunkts ist nur Komfort.
- Keine öffentliche Nutzerliste und keine Spielersuche: Mitspieler treten über den Lobby-Link bei (unratbare UUID, nur für Mitglieder).

Rate-Limits (pro Konto, nicht als Bot-Schutz gedacht): Einladung erstellen 10/h und max. 20 offene,
Einladung annehmen 5 Versuche/10 min (auch ungültige zählen), Spiel erstellen 20/h, Lobby-Aktionen 60/min,
Tipps 30/min, Spielstand 240/min, Owner-Aktionen 60/min.

## 3. Spielregeln (serverseitig durchgesetzt)

- Einstellungen: Modus (Move, No Move, NMPZ), 1–25 Runden (Vorschläge 3/5/10/15/25), 1–6 Kontinente, Ratezeit
  30/60/120/180/300 s oder unbegrenzt, Zeit nach dem ersten Tipp 10/15/30/60/120 s oder keine Begrenzung.
- Nur der Gastgeber ändert Regeln, nur in der Lobby; jede Änderung setzt die Bestätigung des Mitspielers zurück.
- Start nur durch den Gastgeber, wenn der Mitspieler bestätigt hat. Der Server zieht alle Standorte auf einmal,
  ohne Wiederholung, nur aus den gewählten Kontinenten. Gibt es zu wenige, startet das Spiel nicht.
- Beide sehen dieselbe Panorama-ID und dieselbe Startblickrichtung. Die Szene wird erst ab `starts_at` ausgeliefert
  (3 s Countdown), Zielkoordinaten erst nach der Auswertung der Runde.
- **Frist einer Runde**: `closes_at = min(starts_at + Ratezeit, erster Tipp + Nachfrist)`; fehlende Werte = unbegrenzt.
  Die Nachfrist **ersetzt** die reguläre Restzeit, wenn sie kürzer ist, **verlängert sie aber nie**
  (Beispiel 120 s, A tippt nach 45 s, Nachfrist 30 s → B hat bis Sekunde 75).
- Ein Tipp zählt, wenn er vor `closes_at` bei der Datenbank ankommt (`now()` = Transaktionsbeginn, vom Client nicht
  beeinflussbar). Lokale Uhren spielen keine Rolle; der Client nutzt sie nur für die Anzeige (Offset zur Serverzeit).
- Tipps sind endgültig (Primärschlüssel Spiel/Runde/Spieler); doppelte Anfragen → `already_guessed`, was der Client als
  Erfolg behandelt (die erste Antwort kann verloren gegangen sein).
- Spiel erstellen: Jeder Versuch trägt eine Anfrage-ID (UUID aus dem Browser). Ging die Antwort verloren, liefert die
  Wiederholung mit derselben ID das bereits erstellte Spiel statt „bereits ein offenes Spiel“. Die ID gilt nur für das
  eigene Konto; neue Einstellungen starten einen neuen Versuch.
- Jeder Tipp nennt seine Runde; ein verspäteter Tipp für Runde 2 kann nie in Runde 3 zählen.
- Gleichzeitige Tipps: alle Spielaktionen sperren die Spielzeile (`for update`) und laufen nacheinander. „Erster Tipp“
  ist der mit der frühesten Ankunftszeit, auch wenn er als zweiter verarbeitet wird.
- Zeitablauf und Tipp im selben Moment: Eine Runde wird erst 1 s nach `closes_at` per Zeitablauf gewertet. Ein Tipp,
  der vor `closes_at` ankam, zählt immer, auch wenn er länger auf die Sperre wartete und die Runde inzwischen per
  Zeitablauf gewertet wurde (auch in der letzten Runde). Er wird dann nachträglich einzeln gewertet und erscheint
  bei beiden Spielern mit der nächsten Abfrage im Ergebnis. Ausnahme: Nach einer Aufgabe werden keine Tipps mehr
  angenommen. Maßgeblich ist der Beginn der Datenbank-Transaktion; Wartezeit im Netz oder im Verbindungspool davor
  zählt weiterhin gegen den Spieler.
- Browser geschlossen / Verbindung weg: Die Fristen stehen in der Datenbank. Sobald irgendein Teilnehmer den Stand
  abfragt, wertet der Server alle abgelaufenen Runden aus. Fehlender Tipp = 0 Punkte. Ist niemand mehr verbunden,
  bekommt die nächste Runde beim Wiederkommen einen frischen Countdown. Lobbys verfallen nach 2 h ohne Änderung.
- Bei unbegrenzter Zeit ohne Nachfrist endet eine Runde nur durch zwei Tipps; „Aufgeben“ beendet das Spiel immer.
- Nach jeder Runde: 12 s Ergebnisansicht, oder 2 s, sobald beide „Weiter“ drücken.

### Punkteformel

```
d = Großkreisentfernung in km (Haversine, Erdradius 6371,0088 km)
Punkte = 5000                         wenn d ≤ 0,025 km
Punkte = round(5000 · e^(−d / 1500))  sonst          (0 … 5000, ganzzahlig)
```

Beispiele: 100 km → 4678, 1000 km → 2567, 5000 km → 178, 20 037 km → 0. Berechnet nur in `public.geo_points`;
der Client sendet nur Koordinaten. Rundensieger: mehr Punkte, gleich = unentschieden. Spielsieger: mehr Gesamtpunkte;
bei Aufgabe gewinnt der andere.

## 4. Spielmodi und ihre Durchsetzung

| Modus | Google Street View | Testmodus |
|---|---|---|
| Move | `clickToGo`, Pfeile und Tastatur erlaubt; Knopf „Zum Start“ | Vor/Zurück, Drehen, Zoom |
| No Move | `clickToGo: false`, `linksControl: false`, Bewegungstasten im Capture-Handler blockiert, `pano_changed` setzt auf die Start-ID zurück | nur Drehen und Zoom, keine Bewegungs-Handler |
| NMPZ | zusätzlich: Eingabeschicht über dem Panorama (keine Maus/Touch/Rad-Eingabe), `pov_changed`/`zoom_changed` setzen Blick und Zoom zurück, alle Dreh-/Zoomtasten blockiert | keinerlei Eingabe-Handler oder Bedienelemente |

**Grenze:** Street View läuft im Browser der Spieler. Die Sperren verhindern normales Spielen, aber kein Manipulieren
mit Entwicklerwerkzeugen. Die Google-API enthält keine dokumentierte Option, die das Drehen per Ziehen abschaltet.

## 5. Schummeln: was geschützt ist und was nicht

Geschützt (Server): Startzeit, Fristen, Tipp-Annahme, Punkte, Rundenzuordnung, Zugriff auf fremde Spiele, gegnerischer
Tipp vor der Auswertung, Zielkoordinaten in eigenen API-Antworten vor der Auswertung.

**Nicht** geschützt, und technisch nicht zu verhindern: Um das Panorama anzuzeigen, muss der Browser die Panorama-ID
erhalten. Damit liefert Google im Browser die Position (`StreetViewPanorama.getPosition()`, Netzwerkantworten).
Wer die Entwicklerwerkzeuge öffnet, kann den Ort also herausfinden. Geo Challenge ist deshalb **nicht cheat-sicher**
und für Spiele unter Freunden gedacht.

## 6. Anbieter-Vergleich (geprüft am 28.12.2026)

| | Google Maps Platform | Mapillary | Testmodus (eingebaut) |
|---|---|---|---|
| 360°-Panoramen | ja (Maps JavaScript API, `StreetViewPanorama`) | ja (MapillaryJS, MIT) | nein, generierte Szene |
| Move | ja, Navigation über Links/Klick | ja, entlang von Sequenzen | simuliert |
| No Move / NMPZ | über Optionen + Rücksetzen + Eingabeschicht (Abschnitt 4) | über Viewer-Optionen möglich | ja |
| Abdeckung | weltweit, sehr dicht in EU/NA/OC, lückenhaft in Teilen Afrikas und Asiens | crowdsourced, sehr ungleichmäßig | – |
| Ratekarte | **muss** eine Google-Karte sein (siehe unten) | beliebig (z. B. OpenStreetMap) | vereinfachte Vektorkarte |
| Kosten | kostenpflichtig mit Gratiskontingent | kostenlos (Konto + Token nötig) | keine |
| Neue Abhängigkeit | keine (Script-Tag) | `mapillary-js` + Kartenbibliothek (nicht freigegeben) | keine |

**Empfehlung:** Google Street View, weil nur damit Move/No Move/NMPZ mit weltweiter Abdeckung zuverlässig
funktionieren. Mapillary ist die kostenlose Alternative, aber mit deutlich schlechterer Abdeckung und zwei neuen
npm-Abhängigkeiten. Umgesetzt ist der Google-Adapter; bis ein Schlüssel existiert, läuft alles im Testmodus.

Relevante Google-Bedingungen:
- Maps Platform Terms 3.2.3(e): Street-View-Bilder und Nicht-Google-Karten dürfen nicht auf demselben Bildschirm
  erscheinen. Deshalb nutzt ein Google-Spiel ausschließlich die Google-Karte; die Testkarte erscheint nur im Testmodus.
- 3.2.3(a)/(b): kein Scraping, kein Vorab-Laden oder Speichern von Bildern; kein Caching außer ausdrücklich erlaubt.
- Service Specific Terms: Panorama-IDs (`pano_id`) dürfen gespeichert werden. Für Koordinaten aus Street View gibt es
  keine Erlaubnis. Deshalb speichert die Standortverwaltung die **vom Owner eingegebene** Koordinate (für die Wertung)
  und die Panorama-ID im Umkreis von 50 m, nicht die von Google gelieferte Position.
- Geo Challenge lädt keine Bilder herunter und speichert keine Kartenkacheln.

### Kosten (Google, laut offizieller Preisliste)

| SKU | ausgelöst durch | Gratis pro Monat | danach |
|---|---|---|---|
| Dynamic Street View (Pro) | jedes angezeigte Panorama (1 pro Spieler und Runde, plus Vorschau in der Verwaltung) | 5.000 | 14 $ / 1.000 |
| Dynamic Maps (Essentials) | jede geladene Karte (Ratekarte, Ergebniskarte) | 10.000 | 7 $ / 1.000 |

Grobe Rechnung: ein Duell mit 5 Runden ≈ 10 Panoramen und ≈ 20–30 Kartenladungen. 5.000 Panoramen im Monat reichen
für etwa 500 solche Duelle. Bei privatem Gebrauch unter Freunden bleibt das voraussichtlich im Gratiskontingent.
Trotzdem in Google Cloud ein **Budget mit Alarm** und **Tageskontingente** pro API setzen.
Ob `StreetViewService.getPanorama()` (nur in der Verwaltung genutzt) eigens abgerechnet wird, sagt die Dokumentation
nicht eindeutig; die Verwaltung ruft es nur auf ausdrücklichen Klick auf.

Supabase: Jede Spielstand-Abfrage ist ein RPC mit einer Schreiboperation (Rate-Limit-Zähler) und einer Zeilensperre
auf das Spiel. Bei 1,5 s Takt: 10 Spieler ≈ 7, 25 ≈ 17, 50 ≈ 33 Aufrufe/s. Das schafft auch die kleinste Instanz.
Die Antwort ist 2–11 KB groß (wächst mit den Runden): grob 10–15 MB Datenverkehr pro Spielerstunde ohne Kompression.
Das Free-Kontingent von 5 GB reicht damit für einige hundert Spielerstunden im Monat.
**Realtime**: Für eine kleine private Gruppe reicht Polling. Ab etwa 25 gleichzeitigen Spielern lohnt ein Broadcast-Signal
„Spielstand geändert“ (wie bei den Duell-Benachrichtigungen) mit langsamerem Ersatz-Polling. Die Zeitlogik
bleibt dabei unverändert auf dem Server.

Quellen: [Maps Platform Terms](https://cloud.google.com/maps-platform/terms),
[Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms),
[Preisliste](https://developers.google.com/maps/billing-and-pricing/pricing),
[Maps JS Abrechnung](https://developers.google.com/maps/documentation/javascript/usage-and-billing),
[Street View Referenz](https://developers.google.com/maps/documentation/javascript/reference/street-view),
[Mapillary Terms](https://mapillary.com/legal), [MapillaryJS](https://github.com/mapillary/mapillary-js).

## 7. Einrichtung (Reihenfolge)

Jeder Schritt mit Wirkung auf die Produktion braucht deine ausdrückliche Freigabe.

Genaue Anleitung mit SQL, Prüfabfragen und Notfallplan: [geo-challenge-deployment.md](geo-challenge-deployment.md).

1. **Migration** `20261228120000_geo_challenge.sql` anwenden (im SQL-Editor, **nicht** mit `supabase db push`). Sie ändert keine bestehende Tabelle
   oder Funktion; einzige Ergänzung ist der Lösch-Trigger `geo_forget_profile` auf `public.profiles`. Sie bricht ab, wenn `public.profiles` fehlt oder Geo Challenge schon installiert ist.
2. **Owner setzen** (SQL-Editor, als Datenbank-Owner, einmalig):
   `select public.geo_bootstrap_owner('<deine auth.users-ID>');`
3. **Optional Google**: Google-Cloud-Projekt mit Abrechnungskonto, „Maps JavaScript API“ aktivieren, Browser-Schlüssel
   anlegen und **einschränken** (HTTP-Referrer: deine Domain und `http://localhost:*`; API-Einschränkung: nur Maps
   JavaScript API), Budget-Alarm und Kontingente setzen. Dann als Build-Variable `VITE_GOOGLE_MAPS_API_KEY` setzen,
   optional `VITE_GOOGLE_MAPS_MAP_ID` (eigene Map-ID für Advanced Markers; sonst `DEMO_MAP_ID`).
   Der Schlüssel ist öffentlich im Bundle, das ist bei Browser-Schlüsseln so vorgesehen; der Schutz sind die Einschränkungen.
4. **Standorte**: Der Google-Pool ist anfangs leer. Unter `/geo/admin` (nur Owner) Koordinate eingeben,
   Panorama suchen, Startblick einstellen, speichern. Pro Kontinent mindestens so viele Standorte wie die größte
   gewünschte Rundenzahl. Ohne Schlüssel gibt es 36 Teststandorte pro Kontinent (Testmodus).
5. **Feature-Flag** `geoChallenge` in `src/lib/features.ts` auf `true` setzen (blendet nur die UI ein).
6. Frontend bauen und deployen.

## 8. Tests

- `supabase/tests/geoChallengeAccess.test.ts`: anon, Gäste, Nicht-Mitglieder an allen Endpunkten, gesperrte Tabellen
  und Hilfsfunktionen, Owner-Bootstrap, Hash-Speicherung, Mitglieder-Einladungen, abgelaufen/verwendet/widerrufen,
  Rate-Limits, globale Deaktivierung, Entfernen/Sperren/Entsperren.
- `supabase/tests/geoChallengeGame.test.ts`: Punkteformel und Distanz, alle Einstellungen, Kontinentfilter,
  Rundenzahl, Fristen, Nachfrist (inkl. kürzerer Restzeit), Zeitablauf mit geschlossenem Browser, doppelte und
  verspätete Tipps, Reihenfolge gleichzeitiger Tipps, verborgene Ziele und Gegner-Tipps, fremde Mitglieder,
  Aufgabe, Entfernung während des Spiels, fehlende Standorte, Statistik, keine Änderung außerhalb `geo_*`.
- `supabase/tests/geoChallengeAudit.test.ts`: mit simulierten Supabase-Standardrechten: RLS und keine Rechte auf allen
  `geo_*`-Tabellen, `search_path` aller Funktionen, entfernte/gesperrte Mitglieder an allen Endpunkten,
  doppelte Anfragen, gleicher Spielstand für beide Spieler, Wiederverbindung, Fristen bei Sperrwartezeit
  (Tipp vor der Frist zählt auch nach mehr als 1 s Wartezeit, auch in der letzten Runde; nach Aufgabe nicht),
  Wiederholung von „Spiel erstellen“ mit Anfrage-ID, Konto-Löschung (Statistik des Gegners bleibt, keine Spur der
  Konto-ID, Pseudonym pro Spiel, Aufräumen ohne verbleibende Spieler), Antwortgröße.
- `supabase/tests/geoChallengeRelease.test.ts`: Baseline und alle Migrationen in Reihenfolge, bestehende Objekte unverändert,
  Konto-Löschung mit Daten anderer Spielmodi, Verhalten bei Triggerfehler, Rollback und erneute Anwendung.
- `src/components/geo/googleMaps.test.ts`: Optionen und Rücksetzlogik der drei Modi mit einem nachgebauten Panorama.
- `src/lib/geo/config.test.ts`, `src/pages/GeoChallenge.test.tsx`: Validierung, Zugangs-UI, Menüpunkt nur für
  Mitglieder, Konto-Token, NMPZ-Runde mit Tipp, Verbindungsabbruch und wiederholter Tipp, wiederholtes Erstellen mit
  derselben Anfrage-ID, Anzeige gelöschter Gegner, Lobby, Einladungsseite, Konto-Wechsel.

PGlite beweist **nicht**: echte Nebenläufigkeit mehrerer Verbindungen, JWT/Gateway-Verhalten von Supabase, die
Funktionsbesitzer in Produktion, Google-Verhalten (Abrechnung, Abdeckung, Panorama-Verfügbarkeit). Nichts davon ist
gegen die Produktion geprüft. Automatisierte Tests machen keine Aufrufe an Google oder Supabase.

## 9. Rückbau

Destruktiv, nur mit Freigabe: Flag auf `false`, dann `supabase/rollback/20261228120000_geo_challenge.rollback.sql`
(löscht alle Geo-Daten; Ablauf in [geo-challenge-deployment.md](geo-challenge-deployment.md)). Andere Daten sind nicht betroffen, weil
außer diesem Trigger nichts außerhalb von `geo_*` verändert wurde.
