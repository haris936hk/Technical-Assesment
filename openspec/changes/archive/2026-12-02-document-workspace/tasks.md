# Tasks

## 1. Application foundation

- [x] 1.1 Scaffold the TypeScript Fastify app and React/Vite client. Set up the composition root and public module entry points; verify same-origin delivery with a production build smoke check and enforce private imports and dependency cycles in the static check.
- [x] 1.2 Add the PostgreSQL pool, versioned migration runner, and Compose services with a named volume, a one-shot migration job, and readiness checks. Document startup and data retention in the README; verify the documented command brings a fresh installation to ready and a second run does not reapply migrations.

## 2. Demo identity and sessions

- [x] 2.1 Add migrations and idempotent seeding for two accounts and persisted sessions. Implement demo-only account selection, cookie issuance and rotation, active actor resolution, and same-origin mutation checks. Verify session switches resolve the correct account, an old session cannot be reused after switching, and unauthenticated and cross-origin mutations are denied.
- [x] 2.2 Add the demo account selector and active-account indicator. Label the selector and document the authentication limitation in the README; verify in the browser that switching replaces the active identity and clears the previous account's workspace data.

## 3. Document authoring and sharing

- [x] 3.1 Add document and grant migrations with foreign keys, access indexes, and unique grants. Implement create, list, open, revision-checked save, and grant use cases and routes. Test against PostgreSQL: owner access, ungranted access by ID, recipient read-only access and denied direct mutations, duplicate grants, and two save requests based on the same revision.
- [x] 3.2 Define the supported editor JSON contract and validate it at the API boundary. Use the same formatting model for the Tiptap editor and read-only renderer. Verify unsupported content is rejected and a document containing all six formatting options survives save and reopen without losing structure.
- [x] 3.3 Build the workspace list, editor, conflict flow, read-only view, and owner grant controls. Document the create-to-share walkthrough; verify in the browser that an owner can create, rename, and save, a stale tab keeps its draft on conflict, and a recipient opens the formatted document under **Shared with me** without edit or share controls.

## 4. Plain-text import

- [x] 4.1 Implement bounded multipart parsing, UTF-8 validation and text conversion, and create the draft through the Documents use case. Use API integration tests for literal markup, BOM and newline variants, blank lines, filename titling, accepted byte and line boundaries, and rejection of unsupported types, invalid encoding, empty or whitespace-only input, multiple files, and oversize input without a partial document. Verify accepted boundary-size imports can be reopened and saved through the editor API.
- [x] 4.2 Add the upload control, supported type and limits, and actionable errors. Document `.txt` import in the README; verify in the browser that importing opens a new editable document and a rejected file leaves the workspace unchanged.

## 5. End-to-end verification

- [x] 5.1 Run the production build with PostgreSQL using the documented startup. In two browser sessions, import and edit as the owner, grant access, and reopen as the recipient. Refresh and then restart both the app and database without removing the volume; sign in again and verify title, formatting, ownership, and grant behavior persist.
- [x] 5.2 Run the type, lint, and module-boundary checks and the isolated PostgreSQL integration tests in CI. Verify the pipeline starts from a clean database and fails if any check fails.
