import { CURRENCY_SYMBOL, formatMinor, formatMoney, type Currency, type ProductDto, type VatMode } from '@billio/shared';
import { useId } from 'react';
import { Button } from '../../components/Button.tsx';
import { Combobox } from '../../components/Combobox.tsx';
import { VAT_MODE_LABEL } from '../../labels.ts';
import { emptyLine, type LineDraft, type LineErrors } from './invoiceDraft.ts';

interface LineItemsProps {
  items: LineDraft[];
  errors: LineErrors[];
  lineTotals: number[];
  currency: Currency;
  vatMode: VatMode;
  products: ProductDto[];
  onChange: (items: LineDraft[]) => void;
}

const MAX_SUGGESTIONS = 8;

/**
 * Invoice lines. Each line has two rows: the name with its buttons, then unit, quantity, price,
 * discount and total. This fits beside the totals column and wraps on a phone without sideways scrolling.
 */
export function LineItems({ items, errors, lineTotals, currency, vatMode, products, onChange }: LineItemsProps) {
  const update = (index: number, changes: Partial<LineDraft>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...changes } : item)));

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };

  const remove = (index: number) => {
    const next = items.filter((_, i) => i !== index);
    onChange(next.length > 0 ? next : [emptyLine()]);
  };

  const suggestions = (text: string) => {
    const needle = text.trim().toLocaleLowerCase('ka');
    const matches = needle ? products.filter((p) => p.name.toLocaleLowerCase('ka').includes(needle)) : products;
    return matches.slice(0, MAX_SUGGESTIONS).map((p) => ({
      id: p.id,
      label: p.name,
      detail: [p.unit, formatMoney(p.price, p.currency)].filter(Boolean).join(' · '),
    }));
  };

  return (
    <div className="lines">
      <ol className="lines__list">
        {items.map((item, index) => {
          const product = item.productId ? products.find((p) => p.id === item.productId) : undefined;
          const mismatch =
            product && (product.currency !== currency || product.vatMode !== vatMode)
              ? `პროდუქტის ფასი: ${CURRENCY_SYMBOL[product.currency]}, ${VAT_MODE_LABEL[product.vatMode].toLowerCase()}`
              : undefined;
          return (
            <LineRow
              key={item.key}
              index={index}
              count={items.length}
              item={item}
              errors={errors[index] ?? {}}
              total={lineTotals[index] ?? 0}
              currency={currency}
              hint={mismatch}
              suggestions={suggestions(item.name)}
              onChange={(changes) => update(index, changes)}
              onPickProduct={(id) => {
                const chosen = products.find((p) => p.id === id);
                if (chosen) update(index, { productId: chosen.id, name: chosen.name, unit: chosen.unit, price: formatMinor(chosen.price) });
              }}
              onMove={(delta) => move(index, delta)}
              onRemove={() => remove(index)}
            />
          );
        })}
      </ol>
      <div>
        <Button variant="secondary" onClick={() => onChange([...items, emptyLine()])}>
          + პოზიციის დამატება
        </Button>
      </div>
    </div>
  );
}

interface LineRowProps {
  index: number;
  count: number;
  item: LineDraft;
  errors: LineErrors;
  total: number;
  currency: Currency;
  hint?: string;
  suggestions: { id: number; label: string; detail?: string }[];
  onChange: (changes: Partial<LineDraft>) => void;
  onPickProduct: (id: number) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}

function LineRow({ index, count, item, errors, total, currency, hint, suggestions, onChange, onPickProduct, onMove, onRemove }: LineRowProps) {
  const id = useId();
  const n = index + 1;
  const numberClass = (error?: string) => (error ? 'control control--num control--invalid' : 'control control--num');

  return (
    <li className="lines__row" data-line={index}>
      <div className="line__top">
        <span className="line__number" aria-hidden="true">
          {n}
        </span>
        <Combobox
          label={`${n}. დასახელება`}
          hideLabel
          className="line__name"
          value={item.name}
          placeholder="დასახელება ან პროდუქტის ძებნა"
          options={suggestions}
          onInputChange={(name) => onChange({ name, productId: null })}
          onSelect={(option) => onPickProduct(option.id)}
          error={errors.name}
          hint={hint}
        />
        <div className="line__actions">
          <button type="button" className="icon-button" aria-label={`${n}. ზემოთ აწევა`} disabled={index === 0} onClick={() => onMove(-1)}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={`${n}. ქვემოთ ჩამოწევა`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3v10M3.5 8.5L8 13l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="icon-button" aria-label={`${n}. პოზიციის წაშლა`} onClick={onRemove}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <div className="line__bottom">
        <div className="line__field line__field--unit">
          <label className="line__label" htmlFor={`${id}-unit`}>
            ერთეული
          </label>
          <input id={`${id}-unit`} className="control" aria-label={`${n}. ერთეული`} value={item.unit} onChange={(e) => onChange({ unit: e.target.value })} />
        </div>
        <div className="line__field line__field--qty">
          <label className="line__label" htmlFor={`${id}-qty`}>
            რაოდენობა
          </label>
          <input
            id={`${id}-qty`}
            className={numberClass(errors.quantity)}
            aria-label={`${n}. რაოდენობა`}
            aria-invalid={errors.quantity ? true : undefined}
            inputMode="decimal"
            value={item.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
          />
          {errors.quantity && <p className="field__message field__message--error">{errors.quantity}</p>}
        </div>
        <div className="line__field line__field--price">
          <label className="line__label" htmlFor={`${id}-price`}>
            ფასი
          </label>
          <input
            id={`${id}-price`}
            className={numberClass(errors.price)}
            aria-label={`${n}. ფასი`}
            aria-invalid={errors.price ? true : undefined}
            inputMode="decimal"
            placeholder="0.00"
            value={item.price}
            onChange={(e) => onChange({ price: e.target.value })}
          />
          {errors.price && <p className="field__message field__message--error">{errors.price}</p>}
        </div>
        <div className="line__field line__field--discount">
          <label className="line__label" htmlFor={`${id}-discount`}>
            ფასდაკლება
          </label>
          <div className="discount-input">
            <input
              id={`${id}-discount`}
              className={numberClass(errors.discount)}
              aria-label={`${n}. ფასდაკლება`}
              aria-invalid={errors.discount ? true : undefined}
              inputMode="decimal"
              value={item.discount}
              onChange={(e) => onChange({ discount: e.target.value })}
            />
            <select
              className="control control--select discount-input__type"
              aria-label={`${n}. ფასდაკლების ტიპი`}
              value={item.discountType}
              onChange={(e) => onChange({ discountType: e.target.value as LineDraft['discountType'] })}
            >
              <option value="PERCENT">%</option>
              <option value="AMOUNT">{CURRENCY_SYMBOL[currency]}</option>
            </select>
          </div>
          {errors.discount && <p className="field__message field__message--error">{errors.discount}</p>}
        </div>
        <div className="line__field line__field--total">
          <span className="line__label" aria-hidden="true">
            ჯამი
          </span>
          <output className="line__total" aria-label={`${n}. ჯამი`}>
            {formatMoney(total, currency)}
          </output>
        </div>
      </div>
    </li>
  );
}
