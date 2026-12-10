import { useState } from 'react';
import { saveHint, useSaveState } from '../useSaveState.ts';
import { Field } from './Field.tsx';

interface SecretFieldProps {
  label: string;
  /** A value is stored already (it is never sent back to the page). */
  isSet: boolean;
  /** Saves a new value; an empty string removes the stored one. */
  onSave: (value: string) => Promise<void>;
}

/** A write-only password: saved encrypted and never shown again. */
export function SecretField({ label, isSet, onSave }: SecretFieldProps) {
  const [draft, setDraft] = useState('');
  const save = useSaveState();

  const commit = async () => {
    if (draft === '') return;
    if (await save.run(() => onSave(draft))) setDraft('');
  };

  return (
    <div className="stack password-field">
      <Field
        label={label}
        type="password"
        autoComplete="new-password"
        value={draft}
        placeholder={isSet ? '•••••••• (შენახულია)' : ''}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        error={save.error ?? undefined}
        hint={saveHint(
          save,
          isSet ? 'შენახულია დაშიფრულად. შესაცვლელად ჩაწერე ახალი.' : 'ინახება დაშიფრულად და აქ აღარ გამოჩნდება',
        )}
      />
      {isSet && (
        <button type="button" className="link-button link-button--small" onClick={() => void save.run(() => onSave(''))}>
          პაროლის წაშლა
        </button>
      )}
    </div>
  );
}
