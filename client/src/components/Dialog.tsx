import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';

interface DialogProps {
  open: boolean;
  title: string;
  description?: string;
  /** Buttons row. Put a submit button here when using onSubmit. */
  actions: ReactNode;
  /** Makes the dialog a form; Enter submits it. */
  onSubmit?: () => void;
  onClose: () => void;
  /** Wider window for forms with several columns. */
  wide?: boolean;
  children?: ReactNode;
}

/** Modal window built on the native <dialog> element (focus trap and Escape come for free). */
export function Dialog({ open, title, description, actions, onSubmit, onClose, wide, children }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const content = (
    <>
      <h2 id={titleId} className="dialog__title">
        {title}
      </h2>
      {description && (
        <p id={descriptionId} className="dialog__message">
          {description}
        </p>
      )}
      {children}
      <div className="dialog__actions">{actions}</div>
    </>
  );

  return (
    <dialog
      ref={dialogRef}
      className={wide ? 'dialog dialog--wide' : 'dialog'}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // Escape key: keep the open state owned by the parent.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      {onSubmit ? (
        <form
          className="dialog__content"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {content}
        </form>
      ) : (
        <div className="dialog__content">{content}</div>
      )}
    </dialog>
  );
}
