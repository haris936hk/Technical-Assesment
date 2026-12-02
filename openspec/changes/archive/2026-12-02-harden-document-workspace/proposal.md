# Proposal

## Why

The document workspace works in the normal demo flow, but its browser tabs can disagree about the active account, and a lost response can leave a write ambiguous or create duplicate documents. The local demo should recover predictably from these interruptions without disclosing another account's workspace or losing unsaved edits.

## What Changes

- Clear the prior account's workspace across tabs on an account switch. Prevent late responses and browser history from restoring it, and let the original account explicitly resume unsaved work in the tab where it was edited.
- Make retrying the same create or import resolve to one document. Let an owner check or safely retry an interrupted save without overwriting a newer revision.
- Specify the verified sharing behavior: a recipient sees later saved revisions on reopen or refresh without a new grant and never receives the grant list.
- Bound PostgreSQL-dependent failures, report readiness accurately through an outage and recovery, and preserve drafts. Add a regression for safely rerunning an interrupted migration under the existing transaction and lock.

Out of scope: production authentication, saved revision history, collaborative editing or draft sync, and new infrastructure. Existing format, upload size, and line limits are unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `document-workspace`: Cross-tab account isolation and local draft recovery, retry-safe writes and save reconciliation, read-only access to later saved revisions, and recovery from PostgreSQL outages.

## Impact

Update the existing React workspace, Identity and Documents APIs, import flow, and PostgreSQL request handling. Add a versioned migration for write outcomes and extend the existing PostgreSQL and Playwright checks. The browser and its internal HTTP contracts change together in the single application deployment.
