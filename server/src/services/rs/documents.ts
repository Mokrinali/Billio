// RS documents made from Billio invoices: drafts, creating, activating, cancelling, lists.
// Waybills go through the SOAP waybill service (service user); tax documents through eAPI (normal RS login).
import { randomUUID } from 'node:crypto';
import {
  RS_LIST_MAX_DAYS,
  RS_UNIT_OTHER,
  RS_UNITS,
  guessRsUnit,
  rsDocumentVoid,
  rsStatusLabel,
  rsUnitLabel,
  type RsCheckDto,
  type RsCreateInput,
  type RsDocumentDto,
  type RsDraftDto,
  type RsGoodsDto,
  type RsKind,
  type RsListItemDto,
  type RsRemoteDocumentDto,
  type RsSide,
} from '@billio/shared';
import type { Company, RsDocument } from '@prisma/client';
import { prisma } from '../../db.ts';
import { HttpError, notFound } from '../../http.ts';
import { getCompanyOr404 } from '../companies.ts';
import { decryptSecret } from '../secret.ts';
import { checkLogin, eapi } from './eapi.ts';
import { nbgRate } from './nbg.ts';
import {
  cancelWaybill,
  checkServiceUser,
  closeWaybill,
  confirmWaybill,
  deleteWaybill,
  getWaybill,
  listWaybills,
  saveWaybill,
  sendWaybill,
  type ServiceCredentials,
} from './waybillApi.ts';
import { childText, childrenNamed, elements, find, type XmlNode } from './xml.ts';

// ---------- Credentials ----------

export function serviceCredentials(company: Company): ServiceCredentials {
  if (!company.rsServiceUser || !company.rsServicePasswordEnc) {
    throw new HttpError(400, 'ზედნადებისთვის RS-ის სერვისის მომხმარებელი და პაროლი შეავსე პარამეტრებში.');
  }
  const sp = decryptSecret(company.rsServicePasswordEnc);
  if (sp === null) throw new HttpError(400, 'შენახული სერვისის პაროლი ვეღარ იკითხება. ჩაწერე ხელახლა პარამეტრებში.');
  return { su: company.rsServiceUser, sp };
}

/** The seller's RS unit id (SELER_UN_ID), per service user; asked once. */
const sellerUnIds = new Map<string, number>();

async function sellerUnId(credentials: ServiceCredentials): Promise<number> {
  const kept = sellerUnIds.get(credentials.su);
  if (kept) return kept;
  const check = await checkServiceUser(credentials);
  if (!check.ok || !(check.sellerUnId > 0)) {
    throw new HttpError(400, 'ზედნადების სერვისის მომხმარებელი ან პაროლი არასწორია. შეამოწმე პარამეტრებში.');
  }
  sellerUnIds.set(credentials.su, check.sellerUnId);
  return check.sellerUnId;
}

export async function checkAccess(companyId: number): Promise<RsCheckDto> {
  const company = await getCompanyOr404(companyId);
  const report = async (run: () => Promise<string>) => {
    try {
      return { ok: true, message: await run() };
    } catch (error) {
      // The SMS code request is passed on: the client asks for the code and checks again.
      if (error instanceof HttpError && error.status !== 428) return { ok: false, message: error.message };
      throw error;
    }
  };
  const waybill =
    company.rsServiceUser || company.rsServicePasswordEnc
      ? await report(async () => {
          const credentials = serviceCredentials(company);
          sellerUnIds.delete(credentials.su);
          await sellerUnId(credentials);
          return 'ზედნადების სერვისი მუშაობს';
        })
      : null;
  const taxDocument =
    company.rsUser || company.rsPasswordEnc
      ? await report(async () => {
          await checkLogin(company);
          return 'RS-ზე შესვლა მუშაობს';
        })
      : null;
  return { waybill, taxDocument };
}

// ---------- Numbers and dates ----------

const round = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** A Georgian tax ID is 9 (company) or 11 (person) digits. */
const georgianTin = (tin: string) => /^(\d{9}|\d{11})$/.test(tin.trim());

const pad = (n: number) => String(n).padStart(2, '0');

/** Local date-time for the waybill service: "2026-12-09T14:05:00". */
function waybillDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Local date-time for eAPI: "09-12-2026 14:05:00". */
function eapiDateTime(date: Date): string {
  return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** An RS date in either format → "2026-12-09T14:05:00", or null when empty / RS's "no date". */
export function normalizeRsDate(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  const eapiForm = /^(\d{2})-(\d{2})-(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  const result = eapiForm
    ? `${eapiForm[3]}-${eapiForm[2]}-${eapiForm[1]}T${eapiForm[4] ?? '00'}:${eapiForm[5] ?? '00'}:${eapiForm[6] ?? '00'}`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(text)
      ? text.slice(0, 19)
      : /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? `${text}T00:00:00`
        : null;
  return result && !result.startsWith('0001-') ? result : null;
}

/** "2026-12-09T14:05" or "2026-12-09T14:05:00" (local) → Date. */
function parseLocalDateTime(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) throw new HttpError(400, 'არასწორი თარიღი და დრო', 'beginDate');
  const [, y, mo, d, h, mi, s] = match;
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
}

const num = (value: unknown) => {
  const n = Number(typeof value === 'string' ? value.replace(',', '.') : value);
  return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim());

// ---------- Draft ----------

async function loadInvoice(companyId: number, invoiceId: number) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId, deletedAt: null },
    include: { items: { orderBy: { position: 'asc' }, include: { product: { select: { rsUnitId: true } } } } },
  });
  if (!invoice) throw notFound('ინვოისი');
  if (invoice.status === 'DRAFT') throw new HttpError(400, 'RS-ის დოკუმენტი მხოლოდ დადასტურებული (არა მონახაზი) ინვოისიდან იქმნება.');
  return invoice;
}

type LoadedInvoice = Awaited<ReturnType<typeof loadInvoice>>;

/** Quantity (thousandths) per invoice line already on non-void documents of this kind. */
async function usedQuantities(companyId: number, invoice: LoadedInvoice, kind: RsKind): Promise<Map<number, number>> {
  const rows = await prisma.rsDocumentItem.findMany({
    where: { invoiceItemId: { in: invoice.items.map((item) => item.id) }, document: { companyId, kind } },
    select: { invoiceItemId: true, quantity: true, document: { select: { status: true } } },
  });
  const used = new Map<number, number>();
  for (const row of rows) {
    if (row.invoiceItemId === null || rsDocumentVoid(row.document.status)) continue;
    used.set(row.invoiceItemId, (used.get(row.invoiceItemId) ?? 0) + row.quantity);
  }
  return used;
}

/**
 * Lari per unit with VAT and every discount applied: the line's share of the payable total,
 * divided by the quantity, converted at `rate` (lari per unit × 10000). At most 4 decimals.
 */
export function unitPriceGel(
  item: { lineTotal: number; quantity: number },
  invoice: { subtotal: number; total: number },
  rate: number,
): number {
  if (item.quantity <= 0) return 0;
  const share = invoice.subtotal > 0 ? invoice.total / invoice.subtotal : 1;
  return round(((item.lineTotal * share) / 100 / (item.quantity / 1000)) * (rate / 10000), 4);
}

async function invoiceRate(invoice: LoadedInvoice): Promise<{ rate: number | null; rateDate: string | null }> {
  if (invoice.currency === 'GEL') return { rate: 10000, rateDate: null };
  try {
    const found = await nbgRate(invoice.currency, invoice.date.toISOString().slice(0, 10));
    return { rate: found.rate, rateDate: found.date };
  } catch {
    // The user types the rate by hand.
    return { rate: null, rateDate: null };
  }
}

export async function buildDraft(companyId: number, invoiceId: number, kind: RsKind): Promise<RsDraftDto> {
  const company = await getCompanyOr404(companyId);
  const invoice = await loadInvoice(companyId, invoiceId);
  const used = await usedQuantities(companyId, invoice, kind);
  const { rate, rateDate } = await invoiceRate(invoice);

  const saved = invoice.customerId
    ? await prisma.customerAddress.findMany({ where: { customerId: invoice.customerId }, orderBy: { lastUsedAt: 'desc' } })
    : [];
  const addresses = [...new Set([...saved.map((row) => row.address), invoice.customerAddress.trim()].filter((a) => a !== ''))];
  const drivers = await prisma.rsDriver.findMany({ where: { companyId }, orderBy: { lastUsedAt: 'desc' } });
  const cars = await prisma.rsCar.findMany({ where: { companyId }, orderBy: { lastUsedAt: 'desc' } });

  return {
    kind,
    invoice: { id: invoice.id, number: invoice.number, date: invoice.date.toISOString().slice(0, 10), currency: invoice.currency },
    buyerTin: invoice.customerTaxId.trim(),
    buyerName: invoice.customerName,
    foreignBuyer: invoice.customerTaxId.trim() !== '' && !georgianTin(invoice.customerTaxId),
    startAddress: company.rsStartAddress,
    addresses,
    drivers: drivers.map((d) => ({ id: d.id, tin: d.tin, name: d.name, foreign: d.foreign, carNumber: d.carNumber })),
    cars: cars.map((car) => car.number),
    rate,
    rateDate,
    lines: invoice.items.map((item) => ({
      invoiceItemId: item.id,
      name: item.name,
      unit: item.unit,
      rsUnitId: item.product?.rsUnitId ?? guessRsUnit(item.unit),
      quantity: item.quantity,
      remaining: Math.max(0, item.quantity - (used.get(item.id) ?? 0)),
      unitPriceGel: rate === null ? 0 : unitPriceGel(item, invoice, rate),
    })),
  };
}

// ---------- Creating ----------

interface PreparedLine {
  invoiceItemId: number;
  name: string;
  unitId: number;
  unitText: string;
  /** Thousandths */
  quantity: number;
  price: number;
  /** Lari, 2 decimals */
  amount: number;
  /** RS VAT type: 0 with VAT, 2 without (the invoice has no VAT). */
  vatType: number;
}

/** Checks the input against the invoice and what is left of it; returns the goods lines. */
async function prepare(companyId: number, invoice: LoadedInvoice, input: RsCreateInput): Promise<PreparedLine[]> {
  if (input.lines.length === 0) throw new HttpError(400, 'აირჩიე ერთი პოზიცია მაინც', 'lines');
  if (!(input.rate > 0)) throw new HttpError(400, 'მიუთითე ეროვნული ბანკის კურსი', 'rate');
  const rate = invoice.currency === 'GEL' ? 10000 : input.rate;
  const used = await usedQuantities(companyId, invoice, input.kind);
  const seen = new Set<number>();
  return input.lines.map((line) => {
    const item = invoice.items.find((candidate) => candidate.id === line.invoiceItemId);
    if (!item || seen.has(line.invoiceItemId)) throw new HttpError(400, 'პოზიცია ინვოისში ვერ მოიძებნა', 'lines');
    seen.add(line.invoiceItemId);
    const remaining = item.quantity - (used.get(item.id) ?? 0);
    if (!(line.quantity > 0)) throw new HttpError(400, `${item.name}: რაოდენობა უნდა იყოს 0-ზე მეტი`, 'lines');
    if (line.quantity > remaining) {
      throw new HttpError(400, `${item.name}: დარჩენილია მხოლოდ ${remaining / 1000} (დანარჩენი სხვა დოკუმენტზეა)`, 'lines');
    }
    const unit = RS_UNITS.find((candidate) => candidate.id === line.rsUnitId);
    if (!unit) throw new HttpError(400, `${item.name}: აირჩიე ერთეული`, 'lines');
    // The waybill service lacks some units: they go as "other" with the name written out.
    const waybillOther = input.kind === 'WAYBILL' && !unit.waybill;
    const unitId = waybillOther ? RS_UNIT_OTHER : unit.id;
    const unitText = unitId === RS_UNIT_OTHER ? (waybillOther ? unit.label : item.unit.trim() || unit.label) : '';
    const price = unitPriceGel(item, invoice, rate);
    return {
      invoiceItemId: item.id,
      name: item.name,
      unitId,
      unitText,
      quantity: line.quantity,
      price,
      amount: round((line.quantity / 1000) * price, 2),
      vatType: invoice.vatMode === 'NONE' ? 2 : 0,
    };
  });
}

function validateTransport(input: RsCreateInput): void {
  if (!input.startAddress.trim()) throw new HttpError(400, 'მიუთითე ტრანსპორტირების დაწყების ადგილი', 'startAddress');
  if (input.type !== 2) return;
  if (!input.endAddress.trim()) throw new HttpError(400, 'მიუთითე მიწოდების ადგილი', 'endAddress');
  if (input.transportMode === 'CAR') {
    if (!input.driverTin.trim()) throw new HttpError(400, 'მიუთითე მძღოლის პირადი ნომერი', 'driverTin');
    if (input.driverForeign && !input.driverName.trim()) throw new HttpError(400, 'მიუთითე უცხოელი მძღოლის სახელი', 'driverName');
    if (!input.carNumber.trim()) throw new HttpError(400, 'მიუთითე მანქანის ნომერი', 'carNumber');
  } else if (!input.transportText.trim()) {
    throw new HttpError(400, 'აღწერე ტრანსპორტირების საშუალება', 'transportText');
  }
}

const sumTetri = (lines: PreparedLine[]) => lines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0);

/** Remembers the delivery address, the driver and the car for next time. */
async function rememberUsed(companyId: number, invoice: LoadedInvoice, input: RsCreateInput): Promise<void> {
  const now = new Date();
  const address = input.endAddress.trim();
  if (invoice.customerId && address) {
    await prisma.customerAddress.upsert({
      where: { customerId_address: { customerId: invoice.customerId, address } },
      create: { customerId: invoice.customerId, address, lastUsedAt: now },
      update: { lastUsedAt: now },
    });
  }
  if (input.type !== 2 || input.transportMode !== 'CAR') return;
  const tin = input.driverTin.trim();
  const carNumber = input.carNumber.trim().toUpperCase();
  if (tin) {
    const data = { name: input.driverName.trim(), foreign: input.driverForeign, carNumber, lastUsedAt: now };
    await prisma.rsDriver.upsert({
      where: { companyId_tin: { companyId, tin } },
      create: { companyId, tin, ...data },
      // RS fills in the name of a Georgian driver: keep the one we know when none was typed.
      update: data.name ? data : { foreign: data.foreign, carNumber, lastUsedAt: now },
    });
  }
  if (carNumber) {
    await prisma.rsCar.upsert({
      where: { companyId_number: { companyId, number: carNumber } },
      create: { companyId, number: carNumber, lastUsedAt: now },
      update: { lastUsedAt: now },
    });
  }
}

async function storeDocument(
  companyId: number,
  invoice: LoadedInvoice,
  input: RsCreateInput,
  lines: PreparedLine[],
  remote: RsRemoteDocumentDto,
): Promise<void> {
  await prisma.rsDocument.create({
    data: {
      companyId,
      invoiceId: invoice.id,
      kind: input.kind,
      rsId: remote.rsId,
      number: remote.number,
      status: remote.status,
      type: input.type,
      buyerTin: remote.buyerTin || invoice.customerTaxId.trim(),
      buyerName: remote.buyerName || invoice.customerName,
      amount: remote.amount || sumTetri(lines),
      rate: invoice.currency === 'GEL' ? 10000 : input.rate,
      beginDate: remote.beginDate ? new Date(remote.beginDate) : null,
      items: { create: lines.map((line) => ({ invoiceItemId: line.invoiceItemId, quantity: line.quantity })) },
    },
  });
}

/**
 * Creates the RS document. A waybill is saved (status 0) and returned for review before activation;
 * a tax document is reviewed in Billio beforehand and is activated at once (RS cannot activate a saved one).
 */
export async function createDocument(companyId: number, invoiceId: number, input: RsCreateInput): Promise<RsRemoteDocumentDto> {
  const company = await getCompanyOr404(companyId);
  const invoice = await loadInvoice(companyId, invoiceId);
  const lines = await prepare(companyId, invoice, input);
  validateTransport(input);
  const buyerTin = invoice.customerTaxId.trim();
  if (!buyerTin) throw new HttpError(400, 'ინვოისის მყიდველს საიდენტიფიკაციო კოდი არ აქვს.');

  let remote: RsRemoteDocumentDto;
  if (input.kind === 'WAYBILL') {
    const credentials = serviceCredentials(company);
    const xml = waybillXml(input, lines, buyerTin, invoice.customerName, await sellerUnId(credentials));
    const saved = await saveWaybill(credentials, xml);
    remote = waybillDto(await getWaybill(credentials, saved.id));
  } else {
    remote = await activateTaxDocument(company, input, lines, buyerTin);
  }
  await storeDocument(companyId, invoice, input, lines, remote);
  await rememberUsed(companyId, invoice, input);
  return withInvoice(remote, { id: invoice.id, number: invoice.number });
}

function waybillXml(input: RsCreateInput, lines: PreparedLine[], buyerTin: string, buyerName: string, unId: number): string {
  const foreignBuyer = !georgianTin(buyerTin);
  const car = input.type === 2 && input.transportMode === 'CAR';
  const goods = lines
    .map(
      (line) =>
        `<GOODS>${elements({
          ID: 0,
          W_NAME: line.name,
          UNIT_ID: line.unitId,
          UNIT_TXT: line.unitText,
          QUANTITY: line.quantity / 1000,
          PRICE: line.price,
          STATUS: 1,
          AMOUNT: line.amount,
          BAR_CODE: String(line.invoiceItemId),
          A_ID: 0,
          VAT_TYPE: line.vatType,
        })}</GOODS>`,
    )
    .join('');
  return (
    `<SUB_WAYBILLS></SUB_WAYBILLS><GOODS_LIST>${goods}</GOODS_LIST>` +
    elements({
      ID: 0,
      TYPE: input.type,
      BUYER_TIN: buyerTin,
      CHEK_BUYER_TIN: foreignBuyer ? 0 : 1,
      // RS fills in the name of a Georgian buyer itself.
      BUYER_NAME: foreignBuyer ? buyerName : '',
      START_ADDRESS: input.startAddress.trim(),
      END_ADDRESS: input.type === 2 ? input.endAddress.trim() : '',
      DRIVER_TIN: car ? input.driverTin.trim() : '',
      CHEK_DRIVER_TIN: car && input.driverForeign ? 0 : 1,
      DRIVER_NAME: car && input.driverForeign ? input.driverName.trim() : '',
      TRANSPORT_COAST: input.type === 2 ? round(input.transportCost / 100, 2) : 0,
      RECEPTION_INFO: '',
      RECEIVER_INFO: '',
      DELIVERY_DATE: '',
      STATUS: 0,
      SELER_UN_ID: unId,
      PAR_ID: '',
      FULL_AMOUNT: round(lines.reduce((sum, line) => sum + line.amount, 0), 2),
      CAR_NUMBER: car ? input.carNumber.trim().toUpperCase() : '',
      WAYBILL_NUMBER: '',
      S_USER_ID: '',
      BEGIN_DATE: '',
      TRAN_COST_PAYER: input.type === 2 ? input.transportCostPayer : '',
      // 1 car, 4 other (described in TRANS_TXT)
      TRANS_ID: input.type === 2 ? (car ? 1 : 4) : '',
      TRANS_TXT: input.type === 2 && !car ? input.transportText.trim() : '',
      COMMENT: input.comment.trim(),
    })
  );
}

async function activateTaxDocument(company: Company, input: RsCreateInput, lines: PreparedLine[], buyerTin: string): Promise<RsRemoteDocumentDto> {
  const now = eapiDateTime(new Date());
  const car = input.type === 2 && input.transportMode === 'CAR';
  const transport =
    input.type === 2
      ? car
        ? {
            // TRANS_TYPE 1 (car) needs a model; Billio does not ask for one, the number stands in.
            TRANS_TYPE: 1,
            TRANS_DRIVER_TIN: input.driverTin.trim(),
            TRANS_DRIVER_FOREIGN: input.driverForeign,
            TRANS_DRIVER_NAME: input.driverForeign ? input.driverName.trim() : '',
            TRANS_CAR_MODEL: input.carNumber.trim().toUpperCase(),
            TRANS_CAR_NO: input.carNumber.trim().toUpperCase(),
          }
        : // 3 = "other", described in TRANS_TYPE_TXT (verified on the RS test env; 4 is railway and needs a car number)
          { TRANS_TYPE: 3, TRANS_TYPE_TXT: input.transportText.trim() }
      : {};
  const document = {
    ID: 0,
    INV_CATEGORY: 1,
    INV_TYPE: input.type,
    SELLER_ACTION: 1,
    BUYER_ACTION: 0,
    OPERATION_DATE: now,
    TRANS_START_DATE: now,
    TIN_SELLER: company.taxId.trim(),
    TIN_BUYER: buyerTin,
    FOREIGN_BUYER: !georgianTin(buyerTin),
    TRANS_START_ADDRESS: input.startAddress.trim(),
    TRANS_END_ADDRESS: input.type === 2 ? input.endAddress.trim() : '',
    ...transport,
    ...(input.type === 2 ? { TRANS_COST: round(input.transportCost / 100, 2), TRANS_COST_PAYER: input.transportCostPayer } : {}),
    INV_COMMENT: input.comment.trim(),
    INVOICE_GOODS: lines.map((line) => ({
      ID: 0,
      INVOICE_ID: 0,
      GOODS_NAME: line.name,
      BARCODE: String(line.invoiceItemId),
      UNIT_ID: line.unitId,
      UNIT_TXT: line.unitText,
      QUANTITY: line.quantity / 1000,
      UNIT_PRICE: line.price,
      AMOUNT: line.amount,
      VAT_TYPE: line.vatType,
    })),
  };
  const data = await eapi<Record<string, unknown> | null>(company, '/Invoice/ActivateInvoice', {
    INVOICE: document,
    TransactionId: randomUUID(),
  });
  const id = num(data?.INVOICE_ID ?? data?.ID ?? (data?.INVOICE as Record<string, unknown> | undefined)?.ID);
  if (!(id > 0)) throw new HttpError(502, 'RS-მა საგადასახადო დოკუმენტის ნომერი არ დააბრუნა. შეამოწმე RS-ის გვერდზე.');
  return getTaxDocument(company, id);
}

// ---------- Reading ----------

function goodsFromWaybill(item: XmlNode): RsGoodsDto {
  return {
    name: childText(item, 'W_NAME'),
    unitId: num(childText(item, 'UNIT_ID')),
    unitText: childText(item, 'UNIT_TXT') || rsUnitLabel(num(childText(item, 'UNIT_ID'))),
    quantity: Math.round(num(childText(item, 'QUANTITY')) * 1000),
    price: num(childText(item, 'PRICE')),
    amount: Math.round(num(childText(item, 'AMOUNT')) * 100),
    barcode: childText(item, 'BAR_CODE'),
  };
}

export function waybillDto(node: XmlNode): RsRemoteDocumentDto {
  const status = num(childText(node, 'STATUS'));
  return {
    kind: 'WAYBILL',
    rsId: num(childText(node, 'ID')),
    number: childText(node, 'WAYBILL_NUMBER'),
    status,
    statusText: rsStatusLabel('WAYBILL', status),
    type: num(childText(node, 'TYPE')),
    sellerTin: childText(node, 'SELLER_TIN'),
    sellerName: childText(node, 'SELLER_NAME'),
    buyerTin: childText(node, 'BUYER_TIN'),
    buyerName: childText(node, 'BUYER_NAME'),
    startAddress: childText(node, 'START_ADDRESS'),
    endAddress: childText(node, 'END_ADDRESS'),
    driverTin: childText(node, 'DRIVER_TIN'),
    driverName: childText(node, 'DRIVER_NAME'),
    carNumber: childText(node, 'CAR_NUMBER'),
    transportText: childText(node, 'TRANS_TXT'),
    transportCost: Math.round(num(childText(node, 'TRANSPORT_COAST')) * 100),
    amount: Math.round(num(childText(node, 'FULL_AMOUNT')) * 100),
    comment: childText(node, 'COMMENT') || childText(node, 'WAYBILL_COMMENT'),
    createDate: normalizeRsDate(childText(node, 'CREATE_DATE')),
    // RS fills ACTIVATE_DATE with the create time even on a saved (not yet active) waybill.
    activateDate: status === 0 ? null : normalizeRsDate(childText(node, 'ACTIVATE_DATE')),
    beginDate: normalizeRsDate(childText(node, 'BEGIN_DATE')),
    closeDate: normalizeRsDate(childText(node, 'CLOSE_DATE')),
    confirmed: childText(node, 'IS_CONFIRMED') === '1',
    goods: childrenNamed(find(node, 'GOODS_LIST'), 'GOODS').map(goodsFromWaybill),
    invoice: null,
  };
}

/** The first of several possible field names that is present. */
function pick(record: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) if (record[name] !== undefined && record[name] !== null) return record[name];
  return undefined;
}

const taxNumber = (record: Record<string, unknown>) =>
  [str(pick(record, 'INV_SERIE')), str(pick(record, 'INV_NUMBER'))].filter((part) => part !== '' && part !== '0').join(' ');

/** ListInvoices gives the partner as one text, "name(tin)". */
function nameAndTin(value: unknown): { name: string; tin: string } {
  const text = str(value);
  const match = /^(.*)\(([^()]*)\)$/.exec(text);
  return match ? { name: match[1]!.trim(), tin: match[2]!.trim() } : { name: text, tin: '' };
}

/** ListInvoices has no INV_TYPE, only its name ("ტრანსპორტირებით" / "ტრანსპორტირების გარეშე"). */
function taxType(record: Record<string, unknown>): number {
  const type = num(pick(record, 'INV_TYPE'));
  if (type) return type;
  const name = str(pick(record, 'INV_TYPE_NAME'));
  return name.includes('გარეშე') ? 3 : name.includes('ტრანსპორტირებით') ? 2 : 0;
}

export function taxDocumentDto(record: Record<string, unknown>): RsRemoteDocumentDto {
  const status = num(pick(record, 'SELLER_ACTION'));
  const goods = (Array.isArray(record.INVOICE_GOODS) ? record.INVOICE_GOODS : []) as Record<string, unknown>[];
  const seller = nameAndTin(pick(record, 'SELLER'));
  const buyer = nameAndTin(pick(record, 'BUYER'));
  return {
    kind: 'TAX_DOCUMENT',
    rsId: num(pick(record, 'ID')),
    number: taxNumber(record),
    status,
    statusText: str(pick(record, 'SELLER_ACTION_TXT')) || rsStatusLabel('TAX_DOCUMENT', status),
    type: taxType(record),
    sellerTin: str(pick(record, 'TIN_SELLER')) || seller.tin,
    sellerName: str(pick(record, 'NAME_SELLER', 'SELLER_NAME')) || seller.name,
    buyerTin: str(pick(record, 'TIN_BUYER')) || buyer.tin,
    buyerName: str(pick(record, 'NAME_BUYER', 'BUYER_NAME')) || buyer.name,
    startAddress: str(pick(record, 'TRANS_START_ADDRESS')),
    endAddress: str(pick(record, 'TRANS_END_ADDRESS')),
    driverTin: str(pick(record, 'TRANS_DRIVER_TIN')),
    driverName: str(pick(record, 'TRANS_DRIVER_NAME', 'TRANS_DRIVER')),
    carNumber: str(pick(record, 'TRANS_CAR_NO')),
    transportText: str(pick(record, 'TRANS_TYPE_TXT', 'TRANS_NAME')),
    transportCost: Math.round(num(pick(record, 'TRANS_COST')) * 100),
    amount: Math.round(num(pick(record, 'AMOUNT_FULL', 'AMOUNT')) * 100),
    comment: str(pick(record, 'INV_COMMENT')),
    createDate: normalizeRsDate(pick(record, 'CREATE_DATE')),
    activateDate: normalizeRsDate(pick(record, 'ACTIVATE_DATE', 'OPERATION_DATE')),
    beginDate: normalizeRsDate(pick(record, 'TRANS_START_DATE')),
    closeDate: null,
    confirmed: num(pick(record, 'BUYER_ACTION')) === 1,
    goods: goods.map((item) => ({
      name: str(item.GOODS_NAME),
      unitId: num(item.UNIT_ID),
      unitText: str(item.UNIT_TXT) || rsUnitLabel(num(item.UNIT_ID)),
      quantity: Math.round(num(item.QUANTITY) * 1000),
      price: num(item.UNIT_PRICE),
      amount: Math.round(num(item.AMOUNT) * 100),
      barcode: str(item.BARCODE),
    })),
    invoice: null,
  };
}

async function getTaxDocument(company: Company, id: number): Promise<RsRemoteDocumentDto> {
  const data = await eapi<{ INVOICE?: Record<string, unknown> } | null>(company, '/Invoice/GetInvoice', {
    InvoiceID: id,
    InvoiceNumber: 0,
    parentInvoiceID: 0,
  });
  if (!data?.INVOICE) throw new HttpError(404, 'საგადასახადო დოკუმენტი RS-ზე ვერ მოიძებნა');
  return taxDocumentDto(data.INVOICE);
}

const withInvoice = (remote: RsRemoteDocumentDto, invoice: { id: number; number: string } | null) => ({ ...remote, invoice });

/** Keeps Billio's record in step with what RS reports. */
async function sync(record: RsDocument, remote: RsRemoteDocumentDto): Promise<void> {
  const beginDate = remote.beginDate ? new Date(remote.beginDate) : record.beginDate;
  if (record.status === remote.status && record.number === remote.number && (beginDate?.getTime() ?? null) === (record.beginDate?.getTime() ?? null)) {
    return;
  }
  await prisma.rsDocument.update({ where: { id: record.id }, data: { status: remote.status, number: remote.number, beginDate } });
}

async function findRecord(companyId: number, kind: RsKind, rsId: number) {
  return prisma.rsDocument.findUnique({
    where: { companyId_kind_rsId: { companyId, kind, rsId } },
    include: { invoice: { select: { id: true, number: true } } },
  });
}

async function fetchRemote(company: Company, kind: RsKind, rsId: number): Promise<RsRemoteDocumentDto> {
  return kind === 'WAYBILL' ? waybillDto(await getWaybill(serviceCredentials(company), rsId)) : getTaxDocument(company, rsId);
}

/** A document as RS has it now (ours or one we received); Billio's record is brought up to date. */
export async function getRemoteDocument(companyId: number, kind: RsKind, rsId: number): Promise<RsRemoteDocumentDto> {
  const company = await getCompanyOr404(companyId);
  const remote = await fetchRemote(company, kind, rsId);
  const record = await findRecord(companyId, kind, rsId);
  if (record) await sync(record, remote);
  return withInvoice(remote, record?.invoice ?? null);
}

// ---------- Actions ----------

async function ownRecord(companyId: number, kind: RsKind, rsId: number) {
  const record = await findRecord(companyId, kind, rsId);
  if (!record) throw notFound('RS-ის დოკუმენტი');
  return record;
}

async function refreshed(company: Company, record: NonNullable<Awaited<ReturnType<typeof findRecord>>>): Promise<RsRemoteDocumentDto> {
  const remote = await fetchRemote(company, record.kind as RsKind, record.rsId);
  await sync(record, remote);
  return withInvoice(remote, record.invoice);
}

/** Activates a saved waybill now, or from `beginDate` (local "YYYY-MM-DDTHH:MM"). */
export async function activateDocument(companyId: number, kind: RsKind, rsId: number, beginDate?: string): Promise<RsRemoteDocumentDto> {
  if (kind !== 'WAYBILL') throw new HttpError(400, 'საგადასახადო დოკუმენტი შექმნისთანავე აქტიურდება.');
  const company = await getCompanyOr404(companyId);
  const record = await ownRecord(companyId, kind, rsId);
  const begin = beginDate ? waybillDateTime(parseLocalDateTime(beginDate)) : undefined;
  const number = await sendWaybill(serviceCredentials(company), rsId, begin);
  await prisma.rsDocument.update({
    where: { id: record.id },
    data: { number, status: 1, ...(begin ? { beginDate: new Date(begin) } : {}) },
  });
  return refreshed(company, { ...record, number, status: 1 });
}

/** Finishes (closes) an active waybill. */
export async function closeDocument(companyId: number, kind: RsKind, rsId: number): Promise<RsRemoteDocumentDto> {
  if (kind !== 'WAYBILL') throw new HttpError(400, 'საგადასახადო დოკუმენტი არ სრულდება.');
  const company = await getCompanyOr404(companyId);
  const record = await ownRecord(companyId, kind, rsId);
  await closeWaybill(serviceCredentials(company), rsId);
  await prisma.rsDocument.update({ where: { id: record.id }, data: { status: 2 } });
  return refreshed(company, { ...record, status: 2 });
}

/** Cancels a document: a saved waybill is deleted, an active one cancelled; a tax document is deleted. */
export async function cancelDocument(companyId: number, kind: RsKind, rsId: number): Promise<RsRemoteDocumentDto> {
  const company = await getCompanyOr404(companyId);
  const record = await ownRecord(companyId, kind, rsId);
  let status: number;
  if (kind === 'WAYBILL') {
    const credentials = serviceCredentials(company);
    const current = waybillDto(await getWaybill(credentials, rsId));
    if (current.status === 0) {
      await deleteWaybill(credentials, rsId);
      status = -1;
    } else {
      await cancelWaybill(credentials, rsId);
      status = -2;
    }
  } else {
    await eapi(company, '/Invoice/DeleteInvoice', { INVOICE: { ID: rsId } });
    status = -1;
  }
  await prisma.rsDocument.update({ where: { id: record.id }, data: { status } });
  try {
    return await refreshed(company, { ...record, status });
  } catch (error) {
    // A deleted document may no longer be readable on RS: report what Billio knows.
    if (error instanceof HttpError && error.status === 404) return withInvoice(recordAsRemote({ ...record, status }), record.invoice);
    throw error;
  }
}

function recordAsRemote(record: RsDocument): RsRemoteDocumentDto {
  return {
    kind: record.kind as RsKind,
    rsId: record.rsId,
    number: record.number,
    status: record.status,
    statusText: rsStatusLabel(record.kind as RsKind, record.status),
    type: record.type,
    sellerTin: '',
    sellerName: '',
    buyerTin: record.buyerTin,
    buyerName: record.buyerName,
    startAddress: '',
    endAddress: '',
    driverTin: '',
    driverName: '',
    carNumber: '',
    transportText: '',
    transportCost: 0,
    amount: record.amount,
    comment: '',
    createDate: null,
    activateDate: null,
    beginDate: null,
    closeDate: null,
    confirmed: false,
    goods: [],
    invoice: null,
  };
}

/** Confirms a waybill we received (buyer side). */
export async function confirmDocument(companyId: number, kind: RsKind, rsId: number): Promise<RsRemoteDocumentDto> {
  if (kind !== 'WAYBILL') throw new HttpError(400, 'მიღებული საგადასახადო დოკუმენტის დადასტურება RS-ის გვერდზე ხდება.');
  const company = await getCompanyOr404(companyId);
  const credentials = serviceCredentials(company);
  await confirmWaybill(credentials, rsId);
  return { ...waybillDto(await getWaybill(credentials, rsId)), confirmed: true };
}

// ---------- Lists ----------

function toDocumentDto(record: RsDocument): RsDocumentDto {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    kind: record.kind as RsKind,
    rsId: record.rsId,
    number: record.number,
    status: record.status,
    statusText: rsStatusLabel(record.kind as RsKind, record.status),
    type: record.type,
    amount: record.amount,
    beginDate: record.beginDate ? waybillDateTime(record.beginDate) : null,
    createdAt: record.createdAt.toISOString(),
  };
}

/** Billio's records of the RS documents made from an invoice, newest first. */
export async function listInvoiceDocuments(companyId: number, invoiceId: number): Promise<RsDocumentDto[]> {
  const invoice = await prisma.invoice.findFirst({ where: { id: invoiceId, companyId }, select: { id: true } });
  if (!invoice) throw notFound('ინვოისი');
  const records = await prisma.rsDocument.findMany({ where: { companyId, invoiceId }, orderBy: { createdAt: 'desc' } });
  return records.map(toDocumentDto);
}

/** "YYYY-MM-DD" → local Date at the start of that day. */
function day(value: string, field: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new HttpError(400, 'არასწორი თარიღი', field);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export async function listRemote(companyId: number, kind: RsKind, side: RsSide, from: string, to: string): Promise<RsListItemDto[]> {
  const start = day(from, 'from');
  const end = day(to, 'to');
  if (end < start) throw new HttpError(400, 'პერიოდის დასასრული დასაწყისზე ადრეა', 'to');
  if ((end.getTime() - start.getTime()) / 86_400_000 > RS_LIST_MAX_DAYS) throw new HttpError(400, `პერიოდი ${RS_LIST_MAX_DAYS} დღეზე გრძელი არ უნდა იყოს`, 'to');
  const company = await getCompanyOr404(companyId);

  let items: RsListItemDto[];
  if (kind === 'WAYBILL') {
    const endOfDay = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59);
    const rows = await listWaybills(serviceCredentials(company), side, waybillDateTime(start), waybillDateTime(endOfDay));
    items = rows.map((row) => {
      const status = num(childText(row, 'STATUS'));
      return {
        kind,
        rsId: num(childText(row, 'ID')),
        number: childText(row, 'WAYBILL_NUMBER'),
        status,
        statusText: rsStatusLabel(kind, status),
        type: num(childText(row, 'TYPE')),
        partnerTin: childText(row, side === 'issued' ? 'BUYER_TIN' : 'SELLER_TIN'),
        partnerName: childText(row, side === 'issued' ? 'BUYER_NAME' : 'SELLER_NAME'),
        amount: Math.round(num(childText(row, 'FULL_AMOUNT')) * 100),
        createDate: normalizeRsDate(childText(row, 'CREATE_DATE')),
        activateDate: status === 0 ? null : normalizeRsDate(childText(row, 'ACTIVATE_DATE')),
        endAddress: childText(row, 'END_ADDRESS'),
        carNumber: childText(row, 'CAR_NUMBER'),
        confirmed: childText(row, 'IS_CONFIRMED') === '1',
        invoice: null,
      };
    });
  } else {
    const date = (d: Date) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
    const data = await eapi<{ Data?: { Fields?: string[]; Rows?: unknown[][] } } | null>(
      company,
      '/Invoice/ListInvoices',
      { CREATE_DATE: `${date(start)}:${date(end)}`, MAXIMUM_ROWS: 1000, TYPE: side === 'issued' ? 1 : 2 },
      90_000,
    );
    const fields = data?.Data?.Fields ?? [];
    items = (data?.Data?.Rows ?? []).map((row) => {
      const record = Object.fromEntries(fields.map((field, index) => [field, row[index]]));
      const remote = taxDocumentDto(record);
      return {
        kind,
        rsId: remote.rsId,
        number: remote.number,
        status: remote.status,
        statusText: remote.statusText,
        type: remote.type,
        partnerTin: side === 'issued' ? remote.buyerTin : remote.sellerTin,
        partnerName: side === 'issued' ? remote.buyerName : remote.sellerName,
        amount: remote.amount,
        createDate: remote.createDate,
        activateDate: remote.activateDate,
        endAddress: remote.endAddress,
        carNumber: remote.carNumber,
        confirmed: remote.confirmed,
        invoice: null,
      };
    });
  }

  if (side === 'received' || items.length === 0) return items;
  // Link issued rows to the invoices they were made from, and update the stored statuses.
  const records = await prisma.rsDocument.findMany({
    where: { companyId, kind, rsId: { in: items.map((item) => item.rsId) } },
    include: { invoice: { select: { id: true, number: true } } },
  });
  const byRsId = new Map(records.map((record) => [record.rsId, record]));
  for (const item of items) {
    const record = byRsId.get(item.rsId);
    if (!record) continue;
    item.invoice = record.invoice;
    if (record.status !== item.status || (item.number && record.number !== item.number)) {
      await prisma.rsDocument.update({ where: { id: record.id }, data: { status: item.status, number: item.number || record.number } });
    }
  }
  return items;
}
