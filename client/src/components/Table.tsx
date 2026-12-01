import type { ReactNode } from 'react';

export interface TableColumn<Row> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  /** CSS width, e.g. "110px". Columns without a width share the remaining space. */
  width?: string;
  render: (row: Row) => ReactNode;
}

interface TableProps<Row> {
  columns: TableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string | number;
  /** Shown instead of rows when the list is empty. */
  empty?: ReactNode;
  /** Narrower screens scroll the table sideways inside its box instead of squeezing it. */
  minWidth?: number;
}

export function Table<Row>({ columns, rows, rowKey, empty, minWidth = 640 }: TableProps<Row>) {
  if (rows.length === 0 && empty) {
    return <>{empty}</>;
  }

  return (
    <div className="table-scroll">
      <table className="table" style={{ minWidth }}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.align === 'right' ? 'table__cell--right' : undefined}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td key={column.key} className={column.align === 'right' ? 'table__cell--right' : undefined}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
