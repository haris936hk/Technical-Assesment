import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, Ref } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/react';
import { documentExtensions } from '../editor.js';
import { IDEMPOTENCY_HEADER, IMPORT_MAX_BYTES, WORKSPACE_CONTEXT_HEADER } from '../contracts.js';
import type { Account, DocumentDetail, DocumentList, DocumentSummary, SaveOutcome, Session } from '../contracts.js';
import { checkpoint, discardDraft, loadDraft, markDraftPending } from './recovery.js';
import type { Draft, SaveAttempt } from './recovery.js';
import { createWorkspaceSessionLoader, rememberSharedDocument, request, RequestError } from './workspace-api.js';
import { Icon, WorkspaceSymbols } from './workspace-art.js';
import type { IconName } from './workspace-art.js';
import stationery from './assets/folio-stationery.webp';

const json = (value: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
const message = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Please try again.';

function DocumentGroup({ title, documents, selected, disabled, onOpen }: { title: string; documents: DocumentSummary[]; selected?: string; disabled: boolean; onOpen: (id: string) => void }) {
  return <section className="document-group">
    <div className="group-heading"><h3><Icon name={title === 'Owned' ? 'file' : 'share'} />{title}</h3><span>{documents.length}</span></div>
    {documents.length ? <ul className="document-list" role="list">{documents.map(doc => {
      const current = selected === doc.id;
      return <li key={doc.id}><button type="button" className="document-link" aria-current={current ? 'true' : undefined} disabled={disabled} onClick={() => onOpen(doc.id)}>
        <Icon name="file" />
        <span><strong title={doc.title}>{doc.title}</strong>{title === 'Shared with me' && <small>From {doc.owner.name}</small>}</span>
        {current && <Icon name="check" />}
      </button></li>;
    })}</ul> : <p className="empty-list">{title === 'Owned' ? 'Your documents will appear here.' : 'Nothing shared with you yet.'}</p>}
  </section>;
}

function Toolbar({ editor }: { editor: Editor }) {
  const native = 'focusGroup' in HTMLElement.prototype;
  const [active, setActive] = useState(0);
  const state = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), heading: e.isActive('heading', { level: 1 }), bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList') }) });
  const controls: { label: string; icon: IconName; pressed: boolean; run: () => void }[] = [
    { label: 'Bold', icon: 'bold', pressed: state.bold, run: () => editor.chain().focus().toggleBold().run() },
    { label: 'Italic', icon: 'italic', pressed: state.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { label: 'Underline', icon: 'underline', pressed: state.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { label: 'Heading', icon: 'heading', pressed: state.heading, run: () => editor.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: 'Bulleted list', icon: 'bullets', pressed: state.bullet, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: 'Numbered list', icon: 'numbered', pressed: state.ordered, run: () => editor.chain().focus().toggleOrderedList().run() },
  ];
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (native) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'ArrowRight') next = (index + (rtl ? -1 : 1) + buttons.length) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (index + (rtl ? 1 : -1) + buttons.length) % buttons.length;
    else return;
    event.preventDefault(); setActive(next); buttons[next]?.focus();
  }
  const button = (index: number) => {
    const item = controls[index]!;
    return <button key={item.label} type="button" aria-label={item.label} title={item.label} aria-pressed={item.pressed}
      tabIndex={native ? undefined : active === index ? 0 : -1} onFocus={() => !native && setActive(index)}
      onMouseDown={event => event.preventDefault()} onClick={item.run}><Icon name={item.icon} /></button>;
  };
  return <div className="toolbar" role="toolbar" aria-label="Text formatting" aria-controls="document-content" {...{ focusgroup: 'toolbar wrap' }} onKeyDown={keyDown}>
    <div role="group" aria-label="Text style">{[0, 1, 2].map(button)}</div><span role="separator" aria-orientation="vertical" />
    <div role="group" aria-label="Paragraph style">{[3, 4, 5].map(button)}</div>
  </div>;
}

type WorkspaceApi = { request: <T>(url: string, options?: RequestInit) => Promise<T>; valid: () => boolean; generation: number };

function DocumentHeader({ document }: { document: DocumentDetail }) {
  const owner = document.access === 'owner';
  return <header className="editor-top">
    <div className="editor-identity">
      <span className="icon-tile"><Icon name={owner ? 'file' : 'lock'} /></span>
      <div>
        <h3>{owner ? 'Document editor' : document.title}</h3>
        {!owner && <p className="subtle">Read-only · Shared by {document.owner.name}</p>}
      </div>
    </div>
    {owner && <span className="access-pill">Owner</span>}
  </header>;
}

function DocumentSaveNotices({
  receipt, recovery, limited, attempt, conflict, navigating, saving, reloading,
  onRestore, onDiscard, onCheckSave, onRetrySave, onReload,
}: {
  receipt: string;
  recovery: Draft | null;
  limited: boolean;
  attempt: SaveAttempt | null;
  conflict: boolean;
  navigating: boolean;
  saving: boolean;
  reloading: boolean;
  onRestore: () => void;
  onDiscard: () => void;
  onCheckSave: () => void;
  onRetrySave: (attempt: SaveAttempt) => void;
  onReload: () => void;
}) {
  const saveBusy = navigating || saving;
  return <>
    {receipt && <p className="notice" role="status"><Icon name="check" /><span>{receipt}</span></p>}
    {recovery && <div className="notice">
      <Icon name="history" />
      <div>
        <p className="notice-title">A local draft is available for this document.</p>
        <div className="notice-actions">
          <button type="button" onClick={onRestore}>Restore draft</button>
          <button type="button" onClick={onDiscard}>Discard draft</button>
        </div>
      </div>
    </div>}
    {limited && <p className="notice notice--warning" role="status"><Icon name="alert" /><span>Draft storage is unavailable. Keep this tab open to recover changes made since the last checkpoint.</span></p>}
    {attempt && <div className="notice">
      <Icon name="history" />
      <div>
        <p className="notice-title">Resolve this save</p>
        <div className="notice-actions">
          <button type="button" disabled={saveBusy} onClick={() => void onCheckSave()}>Check save status</button>
          <button type="button" disabled={saveBusy} onClick={() => void onRetrySave(attempt)}>Retry save</button>
        </div>
      </div>
    </div>}
    {conflict && <div className="notice notice--warning">
      <Icon name="alert" />
      <div>
        <p className="notice-title">Newer version available</p>
        <p>Your unsaved draft stays here until you reload. Copy anything you want to keep first.</p>
        <div className="notice-actions">
          <button type="button" onClick={onReload} disabled={navigating || reloading}>{reloading ? 'Reloading…' : 'Reload saved version'}</button>
        </div>
      </div>
    </div>}
  </>;
}

function DocumentSharing({
  document, accounts, recipient, navigating, sharing, onRecipientChange, onShare,
}: {
  document: DocumentDetail;
  accounts: Account[];
  recipient: string;
  navigating: boolean;
  sharing: boolean;
  onRecipientChange: (recipient: string) => void;
  onShare: (event: FormEvent) => void;
}) {
  return <section className="sharing">
    <header className="sharing-heading">
      <span className="icon-tile"><Icon name="share" /></span>
      <div><h4>Share this document</h4><p className="subtle">People you share with can read the saved version.</p></div>
    </header>
    <form onSubmit={onShare} aria-label="Share document">
      <label htmlFor="recipient">Recipient</label>
      <div className="share-row">
        <select id="recipient" name="recipient" value={recipient} onChange={event => onRecipientChange(event.target.value)}>
          {accounts.filter(account => account.id !== document.owner.id).map(account => <option value={account.id} key={account.id}>{account.name}</option>)}
        </select>
        <button type="submit" disabled={navigating || sharing || !recipient}><Icon name="share" />{sharing ? 'Sharing…' : 'Share'}</button>
      </div>
    </form>
    <p className="grants" role="status"><strong>Shared with:</strong> {document.recipients.length ? document.recipients.map(account => account.name).join(', ') : 'No one yet'}</p>
  </section>;
}

function DocumentView({ document: initial, accounts, api, snapshot, navigating, saving, setSaving, onChanged, onConflictChange }: { document: DocumentDetail; accounts: Account[]; api: WorkspaceApi; snapshot: React.MutableRefObject<(() => void) | null>; navigating: boolean; saving: boolean; setSaving: (value: boolean) => void; onChanged: () => void; onConflictChange: (conflict: boolean) => void }) {
  const [doc, setDoc] = useState(initial);
  const baseRevision = useRef(initial.revision);
  const [title, setTitle] = useState(initial.title);
  const titleRef = useRef(initial.title);
  const edits = useRef(0);
  const dirty = useRef(false);
  const pendingSave = useRef<SaveAttempt | null>(null);
  const [attempt, setAttempt] = useState<SaveAttempt | null>(null);
  const [recovery, setRecovery] = useState<Draft | null>(null);
  const [loadingRecovery, setLoadingRecovery] = useState(initial.access === 'owner');
  const recoveryPending = useRef(initial.access === 'owner');
  const [limited, setLimited] = useState(false);
  const [saveStatus, setSaveStatus] = useState({ generation: api.generation, message: 'Saved' });
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [sharingGeneration, setSharingGeneration] = useState<number | null>(null);
  const [reloadGeneration, setReloadGeneration] = useState<number | null>(null);
  const [recipient, setRecipient] = useState(() => accounts.find(account => account.id !== initial.owner.id)?.id ?? '');
  const mounted = useRef(true);
  const ownSnapshot = useRef<() => void>(() => {});
  const checkpointTimer = useRef<number | undefined>(undefined);
  const { generation, valid } = api;
  const { id: documentId, owner: { id: ownerId } } = initial;
  const sharing = sharingGeneration === generation;
  const reloading = reloadGeneration === generation;
  const status = attempt && saveStatus.generation !== generation ? 'Save outcome unknown' : saveStatus.message;
  const editable = initial.access === 'owner';
  const canEdit = editable && !navigating && !loadingRecovery && !recovery && !reloading;
  const editor = useEditor({
    extensions: documentExtensions(), content: initial.content, editable: false,
    editorProps: { attributes: editable
      ? { id: 'document-content', role: 'textbox', 'aria-label': 'Document content', 'aria-multiline': 'true' }
      : { id: 'document-content', role: 'document', 'aria-label': 'Document content' } },
    onUpdate: ({ transaction, appendedTransactions }) => {
      if (transaction.docChanged || appendedTransactions.some(step => step.docChanged)) markEdited();
    },
  });
  useLayoutEffect(() => { editor?.setEditable(canEdit, false); }, [editor, canEdit]);
  function setStatus(message: string) {
    setSaveStatus({ generation, message });
  }
  function markEdited() {
    edits.current++;
    dirty.current = true;
    markDraftPending(initial.owner.id, initial.id);
    setReceipt('');
    setStatus(pendingSave.current ? 'Save outcome unknown — unsaved changes remain' : 'Unsaved changes');
    clearTimeout(checkpointTimer.current);
    checkpointTimer.current = window.setTimeout(() => ownSnapshot.current(), 250);
  }
  useLayoutEffect(() => {
    const saveDraft = () => {
      clearTimeout(checkpointTimer.current);
      if (!editor || !editable || (!dirty.current && !pendingSave.current)) return;
      const sent = pendingSave.current;
      const content = sent?.version === edits.current ? sent.payload.content : editor.getJSON();
      const draft: Draft = { title: titleRef.current, content, revision: baseRevision.current, version: edits.current, pending: sent, dirty: dirty.current };
      void checkpoint(ownerId, documentId, draft).then(ok => { if (mounted.current && valid()) setLimited(!ok); });
    };
    ownSnapshot.current = saveDraft;
    snapshot.current = saveDraft;
    return () => { if (snapshot.current === saveDraft) snapshot.current = null; };
  }, [documentId, editable, editor, ownerId, snapshot, valid]);
  useEffect(() => {
    mounted.current = true;
    return () => { ownSnapshot.current(); mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!recoveryPending.current) return;
    let current = true;
    void loadDraft(ownerId, documentId).then(result => {
      if (!current || !mounted.current || !valid()) return;
      recoveryPending.current = false;
      setRecovery(result.draft);
      setLimited(result.limited);
      setLoadingRecovery(false);
    });
    return () => { current = false; };
  }, [documentId, ownerId, valid]);
  function restore() {
    if (!recovery || !editor) return;
    titleRef.current = recovery.title; setTitle(recovery.title);
    editor.commands.setContent(recovery.content, { emitUpdate: false });
    baseRevision.current = recovery.revision;
    dirty.current = recovery.dirty;
    edits.current = recovery.version;
    pendingSave.current = recovery.pending; setAttempt(recovery.pending);
    setStatus(recovery.pending ? 'Save outcome unknown' : 'Unsaved changes'); setRecovery(null);
    ownSnapshot.current();
  }
  function clearRecovery() { discardDraft(initial.owner.id, initial.id); setRecovery(null); }
  function resolveOutcome(result: SaveOutcome, sent: SaveAttempt, reconciling: boolean) {
    if (result.committedRevision === null) { setStatus('Save outcome unknown — no commit confirmed'); return; }
    pendingSave.current = null; setAttempt(null);
    baseRevision.current = result.committedRevision;
    dirty.current = edits.current !== sent.version;
    const newer = result.currentRevision > result.committedRevision;
    setStatus(dirty.current ? 'Unsaved changes' : 'Saved');
    setReceipt(reconciling || newer
      ? `Revision ${result.committedRevision} was saved.${newer ? ` Newer saved revision ${result.currentRevision} exists.` : ''}`
      : '');
    if (dirty.current) snapshot.current?.(); else discardDraft(initial.owner.id, initial.id);
    onChanged();
  }
  async function sendSave(sent: SaveAttempt, reconciling = true) {
    if (navigating || saving) return;
    setSaving(true); setError(''); setStatus('Saving…');
    try {
      const result = await api.request<SaveOutcome>(`/api/documents/${doc.id}`, { ...json(sent.payload), method: 'PUT', headers: { 'Content-Type': 'application/json', [IDEMPOTENCY_HEADER]: sent.id } });
      if (mounted.current && api.valid()) resolveOutcome(result, sent, reconciling);
    } catch (e) {
      if (!mounted.current || !api.valid()) return;
      if (e instanceof RequestError && e.code === 'revision_conflict') {
        pendingSave.current = null; setAttempt(null); setConflict(true); onConflictChange(true);
        setStatus('Conflict — your draft is preserved'); setError('A newer version exists. Your draft is still here; copy it or reload the saved version.'); snapshot.current?.();
      } else if (e instanceof RequestError && e.status >= 400 && e.status < 500) {
        pendingSave.current = null; setAttempt(null); setStatus('Not saved'); setError(message(e)); snapshot.current?.();
      } else { setStatus('Save outcome unknown'); setError(message(e)); snapshot.current?.(); }
    } finally { if (mounted.current && api.valid()) setSaving(false); }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!editor || !canEdit || saving || conflict || pendingSave.current) return;
    const sent = { id: crypto.randomUUID(), payload: { title: titleRef.current, content: editor.getJSON(), revision: baseRevision.current }, version: edits.current };
    pendingSave.current = sent; setAttempt(sent); snapshot.current?.(); void sendSave(sent, false);
  }
  async function checkSave() {
    const sent = pendingSave.current; if (!sent || navigating || saving) return;
    setSaving(true); setError('');
    try {
      const result = await api.request<SaveOutcome>(`/api/documents/${doc.id}/save-attempts/${sent.id}`);
      if (mounted.current && api.valid()) resolveOutcome(result, sent, true);
    } catch (e) { if (mounted.current && api.valid()) setError(message(e)); }
    finally { if (mounted.current && api.valid()) setSaving(false); }
  }
  async function reload() {
    if (navigating) return;
    setReloadGeneration(generation); setError('');
    try {
      const latest = await api.request<DocumentDetail>(`/api/documents/${doc.id}`);
      if (!mounted.current || !api.valid()) return;
      baseRevision.current = latest.revision; setDoc(latest); setTitle(latest.title); titleRef.current = latest.title; editor?.commands.setContent(latest.content, { emitUpdate: false });
      dirty.current = false; pendingSave.current = null; setAttempt(null); clearRecovery(); edits.current++; setConflict(false); onConflictChange(false); setReceipt(''); setStatus('Saved'); onChanged();
    } catch (e) { if (mounted.current && api.valid()) setError(message(e)); }
    finally { if (mounted.current && api.valid()) setReloadGeneration(null); }
  }
  async function share(event: FormEvent) {
    event.preventDefault(); if (navigating || sharing || !recipient) return;
    setSharingGeneration(generation); setError('');
    try {
      await api.request<void>(`/api/documents/${doc.id}/grants`, json({ recipientId: recipient }));
      const latest = await api.request<DocumentDetail>(`/api/documents/${doc.id}`);
      if (mounted.current && api.valid()) setDoc(current => ({ ...current, recipients: latest.recipients }));
    } catch (e) { if (mounted.current && api.valid()) setError(message(e)); }
    finally { if (mounted.current && api.valid()) setSharingGeneration(null); }
  }
  return <article className="editor-card">
    <DocumentHeader document={doc} />
    <p className="notice notice--error" role="alert">{error && <><Icon name="alert" /><span>{error}</span></>}</p>
    {doc.access === 'owner' ? <>
      <form onSubmit={save} className="editor-form" aria-label="Edit document">
        <label htmlFor="document-title">Document title</label>
        <input id="document-title" name="title" value={title} disabled={!canEdit} onChange={event => { titleRef.current = event.target.value; setTitle(event.target.value); markEdited(); }} required />
        <p className="field-label">Document content</p>
        {editor && canEdit && <Toolbar editor={editor} />}
        <EditorContent editor={editor} className="editor-content" />
        <div className="save-row">
          <button className="primary" type="submit" disabled={!canEdit || saving || conflict || !!attempt}><Icon name="save" />{saving ? 'Saving…' : 'Save'}</button>
          <span role="status" className="save-status" data-saved={status === 'Saved'}>
            {status === 'Saved' && <Icon name="check" />}{status}
          </span>
        </div>
      </form>
      <DocumentSaveNotices receipt={receipt} recovery={recovery} limited={limited} attempt={attempt} conflict={conflict}
        navigating={navigating} saving={saving} reloading={reloading} onRestore={restore} onDiscard={clearRecovery}
        onCheckSave={checkSave} onRetrySave={sendSave} onReload={reload} />
      <DocumentSharing document={doc} accounts={accounts} recipient={recipient} navigating={navigating} sharing={sharing}
        onRecipientChange={setRecipient} onShare={share} />
    </> : <EditorContent editor={editor} className="editor-content reader" />}
  </article>;
}

const fenceKey = 'folio-session-fence';
const settlementKey = 'folio-session-settlement';
type Fence = { id: string; until: number; switching: boolean };
const fallbackSignals = new Map<string, string>();
function readSignal(key: string) { try { return localStorage.getItem(key) ?? ''; } catch { return fallbackSignals.get(key) ?? ''; } }
function writeSignal(key: string, value: string) {
  fallbackSignals.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* BroadcastChannel carries the signal if storage is unavailable. */ }
}
const readFence = () => JSON.stringify([readSignal(fenceKey), readSignal(settlementKey)]);
function fenceDelay(value: string) {
  try { const marker = JSON.parse(value) as Fence; return marker.switching ? Math.max(0, marker.until - Date.now()) : 0; } catch { return 0; }
}
const attemptKey = (account: string, kind: string) => `folio-attempt:${account}:${kind}`;
const memoryAttempts = new Map<string, string>();
const readAttempt = (key: string) => { try { return sessionStorage.getItem(key) ?? memoryAttempts.get(key) ?? null; } catch { return memoryAttempts.get(key) ?? null; } };
const writeAttempt = (key: string, value: string | null) => {
  if (value) memoryAttempts.set(key, value); else memoryAttempts.delete(key);
  try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* Keep the attempt while this page lives. */ }
};

function AccountSwitcher({ session, choice, busy, selectRef, onChoiceChange, onSwitch }: {
  session: Session | null;
  choice: string;
  busy: boolean;
  selectRef: Ref<HTMLSelectElement>;
  onChoiceChange: (choice: string) => void;
  onSwitch: (accountId: string) => Promise<void>;
}) {
  const account = session?.account;
  const disabled = !session || busy;
  return <form className="account" aria-label="Choose demo account" onSubmit={event => { event.preventDefault(); void onSwitch(choice); }}>
    <div className="account-identity">
      <span className="icon-tile"><Icon name="user" /></span>
      <div>
        <label htmlFor="account">Demo account</label>
        <p id="account-status">{account ? <>Active: <strong>{account.name}</strong></> : 'For demonstration only'}</p>
      </div>
    </div>
    <select ref={selectRef} id="account" name="accountId" value={choice} disabled={disabled} aria-describedby="account-status" onChange={event => onChoiceChange(event.target.value)}>
      <option value="">Choose an account</option>
      {session?.demoAccounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
    </select>
    <button type="submit" disabled={disabled || !choice || choice === account?.id}>Switch account</button>
  </form>;
}

function WorkspaceVerificationError({ verified, message, reloadRequired, onRetry }: {
  verified: boolean;
  message: string;
  reloadRequired: boolean;
  onRetry: () => void;
}) {
  if (verified || !message) return null;
  return <div className="workspace-startup notice notice--error" role="alert">
    <Icon name="alert" />
    <div>
      <p>{message}</p>
      <div className="notice-actions">{reloadRequired
        ? <button type="button" onClick={() => location.reload()}>Reload workspace</button>
        : <button type="button" onClick={onRetry}>Retry</button>}
      </div>
    </div>
  </div>;
}

function WorkspaceWelcome({ signedIn, busy, retryCreate, onCreate, onChooseAccount, onBrowse, onImport }: {
  signedIn: boolean;
  busy: boolean;
  retryCreate: boolean;
  onCreate: () => void;
  onChooseAccount: () => void;
  onBrowse: () => void;
  onImport: () => void;
}) {
  return <>
    <section className="welcome">
      <img className="welcome-art" src={stationery} alt="" width={1260} height={840} fetchPriority="high" />
      <div className="welcome-copy">
        <h3>A place for <em>your ideas.</em></h3>
        <p>{signedIn ? 'Start with a blank page, pick up a draft, or open a document from your library.' : 'Choose a demo account to create, import, and share documents.'}</p>
        <button className="primary" type="button" disabled={busy} onClick={signedIn ? onCreate : onChooseAccount}>
          {signedIn ? retryCreate ? 'Retry starting a document' : 'Start writing' : 'Choose an account'}<Icon name="arrow" />
        </button>
      </div>
    </section>
    {signedIn && <section className="quick-actions">
      <h3>Quick actions</h3>
      <div className="quick-actions-grid">
        <button type="button" className="quick-action" onClick={onBrowse}>
          <span className="icon-tile"><Icon name="library" /></span>
          <span><strong>Browse your library</strong><small>Open a document you own or one shared with you.</small></span>
          <Icon name="arrow" />
        </button>
        <button type="button" className="quick-action" disabled={busy} onClick={onImport}>
          <span className="icon-tile"><Icon name="upload" /></span>
          <span><strong>Import a draft</strong><small>Turn a plain-text file into an editable document.</small></span>
          <Icon name="arrow" />
        </button>
      </div>
    </section>}
  </>;
}

export function App() {
  const [sessionLoader] = useState(createWorkspaceSessionLoader);
  const [session, setSession] = useState<Session | null>(null);
  const [accountChoice, setAccountChoice] = useState('');
  const [list, setList] = useState<DocumentList>({ owned: [], shared: [] });
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [viewKey, setViewKey] = useState(0);
  const [error, setError] = useState('');
  const [reloadRequired, setReloadRequired] = useState(false);
  const [pending, setPending] = useState('startup');
  const [saving, setSaving] = useState(false);
  const [verified, setVerified] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [createAttempt, setCreateAttempt] = useState<string | null>(null);
  const [importAttempt, setImportAttempt] = useState<{ id: string; identity: string } | null>(null);
  const generation = useRef(0);
  const listRequest = useRef(0);
  const switchFailure = useRef<{ context: string | null; message: string } | null>(null);
  const currentSession = useRef<Session | null>(null);
  const fence = useRef('');
  const root = useRef<HTMLDivElement>(null);
  const accountSelect = useRef<HTMLSelectElement>(null);
  const libraryTitle = useRef<HTMLHeadingElement>(null);
  const workspaceTitle = useRef<HTMLHeadingElement>(null);
  const focusOpenedDocument = useRef(false);
  const snapshot = useRef<(() => void) | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const requestGroup = useRef<AbortController | null>(null);
  const conflict = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const token = generation.current;
  const context = session?.contextId;
  const group = requestGroup.current;
  const busy = !!pending || saving;
  const valid = useCallback(() => token === generation.current && fence.current === readFence() && currentSession.current?.contextId === context, [context, token]);
  const api: WorkspaceApi = {
    generation: token,
    valid,
    async request<T>(url: string, options?: RequestInit): Promise<T> {
      if (!valid() || !context) {
        if (token === generation.current && fence.current !== readFence()) { quarantine(); schedule(); }
        throw new RequestError('Session changed', 'session_changed', 409);
      }
      const headers = new Headers(options?.headers); headers.set(WORKSPACE_CONTEXT_HEADER, context);
      try {
        const signal = AbortSignal.any([...(group ? [group.signal] : []), options?.signal ?? AbortSignal.timeout(8_000)]);
        const value = await request<T>(url, { ...options, headers, signal });
        if (!valid()) throw new RequestError('Session changed', 'session_changed', 409);
        return value;
      } catch (e) {
        if (valid() && e instanceof RequestError && (e.code === 'session_changed' || e.status === 401)) { quarantine(); schedule(); }
        throw e;
      }
    },
  };
  const quarantine = useCallback(() => {
    snapshot.current?.(); if (root.current) root.current.hidden = true; setVerified(false); generation.current++;
    sessionLoader.cancel();
    requestGroup.current?.abort();
    requestGroup.current = new AbortController();
    setSaving(false);
    setPending('startup');
  }, [sessionLoader]);
  const schedule = useCallback(function schedule() {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void reconcile(), fenceDelay(readSignal(fenceKey)));
    async function reconcile() {
      const marker = readFence();
      if (fenceDelay(readSignal(fenceKey)) > 0) { schedule(); return; }
      fence.current = marker;
      const id = ++generation.current;
      setSaving(false);
      try {
        const result = await sessionLoader.load(value => {
          if (id !== generation.current || marker !== readFence()) return false;
          if (value.contextId === undefined) {
            throw new RequestError('The workspace version changed. Reload this tab to continue.', 'workspace_reload_required', 409);
          }
          if (currentSession.current?.contextId !== value.contextId) {
            snapshot.current?.();
            if (root.current) root.current.hidden = true;
            setVerified(false);
            setDoc(null); setList({ owned: [], shared: [] }); conflict.current = false;
            setFile(null); if (fileInput.current) fileInput.current.value = '';
          }
          currentSession.current = value; setSession(value); setAccountChoice(value.account?.id ?? '');
          setCreateAttempt(value.account ? readAttempt(attemptKey(value.account.id, 'create')) : null);
          const storedImport = value.account ? readAttempt(attemptKey(value.account.id, 'import')) : null;
          try { setImportAttempt(storedImport ? JSON.parse(storedImport) as { id: string; identity: string } : null); } catch { setImportAttempt(null); }
          return true;
        });
        if (!result || id !== generation.current || marker !== readFence()) return;
        const { session: value, documents, reader } = result;
        if (documents) {
          setList(documents);
        }
        if (reader !== undefined) {
          setDoc(reader);
          setViewKey(value => value + 1);
          if (!reader && value.contextId) rememberSharedDocument(value.contextId, null);
        }
        setError(switchFailure.current?.context === value.contextId ? switchFailure.current.message : '');
        switchFailure.current = null;
        setReloadRequired(false); setPending(''); setVerified(true);
      } catch (e) {
        if (id !== generation.current || marker !== readFence()) return;
        const reload = e instanceof RequestError && e.code === 'workspace_reload_required';
        if (reload) quarantine();
        setReloadRequired(reload);
        setError(!reload && switchFailure.current?.context === (currentSession.current?.contextId ?? null) ? switchFailure.current.message : message(e)); setPending('');
      }
    }
  }, [quarantine, sessionLoader]);
  useLayoutEffect(() => {
    if (!verified || !root.current) return;
    root.current.hidden = false;
    if (focusOpenedDocument.current) {
      focusOpenedDocument.current = false;
      workspaceTitle.current?.focus();
    }
  }, [verified, session, list, doc, viewKey]);
  useEffect(() => {
    fence.current = readFence();
    const received = () => { if (readFence() !== fence.current) { quarantine(); schedule(); } };
    const storage = (event: StorageEvent) => { if (event.key === fenceKey || event.key === settlementKey || event.key === null) received(); };
    const show = () => { if (document.visibilityState === 'visible') { quarantine(); schedule(); } };
    const visibility = () => { if (document.visibilityState === 'hidden') quarantine(); else show(); };
    try {
      channel.current = new BroadcastChannel('folio-session');
      channel.current.onmessage = ({ data }) => {
        if ((data?.key !== fenceKey && data?.key !== settlementKey) || typeof data.value !== 'string') return;
        fallbackSignals.set(data.key, data.value);
        received();
      };
    } catch { /* Storage events provide the fallback. */ }
    window.addEventListener('storage', storage); window.addEventListener('pagehide', quarantine);
    window.addEventListener('pageshow', show); document.addEventListener('visibilitychange', visibility);
    if (root.current) root.current.hidden = true; schedule();
    return () => {
      generation.current++;
      clearTimeout(timer.current);
      sessionLoader.cancel();
      channel.current?.close();
      window.removeEventListener('storage', storage);
      window.removeEventListener('pagehide', quarantine);
      window.removeEventListener('pageshow', show);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [quarantine, schedule, sessionLoader]);
  function refreshList() {
    const id = ++listRequest.current;
    void api.request<DocumentList>('/api/documents').then(value => { if (api.valid() && id === listRequest.current) setList(value); }).catch(e => { if (api.valid() && id === listRequest.current) setError(message(e)); });
  }
  function canLeave() { return !conflict.current || window.confirm('Your conflicting draft will be kept locally. Leave without reloading?'); }
  async function switchAccount(accountId: string) {
    if (!accountId || busy || !canLeave()) return;
    const oldContext = currentSession.current?.contextId ?? null;
    switchFailure.current = null;
    setPending('switch'); setError('');
    const marker: Fence = { id: crypto.randomUUID(), until: Date.now() + 6500, switching: true };
    const intent = JSON.stringify(marker);
    writeSignal(fenceKey, intent); channel.current?.postMessage({ key: fenceKey, value: intent });
    try {
      const headers = new Headers({ 'Content-Type': 'application/json' });
      if (oldContext) headers.set(WORKSPACE_CONTEXT_HEADER, oldContext);
      await request<Session>('/api/session', { method: 'POST', headers, body: JSON.stringify({ accountId }), signal: AbortSignal.timeout(6500) });
      quarantine();
    } catch (e) {
      switchFailure.current = { context: oldContext, message: message(e) };
      // A lost or ambiguous reply may still have rotated the cookie.
      if (!(e instanceof RequestError) || e.status >= 500 || e.status === 401 || e.code === 'session_changed') quarantine();
    } finally {
      if (readSignal(fenceKey) === intent) {
        const settled = JSON.stringify({ ...marker, switching: false });
        writeSignal(fenceKey, settled); channel.current?.postMessage({ key: fenceKey, value: settled });
      }
      // Even a superseded switch may have changed the cookie. Notify every tab
      // without replacing the current switch intent.
      writeSignal(settlementKey, marker.id); channel.current?.postMessage({ key: settlementKey, value: marker.id });
      schedule();
    }
  }
  function showDocument(next: DocumentDetail) {
    if (context) rememberSharedDocument(context, next.access === 'reader' ? next.id : null);
    focusOpenedDocument.current = true;
    setDoc(next);
    setViewKey(value => value + 1);
    conflict.current = false;
  }
  async function open(id: string) {
    if (busy || !canLeave()) return;
    setPending('open'); setError('');
    try { const next = await api.request<DocumentDetail>(`/api/documents/${id}`); if (api.valid()) showDocument(next); }
    catch (e) { if (api.valid()) setError(message(e)); }
    finally { if (api.valid()) setPending(''); }
  }
  async function create() {
    if (busy || !canLeave() || !session?.account) return;
    const key = attemptKey(session.account.id, 'create');
    const id = createAttempt ?? readAttempt(key) ?? crypto.randomUUID();
    setCreateAttempt(id); writeAttempt(key, id); setPending('create'); setError('');
    try {
      const next = await api.request<DocumentDetail>('/api/documents', { method: 'POST', headers: { [IDEMPOTENCY_HEADER]: id } });
      if (api.valid()) { writeAttempt(key, null); setCreateAttempt(null); showDocument(next); refreshList(); }
    } catch (e) {
      if (api.valid()) { if (e instanceof RequestError && e.status >= 400 && e.status < 500) { writeAttempt(key, null); setCreateAttempt(null); } setError(message(e)); }
    } finally { if (api.valid()) setPending(''); }
  }
  async function importFile(event: FormEvent) {
    event.preventDefault(); if (!file || busy || !canLeave() || !session?.account) return;
    if (file.size > IMPORT_MAX_BYTES) { setError('File exceeds the 256 KiB limit.'); return; }
    setPending('import'); setError('');
    const key = attemptKey(session.account.id, 'import');
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      if (!api.valid()) return;
      const identity = `${file.name}:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
      const previous = importAttempt ?? (() => { try { return JSON.parse(readAttempt(key) ?? 'null') as { id: string; identity: string } | null; } catch { return null; } })();
      if (previous && previous.identity !== identity) { setError('Select the original file to retry the import, or abandon it to start a new import.'); return; }
      const attempt = previous ?? { id: crypto.randomUUID(), identity };
      setImportAttempt(attempt); writeAttempt(key, JSON.stringify(attempt));
      const data = new FormData(); data.append('file', file); data.append('filename', file.name);
      const next = await api.request<DocumentDetail>('/api/import', { method: 'POST', body: data, headers: { [IDEMPOTENCY_HEADER]: attempt.id } });
      if (api.valid()) { writeAttempt(key, null); setImportAttempt(null); showDocument(next); setFile(null); if (fileInput.current) fileInput.current.value = ''; refreshList(); }
    } catch (e) {
      if (api.valid()) { if (e instanceof RequestError && e.status >= 400 && e.status < 500) { writeAttempt(key, null); setImportAttempt(null); } setError(message(e)); }
    } finally { if (api.valid()) setPending(''); }
  }
  return <>
    <WorkspaceSymbols />
    <p className="workspace-startup" role="status" hidden={pending !== 'startup'}>Verifying your workspace…</p>
    <div className="app" ref={root} hidden>
      <a href="#workspace-title" className="skip-link">Skip to workspace</a>
      <header className="topbar">
        <div className="brand"><span className="brand-mark"><Icon name="brand" /></span><div><h1>Folio</h1><p>Document workspace</p></div></div>
        <AccountSwitcher session={session} choice={accountChoice} busy={busy} selectRef={accountSelect} onChoiceChange={setAccountChoice} onSwitch={switchAccount} />
      </header>
      <div className="layout">
        <aside className="sidebar" aria-labelledby="library-title" data-guest={!session?.account}>
          <div className="sidebar-heading">
            <h2 id="library-title" ref={libraryTitle} tabIndex={-1}>Documents</h2>
            <button type="button" className="primary new-button" disabled={!session?.account || busy} onClick={() => void create()}><Icon name="plus" />{createAttempt ? 'Retry create' : 'New document'}</button>
            {createAttempt && <button type="button" onClick={() => { if (session?.account) writeAttempt(attemptKey(session.account.id, 'create'), null); setCreateAttempt(null); }}>Abandon create</button>}
          </div>
          <div className="document-groups">
            <DocumentGroup title="Owned" documents={list.owned} selected={doc?.id} disabled={busy} onOpen={id => void open(id)} />
            <DocumentGroup title="Shared with me" documents={list.shared} selected={doc?.id} disabled={busy} onOpen={id => void open(id)} />
          </div>
          <form className="import" onSubmit={event => void importFile(event)} aria-label="Import document">
            <h3><Icon name="upload" />Import a text file</h3>
            <p id="import-help">One nonempty UTF-8 .txt file, up to 256 KiB and 2,000 lines.{importAttempt && ' Select the original file to retry.'}</p>
            <label htmlFor="import-file">Import file</label>
            <input ref={fileInput} id="import-file" name="file" type="file" accept=".txt,text/plain" disabled={!session?.account || busy} aria-describedby="import-help" onChange={event => setFile(event.target.files?.[0] ?? null)} />
            <button type="submit" disabled={!session?.account || busy || !file}><Icon name="upload" />{pending === 'import' ? 'Importing…' : importAttempt ? 'Retry import' : 'Import'}</button>
            {importAttempt && <button type="button" onClick={() => { if (session?.account) writeAttempt(attemptKey(session.account.id, 'import'), null); setImportAttempt(null); }}>Abandon import</button>}
          </form>
        </aside>
        <main id="workspace" className="workspace">
          <header className="workspace-heading"><h2 id="workspace-title" ref={workspaceTitle} tabIndex={-1}>Workspace</h2></header>
          {error && <p className="notice notice--error" role="alert"><Icon name="alert" /><span>{error}</span></p>}
          {session?.account && doc ?
            <DocumentView key={viewKey} document={doc} accounts={session.demoAccounts} api={api} snapshot={snapshot}
              navigating={!!pending} saving={saving} setSaving={setSaving} onChanged={refreshList} onConflictChange={value => { conflict.current = value; }} /> :
            <WorkspaceWelcome signedIn={!!session?.account} busy={busy} retryCreate={!!createAttempt} onCreate={() => void create()}
              onChooseAccount={() => accountSelect.current?.focus()} onBrowse={() => libraryTitle.current?.focus()}
              onImport={() => { fileInput.current?.focus(); fileInput.current?.click(); }} />}
        </main>
      </div>
    </div>
    <WorkspaceVerificationError verified={verified} message={error} reloadRequired={reloadRequired} onRetry={() => { setPending('startup'); schedule(); }} />
  </>;
}
