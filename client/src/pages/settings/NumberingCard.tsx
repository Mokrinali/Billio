import { formatDocNumber, NUMBERING_LIMITS, type NumberingDto } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { AutoSaveSelect } from '../../components/AutoSaveSelect.tsx';
import { AutoSaveCheckbox } from '../../components/AutoSaveCheckbox.tsx';
import { Card } from '../../components/Card.tsx';

const digitOptions = Array.from({ length: NUMBERING_LIMITS.maxDigits }, (_, index) => {
  const digits = index + 1;
  return { value: String(digits), label: `${digits} (${formatDocNumber('', 7, digits)})` };
});

export function NumberingCard({ companyId }: { companyId: number }) {
  const [numbering, setNumbering] = useState<NumberingDto | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draftPrefix, setDraftPrefix] = useState<string | null>(null);
  const [draftNext, setDraftNext] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<NumberingDto>(`/companies/${companyId}/numbering`)
      .then(setNumbering)
      .catch((e) => setLoadError(errorMessage(e)));
  }, [companyId]);

  const patch = useCallback(
    async (changes: Partial<NumberingDto>) => {
      const updated = await api.patch<NumberingDto>(`/companies/${companyId}/numbering`, changes);
      setNumbering(updated);
      setDraftPrefix(null);
      setDraftNext(null);
    },
    [companyId],
  );

  if (loadError) {
    return (
      <Card title="ინვოისის ნუმერაცია">
        <p className="field__message field__message--error">{loadError}</p>
      </Card>
    );
  }
  if (!numbering) {
    return (
      <Card title="ინვოისის ნუმერაცია">
        <p className="muted">იტვირთება…</p>
      </Card>
    );
  }

  // Live preview while typing; falls back to the server's preview once saved.
  const nextTyped = draftNext === null ? null : Number(draftNext.trim());
  const preview =
    draftPrefix === null && draftNext === null
      ? numbering.preview
      : formatDocNumber(
          draftPrefix ?? numbering.prefix,
          nextTyped !== null && Number.isInteger(nextTyped) && nextTyped > 0 ? nextTyped : numbering.nextNumber,
          numbering.digits,
          new Date().getFullYear(),
        );

  return (
    <Card title="ინვოისის ნუმერაცია">
      <div className="stack">
        <div className="form-grid">
          <AutoSaveField
            label="პრეფიქსი"
            value={numbering.prefix}
            hint={`{YYYY} ჩაიწერება მიმდინარე წლით: INV-{YYYY}- → INV-${new Date().getFullYear()}-`}
            maxLength={NUMBERING_LIMITS.prefixMaxLength}
            spellCheck={false}
            onDraftChange={setDraftPrefix}
            onSave={(prefix) => patch({ prefix })}
          />
          <AutoSaveField
            label="შემდეგი ნომერი"
            value={String(numbering.nextNumber)}
            hint="ყოველ ახალ ინვოისზე +1"
            inputMode="numeric"
            onDraftChange={setDraftNext}
            onSave={(value) => patch({ nextNumber: Number(value) })}
          />
          <AutoSaveSelect
            label="ციფრების რაოდენობა"
            value={String(numbering.digits)}
            options={digitOptions}
            hint="ნაკლები ციფრი ნულებით ივსება"
            onSave={(value) => patch({ digits: Number(value) })}
          />
        </div>
        <AutoSaveCheckbox
          label="ნუმერაცია ყოველი წლის დასაწყისში განულდეს"
          checked={numbering.yearlyReset}
          hint="1 იანვრიდან ნუმერაცია 1-დან დაიწყება"
          onSave={(yearlyReset) => patch({ yearlyReset })}
        />
        <div className="number-preview" aria-live="polite">
          <span className="number-preview__label">შემდეგი ინვოისის ნომერი</span>
          <span className="number-preview__value">{preview}</span>
        </div>
      </div>
    </Card>
  );
}
