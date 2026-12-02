# Proposal

## Why

Users need a browser workspace for writing formatted documents, turning plain-text files into drafts, and sharing finished work. The first release should demonstrate those workflows end to end while keeping the application easy to run, test, and extend.

## What Changes

- Let users create, rename, edit, explicitly save, and reopen documents with bold, italic, underline, headings, bulleted lists, and numbered lists.
- Import a UTF-8 `.txt` file as a new editable document titled from its filename. State the supported type and upload limits in the UI and README.
- Provide two seeded demo accounts. Let owners grant read-only access to another account and distinguish **Owned** from **Shared with me**.
- Preserve titles, formatting, ownership, and grants across refreshes and application restarts. Reject stale saves rather than silently overwriting newer work.
- Deliver the app as a modular monolith with PostgreSQL, a repeatable local setup, and automated checks for the core workflows.

Out of scope: production authentication, simultaneous editing, shared editing, public links, and other file formats.

## Capabilities

### New Capabilities

- `document-workspace`: Browser-based authoring, plain-text import, and owner-controlled read-only sharing of durable documents.

### Modified Capabilities

## Impact

Adds a browser client, a same-origin API, a PostgreSQL schema with migrations, demo accounts, and Docker Compose setup. No existing application API, data, or behavior needs migration.
