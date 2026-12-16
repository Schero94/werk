import type {WorkflowStatusType} from '@n8n-loop/protocol/host-api/workflow-status';
import type {ReactElement} from 'react';

/** A tracker status as a ring, Linear style: its shape says the stage, so it reads without the colour. */
export function WorkflowRing({
  type,
  size = 15,
}: {
  type: WorkflowStatusType | undefined;
  size?: number;
}): ReactElement {
  switch (type) {
    case 'completed':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" fill="#5E6AD2" />
          <path
            d="M5.5 8.1L7.2 9.8L10.6 6.3"
            stroke="#fff"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'started':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="6" stroke="#F59E0B" strokeWidth="1.5" />
          <path d="M8 2a6 6 0 0 1 6 6H8V2Z" fill="#F59E0B" />
        </svg>
      );
    case 'canceled':
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
          <circle
            cx="8"
            cy="8"
            r="6"
            stroke="currentColor"
            strokeWidth="1.4"
            className="text-muted-soft"
          />
          <path
            d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            className="text-muted-soft"
          />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
          <circle
            cx="8"
            cy="8"
            r="6"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeDasharray={type === 'backlog' ? '2.5 2.5' : undefined}
            className="text-muted-ink"
          />
        </svg>
      );
  }
}
