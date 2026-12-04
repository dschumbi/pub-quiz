# Pub-Quiz

Live-Quiz für Firmenfeiern: Fragen mit vier Antworten auf dem Beamer, alle spielen mit dem Handy.
Themenrunden, automatischer Ablauf, Rangliste, Siegerehrung, Game-Show-Effekte und Sounds.

## Die drei Ansichten

| Adresse   | Für wen          | Was                                                                  |
|-----------|------------------|----------------------------------------------------------------------|
| `/`       | Mitspieler:innen | PIN und Namen eingeben, dann am Handy antworten                      |
| `/beamer` | Beamer           | Lobby mit QR-Code und PIN, Fragen, Auflösung, Rangliste, Siegerehrung |
| `/host`   | Moderation       | Fragen und Zeiten pflegen, Spiel starten, pausieren, Leute entfernen |

`/beamer` und `/host` brauchen das Moderations-Passwort (`HOST_PASSWORD`).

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

Lokal ist das Moderations-Passwort `quiz`, wenn `HOST_PASSWORD` nicht gesetzt ist.

## Auf Coolify deployen

1. In Coolify: **New Resource → Public/Private Repository** (dieses GitHub-Repo), Build Pack **Dockerfile**.
2. Port **3000** freigeben und eine Domain zuweisen (z. B. `quiz.example.de`).
3. Umgebungsvariablen: `HOST_PASSWORD` (Pflicht), optional `GAME_PIN` für eine feste PIN.
4. **Persistent Storage** auf `/app/data` legen, damit die Fragen Neustarts überleben.
5. Deployen. Health-Check: `/healthz`.

Wichtig: genau **eine** Instanz laufen lassen. Der Spielstand liegt im Speicher des Servers;
ein Neustart während des Spiels setzt die laufende Runde zurück (die Fragen bleiben erhalten).

## Am Abend

- Beamer-Rechner: `/beamer` öffnen, anmelden, „Mit Ton starten“ (geht in Vollbild).
- Moderation am Laptop oder Handy: `/host` → „Live“ → „Quiz starten“, sobald alle drin sind.
- Wer die Verbindung verliert, kommt automatisch mit seinem Punktestand zurück.
