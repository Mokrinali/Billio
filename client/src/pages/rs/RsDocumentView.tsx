import {
  formatMoney,
  formatQuantity,
  RS_DOC_TYPE_LABEL,
  RS_KIND_LABEL,
  rsDocumentVoid,
  type RsKind,
  type RsRemoteDocumentDto,
} from '@billio/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** Tetri -> "1,250.00 ₾" */
export const gel = (tetri: number) => formatMoney(tetri, 'GEL');

/** RS local date-time "2026-12-09T14:05:00" -> "09.12.2026 14:05"; "—" when missing. */
export function formatRsDateTime(value: string | null): string {
  if (!value) return '—';
  const date = `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
  const time = value.slice(11, 16);
  return time ? `${date} ${time}` : date;
}

/** Status pill: active ones stand out, cancelled/deleted ones read as errors. */
export function RsStatusPill({ kind, status, text }: { kind: RsKind; status: number; text: string }) {
  const className = rsDocumentVoid(status) ? 'pill pill--error' : status === 0 ? 'pill' : 'pill pill--primary';
  return (
    <span className={className} title={RS_KIND_LABEL[kind]}>
      {text}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children || '—'}</dd>
    </div>
  );
}

/** Everything RS holds about one document: parties, transport, dates and goods. */
export function RsDocumentView({ document: doc }: { document: RsRemoteDocumentDto }) {
  const party = (name: string, tin: string) => [name, tin].filter(Boolean).join(' · ');
  return (
    <div className="stack">
      <dl className="rs-facts">
        <Fact label="ნომერი">{doc.number || 'ჯერ არ აქვს'}</Fact>
        <Fact label="სტატუსი">
          <RsStatusPill kind={doc.kind} status={doc.status} text={doc.statusText} />
          {doc.confirmed && <span className="muted"> · დადასტურებული</span>}
        </Fact>
        <Fact label="ტიპი">{RS_DOC_TYPE_LABEL[doc.type] ?? (doc.type ? String(doc.type) : '—')}</Fact>
        <Fact label="გამყიდველი">{party(doc.sellerName, doc.sellerTin)}</Fact>
        <Fact label="მყიდველი">{party(doc.buyerName, doc.buyerTin)}</Fact>
        {doc.invoice && (
          <Fact label="ინვოისი">
            <Link to={`/invoices/${doc.invoice.id}/edit`}>№ {doc.invoice.number}</Link>
          </Fact>
        )}
        <Fact label="საწყისი მისამართი">{doc.startAddress}</Fact>
        <Fact label="მიწოდების მისამართი">{doc.endAddress}</Fact>
        {(doc.driverTin || doc.driverName) && <Fact label="მძღოლი">{party(doc.driverName, doc.driverTin)}</Fact>}
        {doc.carNumber && <Fact label="მანქანა">{doc.carNumber}</Fact>}
        {doc.transportText && <Fact label="ტრანსპორტირება">{doc.transportText}</Fact>}
        {doc.transportCost > 0 && <Fact label="ტრანსპორტირების ხარჯი">{gel(doc.transportCost)}</Fact>}
        <Fact label="შექმნა">{formatRsDateTime(doc.createDate)}</Fact>
        <Fact label="გააქტიურება">{formatRsDateTime(doc.activateDate)}</Fact>
        {doc.beginDate && <Fact label="ტრანსპორტირების დაწყება">{formatRsDateTime(doc.beginDate)}</Fact>}
        {doc.closeDate && <Fact label="დასრულება">{formatRsDateTime(doc.closeDate)}</Fact>}
        {doc.comment && <Fact label="შენიშვნა">{doc.comment}</Fact>}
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
            {doc.goods.map((line, index) => (
              <tr key={`${line.barcode}-${index}`}>
                <td>{line.name}</td>
                <td className="num">{formatQuantity(line.quantity)}</td>
                <td>{line.unitText}</td>
                <td className="num">{line.price.toFixed(4).replace(/\.?0+$/, '')} ₾</td>
                <td className="num">{gel(line.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>სულ</td>
              <td className="num">{gel(doc.amount)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
