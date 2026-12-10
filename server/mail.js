// Mailversand per SMTP. Lokal Mailpit (smtp://localhost:1025), in Produktion Resend
// (smtps://resend:<API-Key>@smtp.resend.com:465). Ohne SMTP_URL landet die Mail nur im Log.
import nodemailer from 'nodemailer';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function createMailer({ smtpUrl, from }) {
  const transport = smtpUrl ? nodemailer.createTransport(smtpUrl) : null;
  return {
    async send({ to, subject, text, html }) {
      if (!transport) {
        console.log(`[mail] (kein SMTP_URL) an ${to}: ${subject}\n${text}`);
        return;
      }
      await transport.sendMail({ from, to, subject, text, html });
    }
  };
}

const layout = (title, body, link, button) => `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1d1a16">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<h1 style="font-size:22px;margin:0 0 16px">${esc(title)}</h1>
${body}
<p style="margin:28px 0"><a href="${esc(link)}" style="background:#ff6b4a;color:#1d1a16;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px;display:inline-block">${esc(button)}</a></p>
<p style="font-size:13px;color:#6b645a">Falls der Knopf nicht geht, kopiere diesen Link in den Browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
</div></body></html>`;

export function loginMail(link) {
  const subject = 'Dein Login fürs Pub-Quiz';
  return {
    subject,
    text: `Hallo!\n\nMit diesem Link meldest du dich beim Pub-Quiz an. Er gilt 15 Minuten und nur einmal:\n\n${link}\n\nDu hast keinen Login angefordert? Dann ignoriere diese Mail einfach.`,
    html: layout(subject, '<p>Mit diesem Link meldest du dich beim Pub-Quiz an. Er gilt 15 Minuten und nur einmal.</p><p style="font-size:13px;color:#6b645a">Du hast keinen Login angefordert? Dann ignoriere diese Mail einfach.</p>', link, 'Jetzt anmelden')
  };
}

export function inviteMail(link, tenantName, inviter) {
  const who = inviter ? `${inviter} hat dich` : 'Du wurdest';
  const subject = `Einladung zu „${tenantName}“ beim Pub-Quiz`;
  return {
    subject,
    text: `Hallo!\n\n${who} eingeladen, beim Pub-Quiz von „${tenantName}“ mitzumachen: Quizze bauen und Spiele moderieren.\n\nDie Einladung gilt 7 Tage:\n\n${link}`,
    html: layout(subject, `<p>${esc(who)} eingeladen, beim Pub-Quiz von „<b>${esc(tenantName)}</b>“ mitzumachen: Quizze bauen und Spiele moderieren.</p><p>Die Einladung gilt 7 Tage.</p>`, link, 'Einladung annehmen')
  };
}
