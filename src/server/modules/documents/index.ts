import { createHash, randomUUID } from 'node:crypto';
import { getSchema, type JSONContent } from '@tiptap/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { IDEMPOTENCY_HEADER, type Account, type DocumentDetail, type DocumentList, type DocumentSummary, type SaveOutcome } from '../../../contracts.js';
import type { Database } from '../../db/deadline.js';
import { documentExtensions } from '../../../editor.js';
import { ApiError, badRequest } from '../../errors.js';

const schema = getSchema(documentExtensions());
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const blank: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

export function attemptId(request: FastifyRequest): string {
  const id = request.headers[IDEMPOTENCY_HEADER];
  if (typeof id !== 'string' || !uuid.test(id)) badRequest('A valid idempotency key is required.');
  return id.toLowerCase();
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonical(object[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

function receiptConflict(): never {
  throw new ApiError(409, 'idempotency_conflict', 'This attempt ID was already used for a different request.');
}

function serializeContent(value: unknown): { content: JSONContent; serialized: string } {
  let count = 0;
  let containsNul = false;
  function visit(input: unknown, depth: number): void {
    if (++count > 30000 || depth > 100 || !input || typeof input !== 'object' || Array.isArray(input)) badRequest('Invalid document content.');
    const node = input as Record<string, unknown>;
    if (Object.keys(node).some(key => !['type', 'attrs', 'content', 'marks', 'text'].includes(key)) || typeof node.type !== 'string') badRequest('Invalid document content.');
    const type = schema.nodes[node.type];
    if (!Object.hasOwn(schema.nodes, node.type) || !type) badRequest('Unsupported document content.');
    if (node.text !== undefined && (node.type !== 'text' || typeof node.text !== 'string' || !node.text)) badRequest('Invalid text.');
    if (node.type === 'text' && (typeof node.text !== 'string' || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(node.text) || node.content !== undefined)) badRequest('Invalid text.');
    if (typeof node.text === 'string' && node.text.includes('\0')) containsNul = true;
    if (node.attrs !== undefined) {
      if (!node.attrs || typeof node.attrs !== 'object' || Array.isArray(node.attrs)) badRequest('Invalid attributes.');
      const attrs = node.attrs as Record<string, unknown>;
      if (Object.keys(attrs).some(key => !Object.hasOwn(type.spec.attrs ?? {}, key))) badRequest('Unsupported attributes.');
      if (node.type === 'heading' && attrs.level !== undefined && ![1, 2, 3].includes(attrs.level as number)) badRequest('Unsupported heading level.');
      if (node.type === 'orderedList' && ((attrs.start !== undefined && (!Number.isSafeInteger(attrs.start) || (attrs.start as number) < 1)) || (attrs.type !== undefined && attrs.type !== null && !['1', 'a', 'A', 'i', 'I'].includes(attrs.type as string)))) badRequest('Invalid list attributes.');
    }
    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks) || node.marks.length > 3) badRequest('Invalid marks.');
      for (const mark of node.marks) {
        if (!mark || typeof mark !== 'object' || Array.isArray(mark)) badRequest('Invalid mark.');
        const m = mark as Record<string, unknown>;
        if (Object.keys(m).some(key => key !== 'type') || typeof m.type !== 'string' || !Object.hasOwn(schema.marks, m.type)) badRequest('Unsupported mark.');
      }
    }
    if (node.content !== undefined) {
      if (!Array.isArray(node.content)) badRequest('Invalid document content.');
      for (const child of node.content) visit(child, depth + 1);
    }
  }
  visit(value, 0);
  try {
    const node = schema.nodeFromJSON(value);
    if (node.type !== schema.topNodeType) badRequest('Invalid document root.');
    node.check();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    badRequest('Invalid document structure.');
  }
  const json = JSON.stringify(value);
  // PostgreSQL JSONB rejects NUL even when escaped; retain those documents losslessly.
  return { content: value as JSONContent, serialized: containsNul ? JSON.stringify(Buffer.from(json).toString('base64')) : json };
}

interface SavedRow { id: string; title: string; owner_id: string; updated_at: Date; revision: number }
interface SummaryRow extends Omit<SavedRow, 'revision'> { owner_name: string; access: 'owner' | 'reader' }
interface DocumentRow extends SavedRow, SummaryRow { content: JSONContent | string }

function summary(row: Omit<SavedRow, 'revision'>, owner: Account): DocumentSummary {
  return { id: row.id, title: row.title, owner, updatedAt: row.updated_at.toISOString() };
}

const visibleToActor = `(d.owner_id = $2 OR EXISTS
  (SELECT 1 FROM document_grants g WHERE g.document_id = d.id AND g.recipient_id = $2))`;

function notFound(): never {
  throw new ApiError(404, 'not_found', 'Document not found.');
}

export function documents(pool: Database, requireActor: (request: FastifyRequest) => Promise<Account>) {
  async function recipientsFor(id: string): Promise<Account[]> {
    return (await pool.query<Account>(`SELECT a.id, a.name FROM document_grants g
      JOIN accounts a ON a.id = g.recipient_id WHERE g.document_id = $1 ORDER BY a.name, a.id`, [id])).rows;
  }

  async function requireOwner(id: string, actor: Account, operation: 'edit' | 'share'): Promise<void> {
    if (!uuid.test(id)) notFound();
    const { rows: [row] } = await pool.query<{ owner_id: string }>(
      `SELECT d.owner_id FROM documents d WHERE d.id = $1 AND ${visibleToActor}`, [id, actor.id],
    );
    if (!row) notFound();
    if (row.owner_id !== actor.id) throw new ApiError(403, 'forbidden', `Only the owner can ${operation} this document.`);
  }

  async function read(id: string, actor: Account): Promise<DocumentDetail> {
    if (!uuid.test(id)) notFound();
    const { rows: [row] } = await pool.query<DocumentRow>(`SELECT d.*, a.name AS owner_name,
      CASE WHEN d.owner_id = $2 THEN 'owner' ELSE 'reader' END AS access
      FROM documents d JOIN accounts a ON a.id = d.owner_id
      WHERE d.id = $1 AND ${visibleToActor}`, [id, actor.id]);
    if (!row) notFound();
    const recipients = row.access === 'owner' ? await recipientsFor(row.id) : [];
    const content = typeof row.content === 'string' ? JSON.parse(Buffer.from(row.content, 'base64').toString('utf8')) as JSONContent : row.content;
    return { ...summary(row, { id: row.owner_id, name: row.owner_name }), access: row.access, content, revision: row.revision, recipients };
  }

  async function create(actor: Account, title = 'Untitled', content: JSONContent = blank, attempt: string, kind: 'create' | 'import' = 'create', inputFingerprint?: string, legacyFingerprint?: string): Promise<DocumentDetail> {
    const { serialized } = serializeContent(content);
    const digest = inputFingerprint ?? fingerprint({ title, content });
    const id = await pool.transaction(async client => {
      const documentId = randomUUID();
      const inserted = await client.query(`INSERT INTO write_receipts (actor_id, kind, attempt_id, fingerprint, document_id)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING document_id`, [actor.id, kind, attempt, digest, documentId]);
      if (!inserted.rowCount) {
        const { rows: [existing] } = await client.query<{ fingerprint: string; document_id: string }>(
          'SELECT fingerprint, document_id FROM write_receipts WHERE actor_id = $1 AND kind = $2 AND attempt_id = $3', [actor.id, kind, attempt]);
        if (!existing || (existing.fingerprint !== digest && existing.fingerprint !== legacyFingerprint)) receiptConflict();
        return existing.document_id;
      }
      await client.query('INSERT INTO documents (id, owner_id, title, content) VALUES ($1, $2, $3, $4)', [documentId, actor.id, title, serialized]);
      return documentId;
    });
    return read(id, actor);
  }
  async function register(app: FastifyInstance): Promise<void> {
    app.get('/api/documents', async (request): Promise<DocumentList> => {
      const actor = await requireActor(request);
      const result = await pool.query<SummaryRow>(`
        SELECT d.id, d.title, d.owner_id, d.updated_at, a.name AS owner_name, 'owner' AS access
        FROM documents d JOIN accounts a ON a.id = d.owner_id WHERE d.owner_id = $1
        UNION ALL
        SELECT d.id, d.title, d.owner_id, d.updated_at, a.name AS owner_name, 'reader' AS access
        FROM document_grants g JOIN documents d ON d.id = g.document_id JOIN accounts a ON a.id = d.owner_id
        WHERE g.recipient_id = $1
        ORDER BY updated_at DESC, id`, [actor.id]);
      const owned: DocumentSummary[] = [];
      const shared: DocumentSummary[] = [];
      for (const row of result.rows) {
        (row.access === 'owner' ? owned : shared).push(summary(row, { id: row.owner_id, name: row.owner_name }));
      }
      return { owned, shared };
    });
    app.post('/api/documents', async (request, reply) => {
      const actor = await requireActor(request);
      const result = await create(actor, 'Untitled', blank, attemptId(request));
      return reply.code(201).send(result);
    });
    app.get<{ Params: { id: string } }>('/api/documents/:id', async request => read(request.params.id, await requireActor(request)));
    app.put<{ Params: { id: string } }>('/api/documents/:id', async request => {
      const actor = await requireActor(request);
      const { id } = request.params;
      await requireOwner(id, actor, 'edit');
      const body = request.body as Record<string, unknown> | null;
      if (!body || typeof body !== 'object' || typeof body.title !== 'string' || body.title.length > 1000 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(body.title) || body.title.includes('\0') || !Number.isSafeInteger(body.revision) || (body.revision as number) < 1) badRequest('Invalid title or revision.');
      const { serialized } = serializeContent(body.content);
      const attempt = attemptId(request);
      const digest = fingerprint({ id, title: body.title, content: body.content, revision: body.revision });
      return pool.transaction(async client => {
        const inserted = await client.query(`INSERT INTO write_receipts (actor_id, kind, attempt_id, fingerprint, document_id)
          VALUES ($1, 'save', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING document_id`, [actor.id, attempt, digest, id]);
        if (!inserted.rowCount) {
          const receipt = await client.query<{ fingerprint: string; committed_revision: number }>(
            "SELECT fingerprint, committed_revision FROM write_receipts WHERE actor_id = $1 AND kind = 'save' AND attempt_id = $2", [actor.id, attempt]);
          if (receipt.rows[0]!.fingerprint !== digest) receiptConflict();
          const current = await client.query<{ revision: number }>('SELECT revision FROM documents WHERE id = $1 AND owner_id = $2', [id, actor.id]);
          return { committedRevision: receipt.rows[0]!.committed_revision, currentRevision: current.rows[0]!.revision } satisfies SaveOutcome;
        }
        const updated = await client.query<{ revision: number }>(`UPDATE documents
          SET title = $1, content = $2, revision = revision + 1, updated_at = now()
          WHERE id = $3 AND owner_id = $4 AND revision = $5 RETURNING revision`,
        [body.title, serialized, id, actor.id, body.revision]);
        if (!updated.rows[0]) throw new ApiError(409, 'revision_conflict', 'A newer version exists. Reload before saving.');
        const revision = updated.rows[0].revision;
        await client.query("UPDATE write_receipts SET committed_revision = $1 WHERE actor_id = $2 AND kind = 'save' AND attempt_id = $3", [revision, actor.id, attempt]);
        return { committedRevision: revision, currentRevision: revision } satisfies SaveOutcome;
      });
    });
    app.get<{ Params: { id: string; attemptId: string } }>('/api/documents/:id/save-attempts/:attemptId', async request => {
      const actor = await requireActor(request);
      const { id, attemptId: attempt } = request.params;
      await requireOwner(id, actor, 'edit');
      if (!uuid.test(attempt)) badRequest('A valid idempotency key is required.');
      const result = await pool.query<{ revision: number; committed_revision: number | null }>(`SELECT d.revision, r.committed_revision
        FROM documents d LEFT JOIN write_receipts r ON r.actor_id = $2 AND r.kind = 'save'
          AND r.attempt_id = $3 AND r.document_id = d.id WHERE d.id = $1 AND d.owner_id = $2`, [id, actor.id, attempt]);
      return { committedRevision: result.rows[0]!.committed_revision, currentRevision: result.rows[0]!.revision } satisfies SaveOutcome;
    });
    app.post<{ Params: { id: string } }>('/api/documents/:id/grants', async (request, reply) => {
      const actor = await requireActor(request);
      const { id } = request.params;
      await requireOwner(id, actor, 'share');
      const body = request.body as { recipientId?: unknown } | null;
      if (!body || typeof body.recipientId !== 'string' || !uuid.test(body.recipientId) || body.recipientId.toLowerCase() === actor.id) badRequest('Choose another valid account.');
      const result = await pool.query(`INSERT INTO document_grants (document_id, recipient_id)
        SELECT $1, id FROM accounts WHERE id = $2 ON CONFLICT (document_id, recipient_id) DO NOTHING`, [id, body.recipientId]);
      if (!result.rowCount) {
        const exists = await pool.query('SELECT 1 FROM accounts WHERE id = $1', [body.recipientId]);
        if (!exists.rowCount) badRequest('Choose another valid account.');
      }
      return reply.code(204).send();
    });
  }
  return { create, register };
}
