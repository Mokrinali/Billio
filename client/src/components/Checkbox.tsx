import { useId, type InputHTMLAttributes } from 'react';

interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  /** Status or error text shown next to the label. */
  message?: string;
  error?: boolean;
}

export function Checkbox({ label, message, error, id, ...rest }: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  return (
    <div className="checkbox">
      <input id={inputId} type="checkbox" className="checkbox__input" aria-describedby={message ? messageId : undefined} {...rest} />
      <label htmlFor={inputId} className="checkbox__label">
        {label}
      </label>
      {message && (
        <span id={messageId} className={error ? 'field__message field__message--error' : 'field__message'}>
          {message}
        </span>
      )}
    </div>
  );
}
