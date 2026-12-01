import type { CompanyDto, ImageKind } from '@billio/shared';
import { Card } from '../../components/Card.tsx';
import { ImageUpload } from '../../components/ImageUpload.tsx';

interface LogoCardProps {
  company: CompanyDto;
  onUpload: (kind: ImageKind, file: File) => Promise<void>;
  onDelete: (kind: ImageKind) => Promise<void>;
}

export function LogoCard({ company, onUpload, onDelete }: LogoCardProps) {
  return (
    <Card>
      <ImageUpload
        title="ლოგო ინვოისზე"
        description="PNG, JPG ან SVG, მაქსიმუმ 2 მბ. საუკეთესოა გამჭვირვალე ფონით."
        url={company.logoUrl}
        emptyText="ლოგო არ არის"
        onUpload={(file) => onUpload('logo', file)}
        onDelete={() => onDelete('logo')}
      />
    </Card>
  );
}
