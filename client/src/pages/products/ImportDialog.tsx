import {
  formatMoney,
  guessImportMapping,
  IMPORT_FIELD_LABEL,
  IMPORT_FIELDS,
  type ImportField,
  type ImportResultRow,
  type ProductImportResult,
  type SheetDto,
} from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/Select.tsx';
import { VAT_MODE_LABEL } from '../../labels.ts';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PREVIEW_ROWS = 100;
const REQUIRED: ImportField[] = ['name', 'price'];

const STATUS_LABEL: Record<ImportResultRow['status'], string> = {
  create: 'ახალი',
  update: 'განახლდება',
  unchanged: 'უცვლელი',
  error: 'შეცდომა',
};

type Mapping = Partial<Record<ImportField, number>>;

interface ImportDialogProps {
  open: boolean;
  companyId: number;
  onClose: () => void;
  /** Called after products were saved. */
  onImported: () => void;
}

export function ImportDialog({ open, companyId, onClose, onImported }: ImportDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [sheet, setSheet] = useState<SheetDto | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [preview, setPreview] = useState<ProductImportResult | null>(null);
  const [done, setDone] = useState<ProductImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [shownFor, setShownFor] = useState(open);
  if (shownFor !== open) {
    setShownFor(open);
    if (open) {
      setFileName('');
      setSheet(null);
      setMapping({});
      setPreview(null);
      setDone(null);
      setError(null);
    }
  }

  const missing = REQUIRED.filter((field) => mapping[field] === undefined);

  const buildRows = () =>
    sheet!.rows.map(({ row, cells }) => ({
      row,
      raw: Object.fromEntries(
        IMPORT_FIELDS.filter((field) => mapping[field] !== undefined).map((field) => [field, cells[mapping[field]!] ?? null]),
      ),
    }));

  // Preview (dry run) whenever the column mapping changes.
  useEffect(() => {
    // The old preview belongs to the old mapping: never import with numbers the user has not seen.
    setPreview(null);
    if (!sheet || missing.length > 0) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .post<ProductImportResult>(`/companies/${companyId}/products/import`, { rows: buildRows(), dryRun: true })
        .then((result) => {
          if (cancelled) return;
          setPreview(result);
          setError(null);
        })
        .catch((e) => !cancelled && setError(errorMessage(e)));
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // buildRows reads only sheet and mapping, which are listed.
  }, [sheet, mapping, companyId, missing.length]);

  const readFile = async (file: File) => {
    setError(null);
    if (!/\.xlsx$/i.test(file.name)) {
      setError('საჭიროა Excel-ის .xlsx ფაილი. ძველი .xls ჯერ შეინახე .xlsx-ად.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('ფაილი ძალიან დიდია. მაქსიმუმ 5 მბ.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.upload<SheetDto>(`/companies/${companyId}/products/import/read`, file, 'POST');
      if (result.rows.length === 0) {
        setError('ფაილში სათაურის ქვემოთ მონაცემები არ არის.');
        return;
      }
      setFileName(file.name);
      setSheet(result);
      setMapping(guessImportMapping(result.headers));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<ProductImportResult>(`/companies/${companyId}/products/import`, {
        rows: buildRows(),
        dryRun: false,
      });
      setDone(result);
      onImported();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toSave = preview ? preview.created + preview.updated : 0;
  const errorRows = preview?.rows.filter((row) => row.status === 'error') ?? [];

  let actions;
  if (done) {
    actions = <Button onClick={onClose}>დახურვა</Button>;
  } else if (sheet) {
    actions = (
      <>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          გაუქმება
        </Button>
        <Button onClick={() => void runImport()} disabled={busy || toSave === 0}>
          იმპორტი ({toSave})
        </Button>
      </>
    );
  } else {
    actions = (
      <Button variant="secondary" onClick={onClose}>
        გაუქმება
      </Button>
    );
  }

  return (
    <Dialog open={open} wide busy={busy} title="იმპორტი Excel-იდან" onClose={onClose} actions={actions}>
      {done ? (
        <div className="import-done" role="status">
          <p className="import-done__title">იმპორტი დასრულდა</p>
          <ul className="import-summary">
            <li>დაემატა: {done.created}</li>
            <li>განახლდა: {done.updated}</li>
            <li>უცვლელი: {done.unchanged}</li>
            {done.failed > 0 && <li>გამოტოვდა შეცდომის გამო: {done.failed}</li>}
          </ul>
        </div>
      ) : !sheet ? (
        <div className="stack">
          <p className="muted">
            ატვირთე .xlsx ფაილი, სადაც პირველ სტრიქონში სათაურებია (დასახელება, ფასი და ა.შ.), ქვემოთ კი თითო სტრიქონში ერთი
            პროდუქტი. შენახვამდე ნახავ, რა დაემატება.
          </p>
          <div className="button-row">
            <Button disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? 'იკითხება…' : 'ფაილის არჩევა'}
            </Button>
            <a className="button button--secondary" href="/api/product-template.xlsx" download>
              ნიმუშის ჩამოტვირთვა
            </a>
          </div>
          <input
            ref={inputRef}
            type="file"
            hidden
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="Excel ფაილის არჩევა"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void readFile(file);
            }}
          />
        </div>
      ) : (
        <div className="stack">
          <p className="muted">
            ფაილი: <b>{fileName}</b>, სტრიქონები: {sheet.rows.length}. მიუთითე, რომელ სვეტშია თითოეული ველი.
          </p>
          <div className="form-grid import-mapping">
            {IMPORT_FIELDS.map((field) => (
              <Select
                key={field}
                label={`${IMPORT_FIELD_LABEL[field]}${REQUIRED.includes(field) ? ' *' : ''}`}
                value={mapping[field] === undefined ? '' : String(mapping[field])}
                placeholder="— არ არის —"
                options={sheet.headers.map((header, index) => ({ value: String(index), label: header }))}
                onChange={(event) => {
                  const value = event.target.value;
                  setMapping((current) => ({ ...current, [field]: value === '' ? undefined : Number(value) }));
                }}
                error={REQUIRED.includes(field) && mapping[field] === undefined ? 'აირჩიე სვეტი' : undefined}
              />
            ))}
          </div>

          {preview && (
            <>
              <ul className="import-summary import-summary--inline" aria-label="შეჯამება">
                <li className="pill pill--primary">ახალი: {preview.created}</li>
                <li className="pill pill--primary">განახლდება: {preview.updated}</li>
                <li className="pill pill--muted">უცვლელი: {preview.unchanged}</li>
                {preview.failed > 0 && <li className="pill pill--error">შეცდომა: {preview.failed}</li>}
              </ul>

              {errorRows.length > 0 && (
                <div className="notice" role="alert">
                  <p>
                    <b>შეცდომიანი სტრიქონები ({errorRows.length})</b> არ შეინახება. გაასწორე ფაილში და ატვირთე თავიდან, ან
                    დანარჩენი შეინახე ახლა.
                  </p>
                  <ul className="import-errors">
                    {errorRows.slice(0, 50).map((row) => (
                      <li key={row.row}>
                        სტრიქონი {row.row}: {row.errors?.join('; ')}
                      </li>
                    ))}
                    {errorRows.length > 50 && <li>… და კიდევ {errorRows.length - 50}</li>}
                  </ul>
                </div>
              )}

              <div className="table-scroll import-preview">
                <table className="table" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th scope="col">სტრ.</th>
                      <th scope="col">დასახელება</th>
                      <th scope="col">ერთეული</th>
                      <th scope="col" className="table__cell--right">
                        ფასი
                      </th>
                      <th scope="col">დღგ</th>
                      <th scope="col">სტატუსი</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, PREVIEW_ROWS).map((row) => (
                      <tr key={row.row} className={row.status === 'error' ? 'import-row--error' : undefined}>
                        <td>{row.row}</td>
                        {row.value ? (
                          <>
                            <td>{row.value.name}</td>
                            <td>{row.value.unit || '—'}</td>
                            <td className="table__cell--right">{formatMoney(row.value.price, row.value.currency)}</td>
                            <td>{VAT_MODE_LABEL[row.value.vatMode]}</td>
                          </>
                        ) : (
                          <td colSpan={4}>{row.errors?.join('; ')}</td>
                        )}
                        <td>
                          <span className={`import-status import-status--${row.status}`}>{STATUS_LABEL[row.status]}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.rows.length > PREVIEW_ROWS && (
                <p className="muted">
                  ნაჩვენებია {PREVIEW_ROWS} სტრიქონი {preview.rows.length}-დან. იმპორტდება ყველა.
                </p>
              )}
            </>
          )}
          <div>
            <Button variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
              სხვა ფაილის არჩევა
            </Button>
            <input
              ref={inputRef}
              type="file"
              hidden
              accept=".xlsx"
              aria-label="სხვა Excel ფაილის არჩევა"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void readFile(file);
              }}
            />
          </div>
        </div>
      )}
      {error && (
        <p className="field__message field__message--error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
