# Design

## Context

This is a greenfield application. See `proposal.md` for scope and `specs/document-workspace/spec.md` for its behavior contract. The same build should be easy to demonstrate locally and able to run more than one app instance without moving data or sessions out of a local process later.

## Goals / Non-Goals

**Goals:** One deployable application with enforceable feature boundaries, durable state, and a repeatable setup and verification path. Keep direct API calls subject to the same access rules as browser actions.

**Non-Goals:** Independently deployed feature services, queues, caches, object storage, or real-time synchronization. No throughput target or multi-instance deployment is required for the demo.

## Decisions

### Deploy one application; organize by feature

Use Node.js and TypeScript, Fastify for HTTP, React and Vite for the client, and Tiptap for the editor. Serve the client build and API from the same origin in production; proxy API calls from Vite in development. Keep feature code together and expose narrow public use cases. Composition wires those modules together; each module owns its persistence and transaction boundaries. Enforce that cross-module imports go through public entry points and cannot form cycles. Prefer this to separate services or a global controller/service/repository hierarchy: calls stay in-process without sacrificing ownership.

| Module | Owns | Dependency boundary |
| --- | --- | --- |
| Identity | Seeded accounts, session lifecycle, authenticated actor resolution | Exposes actor identity and the list of eligible demo recipients; no document access. |
| Documents | Titles, editor content, revisions, ownership, sharing grants, and the document access policy | Exposes use cases for listing, creating, reading, saving, and granting access. Other modules cannot read or write document tables. |
| Import | Bounded upload handling, decoding, and conversion into the document creation input | Calls the Documents creation use case. Has no tables and retains no source files. |

### Persist state in PostgreSQL

Use a shared PostgreSQL connection pool per app instance, parameterized queries, and versioned SQL migrations. The owner and grant recipients reference account IDs through foreign keys; a unique `(document_id, recipient_id)` constraint makes re-grants idempotent. Index the owned and shared listing lookups by owner and recipient respectively, and select only list metadata. Store sessions in PostgreSQL so app instances do not depend on sticky routing or local disk. Prefer PostgreSQL over SQLite here to support independent app processes against the same data store. This permits horizontal app replication; it does not establish a database capacity target.

### Store structured editor JSON and update with an optimistic revision check

Persist editor JSON in `jsonb`. Use a shared content contract for supported nodes and marks and validate it on the server, with request-size limits and bounded structure. Render only supported nodes and marks for both editor and reader rather than storing or injecting arbitrary HTML. Save title and content together with the last loaded revision. The database update checks ownership and the expected revision in the same statement that writes the new state and advances the revision. For a stale save, return a conflict and preserve the unsaved draft in the browser. Let the user retain or copy it before explicitly reloading the saved version. Prefer this over last-write-wins or introducing merge machinery for a read-only sharing model.

### Enforce access on the server

The browser chooses a seeded account through a demo-only switcher and receives an opaque session cookie. Switch accounts through a same-origin state-changing request and rotate the session. Use `HttpOnly`, `SameSite=Lax`, and `Secure` under HTTPS; check request origin on mutations. Resolve the actor from the session, not an account ID supplied as the actor in a document request. Owners can read, save, and grant; recipients can read; other signed-in users get the same not-found response as for an unknown ID. A recipient attempting to mutate a document they can read gets a forbidden response. Document list and detail queries apply these same access rules. Prefer sessions to passing an account identifier on every request: the demo remains simple while exercising a real server-side authorization boundary.

### Import text without creating a second write path

Accept one multipart `.txt` file per request, at most 256 KiB and 2,000 lines. The byte cap bounds transfer size; the line cap bounds the number of paragraphs the browser has to render even for files dominated by newlines. Check the extension case-insensitively and decode strictly as UTF-8, accepting an optional BOM and rejecting empty or whitespace-only input. Enforce the byte limit while receiving the file. Normalize CRLF and CR to LF, then convert lines to text paragraphs (including blank lines). Use the basename without the extension as the default title, or `Untitled` if it is blank. Treat text as literal, not as markup. After validation, create the draft through the Documents use case; invalid uploads create nothing. Set the editor content limits to accommodate the converted representation of every accepted file. Prefer this to storing attachments or parsing Word or Markdown: the uploaded text is directly editable without a second data lifecycle or parser.

## Risks / Trade-offs

- PostgreSQL adds a local dependency. Provide a one-command Compose startup, a named data volume, and readiness checks, with a separately runnable migration step using the same app image.
- The demo picker intentionally lets anyone with access to the demo select a seeded identity. Label it as demo-only, gate it behind explicit configuration, and document that the demo must not be exposed as production authentication.
- Editor schema changes can make old documents unreadable. Keep the validation and renderer in sync; require a compatibility test and a content migration or backwards-compatible reader before changing the stored format.
- Large lists or write contention can still make PostgreSQL the bottleneck. Start with the access indexes and bounded requests, and measure before adding pagination infrastructure beyond what the demo needs, caches, or replicas.

## Migration Plan

Compose starts PostgreSQL, runs the versioned migrations and idempotent demo seed, then starts the app after database readiness and migration success. Keep migration execution out of each app replica’s startup, and serve readiness only once PostgreSQL is reachable. The initial release has no existing app state to migrate. Keep the data volume on app restarts or rollbacks; before future incompatible schema changes, back up the database and plan app/schema compatibility for rollback. Document startup, the demo flow, and the difference between restarting and explicitly deleting demo data.
