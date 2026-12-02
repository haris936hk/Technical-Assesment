ALTER TABLE sessions ADD COLUMN context_id uuid NOT NULL DEFAULT gen_random_uuid();
