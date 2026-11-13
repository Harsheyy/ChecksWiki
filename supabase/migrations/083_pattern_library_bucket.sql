-- 083_pattern_library_bucket.sql
--
-- Public Storage bucket holding the pattern library's recipes as sharded JSON
-- (format: packages/shared/src/patternShards.ts). Replaces the
-- pattern_variations table, which 084 drops once the works app reading from
-- Storage is deployed.
--
-- backend/lib/patternLibraryStorage.ts also creates this bucket if missing;
-- this migration is the schema record. Writes need the service role (Storage
-- RLS has no insert policy for anon); public buckets serve reads without one.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('pattern-library', 'pattern-library', true, 5242880, ARRAY['application/json'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
