import { displayToIso, isoToDisplay } from '@billio/shared';
import { useState } from 'react';
import { Field } from './Field.tsx';

interface DateFieldProps {
  label: string;
  /** YYYY-MM-DD, or null when empty */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Empty is allowed (e.g. an optional due date). */
  optional?: boolean;
  hint?: string;
  error?: string;
  badge?: string;
}

/** Date typed as dd.mm.yyyy, which is how dates are shown everywhere in Billio. */
export function DateField({ label, value, onChange, optional, hint, error, badge }: DateFieldProps) {
  const [text, setText] = useState(value ? isoToDisplay(value) : '');
  const [localError, setLocalError] = useState<string | null>(null);

  // Follow changes from outside (e.g. a loaded invoice).
  const [shownValue, setShownValue] = useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    if (value !== displayToIso(text)) setText(value ? isoToDisplay(value) : '');
  }

  const commit = (input: string) => {
    if (input.trim() === '') {
      setLocalError(optional ? null : 'თარიღი სავალდებულოა');
      onChange(null);
      return;
    }
    const iso = displayToIso(input);
    if (!iso) {
      setLocalError('ჩაწერე ასე: დდ.თთ.წწწწ');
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
