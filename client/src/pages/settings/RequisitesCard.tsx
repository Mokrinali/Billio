import type { CompanyDto, CompanyPatch } from '@billio/shared';
import { AutoSaveField } from '../../components/AutoSaveField.tsx';
import { Card } from '../../components/Card.tsx';

interface RequisitesCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
}

export function RequisitesCard({ company, onPatch }: RequisitesCardProps) {
  return (
    <Card title="კომპანიის რეკვიზიტები">
      <div className="form-grid">
        <AutoSaveField label="კომპანიის სახელი" value={company.name} onSave={(name) => onPatch({ name })} />
        <AutoSaveField
          label="საიდენტიფიკაციო კოდი"
          value={company.taxId}
          inputMode="numeric"
          onSave={(taxId) => onPatch({ taxId })}
        />
        <AutoSaveField label="მისამართი" value={company.address} onSave={(address) => onPatch({ address })} />
        <AutoSaveField
          label="ტელეფონი"
          value={company.phone}
          type="tel"
          onSave={(phone) => onPatch({ phone })}
        />
        <AutoSaveField
          label="ვებგვერდი"
          value={company.website}
          inputMode="url"
          hint="არასავალდებულო"
          onSave={(website) => onPatch({ website })}
        />
        <AutoSaveField
          label="ელფოსტა"
          value={company.email}
          type="email"
          hint="არასავალდებულო"
          onSave={(email) => onPatch({ email })}
        />
      </div>
    </Card>
  );
}
