import { useId, useRef, useState, type InputHTMLAttributes } from 'react';

export interface ComboOption {
  id: number;
  label: string;
  /** Second line, e.g. a tax ID or a price. */
  detail?: string;
}

interface ComboboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onSelect'> {
  label: string;
  /** Hide the label visually (it stays for screen readers), e.g. inside a table row. */
  hideLabel?: boolean;
  value: string;
  onInputChange: (text: string) => void;
  /** Already filtered options to show for the current text. */
  options: ComboOption[];
  onSelect: (option: ComboOption) => void;
  /** Extra row at the end, e.g. "+ new customer". */
  action?: { label: string; onSelect: () => void };
  error?: string;
  hint?: string;
  /** Text shown when the list is open but nothing matches. */
  emptyText?: string;
}

/** Text field with a suggestion list (ARIA combobox). Free text stays allowed. */
export function Combobox({
  label,
  hideLabel,
  value,
  onInputChange,
  options,
  onSelect,
  action,
  error,
  hint,
  emptyText,
  className,
  id,
  ...rest
}: ComboboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const messageId = `${inputId}-message`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const rowCount = options.length + (action ? 1 : 0);
  const message = error ?? hint;

  const choose = (index: number) => {
    if (index < options.length) onSelect(options[index]!);
    else action?.onSelect();
    setOpen(false);
    setActive(-1);
  };

  return (
    <div className={['field', 'combobox', className].filter(Boolean).join(' ')}>
      <label className={hideLabel ? 'visually-hidden' : 'field__label'} htmlFor={inputId}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        autoComplete="off"
        className={error ? 'control control--invalid' : 'control'}
        value={value}
        onChange={(event) => {
          onInputChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setActive((current) => (rowCount === 0 ? -1 : (current + 1) % rowCount));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((current) => (rowCount === 0 ? -1 : (current - 1 + rowCount) % rowCount));
          } else if (event.key === 'Enter' && open && active >= 0) {
            event.preventDefault();
            choose(active);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            setOpen(false);
          }
        }}
        {...rest}
      />
      {open && (rowCount > 0 || emptyText) && (
        <ul id={listId} role="listbox" className="combobox__list" aria-label={label}>
          {options.map((option, index) => (
            <li
              key={option.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'combobox__option combobox__option--active' : 'combobox__option'}
              // mousedown keeps focus in the input so blur does not close the list first
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              <span className="combobox__label">{option.label}</span>
              {option.detail && <span className="combobox__detail">{option.detail}</span>}
            </li>
          ))}
          {options.length === 0 && emptyText && <li className="combobox__empty">{emptyText}</li>}
          {action && (
            <li
              id={`${listId}-${options.length}`}
              role="option"
              aria-selected={active === options.length}
              className={
                active === options.length ? 'combobox__option combobox__action combobox__option--active' : 'combobox__option combobox__action'
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(options.length)}
            >
              {action.label}
            </li>
          )}
        </ul>
      )}
      {message && (
        <p id={messageId} className={error ? 'field__message field__message--error' : 'field__message'}>
          {message}
        </p>
      )}
    </div>
  );
}
