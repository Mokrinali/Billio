import { RS_KIND_LABEL, type CompanyDto, type InvoiceDto, type RsDocumentDto, type RsKind } from '@billio/shared';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { RsCreateDialog } from '../rs/RsCreateDialog.tsx';
import { RsDocumentDialog, type RsDocumentTarget } from '../rs/RsDocumentDialog.tsx';
import { formatRsDateTime, gel, RsStatusPill } from '../rs/RsDocumentView.tsx';
import '../rs/rs.css';
import { formatDateTime } from './EmailHistoryCard.tsx';

/**
 * RS documents made from this invoice, and buttons for new ones. Shown only for an issued invoice of
 * a company that has RS access set up.
 */
export function RsCard({ invoice, company }: { invoice: InvoiceDto; company: CompanyDto }) {
  const [documents, setDocuments] = useState<RsDocumentDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [creating, setCreating] = useState<RsKind | null>(null);
  const [opened, setOpened] = useState<RsDocumentTarget | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<RsDocumentDto[]>(`/invoices/${invoice.id}/rs-documents`)
      .then((list) => {
        if (cancelled) return;
        setDocuments(list);
        setError(null);
      })
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [invoice.id, version]);

  const kinds: RsKind[] = [
    ...(company.rsWaybillEnabled ? (['WAYBILL'] as const) : []),
    ...(company.rsTaxDocumentEnabled ? (['TAX_DOCUMENT'] as const) : []),
  ];
  const reload = () => setVersion((v) => v + 1);

  return (
    <Card title="RS.ge">
      <div className="stack">
        {error ? (
          <p className="field__message field__message--error">{error}</p>
        ) : documents === null ? (
          <p className="muted">იტვირთება…</p>
        ) : documents.length === 0 ? (
          <p className="muted">ამ ინვოისიდან RS-ზე დოკუმენტი ჯერ არ შექმნილა.</p>
        ) : (
          <ul className="rs-doc-list">
            {documents.map((doc) => (
              <li key={doc.id} className="rs-doc-list__item">
                <div className="rs-doc-list__main">
                  <span>
                    {RS_KIND_LABEL[doc.kind]} {doc.number ? `№ ${doc.number}` : ''}
                  </span>
                  <span className="muted">
                    {gel(doc.amount)} · {doc.beginDate ? formatRsDateTime(doc.beginDate) : formatDateTime(doc.createdAt)}
                  </span>
                </div>
                <div className="rs-actions">
                  <RsStatusPill kind={doc.kind} status={doc.status} text={doc.statusText} />
                  <Button variant="secondary" onClick={() => setOpened({ kind: doc.kind, rsId: doc.rsId, side: 'issued' })}>
                    გახსნა
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="rs-actions">
          {kinds.map((kind) => (
            <Button key={kind} variant="secondary" onClick={() => setCreating(kind)}>
              {RS_KIND_LABEL[kind]}
            </Button>
          ))}
        </div>
      </div>

      <RsCreateDialog
        invoiceId={invoice.id}
        kind={creating}
        onClose={() => setCreating(null)}
        onCreated={(created) => {
          setCreating(null);
          reload();
          setOpened({ kind: created.kind, rsId: created.rsId, side: 'issued', initial: created, review: true });
        }}
      />
      <RsDocumentDialog companyId={invoice.companyId} target={opened} onClose={() => setOpened(null)} onChanged={reload} />
    </Card>
  );
}
