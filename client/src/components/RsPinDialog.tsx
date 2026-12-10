import type { RsPinRequiredBody } from '@billio/shared';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, setRsPinHandler } from '../api.ts';
import { useCompanies } from '../CompanyContext.tsx';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { Field } from './Field.tsx';

/**
 * App-wide window for the SMS code RS sends now and then: any request that RS turned down for want of
 * the code opens it, and is repeated once the code is accepted.
 */
export function RsPinDialog() {
  const { activeCompanyId } = useCompanies();
  const [asked, setAsked] = useState<RsPinRequiredBody | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Several requests may hit the same demand at once: they all wait for the one answer.
  const pending = useRef<{ promise: Promise<boolean>; resolve: (accepted: boolean) => void } | null>(null);

  useEffect(() => {
    setRsPinHandler((body) => {
      if (!pending.current) {
        let resolve!: (accepted: boolean) => void;
        const promise = new Promise<boolean>((done) => (resolve = done));
        pending.current = { promise, resolve };
        setPin('');
        setError(null);
        setAsked(body);
      }
      return pending.current.promise;
    });
    return () => setRsPinHandler(null);
  }, []);

  const finish = (accepted: boolean) => {
    pending.current?.resolve(accepted);
    pending.current = null;
    setAsked(null);
  };

  const submit = async () => {
    const code = pin.trim();
    if (!/^\d{4,8}$/.test(code)) {
      setError('ჩაწერე SMS-ით მოსული კოდი (4–8 ციფრი).');
      return;
    }
    if (activeCompanyId === null) return finish(false);
    setBusy(true);
    setError(null);
    try {
      await api.post(`/companies/${activeCompanyId}/rs/pin`, { pin: code });
      finish(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={asked !== null}
      busy={busy}
      title="RS-ის SMS კოდი"
      description={
        asked?.maskedMobile
          ? `RS-მა კოდი გაგზავნა ნომერზე ${asked.maskedMobile}. ჩაწერე ის, რომ მოქმედება გაგრძელდეს.`
          : 'RS-მა SMS კოდი გაგზავნა. ჩაწერე ის, რომ მოქმედება გაგრძელდეს.'
      }
      onSubmit={() => void submit()}
      onClose={() => finish(false)}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => finish(false)}>
            გაუქმება
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'მოწმდება…' : 'დადასტურება'}
          </Button>
        </>
      }
    >
      <Field
        label="SMS კოდი"
        value={pin}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={8}
        onChange={(event) => setPin(event.target.value)}
        error={error ?? undefined}
      />
    </Dialog>
  );
}
