// Sends email through the company's own mail server (SMTP).
import { isEmail } from '@billio/shared';
import type { Company } from '@prisma/client';
import { HttpError } from '../http.ts';
import { decryptSecret } from './secret.ts';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutgoingMail {
  to: string[];
  subject: string;
  text: string;
  attachments?: MailAttachment[];
}

/** A failure the user can fix; the message is ready to show. */
export class MailError extends Error {}

interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  fromName: string;
  fromAddress: string;
}

/** The company's mail settings, or a clear message about what is missing. */
export function smtpSettings(company: Company): SmtpSettings {
  const missing = 'ჯერ შეავსე მეილის პარამეტრები: პარამეტრები → მეილის გაგზავნა.';
  if (!company.smtpHost || !company.smtpPort) throw new HttpError(400, `${missing} სერვერი და პორტი სავალდებულოა.`);

  let password = '';
  if (company.smtpPasswordEnc) {
    const plain = decryptSecret(company.smtpPasswordEnc);
    if (plain === null) throw new HttpError(400, 'შენახული პაროლი ვერ წავიკითხე. შეიყვანე მეილის პაროლი თავიდან.');
    password = plain;
  }
  if (company.smtpUser && !password) throw new HttpError(400, `${missing} პაროლი არ არის შეყვანილი.`);

  // Most servers only accept their own account as the sender.
  const fromAddress = isEmail(company.smtpUser) ? company.smtpUser : company.email;
  if (!isEmail(fromAddress)) {
    throw new HttpError(400, 'გამგზავნის მისამართი უცნობია: მომხმარებლად მიუთითე მეილი, ან შეავსე კომპანიის ელფოსტა რეკვიზიტებში.');
  }
  return {
    host: company.smtpHost,
    port: company.smtpPort,
    user: company.smtpUser,
    password,
    fromName: company.smtpFromName || company.name,
    fromAddress,
  };
}

// TEMPORARY (block 9 parked): nodemailer could not be installed yet (npm registry unreachable).
// It is loaded only when a mail is sent, so the rest of the app runs without it.
// Once installed: add it to server/package.json and go back to a plain `import nodemailer from 'nodemailer'`.
interface MailTransport {
  sendMail(message: object): Promise<unknown>;
  close(): void;
}
interface Nodemailer {
  createTransport(options: object): MailTransport;
}
const NODEMAILER = 'nodemailer';

export async function mailerAvailable(): Promise<boolean> {
  try {
    await import(NODEMAILER);
    return true;
  } catch {
    return false;
  }
}

async function loadNodemailer(): Promise<Nodemailer> {
  try {
    return ((await import(NODEMAILER)) as { default: Nodemailer }).default;
  } catch {
    throw new MailError('მეილის გაგზავნის მოდული (nodemailer) ჯერ არ არის დაყენებული.');
  }
}

/** Sends the mail or throws MailError with a message in Georgian. */
export async function sendMail(company: Company, mail: OutgoingMail): Promise<void> {
  const settings = smtpSettings(company);
  const nodemailer = await loadNodemailer();
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    // 465 is SSL from the first byte; other ports upgrade with STARTTLS when the server offers it.
    secure: settings.port === 465,
    auth: settings.user ? { user: settings.user, pass: settings.password } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  try {
    await transport.sendMail({
      from: { name: settings.fromName, address: settings.fromAddress },
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      attachments: mail.attachments,
    });
  } catch (error) {
    throw new MailError(mailErrorMessage(error, settings));
  } finally {
    transport.close();
  }
}

interface SmtpFailure {
  code?: string;
  responseCode?: number;
  response?: string;
  message?: string;
}

/** Turns a mail server error into advice the user can act on. */
export function mailErrorMessage(error: unknown, settings: Pick<SmtpSettings, 'host' | 'port'>): string {
  const failure = (error ?? {}) as SmtpFailure;
  const server = `${settings.host}:${settings.port}`;
  const detail = (failure.response ?? failure.message ?? '').trim().slice(0, 200);
  const raw = `${failure.code ?? ''} ${failure.message ?? ''}`;

  if (failure.code === 'EAUTH' || failure.responseCode === 535 || failure.responseCode === 534) {
    return 'მეილის სერვერმა მომხმარებელი ან პაროლი არ მიიღო. შეამოწმე ისინი პარამეტრებში. Gmail-ისა და Outlook-ისთვის საჭიროა სპეციალური „აპის პაროლი“ (App password).';
  }
  if (failure.code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(raw)) {
    return `სერვერი „${settings.host}“ ვერ მოიძებნა. შეამოწმე სერვერის მისამართი და ინტერნეტთან კავშირი.`;
  }
  if (/ECONNREFUSED/.test(raw)) {
    return `სერვერმა ${server} კავშირი არ მიიღო. შეამოწმე სერვერი და პორტი (ჩვეულებრივ 587 ან 465).`;
  }
  if (failure.code === 'ETIMEDOUT' || /timeout|ETIMEDOUT/i.test(raw)) {
    return `სერვერი ${server} არ პასუხობს. შეამოწმე პორტი (ჩვეულებრივ 587 ან 465) და ინტერნეტთან კავშირი.`;
  }
  if (failure.code === 'ETLS' || /SSL|TLS|certificate|wrong version/i.test(raw)) {
    return `დაცული კავშირი ${server}-თან ვერ შედგა. შეამოწმე პორტი: 465 — SSL, 587 — STARTTLS.`;
  }
  if (failure.code === 'EENVELOPE') {
    return `სერვერმა მიმღები ან გამგზავნი არ მიიღო. შეამოწმე მისამართები.${detail ? ` (${detail})` : ''}`;
  }
  if (failure.code === 'ECONNECTION' || failure.code === 'ESOCKET') {
    return `სერვერთან ${server} კავშირი გაწყდა. შეამოწმე სერვერი, პორტი და ინტერნეტი.${detail ? ` (${detail})` : ''}`;
  }
  return `მეილი ვერ გაიგზავნა.${detail ? ` სერვერის პასუხი: ${detail}` : ''}`;
}
