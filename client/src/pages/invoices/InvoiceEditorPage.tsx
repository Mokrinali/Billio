import {
  addDaysIso,
  toIsoDate,
  type BankAccountDto,
  type CompanyDto,
  type CustomerDto,
  type InvoiceDto,
  type InvoiceInput,
  type ProductDto,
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

export interface EditorData {
  company: CompanyDto;
  customers: CustomerDto[];
  products: ProductDto[];
  accounts: BankAccountDto[];
  paymentTerms: TermTemplateDto[];
  deliveryTerms: TermTemplateDto[];
  /** The number a new invoice will most likely get (reserved only on save). */
  nextNumber: string;
  invoice: InvoiceDto | null;
  draft: InvoiceDraft;
  /** Number of the invoice this new one was duplicated from. */
  copiedFrom?: string;
}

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

/** /invoices/new and /invoices/:id/edit */
export function InvoiceEditorPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const from = !id && search.get('from') ? Number(search.get('from')) : null;
  const title = id ? 'ინვოისი' : 'ახალი ინვოისი';
  return (
    <RequireCompany title={title}>
      {(activeCompanyId) => (
        <EditorLoader
          key={`${activeCompanyId}-${id ?? 'new'}-${from ?? ''}`}
          activeCompanyId={activeCompanyId}
          invoiceId={id ? Number(id) : null}
          duplicateOf={from}
        />
      )}
    </RequireCompany>
  );
}

function EditorLoader({
  activeCompanyId,
  invoiceId,
  duplicateOf,
}: {
  activeCompanyId: number;
  invoiceId: number | null;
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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const invoice = invoiceId ? await api.get<InvoiceDto>(`/invoices/${invoiceId}`) : null;
      const source = duplicateOf ? await api.get<InvoiceDto>(`/invoices/${duplicateOf}`) : null;
      // An invoice is edited (or copied) with the data of its own company, whichever company is active.
      const companyId = invoice?.companyId ?? source?.companyId ?? activeCompanyId;
      const [company, customers, products, accounts, paymentTerms, deliveryTerms, next] = await Promise.all([
        api.get<CompanyDto>(`/companies/${companyId}`),
        api.get<CustomerDto[]>(`/companies/${companyId}/customers`),
        api.get<ProductDto[]>(`/companies/${companyId}/products`),
        api.get<BankAccountDto[]>(`/companies/${companyId}/bank-accounts`),
        api.get<TermTemplateDto[]>(`/companies/${companyId}/term-templates?kind=PAYMENT`),
        api.get<TermTemplateDto[]>(`/companies/${companyId}/term-templates?kind=DELIVERY`),
        api.get<{ number: string }>(`/companies/${companyId}/invoices/next-number`),
      ]);
      // A saved invoice may point to a customer archived since; keep it selectable.
      if (invoice?.customerId && !customers.some((c) => c.id === invoice.customerId)) {
        customers.push(await api.get<CustomerDto>(`/customers/${invoice.customerId}`));
      }
      const draft = invoice
        ? draftFromInvoice(invoice)
        : source
          ? duplicateDraft(source, customers)
          : newDraft(company, accounts, paymentTerms);
      if (!cancelled) {
        setData({
          company,
          customers,
          products,
          accounts,
          paymentTerms,
          deliveryTerms,
          nextNumber: next.number,
          invoice,
          draft,
          copiedFrom: source?.number,
        });
      }
    })().catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, invoiceId, duplicateOf]);

  if (error) {
    return (
      <Page title={invoiceId ? 'ინვოისი' : 'ახალი ინვოისი'}>
        <Card>
          <EmptyState title="ინვოისი ვერ ჩაიტვირთა" text={error} />
        </Card>
      </Page>
    );
  }
  if (!data) {
    return (
      <Page title={invoiceId ? 'ინვოისი' : 'ახალი ინვოისი'}>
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
      onSaved={(invoice: InvoiceDto, status: InvoiceInput['status'], action?: FollowUpAction) => {
        const message = status === 'DRAFT' ? `მონახაზი შენახულია: № ${invoice.number}` : `ინვოისი შენახულია: № ${invoice.number}`;
        navigate(`/invoices/${invoice.id}/edit`, {
          replace: true,
          state: { saved: message, followUp: action ? { action, token: Date.now() } : undefined },
        });
        if (invoiceId === invoice.id) {
          // Same page: reload its data so the form shows what the server saved.
          setData((current) => (current ? { ...current, invoice, draft: draftFromInvoice(invoice) } : current));
        }
      }}
    />
  );
}
