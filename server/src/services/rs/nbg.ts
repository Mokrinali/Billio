// Official exchange rates of the National Bank of Georgia (nbg.gov.ge), for documents in lari.
import { HttpError } from '../../http.ts';

const base = () => process.env.BILLIO_NBG_URL ?? 'https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/ka/json/';

const cache = new Map<string, { rate: number; date: string }>();

/**
 * Lari per one unit of `currency` × 10000, as set by the NBG for `date` (YYYY-MM-DD).
 * The NBG answers with the rate valid on that day; a day it has not published yet (e.g. today
 * before the rate is out) is looked up on the days before, up to a week back.
 */
export async function nbgRate(currency: string, date: string): Promise<{ rate: number; date: string }> {
  const key = `${currency}:${date}`;
  const kept = cache.get(key);
  if (kept) return kept;
  let day = new Date(`${date}T12:00:00Z`);
  for (let attempt = 0; attempt < 7; attempt++) {
    const iso = day.toISOString().slice(0, 10);
    let body: unknown;
    try {
      // One currency per request: the NBG returns nothing for a list in some cases.
      const response = await fetch(`${base()}?currencies=${encodeURIComponent(currency)}&date=${iso}`, {
        signal: AbortSignal.timeout(20_000),
      });
      body = await response.json();
    } catch {
      throw new HttpError(502, 'ეროვნული ბანკის კურსი ვერ ჩაიტვირთა. შეამოწმე ინტერნეტი ან ჩაწერე კურსი ხელით.');
    }
    const found = Array.isArray(body)
      ? (body as { currencies?: { code: string; rate: number; quantity: number; validFromDate?: string }[] }[])
          .flatMap((entry) => entry.currencies ?? [])
          .find((entry) => entry.code === currency)
      : undefined;
    if (found && Number(found.rate) > 0) {
      const quantity = Number(found.quantity) > 0 ? Number(found.quantity) : 1;
      const value = { rate: Math.round((Number(found.rate) / quantity) * 10000), date: (found.validFromDate ?? iso).slice(0, 10) };
      cache.set(key, value);
      return value;
    }
    day = new Date(day.getTime() - 86_400_000);
  }
  throw new HttpError(502, `ეროვნული ბანკის ${currency} კურსი ვერ მოიძებნა ${date}-ისთვის. ჩაწერე კურსი ხელით.`);
}
