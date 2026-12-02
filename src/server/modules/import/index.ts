import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import type { JSONContent } from '@tiptap/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { IMPORT_MAX_BYTES, IMPORT_MAX_LINES, type Account, type DocumentDetail } from '../../../contracts.js';
import { badRequest } from '../../errors.js';
import { attemptId } from '../documents/index.js';

function fingerprint(title: string, data: Buffer) {
  return createHash('sha256').update(JSON.stringify(title)).update('\0').update(data).digest('hex');
}

export function imports(requireActor: (request: FastifyRequest) => Promise<Account>, create: (actor: Account, title: string, content: JSONContent, attempt: string, kind: 'import', fingerprint: string, legacyFingerprint?: string) => Promise<DocumentDetail>) {
  async function register(app: FastifyInstance): Promise<void> {
    app.post('/api/import', async (request, reply) => {
      if (!request.isMultipart()) badRequest('Upload one UTF-8 .txt file.');
      let filename: string | undefined;
      let data: Buffer | undefined;
      let originalFilename: string | undefined;
      for await (const part of request.parts({ limits: { fileSize: IMPORT_MAX_BYTES + 1, fieldSize: 4_096, files: 2, fields: 2, parts: 4 } })) {
        if (part.type === 'field' && part.fieldname === 'filename' && originalFilename === undefined && typeof part.value === 'string' && !part.valueTruncated) {
          originalFilename = part.value;
          continue;
        }
        if (part.type !== 'file' || part.fieldname !== 'file' || data !== undefined) badRequest('Upload exactly one .txt file.');
        filename = part.filename;
        data = await part.toBuffer();
        if (part.file.truncated || data.length > IMPORT_MAX_BYTES) badRequest('File exceeds the 256 KiB limit.');
      }
      if (filename === undefined || data === undefined) badRequest('Upload one UTF-8 .txt file.');
      const uploadedName = basename(filename.replaceAll('\\', '/'));
      // FormData's escaped quotes are indistinguishable from literal %22 without the separate field.
      const name = originalFilename === undefined ? uploadedName : basename(originalFilename.replaceAll('\\', '/'));
      if (!/\.txt$/i.test(uploadedName) || !/\.txt$/i.test(name)) badRequest('Only .txt files are supported.');
      let text: string;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
      catch { return badRequest('The file must be valid UTF-8.'); }
      text = text.replace(/\r\n?/g, '\n');
      if (!text.trim()) badRequest('The file must not be empty or whitespace-only.');
      const lines = text.split('\n');
      if (lines.length > IMPORT_MAX_LINES) badRequest('The file exceeds the 2,000 line limit.');
      const title = name.slice(0, -4).trim() || 'Untitled';
      const content: JSONContent = { type: 'doc', content: lines.map(line => line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }) };
      const actor = await requireActor(request);
      const attempt = attemptId(request);
      const digest = fingerprint(title, data);
      // Distinguish new receipts for affected titles from the previously ambiguous ones.
      const affected = /%22|"/.test(title);
      const legacyTitle = originalFilename === undefined ? title.replaceAll('%22', '"') : title;
      return reply.code(201).send(await create(actor, title, content, attempt, 'import',
        affected ? 'v2:' + digest : digest, affected ? fingerprint(legacyTitle, data) : undefined));
    });
  }
  return { register };
}
