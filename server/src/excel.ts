import { formatDate, type CellValue } from '@billio/shared';
import ExcelJS from 'exceljs';
import { HttpError } from './http.ts';

export interface SheetData {
  headers: string[];
  /** Data rows below the header; `row` is the row number as Excel shows it. */
  rows: { row: number; cells: CellValue[] }[];
}

/** Plain value of a cell: formulas give their result, rich text and links give their text. */
function cellValue(value: ExcelJS.CellValue): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return formatDate(value);
  if (typeof value === 'object') {
    if ('result' in value) return cellValue(value.result as ExcelJS.CellValue);
    if ('richText' in value) return cellValue(value.richText.map((part) => part.text).join(''));
    if ('text' in value) return cellValue(value.text as ExcelJS.CellValue);
    if ('error' in value) return null;
  }
  return String(value);
}

/** Reads the first sheet that has data: the first non-empty row is the header. */
export async function readFirstSheet(data: Buffer, maxRows: number): Promise<SheetData> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new HttpError(400, 'ფაილი ვერ წავიკითხე. საჭიროა Excel-ის .xlsx ფაილი.');
  }

  const sheet = workbook.worksheets.find((ws) => ws.actualRowCount > 0);
  if (!sheet) throw new HttpError(400, 'ფაილი ცარიელია');

  let headers: string[] | null = null;
  const rows: SheetData['rows'] = [];
  const width = sheet.columnCount;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: CellValue[] = [];
    for (let column = 1; column <= width; column++) cells.push(cellValue(row.getCell(column).value));
    if (cells.every((cell) => cell === null)) return;
    if (headers === null) {
      headers = cells.map((cell, index) => (cell === null ? `სვეტი ${index + 1}` : String(cell).trim()));
      return;
    }
    rows.push({ row: rowNumber, cells });
  });

  if (headers === null) throw new HttpError(400, 'ფაილი ცარიელია');
  if (rows.length > maxRows) {
    throw new HttpError(400, `ფაილში ${rows.length} სტრიქონია. ერთ ჯერზე მაქსიმუმ ${maxRows}.`);
  }
  return { headers, rows };
}

export interface ColumnSpec {
  header: string;
  width: number;
  /** Number format for the column, e.g. "#,##0.00". */
  numFmt?: string;
}

/** Builds a one-sheet workbook with a bold, frozen header row. */
export function buildSheet(workbook: ExcelJS.Workbook, name: string, columns: ColumnSpec[], rows: CellValue[][]) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({ header: column.header, width: column.width, style: column.numFmt ? { numFmt: column.numFmt } : {} }));
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) sheet.addRow(row);
  return sheet;
}

export async function toBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Content-Disposition with today's date, e.g. Billio-products-2026-12-01.xlsx */
export function attachmentName(base: string): string {
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return `attachment; filename="Billio-${base}-${date}.xlsx"`;
}
