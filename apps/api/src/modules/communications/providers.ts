import { Logger } from '@nestjs/common';
import { config } from '../../config';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  fromName?: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}
export interface SmsMessage {
  to: string;
  body: string;
  senderId?: string;
}
export interface SendResult {
  provider: string;
  messageId?: string;
  /** "SENT" = accepted by the provider. Never treated as delivered or read. */
  status: 'SENT';
}

export interface EmailProvider { name: string; send(m: EmailMessage): Promise<SendResult> }
export interface SmsProvider { name: string; send(m: SmsMessage): Promise<SendResult> }

const log = new Logger('Messaging');

class ConsoleEmail implements EmailProvider {
  name = 'console';
  async send(m: EmailMessage): Promise<SendResult> {
    log.log(`[email → ${m.to}] ${m.subject}\n${m.text}${m.attachments?.length ? `\n(attachments: ${m.attachments.map((a) => a.filename).join(', ')})` : ''}`);
    return { provider: this.name, messageId: `console-${Date.now()}`, status: 'SENT' };
  }
}

class ResendEmail implements EmailProvider {
  name = 'resend';
  async send(m: EmailMessage): Promise<SendResult> {
    const from = m.fromName ? config().EMAIL_FROM.replace(/^[^<]*</, `${m.fromName.replace(/[<>"]/g, '')} <`) : config().EMAIL_FROM;
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config().RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to: [m.to], subject: m.subject, text: m.text, html: m.html, reply_to: m.replyTo,
        attachments: m.attachments?.map((a) => ({ filename: a.filename, content: a.content.toString('base64') })),
      }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${body?.message ?? 'unknown'}`);
    return { provider: this.name, messageId: body.id, status: 'SENT' };
  }
}

class ConsoleSms implements SmsProvider {
  name = 'console';
  async send(m: SmsMessage): Promise<SendResult> {
    log.log(`[sms → ${m.to}] ${m.body}`);
    return { provider: this.name, messageId: `console-${Date.now()}`, status: 'SENT' };
  }
}

class TermiiSms implements SmsProvider {
  name = 'termii';
  async send(m: SmsMessage): Promise<SendResult> {
    const res = await fetch(`${config().TERMII_BASE_URL}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: config().TERMII_API_KEY, to: normaliseNgPhone(m.to), from: m.senderId || config().TERMII_SENDER_ID, sms: m.body, type: 'plain', channel: 'generic' }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok || (body.code && body.code !== 'ok')) throw new Error(`Termii error ${res.status}: ${body?.message ?? 'unknown'}`);
    return { provider: this.name, messageId: body.message_id, status: 'SENT' };
  }
}

/** 0803 123 4567 / +234 803... → 2348031234567 */
export function normaliseNgPhone(p: string) {
  const digits = p.replace(/[^\d]/g, '');
  if (digits.startsWith('234')) return digits;
  if (digits.startsWith('0') && digits.length === 11) return '234' + digits.slice(1);
  return digits;
}

export function emailProvider(): EmailProvider {
  return config().EMAIL_DRIVER === 'resend' && config().RESEND_API_KEY ? new ResendEmail() : new ConsoleEmail();
}
export function smsProvider(): SmsProvider {
  return config().SMS_DRIVER === 'termii' && config().TERMII_API_KEY ? new TermiiSms() : new ConsoleSms();
}
