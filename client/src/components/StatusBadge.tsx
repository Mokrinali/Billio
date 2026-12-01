import { DISPLAY_STATUS_LABEL, type DisplayStatus } from '@billio/shared';

export function StatusBadge({ status }: { status: DisplayStatus }) {
  return <span className={`status-badge status-badge--${status.toLowerCase()}`}>{DISPLAY_STATUS_LABEL[status]}</span>;
}
