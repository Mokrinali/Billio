import { saveHint, useSaveState } from '../useSaveState.ts';
import { Select, type SelectOption } from './Select.tsx';

interface AutoSaveSelectProps {
  label: string;
  value: string;
  options: SelectOption[];
  onSave: (value: string) => Promise<unknown>;
  placeholder?: string;
  hint?: string;
}

/** A dropdown that saves as soon as a new option is chosen. */
export function AutoSaveSelect({ label, value, options, onSave, placeholder, hint }: AutoSaveSelectProps) {
  const save = useSaveState();
  return (
    <Select
      label={label}
      value={value}
      options={options}
      placeholder={placeholder}
      onChange={(event) => void save.run(() => onSave(event.target.value))}
      error={save.error ?? undefined}
      hint={saveHint(save, hint)}
    />
  );
}
