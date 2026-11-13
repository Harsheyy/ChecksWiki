-- 084_drop_pattern_variations.sql
--
-- The pattern library's recipes moved to sharded JSON in the
-- `pattern-library` Storage bucket (083; format in
-- packages/shared/src/patternShards.ts). pattern_variations was 1.28M rows /
-- 153 MB — 58% of the database after the 081/082 cleanup — for what is only
-- ever an exact cells_key lookup. pattern_layouts stays: the paint grid
-- searches it by bitmask.
--
-- ⚠ DEPLOY ORDER (see schema-changes-need-deploy-order): apply ONLY after the
-- works app that reads recipes from Storage is live on explore.checks.wiki.
-- The previous build calls get_pattern_layout_recipes, which this drops.
-- Check the deployed bundle, not git: the Patterns tab must request
-- /storage/v1/object/public/pattern-library/… when a layout is opened.
--
-- The data was exported verbatim by backend/scripts/export-pattern-variations.ts
-- (version 20261113T163856Z, 1,279,223 rows, 300-layout parity check against
-- the RPC passed) before this was written.

DROP FUNCTION IF EXISTS get_pattern_layout_recipes(text, integer);

-- Return type changes (no `variations` column), so drop rather than replace.
DROP FUNCTION IF EXISTS swap_pattern_library();
CREATE FUNCTION swap_pattern_library()
RETURNS TABLE(layouts bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '600s'
AS $$
DECLARE
  n_layouts bigint;
BEGIN
  SELECT count(*) INTO n_layouts FROM pattern_layouts_staging;

  IF n_layouts = 0 THEN
    RAISE EXCEPTION 'swap_pattern_library: staging is empty, refusing to publish an empty pattern library';
  END IF;

  TRUNCATE TABLE pattern_layouts;
  INSERT INTO pattern_layouts SELECT * FROM pattern_layouts_staging;
  TRUNCATE TABLE pattern_layouts_staging;

  layouts := n_layouts;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION swap_pattern_library() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION swap_pattern_library() TO service_role;

CREATE OR REPLACE FUNCTION truncate_pattern_staging()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  TRUNCATE TABLE pattern_layouts_staging;
END;
$$;

DROP TABLE IF EXISTS pattern_variations_staging;
DROP TABLE IF EXISTS pattern_variations;
