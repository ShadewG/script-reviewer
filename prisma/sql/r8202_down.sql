-- Only after the older build is back: this drops which script each Script tab run belonged to.
DROP INDEX IF EXISTS "reviews_sourceKey_createdAt_idx";
ALTER TABLE reviews DROP COLUMN IF EXISTS "sourceMeta", DROP COLUMN IF EXISTS "sourceKey";
