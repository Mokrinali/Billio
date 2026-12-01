import type { ReactNode } from 'react';

export interface TableColumn<Row> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  /** CSS width, e.g. "110px". Columns without a width share the remaining space. */
  width?: string;
  /** Clicking the header sorts by this column (needs `sort` and `onSort` on the table). */
  sortable?: boolean;
  render: (row: Row) => ReactNode;
}

export interface TableSort {
  key: string;
  dir: 'asc' | 'desc';
}

interface TableProps<Row> {
  columns: TableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string | number;
  /** Shown instead of rows when the list is empty. */
  empty?: ReactNode;
  /** Narrower screens scroll the table sideways inside its box instead of squeezing it. */
  minWidth?: number;
  sort?: TableSort;
  onSort?: (key: string) => void;
}

export function Table<Row>({ columns, rows, rowKey, empty, minWidth = 640, sort, onSort }: TableProps<Row>) {
  if (rows.length === 0 && empty) {
    return <>{empty}</>;
  }

  return (
    <div className="table-scroll">
      <table className="table" style={{ minWidth }}>
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort?.key === column.key ? sort.dir : undefined;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={column.align === 'right' ? 'table__cell--right' : undefined}
                  style={column.width ? { width: column.width } : undefined}
                  aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : column.sortable ? 'none' : undefined}
                >
                  {column.sortable && onSort ? (
                    <button type="button" className="table__sort" onClick={() => onSort(column.key)}>
                      {column.header}
                      <span className="table__sort-icon" aria-hidden="true">
                        {sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '↕'}
                      </span>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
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
