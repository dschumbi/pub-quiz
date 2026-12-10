// Impressum (/impressum) und Datenschutzerklärung (/datenschutz). Die Angaben zum Betreiber kommen
// aus der Server-Konfiguration (OPERATOR_*). Der Text ist eine Vorlage und muss rechtlich geprüft werden.
import { useEffect, useState } from 'react';
import { api } from './net.js';

function useLegal() {
  const [l, setL] = useState(null);
  useEffect(() => { api('GET', '/legal').then(setL); }, []);
  return l;
}

function Page({ title, children }) {
  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '32px 20px 60px', display: 'flex', flexDirection: 'column', gap: 14, lineHeight: 1.55 }}>
      <a href="/" className="muted" style={{ fontSize: 14 }}>← Pub-Quiz</a>
      <h1 style={{ fontSize: 34 }}>{title}</h1>
      {children}
    </div>
  );
}

const H = ({ children }) => <h2 style={{ fontSize: 20, marginTop: 12 }}>{children}</h2>;

function Operator({ l }) {
  return (
    <p style={{ margin: 0 }}>
      {l.name}<br />
      {l.address.map((a) => <span key={a}>{a}<br /></span>)}
      E-Mail: <a href={`mailto:${l.email}`} style={{ color: 'inherit', textDecoration: 'underline' }}>{l.email}</a>
      {l.phone && <><br />Telefon: {l.phone}</>}
    </p>
  );
}

export function Impressum() {
  const l = useLegal();
  if (!l) return <Page title="Impressum"><p className="muted">Lade …</p></Page>;
  if (!l.ready) return <Page title="Impressum"><p className="err">Die Angaben zum Betreiber sind noch nicht hinterlegt.</p></Page>;
  return (
    <Page title="Impressum">
      <H>Angaben gemäß § 5 DDG</H>
      <Operator l={l} />
      {l.representative && <><H>Vertreten durch</H><p style={{ margin: 0 }}>{l.representative}</p></>}
      {l.register && <><H>Registereintrag</H><p style={{ margin: 0 }}>{l.register}</p></>}
      {l.vatId && <><H>Umsatzsteuer-ID</H><p style={{ margin: 0 }}>{l.vatId}</p></>}
      <H>Inhalte der Quizze</H>
      <p style={{ margin: 0 }}>Die Fragen und Antworten erstellen die jeweiligen Nutzer:innen in ihren eigenen Bereichen. Für diese Inhalte sind sie selbst verantwortlich. Hinweise auf rechtswidrige Inhalte bitte an die oben genannte E-Mail-Adresse.</p>
    </Page>
  );
}

export function Datenschutz() {
  const l = useLegal();
  if (!l) return <Page title="Datenschutz"><p className="muted">Lade …</p></Page>;
  return (
    <Page title="Datenschutzerklärung">
      <H>Verantwortlich</H>
      {l.ready ? <Operator l={l} /> : <p className="err" style={{ margin: 0 }}>Die Angaben zum Betreiber sind noch nicht hinterlegt.</p>}

      <H>Mitspielen am Handy</H>
      <p style={{ margin: 0 }}>Zum Mitspielen brauchst du kein Konto. Wir verarbeiten den Spitznamen, den du eingibst, deine Antworten und Punkte. Diese Daten liegen nur im Arbeitsspeicher des Servers, solange das Spiel läuft, und werden nicht dauerhaft gespeichert. Dein Gerät merkt sich Spitznamen und eine zufällige Kennung im lokalen Speicher des Browsers, damit du nach einem Verbindungsabbruch wieder ins Spiel kommst. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Bereitstellung des Spiels).</p>

      <H>Konto für Moderation und Redaktion</H>
      <p style={{ margin: 0 }}>Für ein Konto speichern wir deine E-Mail-Adresse, optional einen Anzeigenamen, deine Zugehörigkeit zu Mandanten (Firma oder Team) mit Rolle, den Zeitpunkt der letzten Anmeldung sowie die Quizze, die du anlegst. Die Anmeldung läuft über einen Link per E-Mail, der 15 Minuten gilt. Nach der Anmeldung setzen wir ein technisch notwendiges Cookie für die Sitzung (30 Tage). Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO. Du kannst dein Konto jederzeit selbst löschen (Moderation → Team → Konto löschen).</p>

      <H>E-Mail-Versand</H>
      <p style={{ margin: 0 }}>Anmelde-Links und Einladungen verschicken wir über den Dienstleister Resend (Resend, Inc., USA) als Auftragsverarbeiter. Dabei werden Empfängeradresse und Inhalt der Mail übermittelt. Für die Übermittlung in die USA stützen wir uns auf den Angemessenheitsbeschluss der EU-Kommission (EU-US Data Privacy Framework) bzw. Standardvertragsklauseln.</p>

      <H>Hosting, Sicherheit und Sicherungen</H>
      <p style={{ margin: 0 }}>Der Dienst läuft auf einem Server, den der Betreiber betreibt. Zum Schutz vor Missbrauch (z. B. zu viele Anmeldeversuche oder falsche Spiel-PINs) verarbeitet der Server deine IP-Adresse kurzzeitig im Arbeitsspeicher; Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Die Datenbank wird täglich gesichert; Sicherungen werden nach 7 Tagen gelöscht.</p>

      <H>Deine Rechte</H>
      <p style={{ margin: 0 }}>Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch. Wende dich dafür an die oben genannte Adresse. Außerdem kannst du dich bei einer Datenschutz-Aufsichtsbehörde beschweren.</p>
    </Page>
  );
}

/** Kleine Fußzeile mit Links, z. B. unter Anmelde- und Beitrittsformularen. */
export function LegalLinks({ color }) {
  return (
    <p style={{ margin: 0, fontSize: 13, textAlign: 'center', ...(color ? { color } : {}) }} className={color ? undefined : 'muted'}>
      <a href="/impressum" style={{ color: 'inherit' }}>Impressum</a> · <a href="/datenschutz" style={{ color: 'inherit' }}>Datenschutz</a>
    </p>
  );
}
