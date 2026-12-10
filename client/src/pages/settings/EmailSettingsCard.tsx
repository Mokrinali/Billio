import { isEmail, type CompanyDto, type CompanyPatch } from '@billio/shared';
import { useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { Field } from '../../components/Field.tsx';
import { SecretField } from '../../components/SecretField.tsx';

interface EmailSettingsCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

/** The company's outgoing mail server, and a test message to check it. */
export function EmailSettingsCard({ company, onPatch }: EmailSettingsCardProps) {
  return (
    <Card title="მეილის გაგზავნა">
      <div className="stack">
        <p className="muted">
          ინვოისები იგზავნება შენი საფოსტო ანგარიშიდან (SMTP). Gmail: სერვერი smtp.gmail.com, პორტი 587, პაროლად კი Google-ის
          ანგარიშში შექმნილი „App password“.
        </p>
        <div className="form-grid">
          <AutoSaveField
            label="SMTP სერვერი"
            value={company.smtpHost}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            hint="მაგ. smtp.gmail.com"
            onSave={(smtpHost) => onPatch({ smtpHost })}
          />
          <AutoSaveField
            label="პორტი"
            value={company.smtpPort === null ? '' : String(company.smtpPort)}
            inputMode="numeric"
            hint="ჩვეულებრივ 587 (STARTTLS) ან 465 (SSL)"
            onSave={async (text) => {
              if (text === '') return onPatch({ smtpPort: null });
              if (!/^\d+$/.test(text)) throw new Error('პორტი უნდა იყოს რიცხვი');
              return onPatch({ smtpPort: Number(text) });
            }}
          />
          <AutoSaveField
            label="მომხმარებელი"
            value={company.smtpUser}
            autoComplete="off"
            spellCheck={false}
            hint="ჩვეულებრივ შენი მეილის მისამართი"
            onSave={(smtpUser) => onPatch({ smtpUser })}
          />
          <SecretField
            label="პაროლი"
            isSet={company.smtpPasswordSet}
            onSave={(smtpPassword) => onPatch({ smtpPassword })}
          />
          <AutoSaveField
            label="გამგზავნის სახელი"
            value={company.smtpFromName}
            hint={`ცარიელი: ${company.name}`}
            onSave={(smtpFromName) => onPatch({ smtpFromName })}
          />
        </div>
        <TestEmail company={company} />
      </div>
    </Card>
  );
}

function TestEmail({ company }: { company: CompanyDto }) {
  const [to, setTo] = useState(() => company.email || (isEmail(company.smtpUser) ? company.smtpUser : ''));
  const [state, setState] = useState<{ kind: 'sending' } | { kind: 'success' | 'error'; text: string } | null>(null);

  const send = async () => {
    if (!isEmail(to.trim())) {
      setState({ kind: 'error', text: 'მიუთითე სწორი მეილი, სადაც სატესტო წერილი მოვა.' });
      return;
    }
    setState({ kind: 'sending' });
    try {
      await api.post(`/companies/${company.id}/smtp/test`, { to: to.trim() });
      setState({ kind: 'success', text: `სატესტო მეილი გაიგზავნა: ${to.trim()}. შეამოწმე საფოსტო ყუთი (სპამის საქაღალდეც).` });
    } catch (e) {
      setState({ kind: 'error', text: errorMessage(e) });
    }
  };

  return (
    <div className="sub-card">
      <div className="test-email">
        <Field
          label="სატესტო მეილის მიმღები"
          type="email"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void send();
          }}
        />
        <Button variant="secondary" disabled={state?.kind === 'sending'} onClick={() => void send()}>
          {state?.kind === 'sending' ? 'იგზავნება…' : 'სატესტო მეილის გაგზავნა'}
        </Button>
      </div>
      {state && state.kind !== 'sending' && (
        <p className={state.kind === 'error' ? 'banner banner--error' : 'banner banner--success'} role={state.kind === 'error' ? 'alert' : 'status'}>
          {state.text}
        </p>
      )}
    </div>
  );
}
