import type { OldInstallationDto, OldInstallationSearchDto, RestoreResultDto } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Field } from '../../components/Field.tsx';
import { formatDateTime } from '../invoices/EmailHistoryCard.tsx';
import { RESTORED_KEY } from './BackupCard.tsx';

/** A folder as people paste it: Explorer's "Copy as path" adds quotes; the file itself may be pasted too. */
function cleanFolder(text: string): string {
  return text
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim()
    .replace(/[\\/]Billio\.cmd$/i, '');
}

/**
 * Brings the data over from an older Billio (the zip version started with Billio.cmd): database,
 * logos, signatures, stamps and the mail key, in one step. On a fresh install it searches at once.
 */
export function OldBillioCard({ searchAtOnce = false }: { searchAtOnce?: boolean }) {
  const [found, setFound] = useState<OldInstallationDto[] | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [chosen, setChosen] = useState<{ dir: string; modifiedAt: string | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const search = useCallback(async () => {
    setSearching(true);
    setSearchError(null);
    try {
      const result = await api.get<OldInstallationSearchDto>('/backups/old-installations');
      setFound(result.found);
      setIncomplete(result.incomplete);
    } catch (e) {
      setSearchError(errorMessage(e));
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (searchAtOnce) void search();
  }, [searchAtOnce, search]);

  const bringOver = async () => {
    if (!chosen) return;
    setImporting(true);
    setImportError(null);
    try {
      const result = await api.post<RestoreResultDto>('/backups/import-old', { dir: chosen.dir });
      sessionStorage.setItem(
        RESTORED_KEY,
        result.safetyBackup
          ? `მონაცემები გადმოვიდა ძველი Billio-დან: ${result.restoredFrom}. მანამდე არსებული მდგომარეობა შენახულია ასლად: ${result.safetyBackup}.`
          : `მონაცემები გადმოვიდა ძველი Billio-დან: ${result.restoredFrom}.`,
      );
      // Everything on screen may have changed: start over with the data brought in.
      window.location.reload();
    } catch (e) {
      setImportError(errorMessage(e));
      setImporting(false);
    }
  };

  return (
    <Card title="მონაცემები ძველი Billio-დან">
      <div className="stack">
        <p className="muted">
          თუ აქამდე Billio-ს ძველ ვერსიას (Billio.cmd) იყენებდი, აქედან ერთი ღილაკით გადმოიტან ყველაფერს: ინვოისებს, მყიდველებს, პროდუქტებს,
          ლოგოებს, ხელმოწერებს და პარამეტრებს. ძველი საქაღალდე უცვლელი რჩება. გადმოტანა ცვლის ამ პროგრამის მონაცემებს და არ აერთიანებს
          მათ, ამიტომ ეს სამუშაოს დაწყებამდე გააკეთე.
        </p>
        <div className="button-row">
          <Button variant="secondary" disabled={searching} onClick={() => void search()}>
            {searching ? 'იძებნება…' : found ? 'თავიდან მოძებნა' : 'ძველი Billio-ს მოძებნა'}
          </Button>
        </div>
        {searchError && (
          <p className="banner banner--error" role="alert">
            {searchError}
          </p>
        )}
        {found && found.length === 0 && (
          <p className="muted">
            {incomplete
              ? 'ძველი Billio ვერ მოიძებნა, თუმცა ყველა საქაღალდე ვერ შემოწმდა. თუ ის სხვაგან დევს, ქვემოთ ჩაწერე მისი საქაღალდე.'
              : 'ამ კომპიუტერზე ძველი Billio ვერ მოიძებნა. თუ ის სხვაგან დევს, ქვემოთ ჩაწერე მისი საქაღალდე.'}
          </p>
        )}
        {found && found.length > 0 && (
          <ul className="old-billio-list">
            {found.map((item) => (
              <li key={item.dir} className="old-billio-list__item">
                <div>
                  <p className="old-billio-list__dir">{item.dir}</p>
                  <p className="muted">ბოლო ცვლილება: {formatDateTime(item.modifiedAt)}</p>
                </div>
                <Button onClick={() => setChosen(item)}>გადმოტანა</Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="old-billio-manual"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const dir = cleanFolder(manual);
            if (dir) setChosen({ dir, modifiedAt: null });
          }}
        >
          <Field
            label="ან ჩაწერე ძველი Billio-ს საქაღალდე"
            value={manual}
            onChange={(event) => setManual(event.target.value)}
            placeholder="მაგ. C:\Users\შენი სახელი\Desktop\Billio"
            spellCheck={false}
            hint="საქაღალდე, სადაც Billio.cmd დევს."
          />
          <div className="button-row">
            <Button type="submit" variant="secondary" disabled={!manual.trim()}>
              გადმოტანა
            </Button>
          </div>
        </form>
      </div>
      <ConfirmDialog
        open={chosen !== null}
        title="მონაცემების გადმოტანა"
        message={`ამ პროგრამაში ახლა არსებული ყველა ინვოისი, მყიდველი, პროდუქტი და პარამეტრი წაიშლება და მათ ადგილს დაიკავებს ძველი Billio-ს მონაცემები (${chosen?.dir ?? ''}${chosen?.modifiedAt ? `, ბოლო ცვლილება: ${formatDateTime(chosen.modifiedAt)}` : ''}). მონაცემები არ ერთიანდება. ძველი Billio დახურე. გადმოტანამდე ახლანდელი მდგომარეობა ასლად შეინახება, ასე რომ საჭიროების შემთხვევაში დაბრუნება შეიძლება.`}
        confirmLabel={importing ? 'გადმოდის…' : 'გადმოტანა'}
        danger
        busy={importing}
        error={importError}
        onConfirm={() => void bringOver()}
        onCancel={() => {
          setChosen(null);
          setImportError(null);
        }}
      />
    </Card>
  );
}
