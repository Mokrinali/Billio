// The RS waybill web service (SOAP). Described in RS's "waybill_protocol" document (version 4.0.4).
// Every call carries the service user and its password; there is no session.
import { HttpError } from '../../http.ts';
import { childText, childrenNamed, elements, find, parseXml, type XmlNode } from './xml.ts';

const endpoint = () => process.env.BILLIO_RS_WAYBILL_URL ?? 'https://services.rs.ge/WayBillService/WayBillService.asmx';

export interface ServiceCredentials {
  su: string;
  sp: string;
}

export const RS_UNREACHABLE = 'RS-ის სერვისთან კავშირი ვერ დამყარდა. შეამოწმე ინტერნეტი და სცადე თავიდან.';
const BAD_SERVICE_USER =
  'ზედნადების სერვისის მომხმარებელი ან პაროლი არასწორია (ან მომხმარებელი სხვა IP მისამართზეა მიბმული). შეამოწმე პარამეტრებში.';

/** Calls one method; returns its `<method>Response` element. */
async function call(method: string, fields: string, timeoutMs = 60_000): Promise<XmlNode> {
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
    'xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">' +
    `<soap:Body><${method} xmlns="http://tempuri.org/">${fields}</${method}></soap:Body></soap:Envelope>`;
  let text: string;
  let status: number;
  try {
    const response = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"http://tempuri.org/${method}"` },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    throw new HttpError(502, timedOut ? 'RS-მა დროულად არ უპასუხა. სცადე თავიდან (ან უფრო მოკლე პერიოდი).' : RS_UNREACHABLE);
  }
  let document: XmlNode;
  try {
    document = parseXml(text);
  } catch {
    throw new HttpError(502, `RS-მა გაუგებარი პასუხი დააბრუნა (${status}). სცადე მოგვიანებით.`);
  }
  const fault = find(document, 'Fault');
  if (fault) throw new HttpError(502, `RS-ის შეცდომა: ${childText(fault, 'faultstring') || 'უცნობი'}`);
  const response = find(document, `${method}Response`);
  if (!response) throw new HttpError(502, `RS-მა გაუგებარი პასუხი დააბრუნა (${status}). სცადე მოგვიანებით.`);
  return response;
}

const auth = (credentials: ServiceCredentials) => elements({ su: credentials.su, sp: credentials.sp });

/** The `<method>Result` element of an answer. */
const result = (response: XmlNode, method: string) => response.children.find((child) => child.name === `${method}Result`);

/** A RESULT/STATUS of -100 means a wrong service user or password. */
function failIfBadCredentials(node: XmlNode | undefined): void {
  if (node && find(node, 'STATUS')?.text.trim() === '-100' && !find(node, 'ID')) throw new HttpError(400, BAD_SERVICE_USER);
}

function intResult(response: XmlNode, method: string): number {
  return Number(result(response, method)?.text.trim() ?? NaN);
}

export async function checkServiceUser(credentials: ServiceCredentials): Promise<{ ok: boolean; sellerUnId: number }> {
  const response = await call('chek_service_user', auth(credentials), 30_000);
  const ok = result(response, 'chek_service_user')?.text.trim() === 'true';
  return { ok, sellerUnId: Number(childText(response, 'un_id')) };
}

let errorCodes: Map<number, string> | null = null;

/** RS's text for an error code (looked up once, then kept). */
async function errorText(credentials: ServiceCredentials, code: number): Promise<string> {
  if (!errorCodes) {
    try {
      const response = await call('get_error_codes', auth(credentials), 30_000);
      const list = find(response, 'get_error_codesResult');
      const map = new Map<number, string>();
      for (const item of list ? list.children.flatMap((c) => (c.children.length && c.children[0]!.name === 'ID' ? [c] : c.children)) : []) {
        const id = Number(childText(item, 'ID'));
        if (Number.isFinite(id)) map.set(id, childText(item, 'TEXT'));
      }
      if (map.size > 0) errorCodes = map;
    } catch {
      // Without the list the code alone is shown.
    }
  }
  return errorCodes?.get(code) ?? `შეცდომის კოდი ${code}`;
}

export interface SaveResult {
  id: number;
  /** Goods lines with their RS ids, in the order sent. */
  goodsIds: number[];
}

/** Saves (creates when ID is 0) a waybill. `waybillXml` is the inner XML of the WAYBILL element. */
export async function saveWaybill(credentials: ServiceCredentials, waybillXml: string): Promise<SaveResult> {
  const response = await call('save_waybill', `${auth(credentials)}<waybill><WAYBILL>${waybillXml}</WAYBILL></waybill>`);
  const resultNode = find(response, 'RESULT');
  failIfBadCredentials(resultNode);
  const status = Number(childText(resultNode, 'STATUS'));
  const goods = childrenNamed(find(resultNode ?? response, 'GOODS_LIST'), 'GOODS');
  if (status !== 0) {
    const problems = await Promise.all(
      goods
        .map((item) => ({ name: childText(item, 'W_NAME'), code: Number(childText(item, 'ERROR')) }))
        .filter((item) => Number.isFinite(item.code) && item.code < 0)
        .map(async (item) => `${item.name}: ${await errorText(credentials, item.code)}`),
    );
    const main = Number.isFinite(status) ? await errorText(credentials, status) : 'უცნობი შეცდომა';
    throw new HttpError(400, `RS-მა ზედნადები არ მიიღო: ${[main, ...problems].join('; ')}`);
  }
  return { id: Number(childText(resultNode, 'ID')), goodsIds: goods.map((item) => Number(childText(item, 'ID'))) };
}

export async function getWaybill(credentials: ServiceCredentials, id: number): Promise<XmlNode> {
  const response = await call('get_waybill', `${auth(credentials)}${elements({ waybill_id: id })}`);
  const waybill = find(response, 'WAYBILL');
  if (!waybill) {
    failIfBadCredentials(find(response, 'RESULT'));
    throw new HttpError(404, 'ზედნადები RS-ზე ვერ მოიძებნა');
  }
  return waybill;
}

/** Activates a saved waybill; returns its number. `beginDate`: the transport start, else now. */
export async function sendWaybill(credentials: ServiceCredentials, id: number, beginDate?: string): Promise<string> {
  // The service names it "send_waybil_vd" (one L), unlike RS's document.
  const response = beginDate
    ? await call('send_waybil_vd', `${auth(credentials)}${elements({ begin_date: beginDate, waybill_id: id })}`)
    : await call('send_waybill', `${auth(credentials)}${elements({ waybill_id: id })}`);
  const number = (result(response, beginDate ? 'send_waybil_vd' : 'send_waybill')?.text ?? '').trim();
  if (number === '' || /^-\d+$/.test(number)) {
    const code = Number(number);
    if (code === -100) throw new HttpError(400, BAD_SERVICE_USER);
    throw new HttpError(400, `RS-მა ზედნადები ვერ გაააქტიურა: ${Number.isFinite(code) && number ? await errorText(credentials, code) : 'უცნობი შეცდომა'}`);
  }
  return number;
}

/** close_waybill, del_waybill, ref_waybill: 1 = done. */
async function simpleAction(
  credentials: ServiceCredentials,
  method: 'close_waybill' | 'del_waybill' | 'ref_waybill',
  id: number,
  what: string,
): Promise<void> {
  const code = intResult(await call(method, `${auth(credentials)}${elements({ waybill_id: id })}`), method);
  if (code === 1) return;
  if (code === -100) throw new HttpError(400, BAD_SERVICE_USER);
  if (code === -101) throw new HttpError(400, `ზედნადები სხვას ეკუთვნის: ვერ ${what}`);
  throw new HttpError(400, `RS-მა ზედნადები ვერ ${what}${Number.isFinite(code) && code !== -1 ? ` (${await errorText(credentials, code)})` : ''}.`);
}

export const closeWaybill = (c: ServiceCredentials, id: number) => simpleAction(c, 'close_waybill', id, 'დაასრულა');
export const deleteWaybill = (c: ServiceCredentials, id: number) => simpleAction(c, 'del_waybill', id, 'წაშალა');
export const cancelWaybill = (c: ServiceCredentials, id: number) => simpleAction(c, 'ref_waybill', id, 'გააუქმა');

export async function confirmWaybill(credentials: ServiceCredentials, id: number): Promise<void> {
  const response = await call('confirm_waybill', `${auth(credentials)}${elements({ waybill_id: id })}`);
  if (result(response, 'confirm_waybill')?.text.trim() !== 'true') throw new HttpError(400, 'RS-მა ზედნადები ვერ დაადასტურა.');
}

/** Waybills we issued (seller side) or received (buyer side), created between two local date-times. */
export async function listWaybills(credentials: ServiceCredentials, side: 'issued' | 'received', from: string, to: string): Promise<XmlNode[]> {
  const common = {
    itypes: '',
    statuses: '',
    car_number: '',
    create_date_s: from,
    create_date_e: to,
    driver_tin: '',
    waybill_number: '',
    s_user_ids: '',
    comment: '',
  };
  const response =
    side === 'issued'
      ? await call('get_waybills', `${auth(credentials)}${elements({ buyer_tin: '', ...common })}`, 90_000)
      : await call('get_buyer_waybills', `${auth(credentials)}${elements({ seller_tin: '', ...common })}`, 90_000);
  const list = find(response, 'WAYBILL_LIST');
  if (!list) failIfBadCredentials(find(response, 'RESULT'));
  return childrenNamed(list, 'WAYBILL');
}

export async function nameFromTin(credentials: ServiceCredentials, tin: string): Promise<string> {
  const response = await call('get_name_from_tin', `${auth(credentials)}${elements({ tin })}`, 20_000);
  return (result(response, 'get_name_from_tin')?.text ?? '').trim();
}
