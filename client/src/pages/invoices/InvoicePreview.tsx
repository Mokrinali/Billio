import { formatMoney, formatQuantity, isoToDisplay, parseQuantity, type CompanyDto, type Language } from '@billio/shared';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '../../components/Card.tsx';
import type { Evaluation, InvoiceDraft } from './invoiceDraft.ts';

const LABELS = {
  KA: { invoice: 'ინვოისი', quote: 'კომერციული წინადადება', seller: 'გამყიდველი', buyer: 'მყიდველი', name: 'დასახელება', qty: 'რაოდ.', total: 'ჯამი', payable: 'სულ' },
  EN: { invoice: 'Invoice', quote: 'Commercial offer', seller: 'Seller', buyer: 'Buyer', name: 'Description', qty: 'Qty', total: 'Amount', payable: 'Total' },
};

function label(language: Language, key: keyof (typeof LABELS)['KA']): string {
  if (language === 'KA') return LABELS.KA[key];
  if (language === 'EN') return LABELS.EN[key];
  return `${LABELS.KA[key]} / ${LABELS.EN[key]}`;
}

interface InvoicePreviewProps {
  company: CompanyDto;
  draft: InvoiceDraft;
  evaluation: Evaluation;
  number: string;
  customerName: string;
  /** The real A4 document, available once the invoice is saved without pending changes. */
  documentUrl?: string;
  /** Title of the document: invoice (default) or commercial offer. */
  kind?: 'invoice' | 'quote';
}

const MAX_LINES = 8;

/** Small A4-shaped preview. The full document with templates comes with PDF. */
export function InvoicePreview({ company, draft, evaluation, number, customerName, documentUrl, kind = 'invoice' }: InvoicePreviewProps) {
  const lang = draft.language;
  const lines = evaluation.inputs.slice(0, MAX_LINES);
  return (
    <Card title="გადახედვა">
      <div className="preview" style={{ '--accent': company.accentColor } as CSSProperties} aria-label="ინვოისის გადახედვა">
        <div className="preview__head">
          <span className="preview__logo">{company.logoUrl ? <img src={company.logoUrl} alt="" /> : null}</span>
          <b className="preview__title">
            {label(lang, kind)} № {number}
          </b>
        </div>
        <div className="preview__muted">{draft.date ? isoToDisplay(draft.date) : ''}</div>
        <div className="preview__parties">
          <span>
            {label(lang, 'seller')}: {company.name}
          </span>
          <span>
            {label(lang, 'buyer')}: {customerName || '—'}
          </span>
        </div>
        <div className="preview__table-head">
          <span>{label(lang, 'name')}</span>
          <span>{label(lang, 'qty')}</span>
          <span>{label(lang, 'total')}</span>
        </div>
        {lines.map(({ index }) => {
          const item = draft.items[index]!;
          const quantity = parseQuantity(item.quantity);
          return (
            <div className="preview__line" key={item.key}>
              <span>{item.name || '—'}</span>
              <span>{typeof quantity === 'number' ? formatQuantity(quantity) : ''}</span>
              <span>{formatMoney(evaluation.lineTotals[index] ?? 0, draft.currency)}</span>
            </div>
          );
        })}
        {evaluation.inputs.length > MAX_LINES && <div className="preview__muted">… +{evaluation.inputs.length - MAX_LINES}</div>}
        <div className="preview__total">
          {label(lang, 'payable')}: {formatMoney(evaluation.totals.total, draft.currency)}
        </div>
      </div>
      <div className="preview__links">
        {documentUrl && (
          <a href={documentUrl} target="_blank" rel="noreferrer" className="preview__link">
            სრული ზომით ნახვა
          </a>
        )}
        <Link to="/settings" className="preview__link">
          ლოგოს და რეკვიზიტების შეცვლა
        </Link>
      </div>
    </Card>
  );
}
