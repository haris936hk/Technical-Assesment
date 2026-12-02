import type { JSONContent } from '@tiptap/core';
import type { SaveDocument } from '../contracts.js';

export interface SaveAttempt { id: string; payload: SaveDocument; version: number }
export interface Draft { title: string; content: JSONContent; revision: number; version: number; pending: SaveAttempt | null; dirty: boolean }

interface Checkpoint { id: string; draft: Draft; published: boolean }
const memory = new Map<string, Checkpoint>();
const unavailable = new Set<string>();
const pendingCheckpoints = new Map<string, symbol>();
const pointers = 'folio-draft:';
const key = (account: string, document: string) => `${pointers}${account}:${document}`;
function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
export function markDraftPending(account: string, document: string) {
  const pending = Symbol();
  if (!pendingCheckpoints.size) window.addEventListener('beforeunload', warnBeforeUnload);
  pendingCheckpoints.set(key(account, document), pending);
  return pending;
}
function finishCheckpoint(name: string) {
  pendingCheckpoints.delete(name);
  if (!pendingCheckpoints.size) window.removeEventListener('beforeunload', warnBeforeUnload);
}
let database: Promise<IDBDatabase> | undefined;
function openDatabase() {
  if (database) return database;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const request = indexedDB.open('folio-drafts', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('drafts');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('Draft storage is blocked'));
  database = promise;
  return promise;
}
function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDatabase().then(db => {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const tx = db.transaction('drafts', mode);
    const request = action(tx.objectStore('drafts'));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    return promise;
  });
}
export async function checkpoint(account: string, document: string, draft: Draft): Promise<boolean> {
  const name = key(account, document);
  let entry = memory.get(name);
  if (entry?.published && !pendingCheckpoints.has(name) && entry.draft.version === draft.version
    && entry.draft.revision === draft.revision && entry.draft.pending === draft.pending && entry.draft.dirty === draft.dirty) return true;
  const pending = markDraftPending(account, document);
  if (!entry) {
    // A restored or cloned pointer is read-only until this page forks its own record.
    entry = { id: crypto.randomUUID(), draft, published: false };
    memory.set(name, entry);
  }
  entry.draft = draft;
  const { id } = entry;
  try {
    await transaction('readwrite', store => store.put(draft, id));
    if (memory.get(name) !== entry || entry.draft !== draft) return true;
    if (!entry.published) sessionStorage.setItem(name, id);
    entry.published = true;
    unavailable.delete(name);
    if (pendingCheckpoints.get(name) === pending) finishCheckpoint(name);
    return true;
  } catch {
    if (memory.get(name) !== entry || entry.draft !== draft) return true;
    if (!entry.published) void transaction('readwrite', store => store.delete(id)).catch(() => {});
    unavailable.add(name);
    return false;
  }
}
export async function loadDraft(account: string, document: string): Promise<{ draft: Draft | null; limited: boolean }> {
  const name = key(account, document);
  const local = memory.get(name);
  if (local) return { draft: local.draft, limited: unavailable.has(name) };
  try {
    const id = sessionStorage.getItem(name);
    return { draft: id ? (await transaction<Draft | undefined>('readonly', store => store.get(id))) ?? null : null, limited: false };
  } catch { return { draft: null, limited: true }; }
}
export function discardDraft(account: string, document: string) {
  const name = key(account, document);
  const owned = memory.get(name);
  memory.delete(name);
  unavailable.delete(name);
  finishCheckpoint(name);
  try { sessionStorage.removeItem(name); }
  catch { /* The in-memory copy has still been discarded. */ }
  if (owned) void transaction('readwrite', store => store.delete(owned.id)).catch(() => {});
}
