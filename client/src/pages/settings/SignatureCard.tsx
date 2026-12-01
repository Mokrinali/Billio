import type { CompanyDto, CompanyPatch, ImageKind } from '@billio/shared';
import { AutoSaveCheckbox } from '../../components/AutoSaveCheckbox.tsx';
import { Card } from '../../components/Card.tsx';
import { ImageUpload } from '../../components/ImageUpload.tsx';

interface SignatureCardProps {
  company: CompanyDto;
  onPatch: (changes: CompanyPatch) => Promise<void>;
  onUpload: (kind: ImageKind, file: File) => Promise<void>;
  onDelete: (kind: ImageKind) => Promise<void>;
}

export function SignatureCard({ company, onPatch, onUpload, onDelete }: SignatureCardProps) {
  return (
    <Card title="ხელმოწერა და ბეჭედი">
      <div className="stack">
        <div className="image-grid">
          <ImageUpload
            title="ხელმოწერა"
            description="PNG ან SVG გამჭვირვალე ფონით, მაქსიმუმ 2 მბ."
            url={company.signatureUrl}
            emptyText="ხელმოწერა არ არის"
            onUpload={(file) => onUpload('signature', file)}
            onDelete={() => onDelete('signature')}
          />
          <ImageUpload
            title="ბეჭედი"
            description="PNG ან SVG გამჭვირვალე ფონით, მაქსიმუმ 2 მბ."
            url={company.stampUrl}
            emptyText="ბეჭედი არ არის"
            onUpload={(file) => onUpload('stamp', file)}
            onDelete={() => onDelete('stamp')}
          />
        </div>
        <AutoSaveCheckbox
          label="ავტომატურად ჩაისვას ინვოისში"
          checked={company.autoInsertSignature}
          hint="გამორთულზე ინვოისზე დარჩება ხაზი და „ბ.ა.“"
          onSave={(autoInsertSignature) => onPatch({ autoInsertSignature })}
        />
      </div>
    </Card>
  );
}
