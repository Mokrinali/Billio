import type { ReactNode } from 'react';

interface CardProps {
  title?: string;
  /** Set to false for content that manages its own padding, such as a table. */
  padded?: boolean;
  children: ReactNode;
}

export function Card({ title, padded = true, children }: CardProps) {
  return (
    <section className="card">
      {title && <h2 className="card__title">{title}</h2>}
      <div className={padded ? 'card__body card__body--padded' : 'card__body'}>{children}</div>
    </section>
  );
}
