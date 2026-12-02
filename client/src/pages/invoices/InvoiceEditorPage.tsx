import {
  addDaysIso,
  toIsoDate,
  type BankAccountDto,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type ProductDto,
  type QuoteDto,
  type TermTemplateDto,
} from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Card } from '../../components/Card.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { RequireCompany } from '../../layout/RequireCompany.tsx';
import { InvoiceForm, type FollowUpAction } from './InvoiceForm.tsx';
import { draftFromInvoice, newDraft, type InvoiceDraft } from './invoiceDraft.ts';
import './invoices.css';

/** The editor serves invoices and commercial offers (quotes): same form, a few differences. */
export type DocumentKind = 'invoice' | 'quote';

export interface EditorData {
  kind: DocumentKind;
  company: CompanyDto;
  customers: CustomerDto[];
  products: ProductDto[];
  accounts: BankAccountDto[];
  paymentTerms: TermTemplateDto[];
  deliveryTerms: TermTemplateDto[];
  /** The number a new document will most likely get (reserved only on save). */
  nextNumber: string;
  invoice: InvoiceDto | null;
  quote: QuoteDto | null;
  draft: InvoiceDraft;
  /** Number of the invoice this new one was duplicated from. */
  copiedFrom?: string;
}

const TITLES: Record<DocumentKind, { new: string; saved: string; failed: string }> = {
  invoice: { new: 'ახალი ინვოისი', saved: 'ინვოისი', failed: 'ინვოისი ვერ ჩაიტვირთა' },
  quote: { new: 'ახალი კომერციული წინადადება', saved: 'კომერციული წინადადება', failed: 'წინადადება ვერ ჩაიტვირთა' },
};

/** Whole days from one YYYY-MM-DD to another. */
function daysBetween(from: string, to: string): number {
  const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** A copy of an invoice for editing: new number (on save), today's date, the same payment period. */
function duplicateDraft(source: InvoiceDto, activeCustomers: CustomerDto[]): InvoiceDraft {
  const today = toIsoDate(new Date());
  const draft = draftFromInvoice(source);
  return {
    ...draft,
    number: null,
    date: today,
    dueDate: source.dueDate ? addDaysIso(today, daysBetween(source.date, source.dueDate)) : null,
    // An archived customer cannot go on a new invoice; the user picks another one.
    customerId: activeCustomers.some((c) => c.id === source.customerId) ? source.customerId : null,
  };
}

/** A quote in the form: its "valid until" sits in the date field that invoices use for the due date. */
const draftFromQuote = (quote: QuoteDto) => draftFromInvoice({ ...quote, dueDate: quote.validUntil });

/** /invoices/new, /invoices/:id/edit, /quotes/new, /quotes/:id/edit */
export function InvoiceEditorPage({ kind = 'invoice' }: { kind?: DocumentKind }) {
  const { id } = useParams();
  const [search] = useSearchParams();
  const from = kind === 'invoice' && !id && search.get('from') ? Number(search.get('from')) : null;
  return (
    <RequireCompany title={id ? TITLES[kind].saved : TITLES[kind].new}>
      {(activeCompanyId) => (
        <EditorLoader
          // A saved document belongs to its own company: switching the active company must not reload
          // it (and drop unsaved edits). A new one is made for the active company, so it follows it.
          key={id ? `${kind}-${id}` : `${kind}-${activeCompanyId}-new-${from ?? ''}`}
          kind={kind}
          activeCompanyId={activeCompanyId}
          documentId={id ? Number(id) : null}
          duplicateOf={from}
        />
      )}
    </RequireCompany>
  );
}

function EditorLoader({
  kind,
  activeCompanyId,
  documentId,
  duplicateOf,
}: {
  kind: DocumentKind;
  activeCompanyId: number;
  documentId: number | null;
  duplicateOf: number | null;
}) {
  const [data, setData] = useState<EditorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as { saved?: string; followUp?: { action: FollowUpAction; token: number } } | null;
  const saved = state?.saved;
  const followUp = state?.followUp;
  // Forget the follow-up once started, so a page reload does not download or print again.
  const onFollowUpDone = useCallback(() => {
    navigate(location.pathname, { replace: true, state: { saved } });
  }, [navigate, location.pathname, saved]);

  // The "saved" message is shown once: drop it from the history entry, so a reload or the Back
  // button does not announce it again. (The form keeps showing it until the next action.)
  useEffect(() => {
    if (saved && !followUp && data) navigate(location.pathname, { replace: true, state: null });
  }, [saved, followUp, data, navigate, location.pathname]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const invoice = kind === 'invoice' && documentId ? await api.get<InvoiceDto>(`/invoices/${documentId}`) : null;
      const quote = kind === 'quote' && documentId ? await api.get<QuoteDto>(`/quotes/${documentId}`) : null;
      const source = duplicateOf ? await api.get<InvoiceDto>(`/invoices/${duplicateOf}`) : null;
      // A document is edited (or copied) with the data of its own company, whichever company is active.
      const companyId = invoice?.companyId ?? quote?.companyId ?? source?.companyId ?? activeCompanyId;
      const [company, customers, products, accounts, paymentTerms, deliveryTerms, next] = await Promise.all([
        api.get<CompanyDto>(`/companies/${companyId}`),
        api.get<CustomerDto[]>(`/companies/${companyId}/customers`),
        api.get<ProductDto[]>(`/companies/${companyId}/products`),
        api.get<BankAccountDto[]>(`/companies/${companyId}/bank-accounts`),
        api.get<TermTemplateDto[]>(`/companies/${companyId}/term-templates?kind=PAYMENT`),
        api.get<TermTemplateDto[]>(`/companies/${companyId}/term-templates?kind=DELIVERY`),
        api.get<{ number: string }>(`/companies/${companyId}/${kind === 'invoice' ? 'invoices' : 'quotes'}/next-number`),
      ]);
      // A saved document may point to a customer archived since; keep it selectable.
      const savedCustomerId = invoice?.customerId ?? quote?.customerId;
      if (savedCustomerId && !customers.some((c) => c.id === savedCustomerId)) {
        customers.push(await api.get<CustomerDto>(`/customers/${savedCustomerId}`));
      }
      const draft = invoice
        ? draftFromInvoice(invoice)
        : quote
          ? draftFromQuote(quote)
          : source
            ? duplicateDraft(source, customers)
            : newDraft(company, accounts, paymentTerms);
      if (!cancelled) {
        setData({
          kind,
          company,
          customers,
          products,
          accounts,
          paymentTerms,
          deliveryTerms,
          nextNumber: next.number,
          invoice,
          quote,
          draft,
          copiedFrom: source?.number,
        });
      }
    })().catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
    // The active company matters only for a new document (see the key in InvoiceEditorPage).
  }, [kind, documentId ? null : activeCompanyId, documentId, duplicateOf]);

  if (error) {
    return (
      <Page title={documentId ? TITLES[kind].saved : TITLES[kind].new}>
        <Card>
          <EmptyState title={TITLES[kind].failed} text={error} />
        </Card>
      </Page>
    );
  }
  if (!data) {
    return (
      <Page title={documentId ? TITLES[kind].saved : TITLES[kind].new}>
        <p className="muted">იტვირთება…</p>
      </Page>
    );
  }

  return (
    <InvoiceForm
      data={data}
      savedMessage={saved}
      followUp={followUp}
      onFollowUpDone={onFollowUpDone}
      onInvoiceChanged={(updated) => setData((current) => (current ? { ...current, invoice: updated } : current))}
      onSaved={(document: InvoiceDto | QuoteDto, status: InvoiceInput['status'], action?: FollowUpAction) => {
        const message =
          kind === 'quote'
            ? `წინადადება შენახულია: № ${document.number}`
            : status === 'DRAFT'
              ? `მონახაზი შენახულია: № ${document.number}`
              : `ინვოისი შენახულია: № ${document.number}`;
        navigate(`/${kind === 'invoice' ? 'invoices' : 'quotes'}/${document.id}/edit`, {
          replace: true,
          state: { saved: message, followUp: action ? { action, token: Date.now() } : undefined },
        });
        if (documentId === document.id) {
          // Same page: reload its data so the form shows what the server saved.
          setData((current) => {
            if (!current) return current;
            return kind === 'invoice'
              ? { ...current, invoice: document as InvoiceDto, draft: draftFromInvoice(document as InvoiceDto) }
              : { ...current, quote: document as QuoteDto, draft: draftFromQuote(document as QuoteDto) };
          });
        }
        return message;
      }}
    />
  );
}
