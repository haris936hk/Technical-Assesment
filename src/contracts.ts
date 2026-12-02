import type { JSONContent } from '@tiptap/core';

export const IMPORT_MAX_BYTES = 256 * 1024;
export const IMPORT_MAX_LINES = 2_000;

export const WORKSPACE_CONTEXT_HEADER = 'x-workspace-context';
export const IDEMPOTENCY_HEADER = 'idempotency-key';

export interface Account {
  id: string;
  name: string;
}
export interface Session {
  account: Account | null;
  contextId: string | null;
  demoAccounts: Account[];
}
export interface DocumentSummary {
  id: string;
  title: string;
  owner: Account;
  updatedAt: string;
}
export interface DocumentList {
  owned: DocumentSummary[];
  shared: DocumentSummary[];
}
export interface DocumentDetail extends DocumentSummary {
  access: 'owner' | 'reader';
  content: JSONContent;
  revision: number;
  recipients: Account[];
}
export interface SaveDocument {
  title: string;
  content: JSONContent;
  revision: number;
}
export interface SaveOutcome {
  committedRevision: number | null;
  currentRevision: number;
}
export interface ApiProblem {
  error: { code: string; message: string };
}
