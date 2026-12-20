-- R-8202: which FOIA Sorter script or cut a review belongs to. Empty columns, nothing existing changes.
SET lock_timeout = '3s';
ALTER TABLE reviews ADD COLUMN IF NOT EXISTS "sourceKey" text, ADD COLUMN IF NOT EXISTS "sourceMeta" jsonb;
CREATE INDEX IF NOT EXISTS "reviews_sourceKey_createdAt_idx" ON reviews ("sourceKey", "createdAt");
