-- UI preferences: system theme mode, accent color and density.
ALTER TABLE "user_settings" ALTER COLUMN "theme" SET DEFAULT 'system';
ALTER TABLE "user_settings" DROP CONSTRAINT IF EXISTS "user_settings_theme_check";
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_theme_check" CHECK ("theme" in ('light', 'dark', 'system'));
ALTER TABLE "user_settings" ADD COLUMN IF NOT EXISTS "accent_color" text DEFAULT 'teal' NOT NULL;
ALTER TABLE "user_settings" ADD COLUMN IF NOT EXISTS "density" text DEFAULT 'comfortable' NOT NULL;
ALTER TABLE "user_settings" DROP CONSTRAINT IF EXISTS "user_settings_accent_color_check";
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_accent_color_check" CHECK ("accent_color" in ('teal', 'indigo', 'rose', 'amber', 'emerald'));
ALTER TABLE "user_settings" DROP CONSTRAINT IF EXISTS "user_settings_density_check";
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_density_check" CHECK ("density" in ('comfortable', 'compact'));
