import { formatMoney, isoToDisplay, type ActDto } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { EmptyState, Page } from '../../layout/Page.tsx';
import { useLeaveOnCompanySwitch } from '../../useLeaveOnCompanySwitch.ts';
import '../customers/customers.css';
import { downloadPdf, printDocument } from '../invoices/invoiceFiles.ts';
import '../invoices/invoices.css';

/** მიღება-ჩაბარების აქტი: details, PDF, print, delete. */
export function ActPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [act, setAct] = useState<ActDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(() => {
    const saved = (location.state as { saved?: string } | null)?.saved;
    return saved ? { kind: 'success', text: saved } : null;
  });
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useLeaveOnCompanySwitch('/invoices');

  // Shown once: a reload or the Back button must not announce "created" again.
  useEffect(() => {
    if ((location.state as { saved?: string } | null)?.saved) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<ActDto>(`/acts/${id}`)
      .then((loaded) => !cancelled && setAct(loaded))
      .catch((e) => !cancelled && setLoadError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loadError) {
    return (
      <Page title="მიღება-ჩაბარების აქტი">
        <Card>
          <EmptyState title="აქტი ვერ ჩაიტვირთა" text={loadError} />
        </Card>
      </Page>
    );
  }
  if (!act) {
    return (
      <Page title="მიღება-ჩაბარების აქტი">
        <p className="muted">იტვირთება…</p>
      </Page>
    );
  }

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setBanner(null);
    try {
      await action();
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title={`მიღება-ჩაბარების აქტი № ${act.number}`}
      subtitle={`ინვოისის № ${act.invoice.number} საფუძველზე`}
      actions={
        <>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const name = await downloadPdf(`/acts/${act.id}`);
                setBanner({ kind: 'success', text: `PDF ჩამოიტვირთა: ${name}` });
              })
            }
          >
            PDF
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void run(() => printDocument(`/acts/${act.id}`))}>
            ბეჭდვა
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
            წაშლა
          </Button>
        </>
      }
    >
      {banner && (
        <p className={banner.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={banner.kind === 'error' ? 'alert' : 'status'}>
          {banner.text}
        </p>
      )}
      <Card title="აქტი">
        <dl className="details">
          <div className="details__item">
            <dt>თარიღი</dt>
            <dd>{isoToDisplay(act.date)}</dd>
          </div>
          <div className="details__item">
            <dt>ინვოისი</dt>
            <dd>
              <Link to={`/invoices/${act.invoice.id}/edit`}>№ {act.invoice.number}</Link>, {isoToDisplay(act.invoice.date)}
            </dd>
          </div>
          <div className="details__item">
            <dt>დამკვეთი</dt>
            <dd>{act.invoice.customerName}</dd>
          </div>
          <div className="details__item">
            <dt>ჯამური ღირებულება</dt>
            <dd>
              <b data-act-total>{formatMoney(act.invoice.total, act.invoice.currency)}</b>
            </dd>
          </div>
          <div className="details__item details__item--wide">
            <dt>ტექსტი</dt>
            <dd data-act-text>{act.text}</dd>
          </div>
        </dl>
      </Card>
      <p>
        <a href={`/api/acts/${act.id}/document`} target="_blank" rel="noreferrer" className="back-link">
          დოკუმენტის სრული ზომით ნახვა
        </a>
      </p>
      <p className="muted">აქტის ტექსტის შაბლონი იცვლება პარამეტრებში. უკვე შექმნილი აქტის ტექსტი არ იცვლება.</p>

      <ConfirmDialog
        open={confirmDelete}
        title={`წაიშალოს აქტი № ${act.number}?`}
        message="აქტი წაიშლება; მის ნაცვლად ინვოისიდან ახალი შეგიძლია შექმნა. ნომერი თავიდან აღარ გამოიყენება."
        confirmLabel="წაშლა"
        danger
        busy={busy}
        // Shown in the dialog itself: a message behind it would not be seen.
        error={banner?.kind === 'error' ? banner.text : null}
        onConfirm={() =>
          void run(async () => {
            await api.delete(`/acts/${act.id}`);
            navigate(`/invoices/${act.invoice.id}/edit`, { state: { saved: `აქტი № ${act.number} წაიშალა` } });
          })
        }
        onCancel={() => {
          setConfirmDelete(false);
          setBanner(null);
        }}
      />
    </Page>
  );
}
