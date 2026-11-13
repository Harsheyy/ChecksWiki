-- 083_pattern_library_bucket.sql
--
-- PRIVATE Storage bucket holding the pattern library's recipes as sharded JSON
-- (format: supabase/functions/_shared/patternShards.mts). Replaces the
-- pattern_variations table, which 084 drops once the works app reading
-- through the `pattern-recipes` edge function is deployed.
--
-- Private because recipes are paid content: the only reader is
-- pattern-recipes, which charges `pattern_query` credits and reads the shard
-- with the service role in the same call. No storage.objects policies exist
-- for this bucket, so anon/authenticated can neither read nor write it.
--
-- backend/lib/patternLibraryStorage.ts also creates this bucket if missing;
-- this migration is the schema record.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('pattern-library', 'pattern-library', false, 5242880, ARRAY['application/json'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
