import type { CompanyDto, CompanyPatch, Currency, Language, TermTemplateDto, VatMode } from '@billio/shared';
import { useEffect, useState } from 'react';
import { api } from '../../api.ts';
import { AutoSaveSelect } from '../../components/AutoSaveSelect.tsx';
import { Card } from '../../components/Card.tsx';
import { CURRENCY_LABEL, LANGUAGE_LABEL, options, VAT_MODE_LABEL } from '../../labels.ts';

interface DefaultsCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

export function DefaultsCard({ company, onPatch }: DefaultsCardProps) {
  const [terms, setTerms] = useState<TermTemplateDto[]>([]);

  useEffect(() => {
    api
      .get<TermTemplateDto[]>(`/companies/${company.id}/term-templates?kind=PAYMENT`)
      .then(setTerms)
      .catch(() => setTerms([]));
  }, [company.id]);

  return (
    <Card title="ნაგულისხმევი მნიშვნელობები">
      <p className="muted card-intro">ახალ ინვოისში ეს მნიშვნელობები თავისით ჩაიწერება. ინვოისზე მაინც შეიცვლება.</p>
      <div className="form-grid">
        <AutoSaveSelect
          label="ვალუტა"
          value={company.defaultCurrency}
          options={options(CURRENCY_LABEL)}
          onSave={(value) => onPatch({ defaultCurrency: value as Currency })}
        />
        <AutoSaveSelect
          label="დღგ-ს რეჟიმი"
          value={company.defaultVatMode}
          options={options(VAT_MODE_LABEL)}
          onSave={(value) => onPatch({ defaultVatMode: value as VatMode })}
        />
        <AutoSaveSelect
          label="ინვოისის ენა"
          value={company.defaultLanguage}
          options={options(LANGUAGE_LABEL)}
          onSave={(value) => onPatch({ defaultLanguage: value as Language })}
        />
        <AutoSaveSelect
          label="გადახდის პირობა"
          value={company.defaultPaymentTermId === null ? '' : String(company.defaultPaymentTermId)}
          placeholder="არ არის არჩეული"
          options={terms.map((term) => ({ value: String(term.id), label: term.title }))}
          onSave={(value) => onPatch({ defaultPaymentTermId: value === '' ? null : Number(value) })}
        />
      </div>
    </Card>
  );
}
