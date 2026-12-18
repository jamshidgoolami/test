ALTER TABLE "bases" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "canvases" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
