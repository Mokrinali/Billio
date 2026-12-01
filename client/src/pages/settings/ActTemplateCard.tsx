import { ACT_TEMPLATE_TOKENS, DEFAULT_ACT_TEMPLATE, type CompanyDto, type CompanyPatch } from '@billio/shared';
import { useState } from 'react';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';
import { saveHint, useSaveState } from '../../useSaveState.ts';

interface ActTemplateCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

/** Text of new acceptance acts. Words in braces are filled in when an act is made. */
export function ActTemplateCard({ company, onPatch }: ActTemplateCardProps) {
  const [text, setText] = useState(company.actTextTemplate || DEFAULT_ACT_TEMPLATE);
  const save = useSaveState();
  const saved = company.actTextTemplate || DEFAULT_ACT_TEMPLATE;

  return (
    <Card title="მიღება-ჩაბარების აქტის ტექსტი">
      <div className="stack">
        <TextAreaField
          label="ტექსტის შაბლონი"
          value={text}
          rows={6}
          onChange={(event) => setText(event.target.value)}
          error={save.error ?? undefined}
          hint={saveHint(save, 'ახალ აქტში ჩაიწერება; უკვე შექმნილი აქტები არ იცვლება')}
        />
        <div className="token-list">
          <span className="muted">ჩასასმელი სიტყვები:</span>
          {Object.entries(ACT_TEMPLATE_TOKENS).map(([token, meaning]) => (
            <button
              key={token}
              type="button"
              className="chip token-chip"
              title={meaning}
              onClick={() => setText((current) => `${current}${current.endsWith(' ') || current === '' ? '' : ' '}${token}`)}
            >
              {token} <span className="muted">— {meaning}</span>
            </button>
          ))}
        </div>
        <div className="button-row">
          <Button
            disabled={text === saved || save.status === 'saving'}
            onClick={() => void save.run(() => onPatch({ actTextTemplate: text.trim() === DEFAULT_ACT_TEMPLATE ? '' : text }))}
          >
            შენახვა
          </Button>
          <Button variant="secondary" disabled={text === DEFAULT_ACT_TEMPLATE} onClick={() => setText(DEFAULT_ACT_TEMPLATE)}>
            სტანდარტული ტექსტი
          </Button>
        </div>
      </div>
    </Card>
  );
}
