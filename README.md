# pp_light

Schlanker, selbst gehosteter Projektplaner für kleine Teams: Aufgaben im Zentrum, Kanban und Gantt als Sichten darauf.

- Design: [`docs/superpowers/specs/2026-09-30-pp-light-design.md`](docs/superpowers/specs/2026-09-30-pp-light-design.md)
- Roadmap: [`docs/superpowers/plans/2026-10-01-roadmap.md`](docs/superpowers/plans/2026-10-01-roadmap.md)

Stack: Next.js 16 · TypeScript · PostgreSQL 17 + Drizzle · Auth.js · Tailwind/shadcn · Docker Compose

## Betrieb (Produktion)

Gedacht für den Betrieb im lokalen Netz: ein Server mit Docker und Compose, davor Caddy für HTTP und HTTPS. Die App selbst ist nur über Caddy erreichbar, nicht direkt.

### Einrichten

1. **DNS:** Für den Server einen Namen im lokalen DNS anlegen, z. B. `pp.firma.local` (Platzhalter – überall durch euren Namen ersetzen).
2. **Konfiguration:**

   ```bash
   cp .env.example .env
   # AUTH_SECRET setzen (Pflicht, zufällig, mind. 32 Zeichen):
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   # POSTGRES_PASSWORD setzen (nur Buchstaben/Ziffern):
   node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
   ```

   In `.env` außerdem `PP_DOMAIN=pp.firma.local` und die SMTP-Zugangsdaten eintragen (siehe unten).
3. **Starten:**

   ```bash
   docker compose up -d --build
   docker compose logs app        # zeigt den Einrichtungscode
   ```

4. **Einrichten im Browser:** `https://pp.firma.local` öffnen (oder `http://…`). Solange es kein Konto gibt, öffnet sich die Einrichtung: Einrichtungscode aus dem Log, Name, E-Mail und Passwort eintragen – das wird das erste Admin-Konto. Danach öffnen sich die Server-Einstellungen (siehe „Zugriff“). Der Code entsteht bei jedem Start neu, solange niemand eingerichtet hat; nur wer ins Server-Log schauen kann, wird so Admin.

   Alternativ ohne Browser: `docker compose exec app node scripts/create-admin.mjs --email admin@firma.de --name "Vorname Nachname" --password "<mind. 10 Zeichen>"`

Ports 80 und 443 müssen auf dem Server frei sein.

### Zugriff: HTTP oder nur HTTPS

Caddy nimmt HTTP (Port 80, jeder Hostname) und HTTPS (Port 443, `PP_DOMAIN`) an und leitet selbst nicht um. Ob HTTP erlaubt ist, legt ein Admin in pp_light fest: Zahnrad → Einstellungen → „Server“.

- **HTTP und HTTPS** (Standard): beides funktioniert. Richtig, wenn vor dem Server schon ein Proxy oder Load-Balancer HTTPS übernimmt und per HTTP an Port 80 weitergibt – es entsteht keine Umleitungsschleife.
- **Nur HTTPS:** HTTP wird auf HTTPS umgeleitet. Lässt sich nur einschalten, während man pp_light über HTTPS geöffnet hat. Damit ist bewiesen, dass HTTPS bis zur App durchkommt; hinter einem Proxy, der per HTTP weitergibt, bleibt die Option gesperrt.

Dort steht auch die **Adresse** für Links in E-Mails (Einladungen, Passwort-Reset, Benachrichtigungen). Bei der Einrichtung wird die Adresse übernommen, unter der man sie gerade geöffnet hat.

Notausgang, falls doch einmal niemand mehr hineinkommt:

```bash
docker compose exec app node scripts/access-mode.mjs http    # HTTP wieder erlauben
docker compose exec app node scripts/access-mode.mjs         # aktuellen Stand anzeigen
```

### HTTPS-Zertifikat

`PP_TLS` in `.env` legt fest, woher das Zertifikat kommt:

- **`internal` (Standard):** Caddy betreibt eine eigene kleine Zertifizierungsstelle und stellt das Zertifikat selbst aus und verlängert es. Damit Browser keine Warnung zeigen, muss deren Root-Zertifikat einmalig auf den Clients als vertrauenswürdig installiert werden (Windows: per Gruppenrichtlinie oder `certlm.msc` → „Vertrauenswürdige Stammzertifizierungsstellen“):

  ```bash
  docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./pp-light-root.crt
  ```

  Die CA liegt im Volume `caddy_data` – nicht löschen, sonst entsteht eine neue und alle Clients brauchen das neue Root-Zertifikat.
- **Eigenes Zertifikat** (z. B. von der Firmen-CA): `cert.pem` (inkl. Zwischenzertifikaten) und `key.pem` nach `./certs/` legen und `PP_TLS=/certs/cert.pem /certs/key.pem` setzen. Erneuern: Dateien austauschen, `docker compose restart caddy`.

Caddy setzt Sicherheits-Header und ersetzt `X-Forwarded-For` und `X-Forwarded-Proto` durch das, was es selbst gesehen hat: Die IP-Sperre beim Login greift, und die App weiß, ob eine Anfrage wirklich über HTTPS kam.

Steht vor dem Server noch ein Proxy oder Load-Balancer, dessen IP oder Netz in `PP_TRUSTED_PROXIES` eintragen (mehrere durch Leerzeichen getrennt) und Caddy mit `docker compose up -d caddy` neu erstellen. Sonst zählen alle Nutzer hinter ihm als eine IP, und 20 Fehlversuche sperren die Anmeldung für alle. Nur eigene Proxys eintragen: Ihren Angaben zu Absender und HTTPS wird geglaubt.

### Backups

Der Dienst `backup` sichert täglich um `BACKUP_HOUR` Uhr (Standard 2 Uhr, Zeitzone Europe/Berlin; war der Server zu der Zeit aus, sobald er wieder läuft) die Datenbank und alle Anhänge nach `./backups/<Datum_Uhrzeit>/` (`db.dump`, `uploads.tar.gz`) und löscht Sicherungen, die älter als `BACKUP_KEEP_DAYS` Tage sind (Standard 14). Ein anderes Ziel, etwa ein Netzlaufwerk, setzt `BACKUP_DIR`.

Admins starten ein Backup auch in der Weboberfläche: Zahnrad → Einstellungen → „Backups“ → „Jetzt sichern“. Dort stehen auch die letzten Läufe mit Status, Größe und gegebenenfalls Fehlermeldung. Der Backup-Dienst holt solche Aufträge alle 10 Sekunden ab; einen Zugriff der App auf Docker gibt es dafür nicht.

```bash
docker compose exec backup sh /backup.sh now         # sofort sichern (Kommandozeile)
docker compose logs backup                           # letzte Läufe
docker compose exec backup sh /backup.sh verify 2026-10-02_0200  # Lesbarkeit prüfen
```

Die Sicherungen enthalten alle Daten im Klartext: `./backups` vor fremdem Zugriff schützen und zusätzlich auf ein anderes Gerät kopieren – eine Sicherung auf demselben Server hilft bei einem Plattendefekt nicht.

Bei mehreren Sicherungen in derselben Minute erhalten weitere Ordner die Endung `_2`, `_3` usw. Verwende für `verify` und `restore` den vollständigen Ordnernamen. `verify` liest Dump und Dateiarchiv ohne Änderungen an der Anwendung. Ein Probelauf in einer getrennten Umgebung prüft zusätzlich, ob sich die Daten tatsächlich wieder einspielen lassen.

**Wiederherstellen** ersetzt alle aktuellen Daten. Plane zusätzlich Platz für die entpackten Anhänge und eine zweite Datenbank ein. Beende weitere Datenbankverbindungen und stoppe auch den Backup-Dienst, damit währenddessen keine Sicherung startet.

```bash
docker compose stop app worker backup
docker compose run --rm --no-deps backup restore 2026-10-02_0200
# Erst nach der Erfolgsmeldung
docker compose start app worker backup
```

Das Skript entpackt die Anhänge in ein temporäres Verzeichnis und lädt den Dump in eine neue Datenbank. Schlägt einer dieser Schritte fehl, bleiben die bisherigen Daten erhalten. Anschließend tauscht es die Datenbanken in einer Transaktion und verschiebt die Dateien. Datenbank und Dateisystem wechseln getrennt. Bei einem Fehler während des Verschiebens die Dienste gestoppt lassen und die bisherige Datenbank `pp_previous_…` sowie das Verzeichnis `/uploads/.restore.…` im Upload-Volume prüfen.

### Funktionen

Nach der ersten Anmeldung führt eine kurze Einführung durch die wichtigsten Funktionen. Über `?` oder Einstellungen → Mein Konto lässt sie sich wieder öffnen.

#### Meine Arbeit und Kalender

„Meine Arbeit“ zeigt deine offenen Aufgaben. Du kannst sie nach Projekt, Label, Priorität und Zeitraum filtern, durchsuchen und in eine persönliche Reihenfolge bringen. Die Reihenfolge auf dem Board bleibt dabei gleich. In Projekten mit Schreibzugriff kannst du Aufgaben abschließen, über „Rückgängig“ wieder öffnen und die Fälligkeit ändern. Die Schnelleingabe legt eine Aufgabe in der ersten offenen Spalte an und weist sie dir zu. Links daneben wählst du, wohin sie gehört: „Persönlich“ (ohne Projekt) oder eines deiner Projekte. Die letzte Auswahl bleibt eingestellt.

**Persönlich** in der Seitenleiste ist dein eigener Bereich für Aufgaben ohne Projekt, mit Nummern wie `P-12`. Nur du siehst ihn, auch Admins nicht. Board, Gantt, Liste, Termine, Unteraufgaben, Labels, Phasen und Wiederholungen funktionieren wie in einem Projekt. Aufgaben dort sind immer dir zugewiesen. Der Bereich lässt sich nicht teilen, archivieren oder löschen und entsteht bei der ersten Nutzung.

Der Kalender unter `/calendar` zeigt Aufgaben und Termine als Tag, Woche, Monat oder Liste. Ziehe eine Aufgabe auf einen anderen Tag, um ihre Fälligkeit zu ändern. Datumsfelder nehmen Eingaben wie `15.1.` an. Die Liste ab heute enthält zusätzlich überfällige offene Aufgaben.

In der Tagesansicht oder über das Uhrensymbol bei einer eigenen Aufgabe kannst du private Zeitblöcke planen, auch über Mitternacht hinweg. Sie ändern die Fälligkeit der Aufgabe nicht. Projekttermine sehen alle Projektmitglieder, private Zeitblöcke nur du. Wird die verknüpfte Aufgabe endgültig gelöscht, entfallen auch ihre Termine und Zeitblöcke.

#### Dashboard und wiederkehrende Aufgaben

Das **Dashboard** unter `/dashboard` zeigt dir deine offenen Aufgaben je Projekt und die nächsten Fristen. Die Kennzahlen öffnen jeweils die passende Liste. Die Balken für die nächsten sieben Tage zeigen die durch eigene Termine und Zeitblöcke belegte Zeit. Überschneidungen zählen nur einmal. Über einen Tag gelangst du zur Tagesansicht.

Im Aufgabenfenster kannst du unter **Wiederholt** einen täglichen, wöchentlichen, monatlichen oder jährlichen Rhythmus wählen. Wenn du die Aufgabe erledigst, entsteht genau eine neue offene Aufgabe. Der nächste Termin folgt der bisherigen Fälligkeit. War kein Datum gesetzt, beginnt die Berechnung beim Abschluss oder einem späteren Startdatum. Die App überspringt verstrichene Termine. Ein Monatsende bleibt ein Monatsende, und eine Serie am 30. kehrt nach dem Februar zum 30. zurück.

Die Folgeaufgabe übernimmt Beschreibung, Dauer, Zuständige, Priorität, Phase, Labels und eine zurückgesetzte Checkliste. Unteraufgaben, Anhänge, Kommentare, Termine und Abhängigkeiten werden nicht kopiert. Bei einer wiederkehrenden Unteraufgabe entsteht die Folgeaufgabe unter derselben übergeordneten Aufgabe. Die Wiederholung wandert auf die Folgeaufgabe. Dort beendest du sie mit „Nie“. Das Wiederöffnen des Vorgängers lässt die Folgeaufgabe bestehen. Beim Abschluss des gesamten Projekts werden keine Folgeaufgaben angelegt.

#### Papierkorb

Gelöschte Aufgaben landen mit ihren Unteraufgaben, Kommentaren, Anhängen, Checklisten, Terminen und Zeitblöcken für **30 Tage** im Papierkorb unter `/trash`. Mitglieder mit Schreibzugriff können sie wiederherstellen. Archivierte Projekte musst du zunächst wieder öffnen. Bei getrennt gelöschten Teilbäumen stellst du die übergeordnete Aufgabe zuerst wieder her.

Bei der Wiederherstellung bleiben die Aufgabennummern erhalten. Die Aufgaben werden hinten in der jeweiligen Spalte eingefügt. Fehlende Spalten ersetzt die App nach Möglichkeit durch eine Spalte mit demselben Erledigungsstatus. Entfallene Phasen, Labels und Mitgliedschaften sowie ungültige Abhängigkeiten werden ausgelassen. Der Worker räumt abgelaufene Einträge und deren Dateien stündlich auf. Wer ein ganzes Projekt endgültig löscht, entfernt sofort auch seinen Papierkorb und seine Vorlagen.

#### Vorlagen und Export

Als Owner kannst du in den **Projekteinstellungen → Vorlagen** den aktuellen Stand speichern. Unter **Neues Projekt → Projektvorlage** wählst du eine eigene Vorlage und einen Projektstart. Dieser entspricht dem frühesten Datum aus Aufgaben und Phasen. Alle anderen Daten verschieben sich um denselben Abstand. Die Vorlage enthält Spalten, Phasen, Meilensteine, Labels, Aufgaben samt Beschreibungen, Wiederholungen, Unteraufgaben, Checklisten und Abhängigkeiten. Alle Aufgaben beginnen in der ersten offenen Spalte. Mitglieder, Zuweisungen, Dateien, Kommentare, Verlauf und Termine bleiben im Originalprojekt. Zugriff auf die Vorlage hast du, solange du Owner des Quellprojekts bist.

In der **Projektliste → Export** lädst du wahlweise die aktuelle gefilterte Liste oder alle Aufgaben des Projekts einschließlich erledigter Aufgaben herunter. Excel-Dateien enthalten einen Tabellenfilter und Datumsfelder. CSV-Dateien verwenden UTF-8 und Semikolon als Trennzeichen. Der Export enthält auch Beschreibungen und Namen der Zuständigen.

#### Kalender abonnieren

Unter **Kalender → iCal-Abo** erzeugst du einen persönlichen Link. Kopiere ihn direkt nach dem Erstellen und füge ihn in deiner Kalender-App als Kalenderabonnement per URL ein. Die App zeigt den Link nur einmal an. Wer ihn kennt, kann alle enthaltenen Einträge ohne Anmeldung lesen. Verwende HTTPS und schütze die URL auch in Zugriffsprotokollen.

Das Abo enthält die gemeinsamen Termine deiner aktiven Projekte sowie deine offenen Aufgaben mit Fälligkeit als ganztägige Einträge. Persönliche Aufgaben und private Zeitblöcke sind optional und nur auf Wunsch enthalten. Jeder Abruf prüft Kontostatus, Sitzungsversion und aktuelle Projektzugriffe. „Link ersetzen“ und „Link widerrufen“ sperren die bisherige Adresse. Wann bereits geladene Einträge aktualisiert werden, bestimmt die Kalender-App.

#### Suche und Tastenkürzel

`Strg+K` (Mac `⌘+K`) öffnet die Suche in deinen aktiven Projekten. Mit ↑ und ↓ wählst du einen Treffer, mit Enter öffnest du ihn.

- **Aufgaben** findest du über Titel, Beschreibung oder Nummer. Eine genaue Referenz wie `WB-1.2` steht vor Treffern, die diese Nummer nur im Text enthalten.
- **Projekte** findest du über Name oder Kürzel.
- **Fragen** findest du über den Titel oder die Zusammenfassung der Entscheidung.
- **Termine und eigene Zeitblöcke** findest du über Titel oder Ort.

`?` zeigt die Tastenkürzel. `C` fokussiert die Schnelleingabe. Im Projekt wechseln `1`, `2`, `3` und `4` zwischen Board, Gantt, Liste und Fragen.

#### Projekte und Zugriff

Die Projektübersicht unter `/projects` zeigt aktive Projekte mit offenen und überfälligen Aufgaben. Die Liste gruppiert Aufgaben nach Status und sucht schon beim Tippen. Unteraufgaben lassen sich bis zu fünf Ebenen tief verschachteln. Eine neue Abhängigkeit zeigt vorher an, welche Aufgaben sich verschieben würden. Ein Klick auf eine Aufgabe öffnet die Details über der aktuellen Ansicht. Mit `Esc`, einem Klick daneben oder „Schließen“ kehrst du zurück. Auf dem Handy öffnet der Menü-Button die Navigation.

Projekteinstellungen speichern Änderungen beim Verlassen eines Feldes. Owner können ein Projekt mit Abschlussbericht abschließen, ohne Bericht archivieren oder nach Bestätigung per Kürzel endgültig löschen. Archivierte und abgeschlossene Projekte sind schreibgeschützt. Owner können sie unter `/projects/archive` wiederherstellen.

Die Inbox ist unter `/inbox`. Das Zahnrad in der Seitenleiste öffnet die Einstellungen für Profil, Passwort, Darstellung und Benachrichtigungen. Mitglieder arbeiten in Projekten. Manager können Mitglieder einladen, deren Konten deaktivieren und aktivieren und Gruppen pflegen. Rollenvergabe, Änderungen an Admin- und Managerkonten, Backups und Servereinstellungen bleiben Admins vorbehalten.

Beim Hinzufügen von Mitgliedern schlägt das Feld Personen beim Tippen vor. Der Knopf daneben öffnet eine größere Suche. Gruppen können als Mitglied oder Gast aufgenommen werden. Wer später in die Gruppe kommt, erhält sofort Zugang. Wer den Zugang verliert, verliert auch seine Zuweisungen. Bei mehreren Zugangswegen zählt die höchste Rolle. Auch Admins und Manager sehen Projekte nur als Mitglied. Da beide Gruppen pflegen, können sie sich allerdings selbst in eine Gruppe aufnehmen und erhalten so Zugang zu deren Projekten.

### Mail, SSO und Anmeldeschutz

Der separate `worker`-Container versendet Einladungen, Passwort-Reset-Links und Benachrichtigungs-Digests über den SMTP-Server aus `.env`. Schlägt eine Zustellung fehl, wartet der Worker vor jedem weiteren Versuch länger (1 Minute bis 8 Stunden). Mails, deren Link inzwischen abgelaufen oder durch einen neueren ersetzt ist, gehen nicht mehr raus. Nach acht Versuchen, also knapp einem Tag, wird die Mail aufgegeben (`mail_outbox.failed_at`, Fehler in `last_error`), ohne andere Mails aufzuhalten. Benachrichtigungen, die schon in der App gelesen wurden, kommen nicht mehr per Mail.

SMTP-Zugang in `.env` setzen: `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` und bei Bedarf `SMTP_USER`, `SMTP_PASSWORD`. Mailpit gehört nur in die Entwicklung (`docker-compose.dev.yml`): Es zeigt Reset- und Einladungslinks ohne Anmeldung an und darf nie öffentlich erreichbar sein. Optionales SSO benötigt `OIDC_ISSUER`, `OIDC_CLIENT_ID` und `OIDC_CLIENT_SECRET`. Die Redirect-URI beim Provider lautet `<Adresse>/api/auth/callback/oidc`, mit der Adresse, unter der Nutzer pp_light öffnen (z. B. `https://pp.firma.local`). Mit `OIDC_ALLOWED_DOMAINS=firma.de,partner.de` dürfen verifizierte Adressen dieser Domains ein neues Konto erhalten; sonst braucht ein neues Konto eine Einladung. Konten werden nur über eine vom Provider bestätigte E-Mail-Adresse verknüpft (`email_verified`). Microsoft Entra ID sendet dieses Feld nicht; dort `OIDC_TRUST_EMAIL=true` setzen, aber nur für einen eigenen Tenant als Issuer (nicht `common`), denn dann vertraut pp_light jeder Adresse, die dieser Issuer meldet.

Anmeldeschutz: Nach fünf falschen Passwörtern ist ein Konto 15 Minuten gesperrt, nach 20 Fehlversuchen von derselben IP diese IP. Gezählt wird 15 Minuten lang ab dem ersten Fehlversuch. Ein Passwort-Reset hebt die Kontosperre auf und beendet alle bestehenden Sitzungen. Deaktivierte Konten verlieren ihre Sitzungen, Kalender-Abos sowie offene Einladungs- und Reset-Links endgültig.

### SMTP-Verschlüsselung und Diagnose

Alle Optionen werden zur Laufzeit gelesen. Nach Änderungen an `.env` die Container mit `docker compose up -d --force-recreate app worker` neu erstellen; ein Rebuild ist für spätere Konfigurationsänderungen nicht nötig. `restart` allein übernimmt keine geänderten Compose-Umgebungsvariablen.

| Variable | Bedeutung / Standard |
|---|---|
| `SMTP_HOST`, `SMTP_PORT` | Mailserver und Port; Port bleibt aus Kompatibilitätsgründen `1025` (Mailpit), in Produktion meist `25`, `587` oder `465` explizit setzen. |
| `SMTP_FROM` | Absender, Standard `pp_light <no-reply@localhost>`. |
| `SMTP_USER`, `SMTP_PASSWORD` | Optionale Anmeldung; ohne Benutzer keine Anmeldung. `SMTP_PASS` ist ein Alias für das Passwort; `SMTP_PASSWORD` hat Vorrang. |
| `SMTP_TLS_MODE` | `auto` (Standard): STARTTLS, wenn angeboten; ohne Angebot Klartext. `starttls` und `required`: STARTTLS erzwingen, bei fehlendem Angebot oder fehlerhaftem Handshake abbrechen. `ssl`: TLS direkt beim Verbindungsaufbau. `none`: STARTTLS auch bei Angebot abschalten. |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` (Standard): Zertifikat und Hostname prüfen. `false` akzeptiert ungültige Zertifikate und schwächt die Authentizität. |
| `SMTP_TLS_CA_FILE` | Zusätzliche CA-Datei (PEM), im Container lesbarer Pfad; leer = normaler Truststore. |
| `SMTP_TLS_MIN_VERSION` | `TLSv1.2` (Standard); außerdem `TLSv1.3`, `TLSv1.1`, `TLSv1`. Alte Protokolle nur als bewusster Notbehelf. |
| `SMTP_TLS_CIPHERS` | OpenSSL-Cipher-String; leer = Node-Defaults. `DEFAULT@SECLEVEL=0` erlaubt schwache Altsysteme, einschließlich DHE-1024. |
| `SMTP_SECURE` | Kompatibilität mit bestehenden Installationen: `true` entspricht `ssl`, solange `SMTP_TLS_MODE` nicht gesetzt ist. Ein expliziter neuer Modus hat Vorrang. |

`none`, deaktivierte Zertifikatsprüfung und schwache Ciphers nur bewusst in vertrauenswürdigen internen Netzen einsetzen; vorzugsweise den Mailserver korrigieren. Der Worker warnt beim Start bei `none` und deaktivierter Zertifikatsprüfung. Ungültige TLS-Modi, Versions-, Boolean- oder Port-Werte sowie nicht lesbare CA-Dateien führen zum Startabbruch. Die TLS-Einstellungen gelten nur für SMTP, ohne prozessweite TLS-Abschwächung über `NODE_OPTIONS`.

Interne CA bevorzugen: z. B. `./certs/smtp-ca.pem` ablegen und mit einer `docker-compose.override.yml` in App und Worker einbinden (der Benutzer im Container muss die Datei lesen können):

```yaml
services:
  app:
    volumes:
      - ./certs/smtp-ca.pem:/certs/smtp-ca.pem:ro
  worker:
    volumes:
      - ./certs/smtp-ca.pem:/certs/smtp-ca.pem:ro
```

Dazu `SMTP_TLS_CA_FILE=/certs/smtp-ca.pem` in `.env` setzen. Die zusätzliche CA ergänzt den normalen Truststore; sie behebt keine abgelaufenen Zertifikate.

```bash
docker compose run --rm --no-deps worker smtp:check
# Lokal: lädt .env und, falls vorhanden, .env.local (hat Vorrang); Prozess-Env hat Vorrang vor beiden
npm run smtp:check
```

Der Check zeigt DNS, Erreichbarkeit, EHLO/STARTTLS-Angebot, TLS-Protokoll, Cipher, ephemeren Schlüssel samt DH-Bitlänge und Zertifikat (Subject, Issuer, Ablauf, Ketten-/Hostnamenprüfung). Zur Zertifikatsinspektion akzeptiert eine separate Verbindung ungültige Zertifikate, ohne Anmeldung oder Versand. Das abschließende `transporter.verify()` verwendet die tatsächlichen TLS- und Zugangseinstellungen; es prüft Verbindung und Anmeldung, aber nicht die Annahme einer Mail durch den Server. Fehler liefern Exitcode 1. Es wird keine Mail gesendet. Bei einem nicht verhandelbaren TLS-Handshake sind Cipher und Zertifikat nicht verfügbar; für eine erneute Diagnose ggf. bewusst die SMTP-spezifischen Optionen anpassen. Ein externes `openssl` im App-Image ist dafür nicht nötig.

| Fehler | Mögliche Ursache | Abhilfe |
|---|---|---|
| `dh key too small` | DH-Parameter des Servers zu klein, z. B. 1024 Bit | Server korrigieren; Notbehelf `SMTP_TLS_CIPHERS=DEFAULT@SECLEVEL=0`. |
| `handshake failure` (Alert 40) | Keine gemeinsame Cipher/TLS-Version | Server korrigieren; gezielt `SMTP_TLS_MIN_VERSION` / `SMTP_TLS_CIPHERS` anpassen. |
| `certificate has expired` | Abgelaufenes Zertifikat | Zertifikat erneuern; Notbehelf `SMTP_TLS_REJECT_UNAUTHORIZED=false`. |
| `self-signed certificate in chain` | Interne CA unbekannt | Root-CA über `SMTP_TLS_CA_FILE` einbinden. |
| `ETIMEDOUT` bei internen HTTP-Zielen | Proxy-Ausnahme fehlt oder Netzwerk blockiert | `NO_PROXY_EXTRA` ergänzen, DNS/Firewall prüfen. SMTP/Postgres verwenden direkte TCP-Verbindungen. |

### Betrieb hinter einem ausgehenden Proxy

`HTTP_PROXY` und `HTTPS_PROXY` in `.env` setzen (z. B. `http://proxy.example.org:3128`), sonst leer lassen. App und Worker erhalten Groß- und Kleinschreibung identisch; Node 24 nutzt diese Werte für HTTP(S) und `fetch` über `NODE_USE_ENV_PROXY=1`. `NO_PROXY_EXTRA` ergänzt kommaseparierte Ausnahmen für Hosts, Domains oder IPs. Loopback und `postgres`, `app`, `worker`, `caddy`, `backup` sind immer ausgenommen. CIDR-Ausnahmen werden nicht von jedem Client unterstützt; bei Node einzelne IPs oder unterstützte IP-Bereiche verwenden. SMTP und PostgreSQL verbinden sich direkt per TCP; ein HTTP-Proxy aus diesen Variablen tunnelt sie nicht automatisch.

Caddy erhält ausdrücklich leere Proxy-Variablen und verbindet sich direkt mit der App. Für `PP_TLS=internal` und eigene Zertifikate benötigt er keinen ausgehenden Proxy. Eine individuell eingerichtete öffentliche ACME-Zertifikatsausstellung benötigt dagegen Internetzugriff: In einem Netz mit Proxy-Pflicht die Proxy-Variablen für Caddy über eine lokale Compose-Override setzen und seine `NO_PROXY`-Ausnahmen behalten. Proxy-Einstellungen für Docker-Image-Pulls und Build-Downloads sind separat in Docker Desktop bzw. im Docker-Daemon/Build zu konfigurieren; die Runtime-Variablen der Dienste steuern diese nicht.

### Hinweise

- Migrationen laufen bei jedem Start automatisch.
- Bei ungültiger Konfiguration, etwa einem fehlenden oder Platzhalter-`AUTH_SECRET`, bricht der Container ab und nennt die Variable: `docker compose logs app`.
- Daten liegen in den Volumes `pgdata` (Datenbank), `uploads` (Anhänge) und `caddy_data` (Zertifikate). `docker compose down` lässt sie stehen; `down -v` löscht sie.

## Entwicklung

Voraussetzung: Node 24, Docker.

Die Schrift Inter ist über `@fontsource-variable/inter` lokal eingebunden. Nach der Installation der Pakete benötigt der Build keinen Zugriff auf Google Fonts.

**Achtung bei Testdatenbanken.** Vitest und Playwright leeren alle Tabellen im Schema `public`. Verwende ausschließlich separate, entbehrliche Datenbanken. Bei eigenen Verbindungen über `TEST_DATABASE_URL` und `E2E_DATABASE_URL` muss der Datenbankname auf `_test` beziehungsweise `_e2e` enden. Die Entwicklungsumgebung legt `pp_light_test` und `pp_light_e2e` beim ersten Start von PostgreSQL an.

```bash
npm install
docker compose -f docker-compose.dev.yml up -d postgres mailpit  # Postgres (inkl. Test-DBs) + Mailpit (http://localhost:8025)
cp .env.example .env.local                        # AUTH_SECRET wie oben setzen
npm run db:migrate
npm run seed:admin -- --email admin@example.com --name "Ada Admin" --password admin-passwort-123
npm run dev                                       # http://localhost:3000
docker compose -f docker-compose.dev.yml up -d --build worker  # Mail, Erinnerungen und Papierkorb
```

Die Migration `0022_planning_tools` ergänzt Wiederholungen, Papierkorb, Vorlagen und Kalender-Abos. `0023_personal_project` ergänzt den persönlichen Bereich, `0024_reliability` den Abstand zwischen Mail-Versuchen und den Tag von Monatsserien; sie entfernt außerdem Zuweisungen von Personen, die keinen Zugang mehr haben. `0025_mail_expiry` ergänzt das Ablaufdatum von Mails mit Einmal-Links. Beim Start des Docker-App-Containers werden ausstehende Migrationen automatisch eingespielt. Bei lokaler Ausführung nach dem Update `npm run db:migrate` ausführen. App und Worker benötigen denselben Upload-Ordner. In der Entwicklungsumgebung verwendet der Docker-Worker dafür `./data/uploads`. Bei einem abweichenden lokalen `UPLOAD_DIR` die Bind-Mount-Quelle in `docker-compose.dev.yml` entsprechend anpassen.

Für eine lokale Vorschau mit vier Beispielaufgaben:

```bash
npm run seed:demo -- --password '<eigenes Demo-Passwort mit mindestens 10 Zeichen>'
```

Dann unter <http://localhost:3000> als `demo@pp-light.local` anmelden. Das Demo-Konto hat Admin-Rechte. Die Startseite zeigt zugewiesene Aufgaben; über die Navigation erreichst du „Demo-Projekt“, „Benachrichtigungen“ und „Nutzerverwaltung“. Der Seed ergänzt fehlende Beispieldaten, ohne vorhandene Aufgaben zu löschen. Er akzeptiert nur die lokale Datenbank `pp_light`.

| Befehl | Zweck |
|---|---|
| `npm test` | Unit- und Integrationstests (Vitest, gegen DB `pp_light_test`) |
| `npm run test:backup` | Sicherung und Wiederherstellung samt beschädigten Archiven in einem isolierten Docker-Container |
| `npm run test:e2e` | Browser-Tests (Playwright, Port 3100, DB `pp_light_e2e`, Mailpit auf Port 8025). Die Vorschau auf Port 3000 kann weiterlaufen. |
| `npm run typecheck` / `npm run lint` | Statische Prüfung |
| `npm run test:smtp` | SMTP-Modi, TLS und Diagnose gegen lokale Testserver, ohne Datenbank |
| `npm run db:generate` | Migration aus `src/server/db/schema.ts` erzeugen |

Bei jedem Push und Pull Request führt [GitHub Actions](.github/workflows/checks.yml) Typecheck, Lint, Unit- und Browser-Tests sowie den Produktions-Build mit frischem Postgres und Mailpit aus.

Aufbau: UI (`src/app`, `src/components`) → Server Actions → Prüfung (zod) → Rechte (`src/server/permissions`) → Services (`src/server/<modul>`).

Falls Playwright unter Windows nach dem Test beim Beenden seines Dev-Servers hängt, kann der Testserver separat laufen. In PowerShell:

```powershell
# Terminal 1
$env:PP_LIGHT_E2E = '1'
$env:DATABASE_URL = 'postgres://pp:pp@localhost:5432/pp_light_e2e'
$env:AUTH_SECRET = 'e2e-secret-e2e-secret-e2e-secret-e2e'
$env:AUTH_TRUST_HOST = 'true'
$env:APP_URL = 'http://localhost:3100'
node node_modules/next/dist/bin/next dev --port 3100

# Terminal 2
$env:PP_LIGHT_REUSE_E2E_SERVER = '1'
npm run test:e2e
```
