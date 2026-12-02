import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { getSchema } from '@tiptap/core';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { IDEMPOTENCY_HEADER, IMPORT_MAX_BYTES, IMPORT_MAX_LINES, WORKSPACE_CONTEXT_HEADER } from '../src/contracts.js';
import type { DocumentDetail, DocumentList, SaveOutcome, Session } from '../src/contracts.js';
import { documentExtensions } from '../src/editor.js';
import { createApp } from '../src/server/app.js';
import { migrate } from '../src/server/db/migrate.js';
import { seedDemo } from '../src/server/modules/identity/index.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error('Set TEST_DATABASE_URL to run the PostgreSQL integration tests.');
const schemaName = 'test_' + randomUUID().replaceAll('-', '');
const admin = new Pool({ connectionString });
const pool = new Pool({ connectionString, options: '-c search_path=' + schemaName });
const origin = 'http://localhost:3000';
const format = getSchema(documentExtensions());
let app: FastifyInstance;
let schemaCreated = false;
let ownerId: string;
let recipientId: string;
let ownerCookie: string;
let recipientCookie: string;
const contexts = new Map<string, string>();

function headers(cookie: string) {
  return { origin, cookie, [WORKSPACE_CONTEXT_HEADER]: contexts.get(cookie) ?? '', [IDEMPOTENCY_HEADER]: randomUUID() };
}

function cookieFrom(value: string | string[] | undefined) {
  const first = Array.isArray(value) ? value[0] : value;
  assert.ok(first, 'Session should set a cookie.');
  return first.split(';', 1)[0]!;
}

async function signIn(accountId: string, cookie?: string) {
  const response = await app.inject({
    method: 'POST', url: '/api/session',
    headers: cookie ? headers(cookie) : { origin },
    payload: { accountId },
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json<Session>().account?.id, accountId);
  const session = response.json<Session>();
  assert.ok(session.contextId);
  const result = cookieFrom(response.headers['set-cookie']);
  contexts.set(result, session.contextId);
  return result;
}

async function create(cookie = ownerCookie) {
  const response = await app.inject({ method: 'POST', url: '/api/documents', headers: headers(cookie) });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<DocumentDetail>();
}

async function read(id: string, cookie = ownerCookie) {
  const response = await app.inject({ method: 'GET', url: '/api/documents/' + id, headers: headers(cookie) });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<DocumentDetail>();
}

async function list(cookie = ownerCookie) {
  const response = await app.inject({ method: 'GET', url: '/api/documents', headers: headers(cookie) });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<DocumentList>();
}

function grant(id: string, cookie: string, target: string) {
  return app.inject({ method: 'POST', url: '/api/documents/' + id + '/grants', headers: headers(cookie), payload: { recipientId: target } });
}

function save(detail: DocumentDetail, title: string, content = detail.content, cookie = ownerCookie, attempt = randomUUID()) {
  return app.inject({ method: 'PUT', url: '/api/documents/' + detail.id, headers: { ...headers(cookie), [IDEMPOTENCY_HEADER]: attempt }, payload: { title, content, revision: detail.revision } });
}

async function upload(files: [string, string | Uint8Array][], cookie = ownerCookie, attempt = randomUUID(), options?: { context?: string; filename?: string }) {
  const form = new FormData();
  for (const [name, data] of files) {
    form.append('file', new Blob([typeof data === 'string' ? data : Uint8Array.from(data)], { type: 'text/plain' }), name);
  }
  if (options?.filename !== undefined) form.append('filename', options.filename);
  const body = new Response(form);
  return app.inject({
    method: 'POST', url: '/api/import',
    headers: { ...headers(cookie), [IDEMPOTENCY_HEADER]: attempt, ...(options?.context === undefined ? {} : { [WORKSPACE_CONTEXT_HEADER]: options.context }), 'content-type': body.headers.get('content-type')! },
    payload: Buffer.from(await body.arrayBuffer()),
  });
}

before(async () => {
  await admin.query('CREATE SCHEMA ' + schemaName);
  schemaCreated = true;
  await migrate(pool);
  await seedDemo(pool);
  app = await createApp({ pool, origin, demo: true });
  const response = await app.inject({ method: 'GET', url: '/api/session' });
  assert.equal(response.statusCode, 200, response.body);
  const accounts = response.json<Session>().demoAccounts;
  const owner = accounts.find(({ name }) => name === 'Avery Chen');
  const recipient = accounts.find(({ name }) => name === 'Jordan Lee');
  assert.ok(owner && recipient && owner.id !== recipient.id);
  ownerId = owner.id;
  recipientId = recipient.id;
  ownerCookie = await signIn(ownerId);
  recipientCookie = await signIn(recipientId);
});

after(async () => {
  try {
    await app?.close();
    await pool.end();
    if (schemaCreated) await admin.query('DROP SCHEMA ' + schemaName + ' CASCADE');
  } finally {
    await admin.end();
  }
});

it('reruns migrations and seeding without losing account or document data', async () => {
  const created = await create();
  assert.deepEqual(await migrate(pool), []);
  await seedDemo(pool);
  assert.equal((await read(created.id)).owner.id, ownerId);
  const session = (await app.inject({ method: 'GET', url: '/api/session', headers: { cookie: ownerCookie } })).json<Session>();
  assert.deepEqual(new Set(session.demoAccounts.map(({ id }) => id)), new Set([ownerId, recipientId]));
});

it('rotates sessions and rejects foreign-origin or anonymous mutations', async () => {
  const initial = await signIn(ownerId);
  const rotated = await signIn(recipientId, initial);
  assert.notEqual(rotated, initial);
  assert.equal((await app.inject({ method: 'GET', url: '/api/documents', headers: { cookie: initial } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/documents', headers: { origin } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/documents', headers: { cookie: rotated, origin: 'https://other.example' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/documents', headers: { cookie: rotated } })).statusCode, 403);
});

it('fences old contexts and serializes competing switches', async () => {
  const initial = await signIn(ownerId);
  const oldContext = contexts.get(initial)!;
  const switchRequest = () => app.inject({ method: 'POST', url: '/api/session', headers: headers(initial), payload: { accountId: recipientId } });
  const switches = await Promise.all([switchRequest(), switchRequest()]);
  const winner = switches.find(response => response.statusCode === 200);
  const loser = switches.find(response => response.statusCode === 409);
  assert.ok(winner && loser);
  assert.equal(loser.json().error.code, 'session_changed');
  assert.equal(loser.headers['set-cookie'], undefined);
  assert.equal(loser.headers['cache-control'], 'no-store');
  const staleSwitch = await app.inject({
    method: 'POST', url: '/api/session', headers: { origin, [WORKSPACE_CONTEXT_HEADER]: oldContext },
    payload: { accountId: recipientId },
  });
  assert.equal(staleSwitch.statusCode, 409);
  assert.equal(staleSwitch.headers['set-cookie'], undefined);
  const rotated = cookieFrom(winner.headers['set-cookie']);
  contexts.set(rotated, winner.json<Session>().contextId!);
  const before = await list(rotated);
  const staleCreate = await app.inject({ method: 'POST', url: '/api/documents', headers: { ...headers(rotated), [WORKSPACE_CONTEXT_HEADER]: oldContext } });
  const staleImport = await upload([['old.txt', 'old data']], rotated, randomUUID(), { context: oldContext });
  for (const response of [staleCreate, staleImport]) {
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error.code, 'session_changed');
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  assert.deepEqual((await list(rotated)).owned, before.owned);
  const oldTab = await app.inject({ method: 'GET', url: '/api/documents', headers: { cookie: rotated } });
  assert.equal(oldTab.statusCode, 409);
  assert.equal(oldTab.json().error.code, 'workspace_reload_required');
  assert.match(oldTab.json().error.message, /reload this tab/i);
  const refreshed = (await app.inject({ url: '/api/session', headers: { cookie: rotated } })).json<Session>();
  assert.equal(refreshed.contextId, contexts.get(rotated));
  assert.deepEqual((await list(rotated)).owned, before.owned);
  assert.equal(winner.headers['cache-control'], 'no-store');
});

it('expires sessions without preventing a fresh sign-in', async () => {
  const initial = await signIn(ownerId);
  const token = initial.split('=')[1]!;
  await pool.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [createHash('sha256').update(token).digest('hex')]);
  const expired = await app.inject({ method: 'GET', url: '/api/documents', headers: headers(initial) });
  assert.equal(expired.statusCode, 401);
  assert.equal(expired.headers['cache-control'], 'no-store');
  const staleSwitch = await app.inject({
    method: 'POST', url: '/api/session', headers: headers(initial), payload: { accountId: recipientId },
  });
  assert.equal(staleSwitch.statusCode, 409);
  const verified = (await app.inject({ url: '/api/session', headers: { cookie: initial } })).json<Session>();
  assert.equal(verified.contextId, null);
  const replacement = await app.inject({
    method: 'POST', url: '/api/session', headers: { origin, cookie: initial }, payload: { accountId: recipientId },
  });
  assert.equal(replacement.statusCode, 200);
  assert.notEqual(cookieFrom(replacement.headers['set-cookie']), initial);
});

it('does not offer or issue demo sessions when demo mode is disabled', async () => {
  const disabled = await createApp({ pool, origin, demo: false });
  try {
    const config = (await disabled.inject({ method: 'GET', url: '/api/session', headers: { cookie: ownerCookie } })).json<Session>();
    assert.deepEqual(config, { account: null, contextId: null, demoAccounts: [] });
    const attempt = await disabled.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accountId: ownerId } });
    assert.equal(attempt.statusCode, 403);
    assert.equal(attempt.headers['set-cookie'], undefined);
  } finally {
    await disabled.close();
  }
});

it('distinguishes owner, ungranted account, and read-only recipient', async () => {
  const draft = await create();
  assert.equal(draft.access, 'owner');
  const url = '/api/documents/' + draft.id;
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401);
  const privateResult = await app.inject({ method: 'GET', url, headers: headers(recipientCookie) });
  const missing = await app.inject({ method: 'GET', url: '/api/documents/' + randomUUID(), headers: headers(recipientCookie) });
  assert.equal(privateResult.statusCode, 404);
  assert.deepEqual(privateResult.json(), missing.json());
  assert.equal((await list(recipientCookie)).shared.some(({ id }) => id === draft.id), false);

  assert.equal((await grant(draft.id, ownerCookie, recipientId)).statusCode, 204);
  assert.equal((await grant(draft.id, ownerCookie, recipientId)).statusCode, 204);
  const received = await read(draft.id, recipientCookie);
  assert.equal(received.access, 'reader');
  assert.equal(received.owner.id, ownerId);
  assert.equal((await list()).owned.some(({ id }) => id === draft.id), true);
  const recipientList = await list(recipientCookie);
  assert.equal(recipientList.owned.some(({ id }) => id === draft.id), false);
  assert.equal(recipientList.shared.filter(({ id }) => id === draft.id).length, 1);

  assert.equal((await save(received, 'Not the owner', received.content, recipientCookie)).statusCode, 403);
  assert.equal((await grant(draft.id, recipientCookie, ownerId)).statusCode, 403);
  const stillOwned = await read(draft.id);
  assert.equal(stillOwned.title, draft.title);
  assert.deepEqual(stillOwned.recipients.map(({ id }) => id), [recipientId]);
});

it('accepts exactly one of two concurrent saves from the same revision', async () => {
  const draft = await create();
  const results = await Promise.all([save(draft, 'First draft'), save(draft, 'Second draft')]);
  const winner = results.find((response) => response.statusCode === 200);
  const loser = results.find((response) => response.statusCode === 409);
  assert.ok(winner && loser, results.map((response) => response.body).join(' ; '));
  assert.equal(loser.json().error.code, 'revision_conflict');
  const opened = await read(draft.id);
  assert.ok(['First draft', 'Second draft'].includes(opened.title));
  assert.equal(opened.revision, draft.revision + 1);
});

it('preserves six rich text formats through save and recipient reopening', async () => {
  const draft = await create();
  const content = {
    type: 'doc', content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Heading' }] },
      { type: 'paragraph', content: ['bold', 'italic', 'underline'].map((type) => ({ type: 'text', text: type, marks: [{ type }] })) },
      ...['bulletList', 'orderedList'].map((type) => ({ type, content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: type }] }] },
      ] })),
    ],
  };
  const saved = await save(draft, 'All formats', content);
  assert.equal(saved.statusCode, 200, saved.body);
  await grant(draft.id, ownerCookie, recipientId);
  const opened = await read(draft.id, recipientCookie);
  assert.equal(opened.title, 'All formats');
  assert.ok(format.nodeFromJSON(opened.content).eq(format.nodeFromJSON(content)));
  const rejected = await save(await read(draft.id), 'Rejected', { type: 'doc', content: [{ type: 'image' }] });
  assert.equal(rejected.statusCode, 400);
  assert.equal((await read(draft.id)).title, 'All formats');
});

describe('plain-text import', () => {
  it('keeps UTF-8, blank lines, literal text and a filename-derived title', async () => {
    const imported = await upload([['meeting.NOTES.TXT', '\uFEFFcafé <b>📎</b>\r\n\r\nlast\r']]);
    assert.equal(imported.statusCode, 201, imported.body);
    const draft = await read(imported.json<DocumentDetail>().id);
    assert.equal(draft.title, 'meeting.NOTES');
    assert.equal(draft.owner.id, ownerId);
    assert.deepEqual(draft.content.content?.map((node) => node.content?.[0]?.text ?? ''), ['café <b>📎</b>', '', 'last', '']);
  });

  it('preserves literal %22 in the multipart filename when no filename field is provided', async () => {
    const imported = await upload([['Version %22.txt', 'Release notes']]);
    assert.equal(imported.statusCode, 201, imported.body);
    assert.equal((await read(imported.json<DocumentDetail>().id)).title, 'Version %22');
  });

  it('preserves quotation marks from the explicit filename field', async () => {
    const filename = 'Version ".txt';
    const imported = await upload([[filename, 'Release notes']], undefined, undefined, { filename });
    assert.equal(imported.statusCode, 201, imported.body);
    assert.equal((await read(imported.json<DocumentDetail>().id)).title, 'Version "');
  });

  it('replays a legacy file-only import receipt with an escaped filename', async () => {
    const key = randomUUID();
    const filename = 'Version %22.txt';
    const text = 'Release notes';
    const legacyTitle = 'Version "';
    const before = (await list()).owned.length;
    const original = await upload([[filename, text]], ownerCookie, key, { filename: legacyTitle + '.txt' });
    assert.equal(original.statusCode, 201, original.body);
    const id = original.json<DocumentDetail>().id;
    const legacyDigest = createHash('sha256').update(JSON.stringify(legacyTitle)).update('\0').update(text).digest('hex');
    await pool.query("UPDATE write_receipts SET fingerprint = $1 WHERE kind = 'import' AND document_id = $2", [legacyDigest, id]);

    const retried = await upload([[filename, text]], ownerCookie, key);
    assert.equal(retried.statusCode, 201, retried.body);
    assert.equal(retried.json<DocumentDetail>().id, id);
    assert.equal(retried.json<DocumentDetail>().title, legacyTitle);
    const changed = await upload([[filename, text + '!']], ownerCookie, key);
    assert.equal(changed.statusCode, 409);
    assert.equal(changed.json().error.code, 'idempotency_conflict');
    assert.equal((await list()).owned.length, before + 1);
  });

  it('distinguishes literal %22 from an explicit quote in new import receipts', async () => {
    const key = randomUUID();
    const filename = 'Version %22.txt';
    const text = 'Release notes';
    const original = await upload([[filename, text]], ownerCookie, key, { filename: 'Version ".txt' });
    assert.equal(original.statusCode, 201, original.body);
    const changed = await upload([[filename, text]], ownerCookie, key);
    assert.equal(changed.statusCode, 409);
    assert.equal(changed.json().error.code, 'idempotency_conflict');
  });

  it('preserves UTF-8 text that contains a NUL character through storage and a later save', async () => {
    const text = 'before\0after';
    const response = await upload([['literal.txt', text]]);
    assert.equal(response.statusCode, 201, response.body);
    const draft = await read(response.json<DocumentDetail>().id);
    assert.equal(draft.content.content?.[0]?.content?.[0]?.text, text);
    assert.equal((await save(draft, 'Renamed')).statusCode, 200);
    assert.equal((await read(draft.id)).content.content?.[0]?.content?.[0]?.text, text);
  });

  it('accepts byte and line limits exactly and re-saves the converted content', async () => {
    for (const text of ['"'.repeat(IMPORT_MAX_BYTES), Array(IMPORT_MAX_LINES).fill('present').join('\n')]) {
      const response = await upload([['boundary.txt', text]]);
      assert.equal(response.statusCode, 201, response.body);
      const opened = await read(response.json<DocumentDetail>().id);
      assert.equal(opened.content.content?.map((node) => node.content?.[0]?.text ?? '').join('\n'), text);
      assert.equal((await save(opened, 'Boundary saved')).statusCode, 200);
    }
  });

  const invalid: { label: string; files: [string, string | Uint8Array][] }[] = [
    { label: 'unsupported extension', files: [['invalid.md', 'eligible text']] },
    { label: 'invalid UTF-8', files: [['invalid.txt', new Uint8Array([0xc3, 0x28])]] },
    { label: 'an empty file', files: [['empty.txt', '']] },
    { label: 'whitespace only', files: [['blank.txt', ' \r\n\t']] },
    { label: 'multiple files', files: [['first.txt', 'first'], ['second.txt', 'second']] },
    { label: 'over the byte cap', files: [['big.txt', 'a'.repeat(IMPORT_MAX_BYTES + 1)]] },
    { label: 'over the line cap', files: [['long.txt', 'a\n'.repeat(IMPORT_MAX_LINES) + 'a']] },
  ];
  for (const { label, files } of invalid) {
    it('rejects ' + label + ' without adding a document', async () => {
      const before = await list();
      const response = await upload(files);
      assert.ok(response.statusCode >= 400 && response.statusCode < 500, 'response status: ' + response.statusCode);
      assert.equal(typeof response.json().error.message, 'string');
      assert.deepEqual((await list()).owned.map(({ id }) => id), before.owned.map(({ id }) => id));
    });
  }
});

it('deduplicates concurrent create and import attempts without crossing accounts', async () => {
  const key = randomUUID();
  const before = (await list()).owned.length;
  const request = (cookie: string, attempt: string) => app.inject({ method: 'POST', url: '/api/documents', headers: { ...headers(cookie), [IDEMPOTENCY_HEADER]: attempt } });
  const creates = await Promise.all([request(ownerCookie, key), request(ownerCookie, key)]);
  assert.deepEqual(creates.map(result => result.statusCode), [201, 201]);
  const id = creates[0]!.json<DocumentDetail>().id;
  assert.equal(creates[1]!.json<DocumentDetail>().id, id);
  assert.equal((await list()).owned.length, before + 1);
  const distinct = await request(ownerCookie, randomUUID());
  assert.notEqual(distinct.json<DocumentDetail>().id, id);
  const other = await request(recipientCookie, key);
  assert.equal(other.statusCode, 201);
  assert.notEqual(other.json<DocumentDetail>().id, id);
  assert.equal((await app.inject({ method: 'GET', url: '/api/documents/' + id, headers: headers(recipientCookie) })).statusCode, 404);

  const importKey = randomUUID();
  const beforeImports = (await list()).owned.length;
  const imports = await Promise.all([upload([['same.txt', 'original']], ownerCookie, importKey), upload([['same.txt', 'original']], ownerCookie, importKey)]);
  assert.deepEqual(imports.map(result => result.statusCode), [201, 201]);
  assert.equal(imports[0]!.json<DocumentDetail>().id, imports[1]!.json<DocumentDetail>().id);
  assert.equal((await list()).owned.length, beforeImports + 1);
  const replaced = await upload([['same.txt', 'replacement']], ownerCookie, importKey);
  assert.equal(replaced.statusCode, 409);
  assert.equal(replaced.json().error.code, 'idempotency_conflict');
  assert.equal((await list()).owned.length, beforeImports + 1);
  const otherImport = await upload([['same.txt', 'original']], recipientCookie, importKey);
  assert.equal(otherImport.statusCode, 201);
  assert.notEqual(otherImport.json<DocumentDetail>().id, imports[0]!.json<DocumentDetail>().id);
});

it('resolves save attempts without overwriting later revisions', async () => {
  const draft = await create();
  const key = randomUUID();
  const status = (attempt: string, cookie = ownerCookie) => app.inject({ method: 'GET', url: `/api/documents/${draft.id}/save-attempts/${attempt}`, headers: headers(cookie) });
  const absent = await status(key);
  assert.deepEqual(absent.json<SaveOutcome>(), { committedRevision: null, currentRevision: draft.revision });
  assert.equal((await read(draft.id)).revision, draft.revision);
  const first = await save(draft, 'First', draft.content, ownerCookie, key);
  assert.deepEqual(first.json<SaveOutcome>(), { committedRevision: draft.revision + 1, currentRevision: draft.revision + 1 });
  const newer = await read(draft.id);
  assert.equal((await save(newer, 'Newer')).statusCode, 200);
  const retried = await save(draft, 'First', draft.content, ownerCookie, key);
  assert.deepEqual(retried.json<SaveOutcome>(), { committedRevision: draft.revision + 1, currentRevision: draft.revision + 2 });
  assert.deepEqual((await status(key)).json<SaveOutcome>(), retried.json<SaveOutcome>());
  const changed = await save(draft, 'Changed', draft.content, ownerCookie, key);
  assert.equal(changed.statusCode, 409);
  assert.equal(changed.json().error.code, 'idempotency_conflict');
  assert.equal((await read(draft.id)).title, 'Newer');
  const pending = randomUUID();
  const current = await read(draft.id);
  assert.equal((await status(pending)).json<SaveOutcome>().committedRevision, null);
  assert.equal((await save(current, 'Pending', current.content, ownerCookie, pending)).statusCode, 200);
  const stale = randomUUID();
  assert.equal((await status(stale)).json<SaveOutcome>().committedRevision, null);
  const conflict = await save(current, 'Stale', current.content, ownerCookie, stale);
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().error.code, 'revision_conflict');
  assert.equal((await read(draft.id)).title, 'Pending');
  await grant(draft.id, ownerCookie, recipientId);
  assert.equal((await status(key, recipientCookie)).statusCode, 403);
});

it('shows recipients later saved formatting without disclosing grants', async () => {
  const draft = await create();
  await grant(draft.id, ownerCookie, recipientId);
  const first = await read(draft.id, recipientCookie);
  assert.deepEqual(first.recipients, []);
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Later', marks: [{ type: 'bold' }] }] }] };
  assert.equal((await save(draft, 'Later title', content)).statusCode, 200);
  for (const opened of [await read(draft.id, recipientCookie), await read(draft.id, recipientCookie)]) {
    assert.equal(opened.title, 'Later title');
    assert.equal(opened.access, 'reader');
    assert.deepEqual(opened.recipients, []);
    assert.ok(format.nodeFromJSON(opened.content).eq(format.nodeFromJSON(content)));
  }
  assert.deepEqual((await read(draft.id)).recipients.map(account => account.id), [recipientId]);
});
