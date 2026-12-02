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

/** Columns read from an import file; a product list needs only a handful. */
const MAX_COLUMNS = 50;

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
  // Refuse a sheet that is too long before touching its rows (plus the header and a few blank ones).
  if (sheet.actualRowCount > maxRows + 10) {
    throw new HttpError(400, `ფაილში ${sheet.actualRowCount - 1} სტრიქონია. ერთ ჯერზე მაქსიმუმ ${maxRows}.`);
  }

  let headers: string[] | null = null;
  const rows: SheetData['rows'] = [];
  let rowCount = 0;
  // One stray cell far to the right would otherwise make every row thousands of cells wide.
  const width = Math.min(sheet.columnCount, MAX_COLUMNS);

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (headers !== null && rowCount >= maxRows) {
      rowCount++; // only counted: already too many
      return;
    }
    const cells: CellValue[] = [];
    // findCell, not getCell: getCell creates the missing cells, which for wide sparse rows fills the memory.
    for (let column = 1; column <= width; column++) cells.push(cellValue(row.findCell(column)?.value ?? null));
    if (cells.every((cell) => cell === null)) return;
    if (headers === null) {
      headers = cells.map((cell, index) => (cell === null ? `სვეტი ${index + 1}` : String(cell).trim()));
      return;
    }
    rowCount++;
    // Past the limit only count, so a huge file does not fill the memory before it is refused.
    if (rowCount <= maxRows) rows.push({ row: rowNumber, cells });
  });

  if (headers === null) throw new HttpError(400, 'ფაილი ცარიელია');
  if (rowCount > maxRows) {
    throw new HttpError(400, `ფაილში ${rowCount} სტრიქონია. ერთ ჯერზე მაქსიმუმ ${maxRows}.`);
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
