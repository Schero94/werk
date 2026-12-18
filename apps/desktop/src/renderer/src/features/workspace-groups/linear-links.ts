import type {GroupLinearIssues} from '@n8n-loop/protocol/host-api/types';

/** The ID Linear now gives a stored direct link: a ticket moved to another team stays linked under its old ID. */
export function currentIssueId(
  data: Pick<GroupLinearIssues, 'aliases'> | undefined,
  id: string,
): string {
  return data?.aliases?.find(([stored]) => stored === id)?.[1] ?? id;
}
