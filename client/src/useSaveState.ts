import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api.ts';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface SaveState {
  status: SaveStatus;
  error: string | null;
  /** Runs a save and tracks its progress. Resolves to true when it succeeded. */
  run: (save: () => Promise<unknown>) => Promise<boolean>;
  reset: () => void;
}

/** Tracks one field's save: "saving", then "saved" for a moment, or an error message. */
export function useSaveState(): SaveState {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const run = useCallback(async (save: () => Promise<unknown>) => {
    clearTimeout(timer.current);
    setStatus('saving');
    setError(null);
    try {
      await save();
      setStatus('saved');
      timer.current = setTimeout(() => setStatus('idle'), 2000);
      return true;
    } catch (e) {
      setStatus('error');
      setError(errorMessage(e));
      return false;
    }
  }, []);

  /** Forget a failed attempt, e.g. when the user put the saved value back. */
  const reset = useCallback(() => {
    setStatus((current) => (current === 'error' ? 'idle' : current));
    setError(null);
  }, []);

  return { status, error, run, reset };
}

/** The text shown under a field for its save state, or the field's normal hint. */
export function saveHint(state: Pick<SaveState, 'status'>, hint?: string): string | undefined {
  if (state.status === 'saving') return 'ინახება…';
  if (state.status === 'saved') return 'შენახულია ✓';
  return hint;
}
