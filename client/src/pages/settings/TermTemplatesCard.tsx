import type { TermKind, TermTemplateDto } from '@billio/shared';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Card } from '../../components/Card.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';

const KIND_TITLE: Record<TermKind, string> = { PAYMENT: 'გადახდის პირობები', DELIVERY: 'მიწოდების პირობები' };

export function TermTemplatesCard({ companyId, onChanged }: { companyId: number; onChanged: () => void }) {
  const [terms, setTerms] = useState<TermTemplateDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ kind: TermKind; term: TermTemplateDto | null } | null>(null);
  const [toDelete, setToDelete] = useState<TermTemplateDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setTerms(await api.get<TermTemplateDto[]>(`/companies/${companyId}/term-templates`));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const changed = async () => {
    await reload();
    onChanged();
  };

  return (
    <Card title="გადახდისა და მიწოდების პირობების შაბლონები">
      <p className="muted card-intro">ინვოისში შაბლონის არჩევისას მისი ტექსტი ჩაიწერება და იქვე შეიცვლება.</p>
      {loadError && <p className="field__message field__message--error">{loadError}</p>}
      <div className="term-columns">
        {(['PAYMENT', 'DELIVERY'] as const).map((kind) => {
          const list = terms?.filter((term) => term.kind === kind) ?? [];
          return (
            <section key={kind} className="stack term-column" aria-label={KIND_TITLE[kind]}>
              <p className="sub-card__title">{KIND_TITLE[kind]}</p>
              {terms && list.length === 0 && <p className="muted">შაბლონი ჯერ არ არის.</p>}
              <ul className="term-list">
                {list.map((term) => (
                  <li key={term.id} className="term-list__item">
                    <div className="term-list__text">
                      <b>{term.title}</b>
                      <span className="muted">{term.text}</span>
                    </div>
                    <span className="term-list__actions">
                      <Button variant="secondary" onClick={() => setEditing({ kind, term })}>
                        შეცვლა
                      </Button>
                      <Button variant="secondary" onClick={() => setToDelete(term)}>
                        წაშლა
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              <div>
                <Button variant="secondary" onClick={() => setEditing({ kind, term: null })}>
                  + შაბლონის დამატება
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      <TermDialog
        companyId={companyId}
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null);
          await changed();
        }}
      />
      <ConfirmDialog
        open={toDelete !== null}
        title={`წაიშალოს „${toDelete?.title ?? ''}“?`}
        message="შაბლონი წაიშლება. უკვე გამოწერილ ინვოისებში ტექსტი უცვლელი დარჩება."
        confirmLabel="წაშლა"
        danger
        busy={busy}
        error={deleteError}
        onConfirm={async () => {
          if (!toDelete) return;
          setBusy(true);
          setDeleteError(null);
          try {
            await api.delete(`/term-templates/${toDelete.id}`);
            setToDelete(null);
            await changed();
          } catch (e) {
            setDeleteError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
        onCancel={() => {
          setToDelete(null);
          setDeleteError(null);
        }}
      />
    </Card>
  );
}

function TermDialog({
  companyId,
  editing,
  onClose,
  onSaved,
}: {
  companyId: number;
  editing: { kind: TermKind; term: TermTemplateDto | null } | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<{ title?: string; text?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  const [shownFor, setShownFor] = useState(editing);
  if (shownFor !== editing) {
    setShownFor(editing);
    setTitle(editing?.term?.title ?? '');
    setText(editing?.term?.text ?? '');
    setErrors({});
  }

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setErrors({});
    try {
      if (editing.term) await api.patch(`/term-templates/${editing.term.id}`, { title, text });
      else await api.post(`/companies/${companyId}/term-templates`, { kind: editing.kind, title, text });
      await onSaved();
    } catch (e) {
      const field = e instanceof ApiError && (e.field === 'title' || e.field === 'text') ? e.field : 'form';
      setErrors({ [field]: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={editing !== null}
      title={editing?.term ? 'შაბლონის შეცვლა' : editing ? `ახალი შაბლონი: ${KIND_TITLE[editing.kind].toLowerCase()}` : ''}
      onSubmit={() => void save()}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            გაუქმება
          </Button>
          <Button type="submit" disabled={busy}>
            შენახვა
          </Button>
        </>
      }
    >
      <Field label="სათაური" value={title} onChange={(event) => setTitle(event.target.value)} error={errors.title} hint="ჩანს ჩამოსაშლელ სიაში" autoFocus />
      <TextAreaField label="ტექსტი" value={text} onChange={(event) => setText(event.target.value)} error={errors.text} hint="ჩაიწერება ინვოისში" />
      {errors.form && <p className="field__message field__message--error">{errors.form}</p>}
    </Dialog>
  );
}
