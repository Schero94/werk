import {APPROVAL_POLICIES, ApprovalPolicy} from '@rokura/protocol';

export const POLICIES: {
  value: ApprovalPolicy;
  label: string;
  detail: string;
}[] = ApprovalPolicy.options.map(value => ({
  value,
  ...APPROVAL_POLICIES[value],
}));
