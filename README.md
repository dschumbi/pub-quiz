# Pub-Quiz

Live-Quiz für Firmenfeiern: Fragen mit vier Antworten auf dem Beamer, alle spielen mit dem Handy.
Themenrunden, automatischer Ablauf, Rangliste, Siegerehrung, Game-Show-Effekte und Sounds.

## Die drei Ansichten

| Adresse   | Für wen          | Was                                                                  |
|-----------|------------------|----------------------------------------------------------------------|
| `/`       | Mitspieler:innen | PIN und Namen eingeben, dann am Handy antworten                      |
| `/beamer` | Beamer           | Lobby mit QR-Code und PIN, Fragen, Auflösung, Rangliste, Siegerehrung. Ohne Anmeldung über den geheimen Beamer-Link (`/beamer?k=…`, unter „Team“) |
| `/host`   | Moderation       | Fragen und Zeiten pflegen, Spiel starten, pausieren, Leute entfernen; Tab „Team“: einladen, Rollen, Beamer-Link, Mandant, eigenes Konto |

`/beamer` und `/host` brauchen eine Anmeldung per E-Mail-Link (Magic Link, kein Passwort).
Wer sich zum ersten Mal anmeldet, legt einen eigenen Mandanten (Firma/Team) an; Owner laden weitere
Leute per Mail ein.

## Ablauf einer Frage

Countdown 3 → 0 auf Beamer und Handys → Frage (Auflösung sofort, wenn alle geantwortet haben,
sonst nach der Antwortzeit) → Auflösung → Rangliste → nächste Frage. Nach der letzten Frage
kommt die Siegerehrung. Die Zeiten stellt die Moderation unter „Fragen“ ein (Standard 20 / 30 / 30 s).
Punkte: 500 bis 1000 für eine richtige Antwort, je schneller, desto mehr.

## Lokal starten

```bash
npm install
npm run dev        # Server auf :3000, Client mit Hot-Reload auf http://localhost:5173
```

Mails gehen lokal an [Mailpit](https://mailpit.axllent.org) (`mailpit` starten, Postfach unter
http://localhost:8025). Ohne laufendes Mailpit schlägt der Versand fehl.

```bash
npm test           # u. a. zwei Mandanten spielen parallel, nichts darf beim anderen landen
```

## Daten und Mandanten

Mandanten und ihre Quizze liegen in `data/pubquiz.db` (SQLite, eingebaut in Node ab 22.13).
Jeder Mandant hat seine eigene Quiz-Bibliothek und höchstens ein Spiel gleichzeitig; die Spiel-PIN
ist systemweit eindeutig, darüber finden die Handys ihr Spiel. Beim ersten Start wird eine vorhandene
`quizzes.json` in den ersten Mandanten übernommen (die Datei bleibt als Sicherung liegen).
Sicherung: täglich nach `data/backups/pubquiz-JJJJ-MM-TT.db`, die letzten 7 bleiben. Zum Wiederherstellen
Server stoppen, Sicherung als `data/pubquiz.db` kopieren (`-wal`/`-shm` daneben löschen), starten.
Spiele ohne Verbindung werden nach 30 Minuten aus dem Speicher genommen, ihre PIN wird frei.

Konten: Login per E-Mail-Link (15 Minuten, einmal gültig), Sitzung als HttpOnly-Cookie (30 Tage),
Rollen Owner und Redaktion. Tokens werden nur als SHA-256 gespeichert.

## Auf Coolify deployen

1. In Coolify: **New Resource → Public/Private Repository** (dieses GitHub-Repo), Build Pack **Dockerfile**.
2. Port **3000** freigeben und eine Domain zuweisen (z. B. `quiz.example.de`).
3. Umgebungsvariablen:

   | Variable | Bedeutung |
   |---|---|
   | `APP_URL` | öffentliche Adresse, z. B. `https://pubquiz.applico.de` (Pflicht: Links in Mails, Herkunftsprüfung) |
   | `SMTP_URL` | Mailversand, Resend: `smtps://resend:<API-Key>@smtp.resend.com:465` |
   | `MAIL_FROM` | Absender, z. B. `Pub-Quiz <quiz@applico.de>` (Domain muss bei Resend verifiziert sein) |
   | `SIGNUP` | `open` (Standard) oder `closed`: neue Konten nur per Einladung |
   | `OWNER_EMAIL` | wird beim Start Owner des ersten Mandanten, solange der noch niemanden hat |
   | `GAME_PIN` | optional: feste PIN für den ersten Mandanten |
   | `ADMIN_EMAILS` | Betreiber (kommagetrennt): Seite `/admin` mit allen Mandanten, Sperren, Löschen |
   | `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL` | Impressum und Datenschutz; Adresszeilen mit `\|` trennen (`Straße 1\|12345 Ort`). Fehlen sie, bleibt die Registrierung in Produktion geschlossen |
   | `OPERATOR_PHONE`, `OPERATOR_REPRESENTATIVE`, `OPERATOR_REGISTER`, `OPERATOR_VAT_ID` | optional fürs Impressum |
   | `MAX_GAMES`, `MAX_PLAYERS`, `MAX_TENANTS` | Obergrenzen (Standard 50 Spiele gleichzeitig, 300 Handys pro Spiel, 1000 Mandanten) |

   `HOST_PASSWORD` wird nicht mehr gebraucht.
4. **Persistent Storage** auf `/app/data` legen, damit Quizze (`pubquiz.db`) Neustarts überleben.
5. Deployen. Health-Check: `/healthz`.

Wichtig: genau **eine** Instanz laufen lassen. Der Spielstand liegt im Speicher des Servers;
ein Neustart während des Spiels setzt die laufende Runde zurück (die Fragen bleiben erhalten).

## Am Abend

- Beamer-Rechner: Beamer-Link aus der Moderation öffnen (Tab „Team“ oder „Live“), „Mit Ton starten“ (geht in Vollbild).
- Moderation am Laptop oder Handy: `/host` → „Live“ → „Quiz starten“, sobald alle drin sind.
- Wer die Verbindung verliert, kommt automatisch mit seinem Punktestand zurück.
