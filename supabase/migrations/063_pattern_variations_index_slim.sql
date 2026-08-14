-- supabase/migrations/063_pattern_variations_index_slim.sql
-- Stage 5 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- pattern_variations_pkey is PRIMARY KEY (cells_key, maj_hex, min_hex) over
-- 1,279,223 rows: 79 MB, the single largest index in the database. The only
-- query against this table, get_pattern_layout_recipes (056), filters on
-- cells_key alone:
--
--   WHERE v.cells_key = p_cells_key
--   ORDER BY v.recipe_count DESC, v.maj_hex, v.min_hex, g.i
--
-- The two colour columns are in the key purely to make the triple unique; no
-- lookup ever uses them. A plain btree on cells_key serves the same query at
-- 15 MB, because btree deduplicates repeated keys and cells_key repeats ~6.6
-- times on average. Measured, not estimated:
--
--   current pkey (3 text cols)   79 MB
--   btree (cells_key)            15 MB
--   hash  (cells_key)            47 MB   -- rejected, larger and equality-only
--
-- What this gives up: the database no longer enforces that
-- (cells_key, maj_hex, min_hex) is unique. That is acceptable because
-- uniqueness is structural in build-pattern-library.ts, which accumulates
-- variations in a Map keyed by layout and colour pair — a duplicate cannot be
-- constructed. It is not left to trust, though: swap_pattern_library() now
-- refuses to publish a staging set containing duplicates, so the guarantee is
-- checked once per rebuild instead of on every one of 1.28M inserts.
--
-- pattern_variations is read only through RPCs; no PostgREST path selects the
-- table directly, so dropping the primary key changes nothing for the API.

BEGIN;

ALTER TABLE pattern_variations DROP CONSTRAINT pattern_variations_pkey;

CREATE INDEX idx_pattern_variations_cells_key
  ON pattern_variations (cells_key);

COMMIT;

-- Replaces the uniqueness guarantee the primary key used to provide, and keeps
-- the empty-staging refusal from 056. Checked on staging before publishing, so
-- a bad build is rejected while the live library keeps serving.
CREATE OR REPLACE FUNCTION swap_pattern_library()
RETURNS TABLE (layouts bigint, variations bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '600s'
AS $$
DECLARE
  n_layouts    bigint;
  n_variations bigint;
  n_dupes      bigint;
BEGIN
  SELECT count(*) INTO n_layouts    FROM pattern_layouts_staging;
  SELECT count(*) INTO n_variations FROM pattern_variations_staging;

  IF n_layouts = 0 OR n_variations = 0 THEN
    RAISE EXCEPTION 'swap_pattern_library: staging is empty (% layouts, % variations), refusing to publish an empty pattern library',
      n_layouts, n_variations;
  END IF;

  -- Was enforced by pattern_variations_pkey until 063 traded it for a much
  -- smaller single-column index.
  SELECT count(*) INTO n_dupes FROM (
    SELECT 1 FROM pattern_variations_staging
    GROUP BY cells_key, maj_hex, min_hex
    HAVING count(*) > 1
  ) d;

  IF n_dupes > 0 THEN
    RAISE EXCEPTION 'swap_pattern_library: staging has % duplicated (cells_key, maj_hex, min_hex) group(s), refusing to publish',
      n_dupes;
  END IF;

  TRUNCATE TABLE pattern_layouts, pattern_variations;
  INSERT INTO pattern_layouts    SELECT * FROM pattern_layouts_staging;
  INSERT INTO pattern_variations SELECT * FROM pattern_variations_staging;
  TRUNCATE TABLE pattern_layouts_staging, pattern_variations_staging;

  layouts    := n_layouts;
  variations := n_variations;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION swap_pattern_library() FROM public;
GRANT EXECUTE ON FUNCTION swap_pattern_library() TO service_role;
