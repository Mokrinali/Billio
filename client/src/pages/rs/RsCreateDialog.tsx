import {
  formatQuantity,
  parseMoney,
  parseQuantity,
  RS_DOC_TYPE_LABEL,
  RS_DOC_TYPES,
  RS_KIND_LABEL,
  RS_UNITS,
  rsUnitLabel,
  type RsCreateInput,
  type RsDocType,
  type RsDraftDto,
  type RsKind,
  type RsRemoteDocumentDto,
  type RsTransportMode,
} from '@billio/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { api, errorMessage } from '../../api.ts';
import { Button } from '../../components/Button.tsx';
import { Checkbox } from '../../components/Checkbox.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { Select } from '../../components/Select.tsx';
import { TextAreaField } from '../../components/TextAreaField.tsx';
import { gel } from './RsDocumentView.tsx';
import './rs.css';

interface RsCreateDialogProps {
  invoiceId: number;
  /** Kind of document to make; null closes the dialog. */
  kind: RsKind | null;
  onClose: () => void;
  /** The document as RS has it right after creation (a waybill is saved, a tax document active). */
  onCreated: (document: RsRemoteDocumentDto) => void;
}

interface LineState {
  quantity: string;
  rsUnitId: string;
}

interface FormState {
  type: RsDocType;
  lines: LineState[];
  startAddress: string;
  endAddress: string;
  transportMode: RsTransportMode;
  driverTin: string;
  driverName: string;
  driverForeign: boolean;
  carNumber: string;
  transportText: string;
  transportCost: string;
  transportCostPayer: '1' | '2';
  rate: string;
  comment: string;
}

type Errors = Partial<Record<'form' | 'lines' | 'startAddress' | 'endAddress' | 'driverTin' | 'carNumber' | 'transportText' | 'transportCost' | 'rate', string>> & {
  line?: Record<number, string>;
};

const TYPE_OPTIONS = RS_DOC_TYPES.map((type) => ({ value: String(type), label: RS_DOC_TYPE_LABEL[type] ?? String(type) }));

const EMPTY_LINE: LineState = { quantity: '', rsUnitId: '' };
/** The form state of draft line `index` (the two arrays always have the same length). */
const lineAt = (form: FormState, index: number): LineState => form.lines[index] ?? EMPTY_LINE;
const MODE_OPTIONS = [
  { value: 'CAR', label: 'ავტომობილით' },
  { value: 'OTHER', label: 'სხვა საშუალებით' },
];
const PAYER_OPTIONS = [
  { value: '1', label: 'მყიდველი' },
  { value: '2', label: 'გამყიდველი' },
];
const UNIT_OPTIONS = RS_UNITS.map((unit) => ({ value: String(unit.id), label: unit.label }));

/** Lari per unit × 10000 -> "2.715" */
const rateText = (rate: number) => String(rate / 10000);

function initialForm(draft: RsDraftDto): FormState {
  return {
    type: draft.kind === 'WAYBILL' ? 2 : 3,
    lines: draft.lines.map((line) => ({
      quantity: line.remaining > 0 ? formatQuantity(line.remaining) : '',
      rsUnitId: line.rsUnitId === null ? '' : String(line.rsUnitId),
    })),
    startAddress: draft.startAddress,
    endAddress: draft.addresses[0] ?? '',
    transportMode: 'CAR',
    driverTin: draft.drivers[0]?.tin ?? '',
    driverName: draft.drivers[0]?.name ?? '',
    driverForeign: draft.drivers[0]?.foreign ?? false,
    carNumber: draft.drivers[0]?.carNumber || draft.cars[0] || '',
    transportText: '',
    transportCost: '',
    transportCostPayer: '1',
    rate: draft.rate === null ? '' : rateText(draft.rate),
    comment: '',
  };
}

/** Lari amount for a quantity (thousandths) at a unit price (lari) -> tetri. */
const lineTetri = (quantity: number, price: number) => Math.round((quantity / 1000) * price * 100);

/**
 * New waybill or tax document from an invoice: lines (what is still left on the invoice), units,
 * addresses, transport and the rate. A waybill is saved on RS and then reviewed in RsDocumentDialog;
 * a tax document is activated at once by RS, so it is reviewed here before sending.
 */
export function RsCreateDialog({ invoiceId, kind, onClose, onCreated }: RsCreateDialogProps) {
  const [draft, setDraft] = useState<RsDraftDto | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'loading' | 'sending' | null>(null);
  const latest = useRef(0);
  const listId = useId();

  useEffect(() => {
    if (kind === null) return;
    const request = ++latest.current;
    setDraft(null);
    setForm(null);
    setStep('form');
    setErrors({});
    setBusy('loading');
    api
      .get<RsDraftDto>(`/invoices/${invoiceId}/rs-draft?kind=${kind}`)
      .then((loaded) => {
        if (request !== latest.current) return;
        setDraft(loaded);
        setForm(initialForm(loaded));
      })
      .catch((e) => request === latest.current && setErrors({ form: errorMessage(e) }))
      .finally(() => request === latest.current && setBusy(null));
  }, [invoiceId, kind]);

  const set = (changes: Partial<FormState>) => setForm((current) => (current ? { ...current, ...changes } : current));
  const setLine = (index: number, changes: Partial<LineState>) =>
    setForm((current) =>
      current ? { ...current, lines: current.lines.map((line, i) => (i === index ? { ...line, ...changes } : line)) } : current,
    );

  const transport = form?.type === 2;
  const gelInvoice = draft?.invoice.currency === 'GEL';

  /** The request body, or null with `errors` filled in. */
  const validate = (): RsCreateInput | null => {
    if (!draft || !form || kind === null) return null;
    const found: Errors = {};
    const line: Record<number, string> = {};
    const lines: RsCreateInput['lines'] = [];
    draft.lines.forEach((draftLine, index) => {
      const state = lineAt(form, index);
      const quantity = parseQuantity(state.quantity);
      if (quantity === null || quantity === 0) return;
      if (quantity === 'invalid' || quantity < 0) {
        line[index] = 'არასწორი რაოდენობა';
      } else if (quantity > draftLine.remaining) {
        line[index] = `მაქსიმუმ ${formatQuantity(draftLine.remaining)}`;
      } else if (state.rsUnitId === '') {
        line[index] = 'აირჩიე ერთეული';
      } else {
        lines.push({ invoiceItemId: draftLine.invoiceItemId, quantity, rsUnitId: Number(state.rsUnitId) });
      }
    });
    if (Object.keys(line).length > 0) found.line = line;
    else if (lines.length === 0) found.lines = 'მიუთითე რაოდენობა ერთ ხაზზე მაინც.';

    if (form.startAddress.trim() === '') found.startAddress = 'მიუთითე საწყისი მისამართი';
    if (transport && form.endAddress.trim() === '') found.endAddress = 'მიუთითე მიწოდების მისამართი';
    if (transport && form.transportMode === 'CAR') {
      if (form.driverTin.trim() === '') found.driverTin = 'მიუთითე მძღოლის პირადი ნომერი';
      if (form.carNumber.trim() === '') found.carNumber = 'მიუთითე მანქანის ნომერი';
    }
    if (transport && form.transportMode === 'OTHER' && form.transportText.trim() === '') {
      found.transportText = 'აღწერე, როგორ გადაიზიდება საქონელი';
    }
    const transportCost = transport && form.transportCost.trim() !== '' ? parseMoney(form.transportCost) : 0;
    if (transportCost === null || transportCost < 0) found.transportCost = 'არასწორი თანხა';

    let rate = 10000;
    if (!gelInvoice) {
      const value = Number(form.rate.trim().replace(',', '.'));
      if (!Number.isFinite(value) || value <= 0) found.rate = 'მიუთითე კურსი';
      else rate = Math.round(value * 10000);
    }

    setErrors(found);
    if (Object.keys(found).length > 0) return null;
    const car = transport && form.transportMode === 'CAR';
    return {
      kind,
      type: form.type,
      lines,
      startAddress: form.startAddress.trim(),
      endAddress: form.endAddress.trim(),
      transportMode: form.transportMode,
      driverTin: car ? form.driverTin.trim() : '',
      driverName: car ? form.driverName.trim() : '',
      driverForeign: car ? form.driverForeign : false,
      carNumber: car ? form.carNumber.trim() : '',
      transportText: transport && form.transportMode === 'OTHER' ? form.transportText.trim() : '',
      transportCost: transportCost ?? 0,
      transportCostPayer: Number(form.transportCostPayer) as 1 | 2,
      rate,
      comment: form.comment.trim(),
    };
  };

  const send = async (input: RsCreateInput) => {
    setBusy('sending');
    setErrors({});
    try {
      const created = await api.post<RsRemoteDocumentDto>(`/invoices/${invoiceId}/rs-documents`, input);
      onCreated(created);
    } catch (e) {
      setErrors({ form: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const submit = () => {
    const input = validate();
    if (!input) return;
    if (kind === 'TAX_DOCUMENT' && step === 'form') setStep('review');
    else void send(input);
  };

  /** Rate applied to the line prices: the draft prices use the NBG rate. */
  const priceFactor = (() => {
    if (!draft || !form || gelInvoice || draft.rate === null) return 1;
    const value = Number(form.rate.trim().replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? (value * 10000) / draft.rate : 1;
  })();
  const priceOf = (price: number) => Math.round(price * priceFactor * 10000) / 10000;

  const sending = busy === 'sending';
  const title = kind ? `${RS_KIND_LABEL[kind]}: ${step === 'review' ? 'გადახედვა' : 'ახალი'}` : '';
  const description =
    step === 'review'
      ? 'საგადასახადო დოკუმენტი RS-ზე გაგზავნისთანავე გააქტიურდება. გადაამოწმე მონაცემები.'
      : draft
        ? `ინვოისი № ${draft.invoice.number} · მყიდველი: ${draft.buyerName || '—'} ${draft.buyerTin ? `(${draft.buyerTin})` : ''}`
        : undefined;
  const submitLabel = sending
    ? 'იგზავნება…'
    : kind === 'WAYBILL'
      ? 'შენახვა RS-ზე'
      : step === 'form'
        ? 'გადახედვა'
        : 'გააქტიურება RS-ზე';

  return (
    <Dialog
      open={kind !== null}
      wide
      busy={sending}
      title={title}
      description={description}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          {step === 'review' ? (
            <Button variant="secondary" disabled={sending} onClick={() => setStep('form')}>
              უკან
            </Button>
          ) : (
            <Button variant="secondary" disabled={sending} onClick={onClose}>
              გაუქმება
            </Button>
          )}
          <Button type="submit" disabled={busy !== null || !form}>
            {submitLabel}
          </Button>
        </>
      }
    >
      {errors.form && (
        <p className="banner banner--error" role="alert">
          {errors.form}
        </p>
      )}
      {!draft && busy === 'loading' && <p className="muted">მზადდება…</p>}
      {draft && form && step === 'form' && (
        <div className="stack">
          {draft.foreignBuyer && (
            <p className="banner banner--error" role="note">
              მყიდველის საიდენტიფიკაციო ნომერი ქართული არ არის. RS შესაძლოა დოკუმენტს არ დაუშვას.
            </p>
          )}
          <div className="table-scroll">
            <table className="rs-lines">
              <thead>
                <tr>
                  <th>დასახელება</th>
                  <th className="num">დარჩენილი</th>
                  <th>რაოდენობა</th>
                  <th>RS ერთეული</th>
                  <th className="num">ფასი</th>
                </tr>
              </thead>
              <tbody>
                {draft.lines.map((line, index) => (
                  <tr key={line.invoiceItemId}>
                    <td>{line.name}</td>
                    <td className="num">
                      {formatQuantity(line.remaining)} {line.unit}
                    </td>
                    <td>
                      <input
                        className={lineAt(form, index).quantity && errors.line?.[index] ? 'control control--invalid' : 'control'}
                        aria-label={`რაოდენობა: ${line.name}`}
                        inputMode="decimal"
                        value={lineAt(form, index).quantity}
                        disabled={line.remaining === 0}
                        onChange={(event) => setLine(index, { quantity: event.target.value })}
                      />
                      {errors.line?.[index] && <p className="field__message field__message--error">{errors.line[index]}</p>}
                    </td>
                    <td>
                      <select
                        className="control control--select"
                        aria-label={`ერთეული: ${line.name}`}
                        value={lineAt(form, index).rsUnitId}
                        onChange={(event) => setLine(index, { rsUnitId: event.target.value })}
                      >
                        <option value="">—</option>
                        {UNIT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num">{priceOf(line.unitPriceGel)} ₾</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {errors.lines && <p className="field__message field__message--error">{errors.lines}</p>}

          <div className="form-grid">
            <Select
              label="ტიპი"
              value={String(form.type)}
              options={TYPE_OPTIONS}
              onChange={(event) => set({ type: Number(event.target.value) as RsDocType })}
            />
            {!gelInvoice && (
              <Field
                label={`კურსი: 1 ${draft.invoice.currency} = ? ₾`}
                inputMode="decimal"
                value={form.rate}
                onChange={(event) => set({ rate: event.target.value })}
                error={errors.rate}
                hint={draft.rateDate ? `ეროვნული ბანკის კურსი, ${draft.rateDate}` : 'ეროვნული ბანკის კურსი ვერ მოიძებნა; ჩაწერე ხელით'}
              />
            )}
            <Field
              label="საწყისი მისამართი"
              value={form.startAddress}
              onChange={(event) => set({ startAddress: event.target.value })}
              error={errors.startAddress}
            />
            <Field
              label="მიწოდების მისამართი"
              list={`${listId}-addresses`}
              value={form.endAddress}
              onChange={(event) => set({ endAddress: event.target.value })}
              error={errors.endAddress}
              hint={draft.addresses.length > 1 ? 'აირჩიე ადრე გამოყენებული ან ჩაწერე ახალი' : undefined}
            />
          </div>
          <datalist id={`${listId}-addresses`}>
            {draft.addresses.map((address) => (
              <option key={address} value={address} />
            ))}
          </datalist>

          {transport && (
            <>
              <div className="form-grid">
                <Select
                  label="ტრანსპორტირება"
                  value={form.transportMode}
                  options={MODE_OPTIONS}
                  onChange={(event) => set({ transportMode: event.target.value as RsTransportMode })}
                />
                {form.transportMode === 'CAR' ? (
                  <>
                    <Field
                      label="მძღოლის პირადი ნომერი"
                      list={`${listId}-drivers`}
                      value={form.driverTin}
                      error={errors.driverTin}
                      onChange={(event) => {
                        const tin = event.target.value;
                        const known = draft.drivers.find((driver) => driver.tin === tin.trim());
                        set(
                          known
                            ? { driverTin: tin, driverName: known.name, driverForeign: known.foreign, carNumber: known.carNumber || form.carNumber }
                            : { driverTin: tin },
                        );
                      }}
                    />
                    <Field
                      label="მძღოლის სახელი, გვარი"
                      value={form.driverName}
                      hint={form.driverForeign ? undefined : 'ქართული პირადი ნომრისთვის RS თავად შეავსებს'}
                      onChange={(event) => set({ driverName: event.target.value })}
                    />
                    <Field
                      label="მანქანის ნომერი"
                      list={`${listId}-cars`}
                      value={form.carNumber}
                      error={errors.carNumber}
                      onChange={(event) => set({ carNumber: event.target.value })}
                    />
                  </>
                ) : (
                  <Field
                    label="როგორ გადაიზიდება"
                    value={form.transportText}
                    error={errors.transportText}
                    hint="მაგ.: კურიერით, რკინიგზით"
                    onChange={(event) => set({ transportText: event.target.value })}
                  />
                )}
                <Field
                  label="ტრანსპორტირების ხარჯი, ₾"
                  inputMode="decimal"
                  value={form.transportCost}
                  error={errors.transportCost}
                  onChange={(event) => set({ transportCost: event.target.value })}
                />
                <Select
                  label="ხარჯს იხდის"
                  value={form.transportCostPayer}
                  options={PAYER_OPTIONS}
                  onChange={(event) => set({ transportCostPayer: event.target.value as '1' | '2' })}
                />
              </div>
              {form.transportMode === 'CAR' && (
                <Checkbox
                  label="მძღოლი უცხო ქვეყნის მოქალაქეა"
                  checked={form.driverForeign}
                  onChange={(event) => set({ driverForeign: event.target.checked })}
                />
              )}
              <datalist id={`${listId}-drivers`}>
                {draft.drivers.map((driver) => (
                  <option key={driver.id} value={driver.tin}>
                    {driver.name}
                  </option>
                ))}
              </datalist>
              <datalist id={`${listId}-cars`}>
                {draft.cars.map((car) => (
                  <option key={car} value={car} />
                ))}
              </datalist>
            </>
          )}
          <TextAreaField label="შენიშვნა" rows={2} value={form.comment} onChange={(event) => set({ comment: event.target.value })} />
        </div>
      )}
      {draft && form && step === 'review' && <TaxReview draft={draft} form={form} priceOf={priceOf} />}
    </Dialog>
  );
}

/** The tax document as it will be sent: RS activates it straight away, so this is the last look. */
function TaxReview({ draft, form, priceOf }: { draft: RsDraftDto; form: FormState; priceOf: (price: number) => number }) {
  const rows = draft.lines
    .map((line, index) => {
      const quantity = parseQuantity(lineAt(form, index).quantity);
      return typeof quantity === 'number' && quantity > 0 ? { line, quantity, unitId: Number(lineAt(form, index).rsUnitId) } : null;
    })
    .filter((row) => row !== null);
  const total = rows.reduce((sum, row) => sum + lineTetri(row.quantity, priceOf(row.line.unitPriceGel)), 0);
  return (
    <div className="stack">
      <dl className="rs-facts">
        <div>
          <dt>მყიდველი</dt>
          <dd>{[draft.buyerName, draft.buyerTin].filter(Boolean).join(' · ') || '—'}</dd>
        </div>
        <div>
          <dt>ტიპი</dt>
          <dd>{RS_DOC_TYPE_LABEL[form.type]}</dd>
        </div>
        <div>
          <dt>მიწოდების მისამართი</dt>
          <dd>{form.endAddress || '—'}</dd>
        </div>
        {draft.invoice.currency !== 'GEL' && (
          <div>
            <dt>კურსი</dt>
            <dd>
              1 {draft.invoice.currency} = {form.rate} ₾
            </dd>
          </div>
        )}
      </dl>
      <div className="table-scroll">
        <table className="rs-lines">
          <thead>
            <tr>
              <th>დასახელება</th>
              <th className="num">რაოდენობა</th>
              <th>ერთეული</th>
              <th className="num">ფასი</th>
              <th className="num">თანხა</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.line.invoiceItemId}>
                <td>{row.line.name}</td>
                <td className="num">{formatQuantity(row.quantity)}</td>
                <td>{rsUnitLabel(row.unitId)}</td>
                <td className="num">{priceOf(row.line.unitPriceGel)} ₾</td>
                <td className="num">{gel(lineTetri(row.quantity, priceOf(row.line.unitPriceGel)))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>სულ (დაახლოებით; ზუსტ თანხას RS დაითვლის)</td>
              <td className="num">{gel(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
