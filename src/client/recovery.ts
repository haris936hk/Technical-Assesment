import type { JSONContent } from '@tiptap/core';
import type { SaveDocument } from '../contracts.js';

export interface SaveAttempt { id: string; payload: SaveDocument; version: number }
export interface Draft { title: string; content: JSONContent; revision: number; version: number; pending: SaveAttempt | null; dirty: boolean }

interface Checkpoint { id: string; draft: Draft; published: false | 'session' | 'database' }
type StoredDraft = Draft & { tabs?: string[]; copiedWithPointer?: boolean };
const memory = new Map<string, Checkpoint>();
const unavailable = new Set<string>();
const pendingCheckpoints = new Map<string, symbol>();
const pointers = 'folio-draft:';
const key = (account: string, document: string) => `${pointers}${account}:${document}`;
function readPointer(name: string) {
  const value = sessionStorage.getItem(name);
  if (!value) return null;
  const end = value.indexOf('\n');
  return end < 0 ? { id: value } : { id: value.slice(0, end), snapshot: value.slice(end + 1) };
}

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
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const tx = db.transaction('drafts', mode);
  const request = action(tx.objectStore('drafts'));
  tx.oncomplete = () => resolve(request.result);
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
  return promise;
}

function identifyTab() {
  const prefix = 'folio-drafts:';
  try {
    // Reloads keep the browsing context name. New tabs can inherit sessionStorage.
    if (!window.name) window.name = prefix + crypto.randomUUID();
    if (window.name.startsWith(prefix)) return window.name;
    // Leave names assigned by the opener available as window targets.
    const existing = history.state?.folioDraftTab;
    if (typeof existing === 'string') return existing;
    const id = crypto.randomUUID();
    history.replaceState({ ...history.state, folioDraftTab: id }, '');
    return id;
  } catch { return null; }
}

const tab = identifyTab();

function updateStoredDraft(id: string, update: (current: StoredDraft | undefined) => StoredDraft | null | undefined) {
  return transaction('readwrite', store => {
    const read = store.get(id) as IDBRequest<StoredDraft | undefined>;
    read.onsuccess = () => {
      try {
        const updated = update(read.result);
        if (updated === null) store.delete(id);
        else if (updated) store.put(updated, id);
      } catch { store.transaction.abort(); }
    };
    return read;
  });
}

async function registerTab() {
  if (!tab) return;
  try {
    const ids = Object.keys(sessionStorage).filter(name => name.startsWith(pointers))
      .map(name => readPointer(name)?.id);
    await Promise.all(ids.map(id => id && updateStoredDraft(id, current => {
      if (current?.copiedWithPointer && current.tabs && !current.tabs.includes(tab)) {
        return { ...current, tabs: [...current.tabs, tab] };
      }
    }).catch(() => {})));
  } catch { /* Storage may be unavailable in this window. */ }
}

// Register every inherited pointer at startup, including drafts in other accounts.
const registered = registerTab();

function releaseDraft(id: string) {
  void updateStoredDraft(id, current => {
    // A tab can inherit a pointer before it can register. It needs its own copy.
    if (!tab || !current?.copiedWithPointer || !current.tabs?.includes(tab)) return;
    const tabs = current.tabs.filter(candidate => candidate !== tab);
    return tabs.length ? { ...current, tabs } : null;
  }).catch(() => {});
}

export async function checkpoint(account: string, document: string, draft: Draft): Promise<boolean> {
  const name = key(account, document);
  const active = memory.get(name);
  if (active?.published && !pendingCheckpoints.has(name) && active.draft.version === draft.version
    && active.draft.revision === draft.revision && active.draft.pending === draft.pending && active.draft.dirty === draft.dirty) return true;
  const pending = markDraftPending(account, document);
  // Match each session copy to its own IndexedDB record. Reuse the ID when
  // IndexedDB is the only copy, so later edits do not accumulate retained bodies.
  const databaseOnly = active?.published === 'database';
  const entry: Checkpoint = databaseOnly
    ? { id: active.id, draft, published: 'database' }
    : { id: crypto.randomUUID(), draft, published: false };
  memory.set(name, entry);
  const { id } = entry;
  let written = false;
  try {
    await registered;
    if (memory.get(name) !== entry) return true;
    const stored: StoredDraft = { ...draft, tabs: tab ? [tab] : undefined, copiedWithPointer: !databaseOnly };
    await transaction('readwrite', store => store.put(stored, id));
    written = true;
    if (memory.get(name) !== entry) return true;
    if (!databaseOnly) {
      const previous = readPointer(name)?.id;
      try {
        sessionStorage.setItem(name, id + '\n' + JSON.stringify(draft));
        entry.published = 'session';
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error;
        // Persist the retention flag before making an ID-only pointer visible.
        await transaction('readwrite', store => store.put({ ...stored, copiedWithPointer: false }, id));
        if (memory.get(name) !== entry) return true;
        sessionStorage.setItem(name, id);
        entry.published = 'database';
      }
      if (previous) releaseDraft(previous);
    }
    unavailable.delete(name);
    if (pendingCheckpoints.get(name) === pending) finishCheckpoint(name);
    return true;
  } catch {
    if (memory.get(name) !== entry) return true;
    unavailable.add(name);
    return false;
  } finally {
    if (written && !entry.published) void transaction('readwrite', store => store.delete(id)).catch(() => {});
  }
}
export async function loadDraft(account: string, document: string): Promise<{ draft: Draft | null; limited: boolean }> {
  const name = key(account, document);
  const local = memory.get(name);
  if (local) return { draft: local.draft, limited: unavailable.has(name) };
  try {
    await registered;
    const pointer = readPointer(name);
    if (!pointer) return { draft: null, limited: false };
    const draft = pointer.snapshot
      ? JSON.parse(pointer.snapshot) as Draft
      : await transaction<Draft | undefined>('readonly', store => store.get(pointer.id));
    return { draft: draft ?? null, limited: false };
  } catch { return { draft: null, limited: true }; }
}
export function discardDraft(account: string, document: string) {
  const name = key(account, document);
  try {
    const pointed = readPointer(name);
    sessionStorage.removeItem(name);
    if (pointed) void registered.then(() => releaseDraft(pointed.id));
  } catch { /* The in-memory copy can still be discarded. */ }
  memory.delete(name);
  unavailable.delete(name);
  finishCheckpoint(name);
}
