import type { BackupFileDto, BackupKind, BackupStateDto, RestoreResultDto } from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { useCompanies } from '../../CompanyContext.tsx';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Table, type TableColumn } from '../../components/Table.tsx';
import { formatDateTime } from '../invoices/EmailHistoryCard.tsx';
import '../invoices/invoices.css';

const KIND_LABEL: Record<BackupKind, string> = {
  manual: 'ხელით',
  auto: 'ავტომატური',
  'before-restore': 'აღდგენამდე',
};

/** Shown once after the page reloads following a restore. */
export const RESTORED_KEY = 'billio:restored';

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} კბ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} მბ`;
}

type RestoreSource = { kind: 'saved'; file: BackupFileDto } | { kind: 'upload'; file: File };

/** App-wide (not per company): the whole database and all images in one file. */
export function BackupCard() {
  const { refreshBackupWarning } = useCompanies();
  const [state, setState] = useState<BackupStateDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(() => {
    const text = sessionStorage.getItem(RESTORED_KEY);
    if (text) sessionStorage.removeItem(RESTORED_KEY);
    return text ? { kind: 'success', text } : null;
  });
  const [restoreFrom, setRestoreFrom] = useState<RestoreSource | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .get<BackupStateDto>('/backups')
      .then(setState)
      .catch((e) => setLoadError(errorMessage(e)));
  }, []);

  const create = async () => {
    setCreating(true);
    setBanner(null);
    try {
      const file = await api.post<BackupFileDto>('/backups', {});
      setState(await api.get<BackupStateDto>('/backups'));
      void refreshBackupWarning();
      setBanner({ kind: 'success', text: `ასლი შეიქმნა: ${file.name}` });
    } catch (e) {
      setBanner({ kind: 'error', text: errorMessage(e) });
    } finally {
      setCreating(false);
    }
  };

  const restore = async () => {
    if (!restoreFrom) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      const result =
        restoreFrom.kind === 'saved'
          ? await api.post<RestoreResultDto>(`/backups/files/${encodeURIComponent(restoreFrom.file.name)}/restore`, {})
          : await api.upload<RestoreResultDto>(`/backups/restore?name=${encodeURIComponent(restoreFrom.file.name)}`, restoreFrom.file, 'POST');
      // Everything on screen may have changed: start over with the restored data.
      sessionStorage.setItem(
        RESTORED_KEY,
        result.safetyBackup
          ? `მონაცემები აღდგა ასლიდან: ${result.restoredFrom}. აღდგენამდე არსებული მდგომარეობა შენახულია ასლად: ${result.safetyBackup}.`
          : `მონაცემები აღდგა ასლიდან: ${result.restoredFrom}. წინა მონაცემები დაზიანებული იყო და მათი ასლი ვერ შეიქმნა.`,
      );
      window.location.reload();
    } catch (e) {
      setRestoreError(errorMessage(e));
      setRestoring(false);
    }
  };

  const columns: TableColumn<BackupFileDto>[] = [
    { key: 'date', header: 'თარიღი', width: '150px', render: (file) => formatDateTime(file.createdAt) },
    { key: 'kind', header: 'სახეობა', width: '120px', render: (file) => KIND_LABEL[file.kind] },
    { key: 'size', header: 'ზომა', align: 'right', width: '90px', render: (file) => formatSize(file.size) },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (file) => (
        <div className="backup-actions">
          <a className="link-button" href={`/api/backups/files/${encodeURIComponent(file.name)}`} download>
            ჩამოტვირთვა
          </a>
          <button type="button" className="link-button" onClick={() => setRestoreFrom({ kind: 'saved', file })}>
            აღდგენა
          </button>
        </div>
      ),
    },
  ];

  const source = restoreFrom?.kind === 'saved' ? formatDateTime(restoreFrom.file.createdAt) : restoreFrom?.file.name;

  return (
    <Card title="სარეზერვო ასლი">
      <div className="stack">
        <p className="muted">
          ასლი ერთი ფაილია: ყველა კომპანიის მონაცემები, ლოგოები, ხელმოწერები და ბეჭდები. ავტომატური ასლი იქმნება დღეში ერთხელ, როცა
          პროგრამა ჩართულია; ინახება ბოლო {state?.autoKept ?? 14}. ხელით შექმნილი ასლები არ იშლება.
        </p>
        {loadError && (
          <p className="banner banner--error" role="alert">
            {loadError}
          </p>
        )}
        {state && (
          <AutoSaveField
            label="ასლების საქაღალდე"
            value={state.dir === state.defaultDir ? '' : state.dir}
            placeholder={state.defaultDir}
            spellCheck={false}
            hint={`ცარიელი: ${state.defaultDir}`}
            onSave={async (dir) => {
              setState(await api.put<BackupStateDto>('/backups/dir', { dir }));
              // A new folder may have fixed a failing automatic backup: update the warning on every page.
              void refreshBackupWarning();
            }}
          />
        )}
        <div className="backup-buttons">
          <Button onClick={() => void create()} disabled={creating || !state}>
            {creating ? 'იქმნება…' : 'ასლის შექმნა'}
          </Button>
          <Button variant="secondary" onClick={() => fileInput.current?.click()}>
            აღდგენა ფაილიდან…
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) setRestoreFrom({ kind: 'upload', file });
            }}
          />
        </div>
        {banner && (
          <p className={banner.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={banner.kind === 'error' ? 'alert' : 'status'}>
            {banner.text}
          </p>
        )}
        {state?.autoWarning && (
          <p className="banner banner--error" role="alert">
            {state.autoWarning}
          </p>
        )}
        {state && (
          <p className="muted">
            ბოლო ავტომატური ასლი: {state.lastAutoBackupAt ? formatDateTime(state.lastAutoBackupAt) : 'ჯერ არ შექმნილა'}
          </p>
        )}
      </div>
      {state && (
        <div className="backup-list">
          <Table
            columns={columns}
            rows={state.files}
            rowKey={(file) => file.name}
            minWidth={520}
            empty={<p className="muted">ამ საქაღალდეში ასლი ჯერ არ არის.</p>}
          />
        </div>
      )}
      <ConfirmDialog
        open={restoreFrom !== null}
        title="აღდგენა ასლიდან"
        message={`ყველა მიმდინარე მონაცემი შეიცვლება ასლის მონაცემებით (${source ?? ''}). ამ ასლის შემდეგ შეტანილი ცვლილებები გაქრება. აღდგენამდე მიმდინარე მდგომარეობაც შეინახება ასლად, ასე რომ შეცდომის შემთხვევაში დაბრუნება შეიძლება.`}
        confirmLabel={restoring ? 'აღდგება…' : 'აღდგენა'}
        danger
        busy={restoring}
        error={restoreError}
        onConfirm={() => void restore()}
        onCancel={() => {
          setRestoreFrom(null);
          setRestoreError(null);
        }}
      />
    </Card>
  );
}
