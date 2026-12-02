import { WORKSPACE_CONTEXT_HEADER } from '../contracts.js';
import type { ApiProblem, DocumentDetail, DocumentList, Session } from '../contracts.js';

const sharedDocumentKey = 'folio-open-shared-document';

export function rememberSharedDocument(context: string, id: string | null) {
  try {
    if (id) sessionStorage.setItem(sharedDocumentKey, context + ':' + id);
    else sessionStorage.removeItem(sharedDocumentKey);
  } catch { /* The reader can still open when session storage is unavailable. */ }
}

function rememberedSharedDocument(context: string) {
  try {
    const selection = sessionStorage.getItem(sharedDocumentKey);
    const prefix = context + ':';
    return selection?.startsWith(prefix) ? selection.slice(prefix.length) : null;
  } catch { return null; }
}

export class RequestError extends Error {
  constructor(message: string, public code: string, public status: number) { super(message); }
}

export async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, signal: options?.signal ?? AbortSignal.timeout(8_000) });
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as ApiProblem | null;
    throw new RequestError(problem?.error.message ?? 'Something went wrong. Please try again.', problem?.error.code ?? 'request_failed', response.status);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export function createWorkspaceSessionLoader() {
  let active: AbortController | undefined;

  function cancel() {
    active?.abort();
    active = undefined;
  }

  async function load(onSession: (session: Session) => boolean) {
    cancel();
    const controller = new AbortController();
    const requestSignal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]);
    active = controller;
    try {
      const session = await request<Session>('/api/session', { cache: 'no-store', signal: requestSignal() });
      if (controller.signal.aborted || !onSession(session)) return;

      if (!session.account || !session.contextId) return { session, documents: null, reader: undefined };
      const headers = { [WORKSPACE_CONTEXT_HEADER]: session.contextId };
      const documents = await request<DocumentList>('/api/documents', { headers, signal: requestSignal() });
      const selected = rememberedSharedDocument(session.contextId);
      let reader: DocumentDetail | null | undefined;
      if (selected) {
        reader = null;
        if (documents.shared.some(document => document.id === selected)) {
          try {
            const detail = await request<DocumentDetail>(`/api/documents/${selected}`, { headers, signal: requestSignal() });
            if (detail.access === 'reader') reader = detail;
          } catch (error) {
            if (!(error instanceof RequestError) || error.status !== 404) throw error;
          }
        }
      }
      if (!controller.signal.aborted) return { session, documents, reader };
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (active === controller) active = undefined;
    }
  }

  return { cancel, load };
}
