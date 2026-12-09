// The RS eAPI (eapi.rs.ge, REST + JSON): tax documents. Described in RS's "eAPI_RS" document (1.0.8).
// Login is the company's normal RS user and password. When the account has two-step login, RS sends
// an SMS code once; the code is entered together with a device code that RS then remembers, so later
// logins from this Billio need no SMS. A login gives a token valid for 40 minutes, kept in memory.
import { randomUUID } from 'node:crypto';
import type { Company } from '@prisma/client';
import { prisma } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { decryptSecret } from '../secret.ts';

const base = () => process.env.BILLIO_RS_EAPI_URL ?? 'https://eapi.rs.ge';

export const RS_EAPI_UNREACHABLE = 'RS-ის სერვისთან (eapi.rs.ge) კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი და სცადე თავიდან.';

interface Answer {
  DATA: unknown;
  STATUS: { ID: number; TEXT: string };
}

type RsCompany = Pick<Company, 'id' | 'rsUser' | 'rsPasswordEnc' | 'rsDeviceCode'>;

const sessions = new Map<number, { token: string; expiresAt: number }>();
/** Logins waiting for the SMS code, per company. */
const pendingPins = new Map<number, { pinToken: string; maskedMobile: string }>();

export function forgetRsSession(companyId: number): void {
  sessions.delete(companyId);
  pendingPins.delete(companyId);
}

async function post(path: string, body: unknown, token?: string, timeoutMs = 60_000): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(base() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(token ? { Authorization: `bearer ${token}` } : {}) },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    throw new HttpError(502, timedOut ? 'RS-მა დროულად არ უპასუხა. სცადე თავიდან.' : RS_EAPI_UNREACHABLE);
  }
  const text = await response.text();
  try {
    const answer = JSON.parse(text) as Answer;
    if (answer && typeof answer === 'object' && answer.STATUS && typeof answer.STATUS.ID === 'number') return answer;
  } catch {
    // handled below
  }
  if (response.status === 401) return { DATA: null, STATUS: { ID: -101, TEXT: 'ავტორიზაცია ვადაგასულია' } };
  throw new HttpError(502, `RS-მა გაუგებარი პასუხი დააბრუნა (${response.status}). სცადე მოგვიანებით.`);
}

function pinRequired(maskedMobile: string): HttpError {
  return new HttpError(
    428,
    `RS-მა SMS კოდი გამოგზავნა${maskedMobile ? ` ნომერზე ${maskedMobile}` : ''}. ჩაწერე კოდი: ეს ერთხელ საჭიროა, მერე Billio დამახსოვრებული იქნება.`,
    undefined,
    { rsPinRequired: true, maskedMobile },
  );
}

function password(company: RsCompany): string {
  if (!company.rsUser || !company.rsPasswordEnc) {
    throw new HttpError(400, 'RS-ის მომხმარებელი და პაროლი შეავსე პარამეტრებში (საგადასახადო დოკუმენტებისთვის).');
  }
  const plain = decryptSecret(company.rsPasswordEnc);
  if (plain === null) throw new HttpError(400, 'შენახული RS-ის პაროლი ვეღარ იკითხება. ჩაწერე ხელახლა პარამეტრებში.');
  return plain;
}

function remember(companyId: number, data: { ACCESS_TOKEN: string; EXPIRES_IN?: number }): string {
  const seconds = Number(data.EXPIRES_IN) > 0 ? Number(data.EXPIRES_IN) : 2400;
  sessions.set(companyId, { token: data.ACCESS_TOKEN, expiresAt: Date.now() + (seconds - 120) * 1000 });
  pendingPins.delete(companyId);
  return data.ACCESS_TOKEN;
}

/** A valid token: the kept one, or a new login. Throws 428 when RS asks for the SMS code. */
async function token(company: RsCompany): Promise<string> {
  const kept = sessions.get(company.id);
  if (kept && kept.expiresAt > Date.now()) return kept.token;
  const answer = await post('/Users/Authenticate', {
    USERNAME: company.rsUser,
    PASSWORD: password(company),
    ...(company.rsDeviceCode ? { DEVICE_CODE: company.rsDeviceCode } : {}),
  });
  if (answer.STATUS.ID !== 0) throw new HttpError(400, `RS-ზე შესვლა ვერ მოხერხდა: ${answer.STATUS.TEXT}`);
  const data = (answer.DATA ?? {}) as { ACCESS_TOKEN?: string; EXPIRES_IN?: number; PIN_TOKEN?: string; MASKED_MOBILE?: string };
  if (data.ACCESS_TOKEN) return remember(company.id, { ACCESS_TOKEN: data.ACCESS_TOKEN, EXPIRES_IN: data.EXPIRES_IN });
  if (data.PIN_TOKEN) {
    pendingPins.set(company.id, { pinToken: data.PIN_TOKEN, maskedMobile: data.MASKED_MOBILE ?? '' });
    throw pinRequired(data.MASKED_MOBILE ?? '');
  }
  throw new HttpError(502, 'RS-მა შესვლაზე გაუგებარი პასუხი დააბრუნა.');
}

/** Finishes a two-step login with the SMS code and remembers this Billio as a device. */
export async function submitPin(company: RsCompany, pin: string): Promise<void> {
  const pending = pendingPins.get(company.id);
  if (!pending) {
    // The code was asked for by an earlier run of Billio, or the login has expired: start again.
    await token(company);
    return;
  }
  const deviceCode = randomUUID();
  const answer = await post('/Users/AuthenticatePin', {
    PIN_TOKEN: pending.pinToken,
    PIN: pin,
    DEVICE_CODE: deviceCode,
    ADDRESS: '',
    BROWSER: 'Billio',
    OPER_SYSTEM: process.platform === 'win32' ? 'Windows' : process.platform,
  });
  if (answer.STATUS.ID !== 0) throw new HttpError(400, `SMS კოდი არ მიიღო RS-მა: ${answer.STATUS.TEXT}`);
  const data = (answer.DATA ?? {}) as { ACCESS_TOKEN?: string; EXPIRES_IN?: number };
  if (!data.ACCESS_TOKEN) throw new HttpError(502, 'RS-მა SMS კოდზე გაუგებარი პასუხი დააბრუნა.');
  await prisma.company.update({ where: { id: company.id }, data: { rsDeviceCode: deviceCode } });
  remember(company.id, { ACCESS_TOKEN: data.ACCESS_TOKEN, EXPIRES_IN: data.EXPIRES_IN });
}

/** Logs in (if needed) to check the login works. */
export async function checkLogin(company: RsCompany): Promise<void> {
  sessions.delete(company.id);
  await token(company);
}

const isAuthError = (id: number) => id <= -100 && id > -200;

/** Calls an eAPI method with the company's login; returns DATA. RS errors become readable 400s. */
export async function eapi<T = unknown>(company: RsCompany, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  let answer = await post(path, body, await token(company), timeoutMs);
  if (isAuthError(answer.STATUS.ID)) {
    // The token ended early (e.g. RS restarted): log in again once.
    sessions.delete(company.id);
    answer = await post(path, body, await token(company), timeoutMs);
  }
  if (answer.STATUS.ID !== 0) throw new HttpError(400, `RS: ${answer.STATUS.TEXT || `შეცდომის კოდი ${answer.STATUS.ID}`}`);
  return answer.DATA as T;
}
