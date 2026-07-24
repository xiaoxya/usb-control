export const schema = `
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
DO $$ BEGIN CREATE TYPE user_role AS ENUM ('admin', 'operator', 'approver'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'auditor';
DO $$ BEGIN CREATE TYPE policy_state AS ENUM ('enabled', 'disabling', 'disabled', 'enable_failed', 'disable_pending_busy'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE task_kind AS ENUM ('inventory', 'read_file', 'write_file', 'usb_copy'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TYPE task_kind ADD VALUE IF NOT EXISTS 'usb_copy';
ALTER TYPE task_kind ADD VALUE IF NOT EXISTS 'usb_write_access';
DO $$ BEGIN CREATE TYPE task_state AS ENUM ('draft', 'pending_approval', 'queued', 'running', 'succeeded', 'failed', 'rejected', 'cancelled'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), username text UNIQUE NOT NULL,
  password_hash text NOT NULL, role user_role NOT NULL, session_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE TABLE IF NOT EXISTS clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, api_key_hash text NOT NULL,
  request_token_hash text UNIQUE,
  usb_storage_enabled boolean NOT NULL DEFAULT true, usb_write_protected boolean NOT NULL DEFAULT false, policy_version integer NOT NULL DEFAULT 1,
  policy_state policy_state NOT NULL DEFAULT 'enabled', last_seen_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS request_token_hash text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS usb_write_protected boolean NOT NULL DEFAULT false;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_ip inet;
CREATE UNIQUE INDEX IF NOT EXISTS clients_request_token_hash_idx ON clients(request_token_hash) WHERE request_token_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS enrollment_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL,
  consumed_at timestamptz, created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS client_uninstall_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL, consumed_at timestamptz,
  created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), original_name text NOT NULL, storage_key text UNIQUE NOT NULL,
  sha256 text NOT NULL, byte_size bigint NOT NULL, uploaded_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL REFERENCES clients(id), volume_serial text NOT NULL,
  kind task_kind NOT NULL, state task_state NOT NULL, source_path text, destination_path text,
  file_id uuid REFERENCES files(id), requested_by uuid NOT NULL REFERENCES users(id), approved_by uuid REFERENCES users(id),
  error_code text, error_message text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_user_id uuid REFERENCES users(id), client_id uuid REFERENCES clients(id),
  event_type text NOT NULL, payload jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE enrollment_tokens DROP CONSTRAINT IF EXISTS enrollment_tokens_created_by_fkey;
ALTER TABLE enrollment_tokens ADD CONSTRAINT enrollment_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE client_uninstall_tokens DROP CONSTRAINT IF EXISTS client_uninstall_tokens_created_by_fkey;
ALTER TABLE client_uninstall_tokens ADD CONSTRAINT client_uninstall_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_uploaded_by_fkey;
ALTER TABLE files ADD CONSTRAINT files_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tasks ALTER COLUMN requested_by DROP NOT NULL;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_requested_by_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_approved_by_fkey;
ALTER TABLE tasks ADD CONSTRAINT tasks_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_actor_user_id_fkey;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_client_state_idx ON tasks(client_id, state);
CREATE INDEX IF NOT EXISTS audit_created_at_idx ON audit_events(created_at);
CREATE INDEX IF NOT EXISTS client_uninstall_tokens_lookup_idx ON client_uninstall_tokens(client_id, expires_at);
`;
