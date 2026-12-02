import {
  amountInWordsEn,
  amountInWordsKa,
  CURRENCY_SYMBOL,
  DEFAULT_VAT_RATE_BP,
  formatMoney,
  formatPercent,
  type Currency,
  type DiscountType,
  type InvoiceTotals,
  type Language,
  type VatMode,
} from '@billio/shared';
import { Card } from '../../components/Card.tsx';

interface TotalsCardProps {
  totals: InvoiceTotals;
  currency: Currency;
  vatMode: VatMode;
  language: Language;
  discountType: DiscountType;
  discount: string;
  discountError?: string;
  totalError?: string;
  onDiscountChange: (changes: { discountType?: DiscountType; discount?: string }) => void;
}

export function TotalsCard({ totals, currency, vatMode, language, discountType, discount, discountError, totalError, onDiscountChange }: TotalsCardProps) {
  const money = (minor: number) => formatMoney(minor, currency);
  const vatLabel = `დღგ ${formatPercent(DEFAULT_VAT_RATE_BP)}%`;

  return (
    <Card title="ჯამი">
      <div className="totals" aria-live="polite">
        <div className="totals__row">
          <span>შუალედური ჯამი</span>
          <span data-total="subtotal">{money(totals.subtotal)}</span>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="invoice-discount">
            ფასდაკლება ჯამზე
          </label>
          <div className="discount-input">
            <input
              id="invoice-discount"
              className={discountError ? 'control control--num control--invalid' : 'control control--num'}
              inputMode="decimal"
              value={discount}
              placeholder="0"
              aria-invalid={discountError ? true : undefined}
              onChange={(event) => onDiscountChange({ discount: event.target.value })}
            />
            <select
              className="control control--select discount-input__type"
              aria-label="ჯამის ფასდაკლების ტიპი"
              value={discountType}
              onChange={(event) => onDiscountChange({ discountType: event.target.value as DiscountType })}
            >
              <option value="PERCENT">%</option>
              <option value="AMOUNT">{CURRENCY_SYMBOL[currency]}</option>
            </select>
          </div>
          {discountError && <p className="field__message field__message--error">{discountError}</p>}
        </div>

        {totals.discount > 0 && (
          <div className="totals__row">
            <span>ფასდაკლება</span>
            <span data-total="discount">−{money(totals.discount)}</span>
          </div>
        )}
        {vatMode !== 'NONE' && (
          <>
            <div className="totals__row">
              <span>დღგ-ს გარეშე</span>
              <span data-total="net">{money(totals.net)}</span>
            </div>
            <div className="totals__row">
              <span>{vatLabel}</span>
              <span data-total="vat">{money(totals.vat)}</span>
            </div>
          </>
        )}
        <div className="totals__grand">
          <span>სულ გადასახდელი</span>
          <span data-total="total">{money(totals.total)}</span>
        </div>
        {totalError && (
          <p className="field__message field__message--error" role="alert">
            {totalError}
          </p>
        )}
        {vatMode === 'NONE' && <p className="totals__words">დღგ-ს გარეშე</p>}
        {language !== 'EN' && <p className="totals__words" data-words="ka">{amountInWordsKa(totals.total, currency)}</p>}
        {language !== 'KA' && <p className="totals__words" data-words="en">{amountInWordsEn(totals.total, currency)}</p>}
      </div>
    </Card>
  );
}
