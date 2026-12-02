# Design

## Context

The original `document-workspace` change is archived. Its main spec and the existing PostgreSQL and browser acceptance tests passed. The import tests already cover UTF-8 with a NUL character and re-saving imports at the exact byte and line limits. Baseline probes confirmed API `Cache-Control: no-store`, server-side expiry of an issued session, owner-only grant lists, and later-revision reads under an existing grant. Concurrent migration runners waited for the transaction-scoped advisory lock, and failed DDL rolled back. These are existing behaviors to retain, not new implementation work.

`src/client/workspace.tsx` currently invalidates requests only within the tab performing a switch and keeps drafts in editor state. `POST /api/documents` and `/api/import` always insert; the save route checks revisions but has no way to prove which attempt wrote one. `src/server/app.ts` already probes PostgreSQL for `/ready`, but checkout has a longer timeout than the proposed probe and queries have no end-to-end deadline. See `proposal.md` and the delta for the intended scope.

## Goals / Non-Goals

**Goals:** Fence browser state and API actions to a verified session; distinguish a retry from a new intent; preserve original revision checks and bound dependency failures without losing edits.

**Non-Goals:** No production identity or security boundary between people with access to the same demo browser profile, server-side draft sync, revision archive, push updates for shared readers, or additional services.

## Decisions

### Fence workspace state across tabs

Identity continues to rotate the HttpOnly session cookie. Expose an opaque, non-secret context ID tied to each valid session and require it alongside the cookie for document requests. Identity rejects a mismatched context before the operation is attributed to the new account; it is not a credential or a replacement for expiration, same-origin validation, or access checks. A switch from an existing context atomically consumes that context so overlapping switches cannot both rotate it. An operation already authorized as the old account is not reassigned or undone by a switch; its result must not render in the new context.

On switch intent, publish an invalidation marker in same-origin browser storage and signal other tabs using `BroadcastChannel` and storage events. Use storage as a fence for missed messages, not an authority for selecting the account; publish no account details or drafts. Close the account-data view, clear selection and data-bearing DOM, abort pending work where possible, and reject every response whose captured context or tab generation is no longer current. Signal completion or failure and reconcile against a fresh no-store `/api/session`, including after an ambiguous switch outcome. Reconciliation must not wait indefinitely for a tab that closed mid-switch. Lifecycle handling must snapshot edits and hide account data synchronously before a page can be kept in browser history; keep it hidden on restore or resume until the server verifies context. This closes the history gap that API `no-store` alone cannot address. Prefer event-driven invalidation plus lifecycle verification to polling or trusting an account label from another tab.

### Keep recovery data local to the editing tab

Keep a tab-local recovery index and account/document-scoped checkpoints. Use IndexedDB for title and structured content, including immutable pending-save snapshots; use session storage for tab-local recovery pointers, not megabytes of content. Give checkpoints independent IDs so cloned pointers do not let two editing tabs silently overwrite each other's drafts. Checkpoint while editing and capture the final dirty state at a switch or page hide; retain a quarantined in-memory snapshot until the storage write succeeds. If persistence is unavailable, do not expose the snapshot or silently discard it; keep recovery available while the page lives and surface the limitation only after verifying the original account. Offer Restore and Discard only after active-session and document ownership checks; keep the original base revision. Remove checkpoints when resolved and clean unreachable checkpoints. Local saves do not synchronize drafts between tabs. Clearing browser storage and recovering work after the tab has been closed are outside the recovery promise.

### Record retry outcomes in the same transaction as writes

Documents owns a PostgreSQL receipt table scoped to account, operation kind, and client-generated attempt ID. Create IDs before sending; retain them for retry and use a different ID for an intentional new action. Bind retries to the same request: digest validated import bytes and its filename-derived title, and for saves bind the document ID, base revision, title, and content. Refuse a reused ID with a different request without writing anything. If a file selection is lost, ask for the same file again and keep the original attempt ID. Import still validates and calls the Documents use case; it neither stores source files on the server nor bypasses existing bounds.

Use a unique receipt key to serialize competing retries in one database transaction. Commit the document write and outcome together, never a partial receipt. Return the original document ID for create/import replays. For an unseen save attempt, the existing conditional revision update is still the write gate. Record the exact revision committed; a replay checks the receipt before checking the revision and never performs a second update. Carry compact receipts for the lifetime of the local datastore rather than expire an unacknowledged write. Do not store duplicate document bodies in receipts. This avoids deduplication based on title, content, current revision, or timing alone.

### Reconcile saves without mislabeling or dropping edits

Keep a frozen attempted payload separate from subsequent edits. After a lost response, report an unknown outcome and offer a read-only status check or explicit retry. Owner-only status confirms the attempted revision from its receipt; an absent receipt is unconfirmed, not proof that an in-flight attempt failed. Retrying uses the same ID and payload, so a committed attempt is confirmed or an uncommitted one goes through the original revision check. If the current revision has since advanced, show the old commit and the newer saved revision separately; never adopt the newer revision as the base of unsaved local changes. Clear only the acknowledged snapshot and preserve later edits. For grants, leave the existing fresh document lookup and owner-only `recipientsFor` path intact. A reader's response can retain the existing empty `recipients` field for compatibility; it must not contain grant entries. Reopen or refresh, not push, is the freshness boundary.

### Bound database work and keep migration retries transactional

Use one request deadline covering connection checkout, statements, lock waits, and all database calls combined. Keep a shorter independent readiness budget for a live query: 2 seconds for `/ready`, 5 seconds for a database-dependent API request after complete input. Configure the pool and PostgreSQL query/lock limits within the remaining budget; release or destroy timed-out clients so abandoned work cannot keep using the connection pool. Translate dependency outages and budget expiry to retryable 503s, not business-rule or credential errors. Keep the process and static shell up; discard bad connections so the next successful readiness query restores service. An ambiguous commit remains a write-reconciliation problem. Do not replace deadlines with unbounded retries or a health result cached across the outage.

Keep the migration runner's existing transaction, advisory lock, and checksum history. An interrupted fixture should reach a known barrier after executing DDL and before commit, then lose its database session. Verify rollback before starting two retries; after them check the schema and ledger rather than just checking that the process exited. Keep the ordinary migration job separate from request deadlines and from app startup.

## Risks / Trade-offs

- Browser suspension prevents processing live cross-tab events; gating on history hide/restore and resume prevents a suspended page from revealing a stale snapshot. Tests must exercise both running tabs and an actual history traversal.
- Local recovery is not durable against browser storage clearing and does not make the demo selector safe for sensitive data. Warn if drafting cannot be checkpointed; do not sync draft content as an escape hatch.
- A response can be lost after a durability boundary. Confirm through the attempt receipt; never manufacture success or infer that a retry is safe because the old response was not received.
- Receipt history grows with successful writes in the local demo. Keep metadata small and document retention; cleanup or expiration rules are not part of this change.

## Migration Plan

Add the session context field and write receipt table in a new versioned, additive migration. Do not edit applied SQL or backfill fictional receipts. Run the existing Compose migration job before starting the updated server and browser bundle together. Roll back by deploying the prior bundle and server together; leave the additive tables and fields in place. Existing documents, content, grants, and migration checksums are preserved.
