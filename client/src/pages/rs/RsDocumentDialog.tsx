import { RS_KIND_LABEL, toIsoDate, type RsKind, type RsRemoteDocumentDto, type RsSide } from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Checkbox } from '../../components/Checkbox.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { RsDocumentView } from './RsDocumentView.tsx';
import './rs.css';

export interface RsDocumentTarget {
  kind: RsKind;
  rsId: number;
  side: RsSide;
  /** Already loaded (e.g. just created): shown without asking RS again. */
  initial?: RsRemoteDocumentDto;
  /** Just saved on RS and waiting for activation: the dialog says so. */
  review?: boolean;
}

interface RsDocumentDialogProps {
  companyId: number;
  /** Document to show; null closes the dialog. */
  target: RsDocumentTarget | null;
  onClose: () => void;
  /** Called after any action changed the document on RS. */
  onChanged: (document: RsRemoteDocumentDto) => void;
}

type Action = 'activate' | 'close' | 'cancel' | 'confirm';

/** "YYYY-MM-DDTHH:MM" a little ahead of now: the default time for a scheduled activation. */
function soonLocal(): string {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  return `${toIsoDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** One RS document with the actions its status allows: activate (now or later), close, cancel, confirm. */
export function RsDocumentDialog({ companyId, target, onClose, onChanged }: RsDocumentDialogProps) {
  const [doc, setDoc] = useState<RsRemoteDocumentDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | 'loading' | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [beginAt, setBeginAt] = useState('');
  const [askCancel, setAskCancel] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    if (!target) return;
    const request = ++latest.current;
    setError(null);
    setScheduled(false);
    setBeginAt(soonLocal());
    setAskCancel(false);
    if (target.initial) {
      setDoc(target.initial);
      return;
    }
    setDoc(null);
    setBusy('loading');
    api
      .get<RsRemoteDocumentDto>(`/companies/${companyId}/rs/documents/${target.kind}/${target.rsId}`)
      .then((loaded) => request === latest.current && setDoc(loaded))
      .catch((e) => request === latest.current && setError(errorMessage(e)))
      .finally(() => request === latest.current && setBusy(null));
  }, [companyId, target]);

  const run = async (action: Action) => {
    if (!target) return;
    if (action === 'activate' && scheduled && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(beginAt)) {
      setError('მიუთითე გააქტიურების თარიღი და დრო.');
      return;
    }
    setBusy(action);
    setError(null);
    try {
      const body = action === 'activate' && scheduled ? { beginDate: beginAt } : {};
      const updated = await api.post<RsRemoteDocumentDto>(
        `/companies/${companyId}/rs/documents/${target.kind}/${target.rsId}/${action}`,
        body,
      );
      setDoc(updated);
      setAskCancel(false);
      onChanged(updated);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const working = busy !== null && busy !== 'loading';
  const issued = target?.side === 'issued';
  const waybill = target?.kind === 'WAYBILL';
  const status = doc?.status;
  const canActivate = issued && waybill && status === 0;
  const canClose = issued && waybill && (status === 1 || status === 8);
  const canCancel = issued && (status === 0 || (waybill ? status === 1 || status === 8 : status === 1));
  const canConfirm = !issued && waybill && doc !== null && !doc.confirmed && (status === 1 || status === 2);
  const cancelWord = status === 0 || !waybill ? 'წაშლა' : 'გაუქმება';

  const kindLabel = target ? RS_KIND_LABEL[target.kind] : '';
  const title = target?.review && status === 0 ? `${kindLabel}: გადახედე და გააქტიურე` : kindLabel;
  const description =
    target?.review && status === 0
      ? 'დოკუმენტი RS-ზე შენახულია, მაგრამ ჯერ არ არის აქტიური. გადაამოწმე და გააქტიურე ახლა ან მითითებულ დროს.'
      : undefined;

  return (
    <Dialog
      open={target !== null}
      wide
      busy={working}
      title={title}
      description={description}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={working} onClick={onClose}>
            დახურვა
          </Button>
          {canCancel && (
            <Button variant="danger" disabled={working} onClick={() => setAskCancel(true)}>
              {cancelWord}
            </Button>
          )}
          {canClose && (
            <Button variant="secondary" disabled={working} onClick={() => void run('close')}>
              {busy === 'close' ? 'სრულდება…' : 'დასრულება'}
            </Button>
          )}
          {canConfirm && (
            <Button disabled={working} onClick={() => void run('confirm')}>
              {busy === 'confirm' ? 'დასტურდება…' : 'დადასტურება'}
            </Button>
          )}
          {canActivate && (
            <Button disabled={working} onClick={() => void run('activate')}>
              {busy === 'activate' ? 'აქტიურდება…' : scheduled ? 'გააქტიურება მითითებულ დროს' : 'გააქტიურება ახლა'}
            </Button>
          )}
        </>
      }
    >
      {error && (
        <p className="banner banner--error" role="alert">
          {error}
        </p>
      )}
      {!doc && busy === 'loading' && <p className="muted">RS-დან იტვირთება…</p>}
      {doc && <RsDocumentView document={doc} />}
      {canActivate && (
        <div className="rs-schedule">
          <Checkbox
            label="გააქტიურება მითითებულ დროს"
            checked={scheduled}
            disabled={working}
            onChange={(event) => setScheduled(event.target.checked)}
          />
          {scheduled && (
            <Field
              label="ტრანსპორტირების დაწყება"
              type="datetime-local"
              value={beginAt}
              disabled={working}
              onChange={(event) => setBeginAt(event.target.value)}
            />
          )}
        </div>
      )}
      <ConfirmDialog
        open={askCancel}
        danger
        busy={busy === 'cancel'}
        error={askCancel ? error : null}
        title={`${kindLabel}: ${cancelWord}`}
        message={
          status === 0
            ? 'შენახული დოკუმენტი RS-დან წაიშლება.'
            : waybill
              ? 'აქტიური ზედნადები RS-ზე გაუქმდება. ამის უკან დაბრუნება შეუძლებელია.'
              : 'საგადასახადო დოკუმენტი RS-დან წაიშლება. ამის უკან დაბრუნება შეუძლებელია.'
        }
        confirmLabel={cancelWord}
        cancelLabel="უკან"
        onConfirm={() => void run('cancel')}
        onCancel={() => setAskCancel(false)}
      />
    </Dialog>
  );
}
