import {
  formatMinor,
  guessRsUnit,
  parsePrice,
  PRODUCT_UNITS,
  RS_UNITS,
  rsUnitLabel,
  type CompanyDto,
  type Currency,
  type ProductDto,
  type VatMode,
} from '@billio/shared';
import { useState } from 'react';
import { api, ApiError, errorMessage } from '../../api.ts';
import { useCompanies } from '../../CompanyContext.tsx';
import { Button } from '../../components/Button.tsx';
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';
import { CURRENCY_LABEL, options, VAT_MODE_LABEL } from '../../labels.ts';

const OTHER_UNIT = '__other';
const unitOptions = [
  ...PRODUCT_UNITS.map((unit) => ({ value: unit, label: unit })),
  { value: OTHER_UNIT, label: 'სხვა (ჩაწერე)' },
];
const rsUnitOptions = RS_UNITS.map((unit) => ({ value: String(unit.id), label: unit.label }));

interface Values {
  name: string;
  unitChoice: string;
  customUnit: string;
  /** RS unit id as text; '' = guess it from the unit. */
  rsUnit: string;
  price: string;
  currency: Currency;
  vatMode: VatMode;
  note: string;
}

type ErrorKey = 'name' | 'unit' | 'rsUnitId' | 'price' | 'currency' | 'vatMode' | 'note' | 'form';

function initialValues(product: ProductDto | null | undefined, defaults: Pick<CompanyDto, 'defaultCurrency' | 'defaultVatMode'>): Values {
  if (!product) {
    return {
      name: '',
      unitChoice: 'ცალი',
      customUnit: '',
      rsUnit: '',
      price: '',
      currency: defaults.defaultCurrency,
      vatMode: defaults.defaultVatMode,
      note: '',
    };
  }
  const known = (PRODUCT_UNITS as readonly string[]).includes(product.unit);
  return {
    name: product.name,
    unitChoice: known ? product.unit : product.unit === '' ? '' : OTHER_UNIT,
    customUnit: known ? '' : product.unit,
    rsUnit: product.rsUnitId === null ? '' : String(product.rsUnitId),
    price: formatMinor(product.price),
    currency: product.currency,
    vatMode: product.vatMode,
    note: product.note,
  };
}

/** The unit RS documents use for this product; left empty, it follows the product's own unit. */
function RsUnitSelect({
  value,
  unit,
  error,
  onChange,
}: {
  value: string;
  unit: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const guessed = guessRsUnit(unit);
  return (
    <Select
      label="ერთეული RS-ში"
      value={value}
      options={rsUnitOptions}
      placeholder={guessed === null ? 'აირჩიე (ვერ გამოვიცანი)' : `ავტომატურად: ${rsUnitLabel(guessed)}`}
      onChange={(event) => onChange(event.target.value)}
      error={error}
      hint={guessed === null && value === '' ? 'თუ არ აირჩევ, RS-ის დოკუმენტის შექმნისას მოგიწევს არჩევა' : undefined}
    />
  );
}

interface ProductFormDialogProps {
  open: boolean;
  companyId: number;
  defaults: Pick<CompanyDto, 'defaultCurrency' | 'defaultVatMode'>;
  product?: ProductDto | null;
  onClose: () => void;
  /** Called after save, delete, archive or restore so the list can reload. */
  onChanged: () => void;
}

export function ProductFormDialog({ open, companyId, defaults, product, onClose, onChanged }: ProductFormDialogProps) {
  const [values, setValues] = useState<Values>(() => initialValues(product, defaults));
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'archive' | null>(null);
  const rsEnabled = useCompanies().activeCompany?.rsEnabled ?? false;

  // Reset while rendering so the dialog never shows the previous product for a moment.
  const [shownFor, setShownFor] = useState({ open, product });
  if (shownFor.open !== open || shownFor.product !== product) {
    setShownFor({ open, product });
    if (open) {
      setValues(initialValues(product, defaults));
      setErrors({});
      setConfirm(null);
    }
  }

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    const errorKey: ErrorKey =
      key === 'unitChoice' || key === 'customUnit' ? 'unit' : key === 'rsUnit' ? 'rsUnitId' : (key as ErrorKey);
    if (errors[errorKey]) setErrors((current) => ({ ...current, [errorKey]: undefined }));
  };

  const save = async () => {
    const localErrors: Partial<Record<ErrorKey, string>> = {};
    if (!values.name.trim()) localErrors.name = 'დასახელება სავალდებულოა';
    const price = parsePrice(values.price);
    if (price === null) localErrors.price = 'ფასი სავალდებულოა';
    else if (price === 'invalid') localErrors.price = 'ფასი ვერ წავიკითხე. მაგ.: 150 ან 150.50';
    const unit = values.unitChoice === OTHER_UNIT ? values.customUnit.trim() : values.unitChoice;
    if (values.unitChoice === OTHER_UNIT && unit === '') localErrors.unit = 'ჩაწერე ერთეული';
    if (Object.keys(localErrors).length > 0) {
      setErrors(localErrors);
      return;
    }

    setBusy(true);
    setErrors({});
    const body = {
      name: values.name,
      unit,
      price,
      currency: values.currency,
      vatMode: values.vatMode,
      note: values.note,
      // Without RS access the choice is hidden: leave what is stored alone.
      ...(rsEnabled ? { rsUnitId: values.rsUnit === '' ? null : Number(values.rsUnit) } : {}),
    };
    try {
      if (product) await api.patch(`/products/${product.id}`, body);
      else await api.post(`/companies/${companyId}/products`, body);
      onChanged();
    } catch (e) {
      const known: ErrorKey[] = ['name', 'unit', 'rsUnitId', 'price', 'currency', 'vatMode', 'note'];
      const field = e instanceof ApiError && known.includes(e.field as ErrorKey) ? (e.field as ErrorKey) : 'form';
      setErrors({ [field]: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setErrors({});
    try {
      await action();
      setConfirm(null);
      onChanged();
    } catch (e) {
      setErrors({ form: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const canDelete = product && product.usageCount === 0;

  return (
    <>
      <Dialog
        open={open && confirm === null}
      busy={busy}
        wide
        title={product ? 'პროდუქტის რედაქტირება' : 'ახალი პროდუქტი ან სერვისი'}
        onSubmit={() => void save()}
        onClose={onClose}
        actions={
          <>
            {product && (
              <span className="dialog__actions-start">
                {product.archived ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void runAction(() => api.patch(`/products/${product.id}`, { archived: false }))}>
                    არქივიდან დაბრუნება
                  </Button>
                ) : (
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirm('archive')}>
                    დაარქივება
                  </Button>
                )}
                {canDelete && (
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirm('delete')}>
                    წაშლა
                  </Button>
                )}
              </span>
            )}
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              გაუქმება
            </Button>
            <Button type="submit" disabled={busy}>
              შენახვა
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field
            label="დასახელება"
            value={values.name}
            onChange={(event) => set('name', event.target.value)}
            error={errors.name}
            className="form-grid__wide"
            autoFocus
          />
          <Select
            label="ერთეული"
            value={values.unitChoice}
            options={unitOptions}
            placeholder="—"
            onChange={(event) => set('unitChoice', event.target.value)}
            error={values.unitChoice === OTHER_UNIT ? undefined : errors.unit}
          />
          {values.unitChoice === OTHER_UNIT && (
            <Field
              label="ერთეული (ჩაწერე)"
              value={values.customUnit}
              onChange={(event) => set('customUnit', event.target.value)}
              error={errors.unit}
              placeholder="მაგ.: შეკვრა"
            />
          )}
          {rsEnabled && (
            <RsUnitSelect
              value={values.rsUnit}
              unit={values.unitChoice === OTHER_UNIT ? values.customUnit : values.unitChoice}
              error={errors.rsUnitId}
              onChange={(rsUnit) => set('rsUnit', rsUnit)}
            />
          )}
          <Field
            label="ფასი"
            value={values.price}
            onChange={(event) => set('price', event.target.value)}
            error={errors.price}
            inputMode="decimal"
            placeholder="0.00"
            hint={values.vatMode === 'ADDED' ? 'დღგ-ს გარეშე' : values.vatMode === 'INCLUDED' ? 'დღგ-ს ჩათვლით' : undefined}
          />
          <Select
            label="ვალუტა"
            value={values.currency}
            options={options(CURRENCY_LABEL)}
            onChange={(event) => set('currency', event.target.value as Currency)}
            error={errors.currency}
          />
          <Select
            label="დღგ-ს რეჟიმი"
            value={values.vatMode}
            options={options(VAT_MODE_LABEL)}
            onChange={(event) => set('vatMode', event.target.value as VatMode)}
            error={errors.vatMode}
          />
          <TextAreaField
            label="შენიშვნა"
            value={values.note}
            onChange={(event) => set('note', event.target.value)}
            error={errors.note}
            className="form-grid__wide"
          />
        </div>
        {product && product.usageCount > 0 && (
          <p className="muted">გამოყენებულია ინვოისებში ({product.usageCount}), ამიტომ ვერ წაიშლება, მხოლოდ დაარქივდება.</p>
        )}
        {errors.form && (
          <p className="field__message field__message--error" role="alert">
            {errors.form}
          </p>
        )}
      </Dialog>

      {product && (
        <>
          <ConfirmDialog
            open={open && confirm === 'archive'}
            title={`დაარქივდეს „${product.name}“?`}
            message="სიიდან გაქრება და ახალ ინვოისში ვეღარ აირჩევ. ძველი ინვოისები უცვლელი დარჩება."
            confirmLabel="დაარქივება"
            busy={busy}
            error={errors.form}
            onConfirm={() => void runAction(() => api.patch(`/products/${product.id}`, { archived: true }))}
            onCancel={() => setConfirm(null)}
          />
          <ConfirmDialog
            open={open && confirm === 'delete'}
            title={`წაიშალოს „${product.name}“?`}
            message="პროდუქტი სამუდამოდ წაიშლება."
            confirmLabel="წაშლა"
            danger
            busy={busy}
            error={errors.form}
            onConfirm={() => void runAction(() => api.delete(`/products/${product.id}`))}
            onCancel={() => setConfirm(null)}
          />
        </>
      )}
    </>
  );
}
