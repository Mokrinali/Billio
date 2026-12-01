import { useEffect, useState } from 'react';
import { saveHint, useSaveState } from '../useSaveState.ts';
import { Checkbox } from './Checkbox.tsx';

interface AutoSaveCheckboxProps {
  label: string;
  checked: boolean;
  onSave: (checked: boolean) => Promise<unknown>;
  hint?: string;
}

/** A checkbox that flips at once and saves; it flips back if the save fails. */
export function AutoSaveCheckbox({ label, checked, onSave, hint }: AutoSaveCheckboxProps) {
  const [value, setValue] = useState(checked);
  const save = useSaveState();

  useEffect(() => setValue(checked), [checked]);

  return (
    <Checkbox
      label={label}
      checked={value}
      disabled={save.status === 'saving'}
      onChange={async (event) => {
        const next = event.target.checked;
        setValue(next);
        const ok = await save.run(() => onSave(next));
        if (!ok) setValue(!next);
      }}
      message={save.error ?? saveHint(save, hint)}
      error={Boolean(save.error)}
    />
  );
}
