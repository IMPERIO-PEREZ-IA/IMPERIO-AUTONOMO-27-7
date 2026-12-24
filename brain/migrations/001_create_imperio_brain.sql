-- IMPERIO BRAIN persistence v001.
-- PREPARED ONLY: do not run against Neon/production without separate approval.
-- This migration is additive and creates objects only inside imperio_brain.
-- It does not alter, rename, or delete anything in public.

BEGIN;

CREATE SCHEMA IF NOT EXISTS imperio_brain;

CREATE TABLE IF NOT EXISTS imperio_brain.tasks (
  id TEXT PRIMARY KEY,
  task_type VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  effect VARCHAR(16) NOT NULL CHECK (effect IN ('internal', 'external')),
  idempotency_key VARCHAR(160) NOT NULL UNIQUE,
  state VARCHAR(24) NOT NULL CHECK (state IN ('pending_approval', 'queued', 'running', 'succeeded', 'failed')),
  approval JSONB,
  result JSONB,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_owner VARCHAR(120),
  lease_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);

CREATE INDEX IF NOT EXISTS tasks_state_created_idx
  ON imperio_brain.tasks (state, created_at);

CREATE INDEX IF NOT EXISTS tasks_running_lease_idx
  ON imperio_brain.tasks (lease_until)
  WHERE state = 'running';

CREATE TABLE IF NOT EXISTS imperio_brain.task_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES imperio_brain.tasks(id) ON DELETE RESTRICT,
  event_type VARCHAR(60) NOT NULL,
  actor VARCHAR(120) NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS task_events_task_created_idx
  ON imperio_brain.task_events (task_id, created_at);

COMMIT;
