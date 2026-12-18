-- Stage 3: templates, saved searches, note appearance, reminders and saved Base views.

CREATE TABLE IF NOT EXISTS "note_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "content_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "content_html" text NOT NULL DEFAULT '',
  "content_markdown" text NOT NULL DEFAULT '',
  "is_daily_default" boolean NOT NULL DEFAULT false,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "note_templates_workspace_name_idx"
  ON "note_templates" ("workspace_id", "name");

CREATE TABLE IF NOT EXISTS "saved_searches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "saved_searches_workspace_user_name_idx"
  ON "saved_searches" ("workspace_id", "user_id", "name");
CREATE INDEX IF NOT EXISTS "saved_searches_workspace_idx"
  ON "saved_searches" ("workspace_id", "user_id");

ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "icon" text;
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "cover_url" text;
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "remind_at" timestamptz;

CREATE INDEX IF NOT EXISTS "notes_remind_idx"
  ON "notes" ("workspace_id", "remind_at") WHERE "remind_at" IS NOT NULL;
