ALTER TABLE "liveness_checks" ADD COLUMN "doubts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "liveness_checks" ADD COLUMN "measured" jsonb;--> statement-breakpoint
ALTER TABLE "liveness_checks" ADD COLUMN "source" text DEFAULT 'app' NOT NULL;