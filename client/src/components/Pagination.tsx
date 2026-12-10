import { Button } from './Button.tsx';

interface PaginationProps {
  /** Zero-based page shown now. */
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}

/** "1–50 / 1562" with previous / next buttons. Hidden when everything fits on one page. */
export function Pagination({ page, pageSize, total, onPage }: PaginationProps) {
  const pages = Math.ceil(total / pageSize);
  if (pages <= 1) return null;
  const first = page * pageSize + 1;
  const last = Math.min(total, first + pageSize - 1);
  return (
    <nav className="pagination" aria-label="გვერდები">
      <span className="pagination__range muted">
        {first}–{last} / {total}
      </span>
      <div className="pagination__buttons">
        <Button variant="secondary" disabled={page === 0} onClick={() => onPage(page - 1)}>
          ← წინა
        </Button>
        <span className="pagination__page">
          {page + 1} / {pages}
        </span>
        <Button variant="secondary" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
          შემდეგი →
        </Button>
      </div>
    </nav>
  );
}
