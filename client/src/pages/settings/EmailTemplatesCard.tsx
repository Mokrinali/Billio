import {
  EMAIL_KIND_LABEL,
  EMAIL_KINDS,
  EMAIL_LANGUAGE_LABEL,
  EMAIL_LANGUAGES,
  EMAIL_TEMPLATE_TOKENS,
  type EmailKind,
  type EmailLanguage,
  type EmailTemplateDto,
} from '@billio/shared';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';
import { saveHint, useSaveState } from '../../useSaveState.ts';

type Key = `${EmailKind}:${EmailLanguage}`;
type Text = { subject: string; body: string };

const KIND_OPTIONS = EMAIL_KINDS.map((value) => ({ value, label: { INVOICE: 'ინვოისის გაგზავნა', REMINDER: 'გადახდის შეხსენება' }[value] }));
const LANGUAGE_OPTIONS = EMAIL_LANGUAGES.map((value) => ({ value, label: EMAIL_LANGUAGE_LABEL[value] }));

/** Subject and text of invoice emails and reminders, in Georgian and English. */
export function EmailTemplatesCard({ companyId }: { companyId: number }) {
  const [saved, setSaved] = useState<Record<Key, EmailTemplateDto> | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<Key, Text>>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [kind, setKind] = useState<EmailKind>('INVOICE');
  const [language, setLanguage] = useState<EmailLanguage>('KA');
  const save = useSaveState();

  useEffect(() => {
    api
      .get<EmailTemplateDto[]>(`/companies/${companyId}/email-templates`)
      .then((list) => setSaved(Object.fromEntries(list.map((t) => [`${t.kind}:${t.language}`, t])) as Record<Key, EmailTemplateDto>))
      .catch((e) => setLoadError(errorMessage(e)));
  }, [companyId]);

  const key: Key = `${kind}:${language}`;
  const current = saved?.[key];
  const text: Text = drafts[key] ?? (current ? { subject: current.subject, body: current.body } : { subject: '', body: '' });
  const changed = current !== undefined && (text.subject !== current.subject || text.body !== current.body);

  const edit = (changes: Partial<Text>) => setDrafts((all) => ({ ...all, [key]: { ...text, ...changes } }));

  const apply = (dto: EmailTemplateDto) => {
    setSaved((all) => (all ? { ...all, [key]: dto } : all));
    setDrafts((all) => {
      const next = { ...all };
      delete next[key];
      return next;
    });
  };

  return (
    <Card title="მეილის ტექსტები">
      {loadError ? (
        <p className="banner banner--error">{loadError}</p>
      ) : !saved ? (
        <p className="muted">იტვირთება…</p>
      ) : (
        <div className="stack">
          <div className="form-grid">
            <Select label="რომელი წერილი" value={kind} options={KIND_OPTIONS} onChange={(event) => setKind(event.target.value as EmailKind)} />
            <Select
              label="ენა"
              value={language}
              options={LANGUAGE_OPTIONS}
              hint="ინგლისურენოვან ინვოისს ინგლისური ტექსტი მიჰყვება"
              onChange={(event) => setLanguage(event.target.value as EmailLanguage)}
            />
          </div>
          <Field label="სათაური" value={text.subject} onChange={(event) => edit({ subject: event.target.value })} />
          <TextAreaField
            label="ტექსტი"
            value={text.body}
            rows={9}
            onChange={(event) => edit({ body: event.target.value })}
            error={save.error ?? undefined}
            hint={saveHint(save, current?.isDefault ? 'სტანდარტული ტექსტი' : `${EMAIL_KIND_LABEL[kind]}: შენი ტექსტი`)}
          />
          <div className="token-list">
            <span className="muted">ჩასასმელი სიტყვები:</span>
            {Object.entries(EMAIL_TEMPLATE_TOKENS).map(([token, meaning]) => (
              <button
                key={token}
                type="button"
                className="chip token-chip"
                title={meaning}
                onClick={() => edit({ body: `${text.body}${text.body.endsWith(' ') || text.body.endsWith('\n') || text.body === '' ? '' : ' '}${token}` })}
              >
                {token} <span className="muted">— {meaning}</span>
              </button>
            ))}
          </div>
          <div className="button-row">
            <Button
              disabled={!changed || save.status === 'saving'}
              onClick={() =>
                void save.run(async () => apply(await api.put<EmailTemplateDto>(`/companies/${companyId}/email-templates/${kind}/${language}`, text)))
              }
            >
              შენახვა
            </Button>
            <Button
              variant="secondary"
              disabled={(current?.isDefault && !changed) || save.status === 'saving'}
              onClick={() =>
                void save.run(async () => apply(await api.delete<EmailTemplateDto>(`/companies/${companyId}/email-templates/${kind}/${language}`)))
              }
            >
              სტანდარტული ტექსტი
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
