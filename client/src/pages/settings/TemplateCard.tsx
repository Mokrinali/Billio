import {
  DEFAULT_ACCENT_COLOR,
  INVOICE_TEMPLATES,
  type CompanyDto,
  type CompanyPatch,
  type InvoiceTemplate,
} from '@billio/shared';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AutoSaveCheckbox } from '../../components/AutoSaveCheckbox.tsx';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { TEMPLATE_LABEL } from '../../labels.ts';
import { saveHint, useSaveState } from '../../useSaveState.ts';

interface TemplateCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

export function TemplateCard({ company, onPatch }: TemplateCardProps) {
  const templateSave = useSaveState();
  const colorSave = useSaveState();
  const [color, setColor] = useState(company.accentColor);
  const [selected, setSelected] = useState(company.invoiceTemplate);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => setColor(company.accentColor), [company.accentColor]);
  useEffect(() => setSelected(company.invoiceTemplate), [company.invoiceTemplate]);

  const chooseTemplate = async (template: InvoiceTemplate) => {
    const previous = selected;
    setSelected(template);
    const ok = await templateSave.run(() => onPatch({ invoiceTemplate: template }));
    if (!ok) setSelected(previous);
  };
  // A colour picked but not yet saved; saved anyway if the user leaves the page within the delay.
  const pendingColor = useRef<string | null>(null);
  const latestPatch = useRef(onPatch);
  latestPatch.current = onPatch;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pendingColor.current) latestPatch.current({ accentColor: pendingColor.current }).catch(() => {});
    },
    [],
  );

  // The colour picker fires on every movement; save once it settles.
  const changeColor = (value: string) => {
    setColor(value);
    clearTimeout(timer.current);
    pendingColor.current = value.toUpperCase() !== company.accentColor ? value : null;
    timer.current = setTimeout(() => {
      pendingColor.current = null;
      if (value.toUpperCase() !== company.accentColor) void colorSave.run(() => onPatch({ accentColor: value }));
    }, 500);
  };

  return (
    <Card title="ინვოისის შაბლონი და ფერი">
      <div className="stack">
        <fieldset className="template-options">
          <legend className="field__label">შაბლონი</legend>
          {INVOICE_TEMPLATES.map((template) => (
            <label
              key={template}
              className={selected === template ? 'template-option template-option--selected' : 'template-option'}
              style={{ '--accent': color } as CSSProperties}
            >
              <input
                type="radio"
                name="invoice-template"
                className="visually-hidden"
                value={template}
                checked={selected === template}
                disabled={templateSave.status === 'saving'}
                onChange={() => void chooseTemplate(template)}
              />
              <span className={`template-thumb template-thumb--${template}`} aria-hidden="true">
                <span className="template-thumb__head" />
                <span className="template-thumb__line" />
                <span className="template-thumb__line template-thumb__line--short" />
                <span className="template-thumb__table" />
                <span className="template-thumb__total" />
              </span>
              <span className="template-option__label">{TEMPLATE_LABEL[template]}</span>
            </label>
          ))}
          {(templateSave.error || templateSave.status !== 'idle') && (
            <p className={templateSave.error ? 'field__message field__message--error' : 'field__message'}>
              {templateSave.error ?? saveHint(templateSave)}
            </p>
          )}
        </fieldset>

        <div className="field">
          <label className="field__label" htmlFor="accent-color">
            მთავარი ფერი
          </label>
          <div className="color-row">
            <input
              id="accent-color"
              type="color"
              className="color-input"
              value={color}
              onChange={(event) => changeColor(event.target.value)}
            />
            <span className="color-value">{color.toUpperCase()}</span>
            {company.accentColor !== DEFAULT_ACCENT_COLOR && (
              <Button variant="secondary" onClick={() => changeColor(DEFAULT_ACCENT_COLOR)}>
                Billio-ს მწვანე
              </Button>
            )}
          </div>
          <p className={colorSave.error ? 'field__message field__message--error' : 'field__message'}>
            {colorSave.error ?? saveHint(colorSave, 'გამოიყენება ინვოისის სათაურსა და ხაზებზე')}
          </p>
        </div>

        <AutoSaveCheckbox
          label="QR კოდი ინვოისზე"
          checked={company.qrEnabled}
          hint="შეიცავს მიმღებს, IBAN-ს, თანხას, ვალუტას და ინვოისის ნომერს. ჩანს, როცა ინვოისზე საბანკო ანგარიშია არჩეული."
          onSave={(qrEnabled) => onPatch({ qrEnabled })}
        />
      </div>
    </Card>
  );
}
