// RS module: the services that talk to RS (waybill SOAP, eAPI) and NBG are replaced by an in-memory
// fake, and every outgoing fetch other than the test API itself fails the test — RS is never reached.
import {
  addDaysIso,
  RS_LIST_MAX_DAYS,
  toIsoDate,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type RsCheckDto,
  type RsCreateInput,
  type RsDocumentDto,
  type RsDraftDto,
  type RsListItemDto,
  type RsRemoteDocumentDto,
} from '@billio/shared';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from './http.ts';
import { normalizeRsDate, taxDocumentDto, unitPriceGel, waybillDto } from './services/rs/documents.ts';
import { issuedWindows } from './services/rs/waybillApi.ts';
import { childText, find, parseXml, type XmlNode } from './services/rs/xml.ts';
import { useTestApi } from './test/helpers.ts';

// ---------- No network except the test API ----------

const realFetch = globalThis.fetch;
const outgoing: string[] = [];
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith('http://127.0.0.1:')) {
    outgoing.push(url);
    return Promise.reject(new Error(`test tried to reach ${url}`));
  }
  return realFetch(input, init);
}) as typeof fetch;

// ---------- Fake RS ----------

const rs = vi.hoisted(() => ({
  checkServiceUser: vi.fn(),
  saveWaybill: vi.fn(),
  getWaybill: vi.fn(),
  sendWaybill: vi.fn(),
  closeWaybill: vi.fn(),
  deleteWaybill: vi.fn(),
  cancelWaybill: vi.fn(),
  confirmWaybill: vi.fn(),
  listWaybills: vi.fn(),
  eapi: vi.fn(),
  checkLogin: vi.fn(),
  submitPin: vi.fn(),
  nbgRate: vi.fn(),
}));

vi.mock('./services/rs/waybillApi.ts', async (original) => ({
  ...(await original<typeof import('./services/rs/waybillApi.ts')>()),
  checkServiceUser: rs.checkServiceUser,
  saveWaybill: rs.saveWaybill,
  getWaybill: rs.getWaybill,
  sendWaybill: rs.sendWaybill,
  closeWaybill: rs.closeWaybill,
  deleteWaybill: rs.deleteWaybill,
  cancelWaybill: rs.cancelWaybill,
  confirmWaybill: rs.confirmWaybill,
  listWaybills: rs.listWaybills,
}));
vi.mock('./services/rs/eapi.ts', async (original) => ({
  ...(await original<typeof import('./services/rs/eapi.ts')>()),
  eapi: rs.eapi,
  checkLogin: rs.checkLogin,
  submitPin: rs.submitPin,
}));
vi.mock('./services/rs/nbg.ts', () => ({ nbgRate: rs.nbgRate }));

/** Waybills "on RS", by id: the saved WAYBILL element, changed as RS would change it. */
const waybills = new Map<number, XmlNode>();
let nextWaybillId = 9001;

function setChild(node: XmlNode, name: string, value: string): void {
  const child = node.children.find((candidate) => candidate.name === name);
  if (child) child.text = value;
  else node.children.push({ name, children: [], text: value });
}

/** Tax documents "on RS", by id. */
const taxDocuments = new Map<number, Record<string, unknown>>();
let nextTaxId = 555;

function installFakeRs(): void {
  for (const mock of Object.values(rs)) mock.mockReset();
  rs.checkServiceUser.mockResolvedValue({ ok: true, sellerUnId: 731 });
  rs.saveWaybill.mockImplementation(async (_credentials, xml: string) => {
    const node = find(parseXml(`<WAYBILL>${xml}</WAYBILL>`), 'WAYBILL')!;
    const id = nextWaybillId++;
    setChild(node, 'ID', String(id));
    // RS fills in a Georgian buyer's name.
    if (!childText(node, 'BUYER_NAME')) setChild(node, 'BUYER_NAME', 'შპს ალფა (RS)');
    setChild(node, 'CREATE_DATE', '2026-12-10T10:00:00');
    waybills.set(id, node);
    return { id, goodsIds: [] };
  });
  rs.getWaybill.mockImplementation(async (_credentials, id: number) => {
    const node = waybills.get(id);
    if (!node) throw new HttpError(404, 'ზედნადები RS-ზე ვერ მოიძებნა');
    return node;
  });
  rs.sendWaybill.mockImplementation(async (_credentials, id: number, beginDate?: string) => {
    const node = waybills.get(id)!;
    setChild(node, 'STATUS', '1');
    setChild(node, 'WAYBILL_NUMBER', `0${id}`);
    setChild(node, 'BEGIN_DATE', beginDate ?? '2026-12-10T10:05:00');
    return `0${id}`;
  });
  rs.closeWaybill.mockImplementation(async (_credentials, id: number) => setChild(waybills.get(id)!, 'STATUS', '2'));
  rs.deleteWaybill.mockImplementation(async (_credentials, id: number) => {
    waybills.delete(id);
  });
  rs.cancelWaybill.mockImplementation(async (_credentials, id: number) => setChild(waybills.get(id)!, 'STATUS', '-2'));
  rs.confirmWaybill.mockImplementation(async (_credentials, id: number) => setChild(waybills.get(id)!, 'IS_CONFIRMED', '1'));
  rs.listWaybills.mockImplementation(async () => [...waybills.values()]);
  rs.checkLogin.mockResolvedValue(undefined);
  rs.submitPin.mockResolvedValue(undefined);
  rs.nbgRate.mockResolvedValue({ rate: 27000, date: today });
  rs.eapi.mockImplementation(async (_company, path: string, body: Record<string, unknown>) => {
    if (path === '/Invoice/ActivateInvoice') {
      const document = body.INVOICE as Record<string, unknown>;
      const id = nextTaxId++;
      taxDocuments.set(id, { ...document, ID: id, INV_SERIE: 'ეა', INV_NUMBER: String(id), NAME_BUYER: 'შპს ალფა', SELLER_ACTION: 1 });
      return { INVOICE_ID: id };
    }
    if (path === '/Invoice/GetInvoice') {
      const document = taxDocuments.get(body.InvoiceID as number);
      return document ? { INVOICE: document } : null;
    }
    if (path === '/Invoice/DeleteInvoice') {
      taxDocuments.delete((body.INVOICE as { ID: number }).ID);
      return null;
    }
    if (path === '/Invoice/ListInvoices') {
      // As the RS test env answers: no INV_TYPE / TIN_BUYER, the partner as "name(tin)", the type only by name.
      const fields = ['ID', 'INV_SERIE', 'INV_NUMBER', 'SELLER_ACTION', 'INV_TYPE_NAME', 'BUYER', 'AMOUNT_FULL', 'CREATE_DATE'];
      const row = (doc: Record<string, unknown>): Record<string, unknown> => ({
        ...doc,
        INV_TYPE_NAME: doc.INV_TYPE === 3 ? 'ტრანსპორტირების გარეშე' : 'ტრანსპორტირებით',
        BUYER: `${doc.NAME_BUYER}(${doc.TIN_BUYER})`,
      });
      return { Data: { Fields: fields, Rows: [...taxDocuments.values()].map((doc) => fields.map((field) => row(doc)[field] ?? null)) } };
    }
    throw new Error(`unexpected eAPI call ${path}`);
  });
}

// ---------- Billio data ----------

const { call } = useTestApi();
const today = toIsoDate(new Date());

let companyId: number;
let customer: CustomerDto;

beforeAll(async () => {
  companyId = (await call<CompanyDto>('POST', '/companies', { name: 'შპს გრავიტა' })).body.id;
  expect((await call('PATCH', `/companies/${companyId}`, { taxId: '206322102' })).status).toBe(200);
  customer = (
    await call<CustomerDto>('POST', `/companies/${companyId}/customers`, { name: 'შპს ალფა', taxId: '405006461', address: 'თბილისი, ვაკე' })
  ).body;
});

beforeEach(() => {
  installFakeRs();
});

async function createInvoice(overrides: Partial<InvoiceInput> = {}): Promise<InvoiceDto> {
  const body: InvoiceInput = {
    status: 'SENT',
    number: null,
    date: today,
    dueDate: addDaysIso(today, 10),
    customerId: customer.id,
    bankAccountId: null,
    currency: 'GEL',
    vatMode: 'INCLUDED',
    language: 'KA',
    discountType: null,
    discountValue: 0,
    paymentTerms: '',
    deliveryTerms: '',
    note: '',
    items: [
      { productId: null, name: 'ცემენტი', unit: 'კგ', quantity: 10000, unitPrice: 1500, discountType: null, discountValue: 0 },
      { productId: null, name: 'მონტაჟი', unit: 'მომსახურება', quantity: 2000, unitPrice: 36000, discountType: null, discountValue: 0 },
    ],
    ...overrides,
  };
  const response = await call<InvoiceDto>('POST', `/companies/${companyId}/invoices`, body);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body;
}

async function configureRs(): Promise<void> {
  const response = await call('PATCH', `/companies/${companyId}`, {
    rsUser: 'tbilisi',
    rsPassword: '123456',
    rsServiceUser: 'TESTVOL1234:206322102',
    rsServicePassword: 'service-secret',
    rsStartAddress: 'თბილისი, საწყობი 1',
  });
  expect(response.status).toBe(200);
}

function waybillInput(invoice: InvoiceDto, overrides: Partial<RsCreateInput> = {}): RsCreateInput {
  return {
    kind: 'WAYBILL',
    type: 2,
    lines: [{ invoiceItemId: invoice.items[0]!.id, quantity: 4000, rsUnitId: 2 }],
    startAddress: 'თბილისი, საწყობი 1',
    endAddress: 'რუსთავი, მშენებლობა',
    transportMode: 'CAR',
    driverTin: '12345678910',
    driverName: '',
    driverForeign: false,
    carNumber: 'aa-123-bb',
    transportText: '',
    transportCost: 0,
    transportCostPayer: 1,
    rate: 10000,
    comment: '',
    ...overrides,
  };
}

const draft = async (invoiceId: number, kind = 'WAYBILL') => call<RsDraftDto>('GET', `/invoices/${invoiceId}/rs-draft?kind=${kind}`);
const docPath = (kind: string, rsId: number) => `/companies/${companyId}/rs/documents/${kind}/${rsId}`;

// ---------- Pure helpers ----------

describe('helpers', () => {
  it('unitPriceGel spreads invoice discounts and converts at the rate', () => {
    expect(unitPriceGel({ lineTotal: 72000, quantity: 2000 }, { subtotal: 72000, total: 72000 }, 10000)).toBe(360);
    // 10% off the whole invoice
    expect(unitPriceGel({ lineTotal: 72000, quantity: 2000 }, { subtotal: 100000, total: 90000 }, 10000)).toBe(324);
    // 100 USD at 2.7 GEL
    expect(unitPriceGel({ lineTotal: 10000, quantity: 1000 }, { subtotal: 10000, total: 10000 }, 27000)).toBe(270);
    expect(unitPriceGel({ lineTotal: 10000, quantity: 3000 }, { subtotal: 10000, total: 10000 }, 10000)).toBe(33.3333);
    expect(unitPriceGel({ lineTotal: 10000, quantity: 0 }, { subtotal: 10000, total: 10000 }, 10000)).toBe(0);
  });

  it('normalizeRsDate reads both RS formats and drops empty dates', () => {
    expect(normalizeRsDate('09-12-2026 14:05:07')).toBe('2026-12-09T14:05:07');
    expect(normalizeRsDate('09-12-2026')).toBe('2026-12-09T00:00:00');
    expect(normalizeRsDate('2026-12-09T14:05:07.123+04:00')).toBe('2026-12-09T14:05:07');
    expect(normalizeRsDate('2026-12-09')).toBe('2026-12-09T00:00:00');
    expect(normalizeRsDate('0001-01-01T00:00:00')).toBeNull();
    expect(normalizeRsDate('')).toBeNull();
    expect(normalizeRsDate(null)).toBeNull();
    expect(normalizeRsDate('yesterday')).toBeNull();
  });

  it('waybillDto maps the SOAP answer to lari-free tetri and thousandths', () => {
    const node = find(
      parseXml(
        '<WAYBILL><ID>7</ID><TYPE>2</TYPE><STATUS>1</STATUS><WAYBILL_NUMBER>0123</WAYBILL_NUMBER><BUYER_TIN>405006461</BUYER_TIN>' +
          '<FULL_AMOUNT>12.5</FULL_AMOUNT><TRANSPORT_COAST>3</TRANSPORT_COAST><BEGIN_DATE>0001-01-01T00:00:00</BEGIN_DATE>' +
          '<GOODS_LIST><GOODS><W_NAME>ცემენტი</W_NAME><UNIT_ID>2</UNIT_ID><QUANTITY>2.5</QUANTITY><PRICE>5</PRICE><AMOUNT>12.5</AMOUNT><BAR_CODE>11</BAR_CODE></GOODS></GOODS_LIST></WAYBILL>',
      ),
      'WAYBILL',
    )!;
    expect(waybillDto(node)).toMatchObject({
      kind: 'WAYBILL',
      rsId: 7,
      number: '0123',
      status: 1,
      amount: 1250,
      transportCost: 300,
      beginDate: null,
      goods: [{ name: 'ცემენტი', unitId: 2, unitText: 'კგ', quantity: 2500, price: 5, amount: 1250, barcode: '11' }],
    });
  });

  it('taxDocumentDto joins series and number and reads eAPI dates', () => {
    expect(
      taxDocumentDto({ ID: 3, INV_SERIE: 'ეა', INV_NUMBER: '42', SELLER_ACTION: 1, AMOUNT_FULL: '10,5', CREATE_DATE: '01-12-2026 09:00:00' }),
    ).toMatchObject({ rsId: 3, number: 'ეა 42', status: 1, amount: 1050, createDate: '2026-12-01T09:00:00' });
    expect(taxDocumentDto({ ID: 4, INV_SERIE: '', INV_NUMBER: '0' }).number).toBe('');
  });
});

// ---------- Access ----------

describe('access', () => {
  it('reports nothing when no RS credentials are set', async () => {
    const response = await call<RsCheckDto>('GET', `/companies/${companyId}/rs/check`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ waybill: null, taxDocument: null });
  });

  it('checks both services once credentials are saved, without returning passwords', async () => {
    await configureRs();
    const company = (await call<CompanyDto>('GET', `/companies/${companyId}`)).body;
    expect(company).toMatchObject({ rsPasswordSet: true, rsServicePasswordSet: true, rsWaybillEnabled: true, rsTaxDocumentEnabled: true });
    expect(JSON.stringify(company)).not.toContain('service-secret');
    const listed = (await call<{ id: number; rsEnabled: boolean }[]>('GET', '/companies')).body;
    expect(listed.find((row) => row.id === companyId)?.rsEnabled).toBe(true);

    const response = await call<RsCheckDto>('GET', `/companies/${companyId}/rs/check`);
    expect(response.body.waybill).toMatchObject({ ok: true });
    expect(response.body.taxDocument).toMatchObject({ ok: true });
    expect(rs.checkServiceUser).toHaveBeenCalledWith({ su: 'TESTVOL1234:206322102', sp: 'service-secret' });
  });

  it('reports a wrong service password as not ok', async () => {
    rs.checkServiceUser.mockResolvedValue({ ok: false, sellerUnId: 0 });
    const response = await call<RsCheckDto>('GET', `/companies/${companyId}/rs/check`);
    expect(response.body.waybill).toMatchObject({ ok: false });
  });

  it('passes the SMS code request on as 428', async () => {
    rs.checkLogin.mockRejectedValue(new HttpError(428, 'შეიყვანე SMS კოდი', undefined, { rsPinRequired: true, maskedMobile: '5** ** ** 12' }));
    const response = await call<{ rsPinRequired: boolean; maskedMobile: string }>('GET', `/companies/${companyId}/rs/check`);
    expect(response.status).toBe(428);
    expect(response.body).toMatchObject({ rsPinRequired: true, maskedMobile: '5** ** ** 12' });
  });

  it('takes the SMS code', async () => {
    expect((await call('POST', `/companies/${companyId}/rs/pin`, { pin: '12a' })).status).toBe(400);
    expect((await call('POST', `/companies/${companyId}/rs/pin`, { pin: ' 1234 ' })).status).toBe(204);
    expect(rs.submitPin).toHaveBeenCalledWith(expect.objectContaining({ id: companyId }), '1234');
  });
});

// ---------- Drafts ----------

describe('draft', () => {
  it('is refused for a draft invoice and an unknown kind', async () => {
    const invoice = await createInvoice({ status: 'DRAFT' });
    expect((await draft(invoice.id)).status).toBe(400);
    const sent = await createInvoice();
    expect((await draft(sent.id, 'RECEIPT')).status).toBe(400);
    expect((await draft(999999)).status).toBe(404);
  });

  it('lists the lines with lari prices, guessed units and the addresses', async () => {
    const invoice = await createInvoice();
    const response = await draft(invoice.id);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      kind: 'WAYBILL',
      buyerTin: '405006461',
      foreignBuyer: false,
      startAddress: 'თბილისი, საწყობი 1',
      addresses: ['თბილისი, ვაკე'],
      rate: 10000,
      rateDate: null,
    });
    expect(response.body.lines).toMatchObject([
      { name: 'ცემენტი', rsUnitId: 2, quantity: 10000, remaining: 10000, unitPriceGel: 15 },
      { name: 'მონტაჟი', rsUnitId: 16, quantity: 2000, remaining: 2000, unitPriceGel: 360 },
    ]);
    expect(rs.nbgRate).not.toHaveBeenCalled();
  });

  it('converts a foreign currency at the NBG rate, or leaves the rate to the user', async () => {
    const invoice = await createInvoice({ currency: 'USD' });
    const response = await draft(invoice.id);
    expect(response.body).toMatchObject({ rate: 27000, rateDate: today });
    expect(response.body.lines[0]!.unitPriceGel).toBe(40.5);
    expect(rs.nbgRate).toHaveBeenCalledWith('USD', today);

    rs.nbgRate.mockRejectedValue(new Error('offline'));
    const offline = await draft(invoice.id);
    expect(offline.body.rate).toBeNull();
    expect(offline.body.lines[0]!.unitPriceGel).toBe(0);
  });
});

// ---------- Waybills ----------

describe('waybill', () => {
  let invoice: InvoiceDto;
  beforeAll(async () => {
    invoice = await createInvoice();
  });

  it('validates the input before calling RS', async () => {
    const post = (body: unknown) => call<{ error: string; field?: string }>('POST', `/invoices/${invoice.id}/rs-documents`, body);
    expect((await post({ ...waybillInput(invoice), extra: 1 })).status).toBe(400);
    expect((await post(waybillInput(invoice, { lines: [] }))).status).toBe(400);
    expect((await post(waybillInput(invoice, { endAddress: '' }))).body.field).toBe('endAddress');
    expect((await post(waybillInput(invoice, { carNumber: '' }))).body.field).toBe('carNumber');
    expect((await post(waybillInput(invoice, { transportMode: 'OTHER', transportText: '' }))).body.field).toBe('transportText');
    const tooMuch = await post(waybillInput(invoice, { lines: [{ invoiceItemId: invoice.items[0]!.id, quantity: 10001, rsUnitId: 2 }] }));
    expect(tooMuch.status).toBe(400);
    expect((await post(waybillInput(invoice, { lines: [{ invoiceItemId: 1, quantity: 1000, rsUnitId: 2 }] }))).status).toBe(400);
    expect(rs.saveWaybill).not.toHaveBeenCalled();
  });

  it('is saved on RS (status 0), stored, and the driver, car and address are remembered', async () => {
    const response = await call<RsRemoteDocumentDto>('POST', `/invoices/${invoice.id}/rs-documents`, waybillInput(invoice));
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      kind: 'WAYBILL',
      status: 0,
      buyerTin: '405006461',
      buyerName: 'შპს ალფა (RS)',
      carNumber: 'AA-123-BB',
      amount: 6000,
      invoice: { id: invoice.id, number: invoice.number },
      goods: [{ name: 'ცემენტი', unitId: 2, quantity: 4000, price: 15, amount: 6000, barcode: String(invoice.items[0]!.id) }],
    });

    const xml = rs.saveWaybill.mock.calls[0]![1] as string;
    expect(xml).toContain('<SELER_UN_ID>731</SELER_UN_ID>');
    expect(xml).toContain('<CHEK_BUYER_TIN>1</CHEK_BUYER_TIN>');
    expect(xml).toContain('<TRANS_ID>1</TRANS_ID>');
    expect(xml).toContain('<VAT_TYPE>0</VAT_TYPE>');

    const listed = await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`);
    expect(listed.body).toMatchObject([{ kind: 'WAYBILL', rsId: response.body.rsId, status: 0, amount: 6000, type: 2 }]);

    const next = (await draft(invoice.id)).body;
    expect(next.lines[0]!.remaining).toBe(6000);
    expect(next.lines[1]!.remaining).toBe(2000);
    expect(next.addresses).toEqual(['რუსთავი, მშენებლობა', 'თბილისი, ვაკე']);
    expect(next.drivers).toMatchObject([{ tin: '12345678910', carNumber: 'AA-123-BB', foreign: false }]);
    expect(next.cars).toEqual(['AA-123-BB']);
    // The tax document quantities are counted separately.
    expect((await draft(invoice.id, 'TAX_DOCUMENT')).body.lines[0]!.remaining).toBe(10000);
  });

  it('sends a unit the waybill service lacks as "other" with its name', async () => {
    const response = await call<RsRemoteDocumentDto>(
      'POST',
      `/invoices/${invoice.id}/rs-documents`,
      waybillInput(invoice, { type: 3, lines: [{ invoiceItemId: invoice.items[1]!.id, quantity: 1000, rsUnitId: 16 }] }),
    );
    expect(response.status).toBe(201);
    expect(response.body.goods).toMatchObject([{ unitId: 99, unitText: 'მომსახურება', price: 360 }]);
    expect(response.body).toMatchObject({ type: 3, endAddress: '', driverTin: '', carNumber: '' });
  });

  it('activates now or from a chosen time, then closes', async () => {
    const [first, second] = (await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`)).body.sort((a, b) => a.rsId - b.rsId);

    const now = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', first!.rsId)}/activate`, {});
    expect(now.status).toBe(200);
    expect(now.body).toMatchObject({ status: 1, number: `0${first!.rsId}` });
    expect(rs.sendWaybill).toHaveBeenLastCalledWith(expect.anything(), first!.rsId, undefined);

    expect((await call('POST', `${docPath('WAYBILL', second!.rsId)}/activate`, { beginDate: 'tomorrow' })).status).toBe(400);
    const later = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', second!.rsId)}/activate`, { beginDate: '2026-12-11T09:30' });
    expect(later.body).toMatchObject({ status: 1, beginDate: '2026-12-11T09:30:00' });
    expect(rs.sendWaybill).toHaveBeenLastCalledWith(expect.anything(), second!.rsId, '2026-12-11T09:30:00');

    const closed = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', first!.rsId)}/close`);
    expect(closed.body.status).toBe(2);

    const stored = (await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`)).body;
    expect(stored.find((doc) => doc.rsId === first!.rsId)).toMatchObject({ status: 2, number: `0${first!.rsId}` });
    expect(stored.find((doc) => doc.rsId === second!.rsId)).toMatchObject({ status: 1, beginDate: '2026-12-11T09:30:00' });
  });

  it('cancelling deletes a saved waybill, cancels an active one, and frees the quantity', async () => {
    const saved = (await call<RsRemoteDocumentDto>('POST', `/invoices/${invoice.id}/rs-documents`, waybillInput(invoice, { lines: [{ invoiceItemId: invoice.items[0]!.id, quantity: 6000, rsUnitId: 2 }] }))).body;
    expect((await draft(invoice.id)).body.lines[0]!.remaining).toBe(0);

    const deleted = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', saved.rsId)}/cancel`);
    expect(deleted.status).toBe(200);
    // Gone from RS: Billio reports its own record.
    expect(deleted.body).toMatchObject({ rsId: saved.rsId, status: -1, invoice: { id: invoice.id } });
    expect(rs.deleteWaybill).toHaveBeenCalledWith(expect.anything(), saved.rsId);
    expect((await draft(invoice.id)).body.lines[0]!.remaining).toBe(6000);

    const active = (await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`)).body.find((doc) => doc.status === 2)!;
    const cancelled = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', active.rsId)}/cancel`);
    expect(cancelled.body.status).toBe(-2);
    expect(rs.cancelWaybill).toHaveBeenCalledWith(expect.anything(), active.rsId);
    expect((await draft(invoice.id)).body.lines[0]!.remaining).toBe(10000);
  });

  it('acts only on its own documents', async () => {
    expect((await call('POST', `${docPath('WAYBILL', 424242)}/close`)).status).toBe(404);
    expect((await call('POST', `${docPath('WAYBILL', 0)}/close`)).status).toBe(400);
    expect((await call('POST', `${docPath('RECEIPT', 1)}/close`)).status).toBe(400);
    expect((await call('GET', `/companies/999999/rs/documents/WAYBILL/1`)).status).toBe(404);
  });

  it('confirms a received waybill', async () => {
    const id = nextWaybillId++;
    waybills.set(id, find(parseXml(`<WAYBILL><ID>${id}</ID><STATUS>1</STATUS><SELLER_TIN>12345678910</SELLER_TIN></WAYBILL>`), 'WAYBILL')!);
    const response = await call<RsRemoteDocumentDto>('POST', `${docPath('WAYBILL', id)}/confirm`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ rsId: id, confirmed: true, invoice: null });
    expect(rs.confirmWaybill).toHaveBeenCalledWith(expect.anything(), id);
  });

  it('needs the service user', async () => {
    await call('PATCH', `/companies/${companyId}`, { rsServicePassword: '' });
    const response = await call('POST', `/invoices/${invoice.id}/rs-documents`, waybillInput(invoice));
    expect(response.status).toBe(400);
    expect(rs.saveWaybill).not.toHaveBeenCalled();
    await configureRs();
  });
});

// ---------- Tax documents ----------

describe('tax document', () => {
  let invoice: InvoiceDto;
  beforeAll(async () => {
    invoice = await createInvoice({ vatMode: 'NONE' });
  });

  it('is activated at once and can be deleted', async () => {
    const input = waybillInput(invoice, {
      kind: 'TAX_DOCUMENT',
      type: 3,
      lines: invoice.items.map((item) => ({ invoiceItemId: item.id, quantity: item.quantity, rsUnitId: item.unit === 'კგ' ? 2 : 16 })),
    });
    const response = await call<RsRemoteDocumentDto>('POST', `/invoices/${invoice.id}/rs-documents`, input);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ kind: 'TAX_DOCUMENT', status: 1, number: expect.stringMatching(/^ეა \d+$/), invoice: { id: invoice.id } });

    const [, path, body] = rs.eapi.mock.calls[0]!;
    expect(path).toBe('/Invoice/ActivateInvoice');
    const sent = (body as { INVOICE: Record<string, unknown> }).INVOICE;
    expect(sent).toMatchObject({ ID: 0, SELLER_ACTION: 1, INV_TYPE: 3, TIN_SELLER: '206322102', TIN_BUYER: '405006461', FOREIGN_BUYER: false });
    expect(sent.TRANS_TYPE).toBeUndefined();
    // Every unit is allowed on a tax document; no VAT on the invoice → VAT type 2.
    expect(sent.INVOICE_GOODS).toMatchObject([
      { UNIT_ID: 2, QUANTITY: 10, UNIT_PRICE: 15, AMOUNT: 150, VAT_TYPE: 2 },
      { UNIT_ID: 16, QUANTITY: 2, UNIT_PRICE: 360, AMOUNT: 720, VAT_TYPE: 2 },
    ]);
    expect((await draft(invoice.id, 'TAX_DOCUMENT')).body.lines.map((line) => line.remaining)).toEqual([0, 0]);

    expect((await call('POST', `${docPath('TAX_DOCUMENT', response.body.rsId)}/activate`, {})).status).toBe(400);
    expect((await call('POST', `${docPath('TAX_DOCUMENT', response.body.rsId)}/close`)).status).toBe(400);
    expect((await call('POST', `${docPath('TAX_DOCUMENT', response.body.rsId)}/confirm`)).status).toBe(400);

    const deleted = await call<RsRemoteDocumentDto>('POST', `${docPath('TAX_DOCUMENT', response.body.rsId)}/cancel`);
    expect(deleted.body.status).toBe(-1);
    expect(rs.eapi).toHaveBeenCalledWith(expect.anything(), '/Invoice/DeleteInvoice', { INVOICE: { ID: response.body.rsId } });
    expect((await draft(invoice.id, 'TAX_DOCUMENT')).body.lines.map((line) => line.remaining)).toEqual([10000, 2000]);
  });

  it('sends "other" transport as TRANS_TYPE 3 with the description', async () => {
    const withVat = await createInvoice();
    const input = waybillInput(withVat, {
      kind: 'TAX_DOCUMENT',
      transportMode: 'OTHER',
      transportText: 'კურიერი',
      lines: [{ invoiceItemId: withVat.items[0]!.id, quantity: 1000, rsUnitId: 2 }],
    });
    expect((await call('POST', `/invoices/${withVat.id}/rs-documents`, input)).status).toBe(201);
    const sent = (rs.eapi.mock.calls.find((args) => args[1] === '/Invoice/ActivateInvoice')![2] as { INVOICE: Record<string, unknown> }).INVOICE;
    expect(sent).toMatchObject({ INV_TYPE: 2, TRANS_TYPE: 3, TRANS_TYPE_TXT: 'კურიერი' });
    expect(sent.TRANS_CAR_NO).toBeUndefined();
    expect((sent.INVOICE_GOODS as Record<string, unknown>[])[0]).toMatchObject({ VAT_TYPE: 0 });
  });

  it('fails clearly when RS returns no id', async () => {
    rs.eapi.mockResolvedValue({});
    const input = waybillInput(invoice, { kind: 'TAX_DOCUMENT', type: 3, lines: [{ invoiceItemId: invoice.items[0]!.id, quantity: 1000, rsUnitId: 2 }] });
    const response = await call('POST', `/invoices/${invoice.id}/rs-documents`, input);
    expect(response.status).toBe(502);
    expect((await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`)).body.every((doc) => doc.status === -1)).toBe(true);
  });
});

// ---------- Lists ----------

describe('lists', () => {
  const list = (query: string) => call<RsListItemDto[]>('GET', `/companies/${companyId}/rs/list?${query}`);

  it('splits an issued-waybill period into RS-sized (≤ 72 h) windows', () => {
    expect(issuedWindows('2026-12-10T00:00:00', '2026-12-10T23:59:59')).toEqual([['2026-12-10T00:00:00', '2026-12-10T23:59:59']]);
    expect(issuedWindows('2026-12-01T00:00:00', '2026-12-10T23:59:59')).toEqual([
      ['2026-12-01T00:00:00', '2026-12-03T23:59:59'],
      ['2026-12-04T00:00:00', '2026-12-06T23:59:59'],
      ['2026-12-07T00:00:00', '2026-12-09T23:59:59'],
      ['2026-12-10T00:00:00', '2026-12-10T23:59:59'],
    ]);
    expect(issuedWindows('2026-01-01T00:00:00', '2026-04-02T23:59:59')).toHaveLength(31);
  });

  it('checks the period', async () => {
    expect((await list('kind=WAYBILL&side=issued&from=2026-12-10&to=2026-12-01')).status).toBe(400);
    const to = addDaysIso('2026-01-01', RS_LIST_MAX_DAYS + 1);
    expect((await list(`kind=WAYBILL&side=issued&from=2026-01-01&to=${to}`)).status).toBe(400);
    expect((await list('kind=WAYBILL&side=both&from=2026-12-01&to=2026-12-10')).status).toBe(400);
    expect((await list('kind=WAYBILL&side=issued&from=1.12.2026&to=2026-12-10')).status).toBe(400);
  });

  it('links issued waybills to their invoices and updates stored statuses', async () => {
    const invoice = await createInvoice();
    const created = (await call<RsRemoteDocumentDto>('POST', `/invoices/${invoice.id}/rs-documents`, waybillInput(invoice))).body;
    setChild(waybills.get(created.rsId)!, 'STATUS', '1');
    setChild(waybills.get(created.rsId)!, 'WAYBILL_NUMBER', 'RS-777');

    const response = await list('kind=WAYBILL&side=issued&from=2026-12-01&to=2026-12-10');
    expect(response.status).toBe(200);
    expect(rs.listWaybills).toHaveBeenCalledWith(expect.anything(), 'issued', '2026-12-01T00:00:00', '2026-12-10T23:59:59');
    const row = response.body.find((item) => item.rsId === created.rsId);
    expect(row).toMatchObject({ status: 1, number: 'RS-777', partnerTin: '405006461', invoice: { id: invoice.id } });
    expect((await call<RsDocumentDto[]>('GET', `/invoices/${invoice.id}/rs-documents`)).body[0]).toMatchObject({ status: 1, number: 'RS-777' });
  });

  it('reads tax documents from eAPI rows', async () => {
    taxDocuments.set(900, { ID: 900, INV_SERIE: 'ეა', INV_NUMBER: '900', SELLER_ACTION: 1, INV_TYPE: 3, TIN_BUYER: '405006461', NAME_BUYER: 'შპს ალფა', AMOUNT_FULL: 12.34, CREATE_DATE: '05-12-2026 10:00:00' });
    const response = await list('kind=TAX_DOCUMENT&side=issued&from=2026-12-01&to=2026-12-10');
    expect(response.body.find((item) => item.rsId === 900)).toMatchObject({
      number: 'ეა 900',
      amount: 1234,
      type: 3,
      partnerTin: '405006461',
      partnerName: 'შპს ალფა',
      createDate: '2026-12-05T10:00:00',
      invoice: null,
    });
    const listCall = rs.eapi.mock.calls.find((args) => args[1] === '/Invoice/ListInvoices')!;
    expect(listCall[2]).toEqual({ CREATE_DATE: '01-12-2026:10-12-2026', MAXIMUM_ROWS: 1000, TYPE: 1 });
  });

  it('never reached the network', () => {
    expect(outgoing).toEqual([]);
  });
});
