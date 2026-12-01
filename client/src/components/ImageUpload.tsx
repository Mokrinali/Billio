import { MAX_IMAGE_BYTES } from '@billio/shared';
import { useRef, useState } from 'react';
import { errorMessage } from '../api.ts';
import { Button } from './Button.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml'];

interface ImageUploadProps {
  title: string;
  description: string;
  /** Current image URL, or null when there is none. */
  url: string | null;
  emptyText: string;
  onUpload: (file: File) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}

/** Image slot with preview, upload/replace and delete (with confirmation). */
export function ImageUpload({ title, description, url, emptyText, onUpload, onDelete }: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const upload = async (file: File) => {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError('ფაილი უნდა იყოს PNG, JPG ან SVG სურათი');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('ფაილი ძალიან დიდია. მაქსიმუმ 2 მბ.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onUpload(file);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
      setConfirmOpen(false);
    } catch (e) {
      setError(errorMessage(e));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="image-upload">
      <div className={url ? 'image-upload__preview' : 'image-upload__preview image-upload__preview--empty'}>
        {url ? <img src={url} alt={title} /> : <span>{emptyText}</span>}
      </div>
      <div className="image-upload__info">
        <p className="image-upload__title">{title}</p>
        <p className="image-upload__description">{description}</p>
        <div className="image-upload__actions">
          <Button variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
            {url ? 'შეცვლა' : 'ატვირთვა'}
          </Button>
          {url && (
            <Button variant="secondary" disabled={busy} onClick={() => setConfirmOpen(true)}>
              წაშლა
            </Button>
          )}
        </div>
        {error && (
          <p className="field__message field__message--error" role="alert">
            {error}
          </p>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.svg,image/png,image/jpeg,image/svg+xml"
          hidden
          aria-label={`${title}: ფაილის არჩევა`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void upload(file);
          }}
        />
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={`წაიშალოს: ${title}?`}
        message="სურათი წაიშლება. მოგვიანებით ახლის ატვირთვა შეგიძლია."
        confirmLabel="წაშლა"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
