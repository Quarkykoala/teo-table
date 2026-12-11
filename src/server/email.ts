/**
 * Transactional email delivery for waitlist drip invites.
 *
 * Supports Resend, Postmark, or console output (for local development and dry runs).
 */

export interface WaitlistInviteEmail {
  to: string;
  inviteUrl: string;
  inviteCode: string;
  unsubscribeUrl: string;
}

export type EmailSendResult =
  | { ok: true; messageId?: string }
  | { ok: false; bounced?: boolean; error: string };

export interface EmailSender {
  sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult>;
}

function renderInviteContent(email: WaitlistInviteEmail): { subject: string; text: string; html: string } {
  const formattedCode = `${email.inviteCode.slice(0, 5)}-${email.inviteCode.slice(5)}`;
  const subject = 'Your seat at TwoTable is ready';
  const text = [
    'A seat opened up at TwoTable.',
    '',
    'Use your single-use invite link to choose a name and create a passkey:',
    email.inviteUrl,
    '',
    `Or enter this code on the homepage: ${formattedCode}`,
    '',
    'This link works once and is just for you.',
    '',
    `If you no longer want an invite, unsubscribe here: ${email.unsubscribeUrl}`,
  ].join('\n');

  const safeInviteUrl = escapeHtml(email.inviteUrl);
  const safeUnsubscribeUrl = escapeHtml(email.unsubscribeUrl);
  const safeCode = escapeHtml(formattedCode);

  const html = `<!doctype html>
<html lang="en">
  <body style="font-family: Georgia, serif; background:#F7F0E1; color:#22314F; padding:24px; line-height:1.6;">
    <div style="max-width:520px; margin:0 auto; background:#FCF8EF; border:1px solid #DFD1B4; border-radius:10px; padding:28px;">
      <p style="font-family:sans-serif; font-size:12px; color:#545F77; margin:0 0 12px;">TwoTable — Written by people. Read by people.</p>
      <h1 style="font-weight:400; font-size:26px; margin:0 0 14px;">A seat opened up at the table.</h1>
      <p style="font-family:sans-serif; font-size:15px; margin:0 0 20px;">Use your single-use invite link to pick a name and create a passkey:</p>
      <p style="margin:0 0 20px;">
        <a href="${safeInviteUrl}" style="display:inline-block; background:#C2563B; color:#ffffff; text-decoration:none; font-family:sans-serif; font-size:14px; font-weight:600; padding:11px 20px; border-radius:8px;">Accept your invite</a>
      </p>
      <p style="font-family:sans-serif; font-size:13px; color:#545F77; margin:0 0 8px;">Or enter this code on the homepage: <strong style="font-family:monospace; color:#22314F;">${safeCode}</strong></p>
      <p style="font-family:sans-serif; font-size:12px; color:#7F8697; margin:24px 0 0; padding-top:16px; border-top:1px solid #DFD1B4;">
        No spam, no newsletters. <a href="${safeUnsubscribeUrl}" style="color:#545F77;">Unsubscribe from waitlist emails</a>.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function looksLikeBounce(status: number, bodyText: string): boolean {
  if (status === 422 || status === 400) {
    return /bounce|invalid.+recipient|inactive|suppressed|mailbox|undeliverable/i.test(bodyText);
  }
  return false;
}

export function createConsoleEmailSender(): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      console.log(`[waitlist-drip] To: ${email.to} | Invite: ${email.inviteUrl} | Unsubscribe: ${email.unsubscribeUrl}`);
      return { ok: true, messageId: `console-${email.inviteCode}` };
    },
  };
}

export function createResendEmailSender(apiKey: string, from: string): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      const { subject, text, html } = renderInviteContent(email);
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from,
            to: [email.to],
            subject,
            text,
            html,
            headers: {
              'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }),
        });
        const raw = await response.text();
        if (!response.ok) {
          return {
            ok: false,
            bounced: looksLikeBounce(response.status, raw),
            error: `Resend HTTP ${response.status}: ${raw.slice(0, 200)}`,
          };
        }
        let messageId: string | undefined;
        try {
          const parsed = JSON.parse(raw) as { id?: unknown };
          if (typeof parsed.id === 'string') {
            messageId = parsed.id;
          }
        } catch {
          messageId = undefined;
        }
        return { ok: true, messageId };
      } catch (error) {
        return {
          ok: false,
          bounced: false,
          error: error instanceof Error ? error.message : 'Failed to reach Resend.',
        };
      }
    },
  };
}

export function createPostmarkEmailSender(serverToken: string, from: string): EmailSender {
  return {
    async sendWaitlistInvite(email: WaitlistInviteEmail): Promise<EmailSendResult> {
      const { subject, text, html } = renderInviteContent(email);
      try {
        const response = await fetch('https://api.postmarkapp.com/email', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-Postmark-Server-Token': serverToken,
          },
          body: JSON.stringify({
            From: from,
            To: email.to,
            Subject: subject,
            TextBody: text,
            HtmlBody: html,
            Headers: [
              { Name: 'List-Unsubscribe', Value: `<${email.unsubscribeUrl}>` },
              { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
            ],
          }),
        });
        const raw = await response.text();
        if (!response.ok) {
          return {
            ok: false,
            bounced: looksLikeBounce(response.status, raw),
            error: `Postmark HTTP ${response.status}: ${raw.slice(0, 200)}`,
          };
        }
        let messageId: string | undefined;
        try {
          const parsed = JSON.parse(raw) as { MessageID?: unknown };
          if (typeof parsed.MessageID === 'string') {
            messageId = parsed.MessageID;
          }
        } catch {
          messageId = undefined;
        }
        return { ok: true, messageId };
      } catch (error) {
        return {
          ok: false,
          bounced: false,
          error: error instanceof Error ? error.message : 'Failed to reach Postmark.',
        };
      }
    },
  };
}

export function createEmailSenderFromEnv(env: NodeJS.ProcessEnv = process.env): EmailSender {
  const provider = (env.WAITLIST_EMAIL_PROVIDER || '').trim().toLowerCase();
  const from = (env.WAITLIST_EMAIL_FROM || 'TwoTable <invites@twotable.app>').trim();

  if (provider === 'resend' && env.RESEND_API_KEY) {
    return createResendEmailSender(env.RESEND_API_KEY.trim(), from);
  }
  if (provider === 'postmark' && env.POSTMARK_SERVER_TOKEN) {
    return createPostmarkEmailSender(env.POSTMARK_SERVER_TOKEN.trim(), from);
  }
  return createConsoleEmailSender();
}
