CREATE TABLE documents (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts(id),
  title text NOT NULL,
  content jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_owner_idx ON documents (owner_id, updated_at DESC);

CREATE TABLE document_grants (
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, recipient_id)
);
CREATE INDEX document_grants_recipient_idx ON document_grants (recipient_id, document_id);
