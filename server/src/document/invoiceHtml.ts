// The invoice as an A4 HTML document. The same HTML is printed by the browser and turned into a PDF,
// so both always look the same.
import {
  amountInWordsEn,
  amountInWordsKa,
  CURRENCY_SYMBOL,
  formatIban,
  formatMinor,
  formatMoney,
  formatPercent,
  formatQuantity,
  isoToDisplay,
  type Currency,
  type InvoiceDto,
  type InvoiceTemplate,
  type Language,
} from '@billio/shared';

export interface DocumentCompany {
  name: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  invoiceTemplate: InvoiceTemplate;
  accentColor: string;
  autoInsertSignature: boolean;
}

/** The content of an invoice or a quote, as far as the document needs it. */
export type DocumentData = Omit<InvoiceDto, 'id' | 'companyId' | 'status' | 'paid' | 'displayStatus' | 'quote' | 'act' | 'sentAt' | 'createdAt' | 'updatedAt'>;

export interface DocumentInput {
  invoice: DocumentData;
  /** Invoice (default) or commercial offer: changes the title and shows "valid until". */
  kind?: 'invoice' | 'quote';
  validUntil?: string | null;
  company: DocumentCompany;
  /** Images as data URLs, or null when the company has none. */
  images: { logo: string | null; signature: string | null; stamp: string | null };
  /** QR code as inline SVG, or null when it is off or there is no IBAN. */
  qrSvg: string | null;
  /** The QR opens the bank's payment link (a caption says to scan it with a bank app). */
  qrIsPaymentLink?: boolean;
  fontCss: string;
  /** "screen" adds a grey background around the page for viewing in a browser tab. */
  mode: 'pdf' | 'screen';
}

// ---------- Labels ----------

const LABELS = {
  invoice: ['ინვოისი', 'Invoice'],
  quote: ['კომერციული წინადადება', 'Commercial offer'],
  act: ['მიღება-ჩაბარების აქტი', 'Acceptance act'],
  validUntil: ['ძალაშია', 'Valid until'],
  contractor: ['შემსრულებელი', 'Contractor'],
  client: ['დამკვეთი', 'Customer'],
  basis: ['საფუძველი', 'Basis'],
  actTotal: ['ჯამური ღირებულება', 'Total value'],
  date: ['თარიღი', 'Date'],
  dueDate: ['გადახდის ვადა', 'Due date'],
  currency: ['ვალუტა', 'Currency'],
  seller: ['გამყიდველი', 'Seller'],
  buyer: ['მყიდველი', 'Buyer'],
  taxId: ['ს/კ', 'Tax ID'],
  address: ['მისამართი', 'Address'],
  phone: ['ტელეფონი', 'Phone'],
  email: ['ელფოსტა', 'Email'],
  website: ['ვებგვერდი', 'Website'],
  no: ['№', 'No.'],
  name: ['დასახელება', 'Description'],
  unit: ['ერთ.', 'Unit'],
  qty: ['რაოდ.', 'Qty'],
  price: ['ფასი', 'Price'],
  discount: ['ფასდაკლება', 'Discount'],
  amount: ['ჯამი', 'Amount'],
  subtotal: ['შუალედური ჯამი', 'Subtotal'],
  net: ['დღგ-ს გარეშე', 'Amount excl. VAT'],
  vat: ['დღგ', 'VAT'],
  vatIncluded: ['ფასები მოიცავს დღგ-ს', 'Prices include VAT'],
  noVat: ['დღგ-ს გარეშე (არ არის დღგ-ს გადამხდელი)', 'No VAT (not VAT registered)'],
  total: ['სულ გადასახდელი', 'Total due'],
  inWords: ['თანხა სიტყვიერად', 'Amount in words'],
  paymentTerms: ['გადახდის პირობა', 'Payment terms'],
  deliveryTerms: ['მიწოდების პირობა', 'Delivery terms'],
  note: ['შენიშვნა', 'Note'],
  bank: ['საბანკო რეკვიზიტები', 'Bank details'],
  bankName: ['ბანკი', 'Bank'],
  bankCode: ['ბანკის კოდი', 'Bank code'],
  iban: ['IBAN', 'IBAN'],
  recipient: ['მიმღები', 'Recipient'],
  scanToPay: ['გადასახდელად დაასკანერე ბანკის აპით', 'Scan with your bank app to pay'],
  signature: ['ხელმოწერა', 'Signature'],
  stampPlace: ['ბ.ა.', 'L.S.'],
} as const;

type LabelKey = keyof typeof LABELS;

const CURRENCY_NAME: Record<Currency, [string, string]> = {
  GEL: ['ლარი', 'Georgian lari'],
  USD: ['აშშ დოლარი', 'US dollar'],
  EUR: ['ევრო', 'Euro'],
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
const esc = escapeHtml;

/** One label in the document language; bilingual shows both, English smaller. */
function label(lang: Language, key: LabelKey): string {
  const [ka, en] = LABELS[key];
  if (lang === 'KA') return esc(ka);
  if (lang === 'EN') return esc(en);
  return ka === en ? esc(ka) : `${esc(ka)} <span class="en">/ ${esc(en)}</span>`;
}

/** Table header: bilingual stacks both lines. */
function headLabel(lang: Language, key: LabelKey): string {
  const [ka, en] = LABELS[key];
  if (lang !== 'BILINGUAL' || ka === en) return label(lang, key);
  return `<span class="th-ka">${esc(ka)}</span><span class="th-en">${esc(en)}</span>`;
}

function textOf(lang: Language, pair: readonly [string, string]): string {
  return lang === 'EN' ? pair[1] : lang === 'KA' ? pair[0] : `${pair[0]} / ${pair[1]}`;
}

// ---------- Colours ----------

/** Dark or white text, whichever reads better on the accent colour (WCAG relative luminance). */
export function textOnAccent(hex: string): string {
  const channel = (start: number) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.4 ? '#17201E' : '#FFFFFF';
}

// ---------- Document ----------

const lines = (values: (string | false | null | undefined)[]) => values.filter(Boolean).join('');

const safeAccent = (color: string) => (/^#[0-9A-Fa-f]{6}$/.test(color) ? color : '#0F6B5C');

function partyHtml(lang: Language, title: LabelKey, rows: [LabelKey, string][], name: string): string {
  return `
    <section class="party">
      <h2 class="party__title">${label(lang, title)}</h2>
      <p class="party__name">${esc(name) || '&nbsp;'}</p>
      ${rows
        .filter(([, value]) => value)
        .map(([key, value]) => `<p class="party__row"><span class="muted">${label(lang, key)}:</span> ${esc(value)}</p>`)
        .join('')}
    </section>`;
}

const sellerRows = (company: DocumentCompany): [LabelKey, string][] => [
  ['taxId', company.taxId],
  ['address', company.address],
  ['phone', company.phone],
  ['email', company.email],
  ['website', company.website],
];

/** The lines table; its header repeats on every printed page. */
function itemsTableHtml(lang: Language, items: DocumentData['items']): string {
  const showDiscount = items.some((item) => item.discountValue > 0);
  const rows = items
    .map((item, index) => {
      const discount =
        item.discountValue === 0
          ? ''
          : item.discountType === 'PERCENT'
            ? `${formatPercent(item.discountValue)}%`
            : formatMinor(item.discountValue);
      return `<tr>
        <td class="c-no">${index + 1}</td>
        <td class="c-name">${esc(item.name)}</td>
        <td class="c-unit">${esc(item.unit)}</td>
        <td class="num">${esc(formatQuantity(item.quantity))}</td>
        <td class="num">${esc(formatMinor(item.unitPrice))}</td>
        ${showDiscount ? `<td class="num">${esc(discount)}</td>` : ''}
        <td class="num strong">${esc(formatMinor(item.lineTotal))}</td>
      </tr>`;
    })
    .join('');
  return `<table class="items">
    <thead>
      <tr>
        <th class="c-no">${headLabel(lang, 'no')}</th>
        <th class="c-name">${headLabel(lang, 'name')}</th>
        <th class="c-unit">${headLabel(lang, 'unit')}</th>
        <th class="num">${headLabel(lang, 'qty')}</th>
        <th class="num">${headLabel(lang, 'price')}</th>
        ${showDiscount ? `<th class="num">${headLabel(lang, 'discount')}</th>` : ''}
        <th class="num">${headLabel(lang, 'amount')}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function wordsHtml(lang: Language, total: number, currency: Currency): string {
  return lines([
    lang !== 'EN' && `<p>${esc(amountInWordsKa(total, currency))}</p>`,
    lang !== 'KA' && `<p>${esc(amountInWordsEn(total, currency))}</p>`,
  ]);
}

/** Seller's signature line with its stamp; images only when the company switched them on. */
function sellerSignatureHtml(lang: Language, title: LabelKey, company: DocumentCompany, images: DocumentInput['images']): string {
  const useImages = company.autoInsertSignature;
  return `
      <div class="sign__person">
        <div class="sign__space">${useImages && images.signature ? `<img class="sign__img" src="${images.signature}" alt="">` : ''}</div>
        <div class="sign__line"></div>
        <p class="muted">${label(lang, title)}, ${label(lang, 'signature')}</p>
      </div>
      <div class="stamp">${
        useImages && images.stamp
          ? `<img class="stamp__img" src="${images.stamp}" alt="">`
          : // Inner span: the circle is a flex box, which would drop the space before "/ L.S.".
            `<span class="stamp__place"><span>${label(lang, 'stampPlace')}</span></span>`
      }</div>`;
}

function documentShell(opts: {
  lang: Language;
  title: string;
  number: string;
  template: InvoiceTemplate;
  accent: string;
  fontCss: string;
  mode: 'pdf' | 'screen';
  body: string;
}): string {
  return `<!doctype html>
<html lang="${opts.lang === 'EN' ? 'en' : 'ka'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)} ${esc(opts.number)}</title>
<style>
${opts.fontCss}
${baseCss(opts.accent, textOnAccent(opts.accent))}
</style>
</head>
<body class="tpl-${esc(opts.template)} mode-${opts.mode}">
<main class="page">
${opts.body}
</main>
</body>
</html>`;
}

function headHtml(lang: Language, titleKey: LabelKey, number: string, logo: string | null): string {
  return `<header class="head">
    <div class="logo">${logo ? `<img src="${logo}" alt="">` : ''}</div>
    <div class="title-block">
      <h1 class="title">${label(lang, titleKey)}</h1>
      <p class="number">№ ${esc(number)}</p>
    </div>
  </header>`;
}

export function renderInvoiceHtml(input: DocumentInput): string {
  const { invoice, company, images, qrSvg, fontCss, mode } = input;
  const kind = input.kind ?? 'invoice';
  const lang = invoice.language;
  const money = (minor: number) => esc(formatMoney(minor, invoice.currency));
  const template = company.invoiceTemplate;
  const accent = safeAccent(company.accentColor);

  const vatPercent = formatPercent(invoice.vatRateBp);
  const totals = lines([
    (invoice.discountTotal > 0 || invoice.vatMode !== 'NONE') &&
      `<tr><th>${label(lang, 'subtotal')}</th><td>${money(invoice.subtotal)}</td></tr>`,
    invoice.discountTotal > 0 && `<tr><th>${label(lang, 'discount')}</th><td>−${money(invoice.discountTotal)}</td></tr>`,
    invoice.vatMode !== 'NONE' && `<tr><th>${label(lang, 'net')}</th><td>${money(invoice.netTotal)}</td></tr>`,
    invoice.vatMode !== 'NONE' && `<tr><th>${label(lang, 'vat')} ${vatPercent}%</th><td>${money(invoice.vatTotal)}</td></tr>`,
    `<tr class="grand"><th>${label(lang, 'total')}</th><td>${money(invoice.total)}</td></tr>`,
  ]);

  const words = wordsHtml(lang, invoice.total, invoice.currency);

  const vatNote =
    invoice.vatMode === 'NONE' ? label(lang, 'noVat') : invoice.vatMode === 'INCLUDED' ? label(lang, 'vatIncluded') : '';

  const terms = lines([
    invoice.paymentTerms && `<div class="term"><h3>${label(lang, 'paymentTerms')}</h3><p>${esc(invoice.paymentTerms)}</p></div>`,
    invoice.deliveryTerms && `<div class="term"><h3>${label(lang, 'deliveryTerms')}</h3><p>${esc(invoice.deliveryTerms)}</p></div>`,
    invoice.note && `<div class="term"><h3>${label(lang, 'note')}</h3><p>${esc(invoice.note)}</p></div>`,
  ]);

  const bank = invoice.iban
    ? `<div class="bank">
        <div class="bank__text">
          <h3>${label(lang, 'bank')}</h3>
          <p><span class="muted">${label(lang, 'recipient')}:</span> ${esc(company.name)}</p>
          ${invoice.bankName ? `<p><span class="muted">${label(lang, 'bankName')}:</span> ${esc(invoice.bankName)}</p>` : ''}
          ${invoice.bankCode ? `<p><span class="muted">${label(lang, 'bankCode')}:</span> ${esc(invoice.bankCode)}</p>` : ''}
          <p><span class="muted">IBAN:</span> <b>${esc(formatIban(invoice.iban))}</b></p>
        </div>
        ${
          qrSvg
            ? `<div class="qr-box"><div class="qr" aria-label="QR">${qrSvg}</div>${
                input.qrIsPaymentLink ? `<p class="qr__caption">${label(lang, 'scanToPay')}</p>` : ''
              }</div>`
            : ''
        }
      </div>`
    : '';

  const signature = `<div class="sign">${sellerSignatureHtml(lang, 'seller', company, images)}</div>`;

  const info = lines([
    `<p><span class="muted">${label(lang, 'date')}:</span> <b>${esc(isoToDisplay(invoice.date))}</b></p>`,
    kind === 'invoice' &&
      invoice.dueDate &&
      `<p><span class="muted">${label(lang, 'dueDate')}:</span> <b>${esc(isoToDisplay(invoice.dueDate))}</b></p>`,
    kind === 'quote' &&
      input.validUntil &&
      `<p><span class="muted">${label(lang, 'validUntil')}:</span> <b>${esc(isoToDisplay(input.validUntil))}</b></p>`,
    `<p><span class="muted">${label(lang, 'currency')}:</span> ${esc(textOf(lang, CURRENCY_NAME[invoice.currency]))} (${esc(invoice.currency)}, ${esc(CURRENCY_SYMBOL[invoice.currency])})</p>`,
  ]);

  const body = `
  ${headHtml(lang, kind, invoice.number, images.logo)}

  <div class="info">${info}</div>

  <div class="parties">
    ${partyHtml(lang, 'seller', sellerRows(company), company.name)}
    ${partyHtml(
      lang,
      'buyer',
      [
        ['taxId', invoice.customerTaxId],
        ['address', invoice.customerAddress],
      ],
      invoice.customerName,
    )}
  </div>

  ${itemsTableHtml(lang, invoice.items)}

  <section class="closing">
    <div class="closing__cols">
      <div class="closing__left">
        ${terms}
        ${bank}
      </div>
      <div class="closing__right">
        <table class="totals">${totals}</table>
        ${vatNote ? `<p class="vat-note muted">${vatNote}</p>` : ''}
      </div>
    </div>
    <div class="words">
      <h3>${label(lang, 'inWords')}</h3>
      ${words}
    </div>
    ${signature}
  </section>`;

  return documentShell({ lang, title: textOf(lang, LABELS[kind]), number: invoice.number, template, accent, fontCss, mode, body });
}

// ---------- Acceptance act ----------

/** One side of the act: role on top, then the signature line and the stamp place, aligned for both sides. */
function actSignHtml(lang: Language, role: LabelKey, images: DocumentInput['images']): string {
  return `<div class="act-sign">
      <p class="act-sign__role">${label(lang, role)}</p>
      <div class="act-sign__row">
        <div class="act-sign__person">
          <div class="sign__space">${images.signature ? `<img class="sign__img" src="${images.signature}" alt="">` : ''}</div>
          <div class="sign__line"></div>
          <p class="muted">${label(lang, 'signature')}</p>
        </div>
        <div class="stamp act-sign__stamp">${
          images.stamp
            ? `<img class="stamp__img" src="${images.stamp}" alt="">`
            : `<span class="stamp__place"><span>${label(lang, 'stampPlace')}</span></span>`
        }</div>
      </div>
    </div>`;
}

export interface ActDocumentInput {
  act: { number: string; date: string; text: string };
  invoice: DocumentData;
  company: DocumentCompany;
  images: DocumentInput['images'];
  fontCss: string;
  mode: 'pdf' | 'screen';
}

/** მიღება-ჩაბარების აქტი: parties, basis, text, the delivered lines, the total, and both signatures. */
export function renderActHtml(input: ActDocumentInput): string {
  const { act, invoice, company, images, fontCss, mode } = input;
  const lang = invoice.language;
  const accent = safeAccent(company.accentColor);
  const money = esc(formatMoney(invoice.total, invoice.currency));

  const body = `
  ${headHtml(lang, 'act', act.number, images.logo)}

  <div class="info">
    <p><span class="muted">${label(lang, 'date')}:</span> <b>${esc(isoToDisplay(act.date))}</b></p>
    <p><span class="muted">${label(lang, 'basis')}:</span> ${label(lang, 'invoice')} № <b>${esc(invoice.number)}</b>, ${esc(isoToDisplay(invoice.date))}</p>
  </div>

  <div class="parties">
    ${partyHtml(lang, 'contractor', sellerRows(company), company.name)}
    ${partyHtml(
      lang,
      'client',
      [
        ['taxId', invoice.customerTaxId],
        ['address', invoice.customerAddress],
      ],
      invoice.customerName,
    )}
  </div>

  <p class="act-text">${esc(act.text)}</p>

  ${itemsTableHtml(lang, invoice.items)}

  <section class="closing">
    <table class="totals act-totals"><tr class="grand"><th>${label(lang, 'actTotal')}</th><td>${money}</td></tr></table>
    <div class="words">
      <h3>${label(lang, 'inWords')}</h3>
      ${wordsHtml(lang, invoice.total, invoice.currency)}
    </div>
    <div class="act-signs">
      ${actSignHtml(lang, 'contractor', company.autoInsertSignature ? images : { logo: null, signature: null, stamp: null })}
      ${actSignHtml(lang, 'client', { logo: null, signature: null, stamp: null })}
    </div>
  </section>`;

  return documentShell({
    lang,
    title: textOf(lang, LABELS.act),
    number: act.number,
    template: company.invoiceTemplate,
    accent,
    fontCss,
    mode,
    body,
  });
}

function baseCss(accent: string, onAccent: string): string {
  return `
@page { size: A4; margin: 14mm 14mm 16mm; }
:root { --accent: ${accent}; --on-accent: ${onAccent}; --text: #17201E; --muted: #56635F; --line: #DDE4E1; --soft: color-mix(in srgb, var(--accent) 10%, white); }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; color: var(--text); font-family: 'Noto Sans', 'Noto Sans Georgian', sans-serif; font-size: 9.5pt; line-height: 1.4; }
h1, h2, h3, p { margin: 0; }
.muted { color: var(--muted); }
.en { color: var(--muted); font-weight: 400; }
.strong { font-weight: 600; }

.mode-screen { background: #E9EDEB; padding: 24px 0; }
.mode-screen .page { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 14mm; background: white; box-shadow: 0 6px 24px rgb(23 32 30 / 18%); }
@media print { .mode-screen { background: none; padding: 0; } .mode-screen .page { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; } }

.head { display: flex; justify-content: space-between; align-items: center; gap: 12mm; padding-bottom: 5mm; }
.logo { width: 55mm; height: 20mm; display: flex; align-items: center; }
.logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
.title-block { text-align: right; }
.title { font-size: 22pt; font-weight: 700; line-height: 1.15; color: var(--accent); }
.title .en { font-size: 13pt; }
.number { font-size: 12pt; font-weight: 600; margin-top: 1mm; }

.info { display: flex; flex-wrap: wrap; gap: 1mm 8mm; padding: 3mm 0; margin-bottom: 5mm; border-top: 0.6mm solid var(--accent); border-bottom: 0.2mm solid var(--line); }

.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; margin-bottom: 6mm; }
.party__title { font-size: 8pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--accent); margin-bottom: 1.5mm; }
.party__title .en { text-transform: none; letter-spacing: 0; }
.party__name { font-size: 11pt; font-weight: 700; margin-bottom: 1mm; }
.party__row { overflow-wrap: anywhere; }

.items { width: 100%; border-collapse: collapse; margin-bottom: 6mm; }
.items thead { display: table-header-group; }
.items tr { break-inside: avoid; }
.items th { text-align: left; font-size: 8pt; font-weight: 600; padding: 2mm 2mm; background: var(--soft); color: var(--text); border-bottom: 0.4mm solid var(--accent); vertical-align: bottom; }
.items td { padding: 2mm 2mm; border-bottom: 0.2mm solid var(--line); vertical-align: top; }
.items .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.items .c-no { width: 8mm; color: var(--muted); }
.items .c-name { overflow-wrap: anywhere; }
.items .c-unit { width: 16mm; }
.th-ka, .th-en { display: block; }
.th-en { font-weight: 400; color: var(--muted); }

.closing { break-inside: avoid; }
.closing__cols { display: grid; grid-template-columns: 1fr 78mm; gap: 8mm; align-items: start; }
.closing__left { display: flex; flex-direction: column; gap: 3mm; }
.term h3, .bank h3, .words h3 { font-size: 8pt; font-weight: 600; color: var(--muted); margin-bottom: 0.5mm; }
.term p { white-space: pre-line; }
.bank { display: flex; gap: 4mm; align-items: flex-start; padding: 3mm; border: 0.2mm solid var(--line); border-radius: 2mm; }
.bank__text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.qr-box { flex: 0 0 auto; width: 26mm; }
.qr { width: 26mm; height: 26mm; }
.qr__caption { margin: 1mm 0 0; font-size: 6.5pt; line-height: 1.2; text-align: center; color: var(--muted); }
.qr svg { width: 100%; height: 100%; display: block; }

.totals { width: 100%; border-collapse: collapse; }
.totals th { text-align: left; font-weight: 400; color: var(--muted); padding: 1.2mm 0; }
.totals td { text-align: right; white-space: nowrap; padding: 1.2mm 0; font-variant-numeric: tabular-nums; }
.totals .grand th, .totals .grand td { color: var(--on-accent); background: var(--accent); font-weight: 700; font-size: 11.5pt; padding: 2.5mm 3mm; }
.totals .grand .en { color: inherit; opacity: 0.85; }
.vat-note { margin-top: 1.5mm; font-size: 8pt; text-align: right; }

.words { margin-top: 4mm; padding: 2.5mm 3mm; background: var(--soft); border-radius: 2mm; }
.words p { font-weight: 600; }

.sign { display: flex; justify-content: space-between; align-items: flex-end; gap: 10mm; margin-top: 10mm; }
.sign__person { width: 75mm; }
.sign__space { height: 18mm; display: flex; align-items: flex-end; }
.sign__img { max-height: 18mm; max-width: 60mm; object-fit: contain; }
.sign__line { border-bottom: 0.3mm solid var(--text); margin-bottom: 1mm; }
.stamp { width: 34mm; height: 34mm; display: flex; align-items: center; justify-content: center; }
.stamp__img { max-width: 100%; max-height: 100%; object-fit: contain; }
.stamp__place { width: 30mm; height: 30mm; border: 0.3mm dashed var(--muted); border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--muted); }

/* Acceptance act */
.act-text { white-space: pre-line; margin-bottom: 5mm; line-height: 1.55; }
.act-totals { width: 90mm; margin-left: auto; }
.act-signs { display: grid; grid-template-columns: 1fr 1fr; gap: 12mm; margin-top: 10mm; }
.act-sign__role { font-weight: 600; margin-bottom: 2mm; }
.act-sign__row { display: flex; align-items: flex-end; gap: 4mm; }
.act-sign__person { flex: 1; min-width: 0; }
.act-sign__stamp { width: 28mm; height: 28mm; }
.act-sign__stamp .stamp__place { width: 26mm; height: 26mm; }

/* Minimal: no colour fills, thin lines */
.tpl-minimal .title { color: var(--text); font-weight: 600; }
.tpl-minimal .info { border-top: 0.3mm solid var(--text); }
.tpl-minimal .party__title { color: var(--muted); }
.tpl-minimal .items th { background: none; border-bottom: 0.3mm solid var(--text); }
.tpl-minimal .totals .grand th, .tpl-minimal .totals .grand td { background: none; color: var(--text); border-top: 0.3mm solid var(--text); padding-left: 0; padding-right: 0; }
.tpl-minimal .totals .grand .en { color: var(--muted); }
.tpl-minimal .words { background: none; padding: 0; }

/* Colour header: a full-width band in the accent colour */
.tpl-color .head { background: var(--accent); color: var(--on-accent); padding: 5mm 6mm; border-radius: 2mm; margin-bottom: 3mm; }
.tpl-color .title, .tpl-color .number { color: var(--on-accent); }
.tpl-color .title .en { color: inherit; opacity: 0.85; }
.tpl-color .logo { background: white; border-radius: 1.5mm; padding: 2mm; }
.tpl-color .logo:empty { background: none; }
.tpl-color .info { border-top: none; }
.tpl-color .items th { background: var(--accent); color: var(--on-accent); }
.tpl-color .items th .th-en { color: inherit; opacity: 0.85; }
`;
}
