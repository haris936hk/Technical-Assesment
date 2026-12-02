CREATE TABLE write_receipts (
  actor_id uuid NOT NULL REFERENCES accounts(id),
  kind text NOT NULL CHECK (kind IN ('create', 'import', 'save')),
  attempt_id uuid NOT NULL,
  fingerprint text NOT NULL,
  document_id uuid NOT NULL REFERENCES documents(id) DEFERRABLE INITIALLY DEFERRED,
  committed_revision integer CHECK (committed_revision IS NULL OR (kind = 'save' AND committed_revision > 0)),
  PRIMARY KEY (actor_id, kind, attempt_id)
);
