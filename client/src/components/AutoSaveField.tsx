import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { saveHint, useSaveState } from '../useSaveState.ts';
import { Field } from './Field.tsx';

interface AutoSaveFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> {
  label: string;
  /** The saved value. */
  value: string;
  /** Saves the new value. A rejected promise shows its message under the field. */
  onSave: (value: string) => Promise<unknown>;
  hint?: string;
  /** Called on every keystroke, e.g. for a live preview. */
  onDraftChange?: (value: string) => void;
}

/** A text field that saves itself when the user leaves it (or presses Enter). */
export function AutoSaveField({ label, value, onSave, hint, onDraftChange, ...rest }: AutoSaveFieldProps) {
  const [draft, setDraft] = useState(value);
  const save = useSaveState();

  // Follow the saved value when it changes from outside (e.g. after the server normalised it).
  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = async () => {
    const next = draft.trim();
    if (next === value) {
      if (draft !== value) setDraft(value);
      // Back to what is saved: an error about a different value no longer applies.
      save.reset();
      return;
    }
    await save.run(() => onSave(next));
  };

  return (
    <Field
      label={label}
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
        onDraftChange?.(event.target.value);
      }}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      error={save.error ?? undefined}
      hint={saveHint(save, hint)}
      {...rest}
    />
  );
}
