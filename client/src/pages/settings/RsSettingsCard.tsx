import type { CompanyDto, CompanyPatch, RsCheckDto } from '@billio/shared';
import { useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { SecretField } from '../../components/SecretField.tsx';

interface RsSettingsCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

/** Access to RS.ge for waybills and tax documents, and a button that tries it. */
export function RsSettingsCard({ company, onPatch }: RsSettingsCardProps) {
  const enabled = company.rsWaybillEnabled || company.rsTaxDocumentEnabled;
  return (
    <Card title="RS.ge (ზედნადები, საგადასახადო დოკუმენტი)">
      <div className="stack">
        <p className="muted">
          შევსების შემდეგ დადასტურებული ინვოისიდან შეძლებ ზედნადების და საგადასახადო დოკუმენტის გამოწერას, მენიუში კი
          გამოჩნდება „RS“. პაროლები ინახება დაშიფრულად.
        </p>

        <h3 className="sub-card__title">საგადასახადო დოკუმენტი: RS-ის მომხმარებელი</h3>
        <div className="form-grid">
          <AutoSaveField
            label="მომხმარებელი"
            value={company.rsUser}
            autoComplete="off"
            spellCheck={false}
            hint="რითაც rs.ge-ზე შედიხარ"
            onSave={(rsUser) => onPatch({ rsUser })}
          />
          <SecretField label="პაროლი" isSet={company.rsPasswordSet} onSave={(rsPassword) => onPatch({ rsPassword })} />
        </div>

        <h3 className="sub-card__title">ზედნადები: სერვისის მომხმარებელი</h3>
        <p className="muted">
          შექმენი ერთხელ{' '}
          <a href="https://eservices.rs.ge" target="_blank" rel="noopener noreferrer">
            rs.ge-ზე
          </a>{' '}
          (ზედნადებები → სერვისის მომხმარებელი), IP მისამართის გარეშე. ჩაწერე ისე, როგორც RS
          აჩვენებს, მაგ. „USER:206322102“.
        </p>
        <div className="form-grid">
          <AutoSaveField
            label="სერვისის მომხმარებელი"
            value={company.rsServiceUser}
            autoComplete="off"
            spellCheck={false}
            onSave={(rsServiceUser) => onPatch({ rsServiceUser })}
          />
          <SecretField
            label="სერვისის პაროლი"
            isSet={company.rsServicePasswordSet}
            onSave={(rsServicePassword) => onPatch({ rsServicePassword })}
          />
          <AutoSaveField
            label="გატანის მისამართი"
            value={company.rsStartAddress}
            className="form-grid__wide"
            hint="საიდანაც გადის საქონელი; ყველა დოკუმენტში ჩაიწერება"
            onSave={(rsStartAddress) => onPatch({ rsStartAddress })}
          />
        </div>

        {enabled && <CheckAccess companyId={company.id} />}
      </div>
    </Card>
  );
}

function CheckAccess({ companyId }: { companyId: number }) {
  const [state, setState] = useState<{ kind: 'checking' } | { kind: 'done'; result: RsCheckDto } | { kind: 'error'; text: string } | null>(
    null,
  );

  const check = async () => {
    setState({ kind: 'checking' });
    try {
      setState({ kind: 'done', result: await api.get<RsCheckDto>(`/companies/${companyId}/rs/check`) });
    } catch (e) {
      setState({ kind: 'error', text: errorMessage(e) });
    }
  };

  const rows =
    state?.kind === 'done'
      ? [
          { label: 'საგადასახადო დოკუმენტი', value: state.result.taxDocument },
          { label: 'ზედნადები', value: state.result.waybill },
        ].filter((row) => row.value !== null)
      : [];

  return (
    <div className="sub-card stack">
      <div>
        <Button variant="secondary" disabled={state?.kind === 'checking'} onClick={() => void check()}>
          {state?.kind === 'checking' ? 'მოწმდება…' : 'RS-თან კავშირის შემოწმება'}
        </Button>
      </div>
      {state?.kind === 'error' && (
        <p className="banner banner--error" role="alert">
          {state.text}
        </p>
      )}
      {rows.map((row) => (
        <p
          key={row.label}
          className={row.value!.ok ? 'banner banner--success' : 'banner banner--error'}
          role={row.value!.ok ? 'status' : 'alert'}
        >
          {row.label}: {row.value!.message}
        </p>
      ))}
    </div>
  );
}
