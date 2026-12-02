import { displayToIso, isoToDisplay } from '@billio/shared';
import { useEffect, useState } from 'react';
import { Field } from './Field.tsx';

interface DateFieldProps {
  label: string;
  /** YYYY-MM-DD, or null when empty */
  value: string | null;
  onChange: (iso: string | null) => void;
  /**
   * Told whenever the typed text stops or starts being a valid date. While it is invalid, `value`
   * still holds the last valid date, so a form must not save until this reports false again.
   */
  onInvalidChange?: (invalid: boolean) => void;
  /** Empty is allowed (e.g. an optional due date). */
  optional?: boolean;
  hint?: string;
  error?: string;
  badge?: string;
}

export const DATE_FORMAT_ERROR = 'ჩაწერე ასე: დდ.თთ.წწწწ';

/** Date typed as dd.mm.yyyy, which is how dates are shown everywhere in Billio. */
export function DateField({ label, value, onChange, onInvalidChange, optional, hint, error, badge }: DateFieldProps) {
  const [text, setText] = useState(value ? isoToDisplay(value) : '');
  const [localError, setLocalError] = useState<string | null>(null);

  // Follow changes from outside (e.g. a loaded invoice or a period preset): what is shown is valid again.
  const [shownValue, setShownValue] = useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    if (value !== displayToIso(text)) {
      setText(value ? isoToDisplay(value) : '');
      setLocalError(null);
    }
  }

  const invalid = text.trim() !== '' && displayToIso(text) === null;
  useEffect(() => {
    onInvalidChange?.(invalid);
  }, [invalid, onInvalidChange]);
  // A form that unmounts the field must not stay blocked by it.
  useEffect(() => () => onInvalidChange?.(false), [onInvalidChange]);

  const commit = (input: string) => {
    if (input.trim() === '') {
      setLocalError(optional ? null : 'თარიღი სავალდებულოა');
      onChange(null);
      return;
    }
    const iso = displayToIso(input);
    if (!iso) {
      setLocalError(DATE_FORMAT_ERROR);
      return;
    }
    setLocalError(null);
    setText(isoToDisplay(iso));
    onChange(iso);
  };

  return (
    <Field
      label={badge ? `${label} · ${badge}` : label}
      value={text}
      placeholder="დდ.თთ.წწწწ"
      inputMode="numeric"
      onChange={(event) => {
        setText(event.target.value);
        // Cleared: tell the form now, not on blur, so Enter cannot save the previous date.
        if (event.target.value.trim() === '') {
          onChange(null);
          return;
        }
        const iso = displayToIso(event.target.value);
        if (iso) {
          setLocalError(null);
          onChange(iso);
        }
      }}
      onBlur={(event) => commit(event.target.value)}
      error={localError ?? error}
      hint={hint}
    />
  );
}
