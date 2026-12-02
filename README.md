# Folio

Folio is a local document workspace. Create and format documents in the browser, import a plain-text draft, and share the saved version with another demo account.

## Run locally

With Docker and Docker Compose v2:

```sh
docker compose up --build --wait
```

Open [http://localhost:3000](http://localhost:3000). If the port is in use, run `APP_PORT=8080 docker compose up --build --wait` and open `http://localhost:8080`. Use `localhost` rather than `127.0.0.1` in the browser: writes are accepted from the configured origin only.

The app is published on loopback only. PostgreSQL stores documents, accounts, and sharing grants in a named volume. `docker compose down` keeps the volume; `docker compose down --volumes` **deletes** the demo's data. To run the migration and seed job again without rebuilding, use `docker compose run --rm migrate`; already-applied migrations are skipped.

### Run the development servers

Install Node.js 24+ and start PostgreSQL 17 with a development database. Leave ports 3000 and 5173 available for the API and Vite. Set `DATABASE_URL` to a TCP connection string for a role that can create tables in that database. For example, with a local database and role both named `workspace`, run these commands in the API terminal.

```sh
npm ci
export DATABASE_URL=postgres://workspace:workspace@localhost:5432/workspace
export DEMO_ACCOUNTS=true
npm run build
npm run migrate
npm run dev:api
```

`npm run migrate` applies the schema and seeds the demo accounts when `DEMO_ACCOUNTS=true`. In a second terminal, run `npm run dev` and open [http://localhost:5173](http://localhost:5173). Vite proxies API requests to port 3000. The API accepts writes from the Vite origin by default. Set `APP_ORIGIN` if you serve the client on a different origin.

## Try the two accounts

1. Select **Avery Chen** under **Demo account**, then switch to that account.
2. Choose **New document** or import a UTF-8 `.txt` file. Import accepts **one file up to 256 KiB and 2,000 lines**. It keeps line breaks and imports text literally; Markdown, Word, and other formats are not supported.
3. Change the title, format the text, and click **Save**. Open the document again under **Owned** to see the saved version. If a newer version was saved elsewhere, the editor retains the unsaved draft until you choose to reload it.
4. Choose **Jordan Lee** as the recipient and share the document. Switch demo accounts and look under **Shared with me**. Jordan can read the latest saved version after reopening or refreshing, but cannot edit, share, or see the grant list.

The account picker is **demo-only**: anyone who can reach a demo instance can select either seeded account. `DEMO_ACCOUNTS=true` is enabled explicitly in the local Compose configuration. Do not expose it as production authentication or store sensitive documents in it.

## Recover unsaved or interrupted work

- All tabs sharing the browser session follow the active demo account. To recover an unsaved draft after switching back, reopen the document in the tab where you edited it and choose **Restore draft**. Reloading that tab restores the last completed checkpoint. If storage is unavailable, keep the tab open to recover newer edits from memory. The browser may warn before you leave with edits that are still waiting for a checkpoint. If a newer revision exists, the saved version is protected and your draft remains available.
- If a create or import response is lost, use the offered retry instead of starting a new action. For import, reselect the original file if needed. With browser storage available, the retry remains available after refreshing the same tab or switching back to the original account. Retrying the same action opens the same document without a duplicate.
- If a save response is lost, use **Check save status** to see whether that attempt committed, or **Retry save** to resend it. Retry does not overwrite a newer saved revision or include edits made after that attempt. If PostgreSQL is unavailable, keep the draft open and check or retry after it recovers.

## Architecture

A single Node.js/TypeScript application serves a Fastify API and a built React client with a Tiptap editor. PostgreSQL is shared by three feature modules with separate responsibilities:

- **Identity** issues PostgreSQL-backed sessions and resolves the active account.
- **Documents** owns editor content, access policy, sharing grants, and compact write receipts. Revision checks prevent silent overwrites, including across app instances. Write receipts are retained with the demo datastore.
- **Import** validates and converts uploads, then calls the Documents module to create the draft. It does not retain source files.

`npm run check` enforces module boundaries and checks types and lint. A separate migration job applies versioned SQL before the app starts. No runtime state relies on writable app disk or one particular app process.

`/ready` checks PostgreSQL with a 2-second budget and recovers without restarting the app. A database-dependent API request has a 5-second budget after complete input when the database is unavailable.

After upgrading or rolling back, reload any workspace tabs already open so they load the browser code served by that version. Valid session cookies can continue to be used with the refreshed tab.

## Verify

Use Node.js 24+ and an expendable PostgreSQL database that permits creating a schema. The integration test uses its own temporary schema and removes it when finished.

```sh
npm ci
npm run check
npm run build
TEST_DATABASE_URL=postgres://workspace:workspace@localhost:5432/workspace_test npm test
```

The Playwright tests use multiple tabs and sessions, inject interrupted responses, and pause or restart PostgreSQL and the app. Run them against a **separate** Compose project, not a workspace someone is using:

```sh
npx playwright install chromium --no-shell
APP_PORT=4317 docker compose -p workspace-e2e up --build --wait
WORKSPACE_E2E_PROJECT=workspace-e2e WORKSPACE_E2E_ORIGIN=http://localhost:4317 npm run test:e2e
```
