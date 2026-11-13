-- 085_pattern_layout_hues.sql
--
-- Lets the pattern library be searched by colour, which the MCP server's
-- find_pattern needs to answer descriptive asks ("something like an ocean").
--
-- hue_pairs: 64-bit mask of the colour-family PAIRS a layout has been found
-- in, bit (majority_family * 8 + minority_family). Families, in bit order:
--   0 red  1 orange  2 yellow  3 green  4 teal  5 blue  6 purple  7 pink
-- (supabase/functions/_shared/patternHues.mts is the source of truth and
-- computes it at build time; pattern_hue_index() below must match its order.)
--
-- Costs 8 bytes a row (~1.5 MB at 193k layouts). Filled by
-- backend/scripts/index-pattern-hues.ts for the current library and by
-- build-pattern-library.ts on every rebuild. Appended LAST on both tables
-- because swap_pattern_library copies staging with SELECT *.

ALTER TABLE public.pattern_layouts         ADD COLUMN IF NOT EXISTS hue_pairs bigint NOT NULL DEFAULT 0;
ALTER TABLE public.pattern_layouts_staging ADD COLUMN IF NOT EXISTS hue_pairs bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.pattern_hue_index(p_family text)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT array_position(ARRAY['red','orange','yellow','green','teal','blue','purple','pink'], lower(p_family)) - 1
$$;

-- Mask of every (majority, minority) combination asked for. An empty or
-- NULL side means "any family" on that side.
CREATE OR REPLACE FUNCTION public.pattern_hue_mask(p_majority text[], p_minority text[])
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(bit_or((1::bigint << (maj * 8 + mn))), 0)
  FROM (SELECT pattern_hue_index(f) AS maj
          FROM unnest(CASE WHEN coalesce(cardinality(p_majority), 0) = 0
                           THEN ARRAY['red','orange','yellow','green','teal','blue','purple','pink']
                           ELSE p_majority END) f) a,
       (SELECT pattern_hue_index(f) AS mn
          FROM unnest(CASE WHEN coalesce(cardinality(p_minority), 0) = 0
                           THEN ARRAY['red','orange','yellow','green','teal','blue','purple','pink']
                           ELSE p_minority END) f) b
  WHERE maj IS NOT NULL AND mn IS NOT NULL
$$;

-- Shape and/or colour search. With p_mask = 0 it is colour-only and ranks
-- by recipes found; with a mask it matches search_pattern_layouts' ranking
-- (exact layout first, else most overlapping cells, closest size, most
-- recipes). Unknown family names are ignored, so the MCP server validates
-- them before calling.
CREATE OR REPLACE FUNCTION public.find_pattern_layouts(
  p_mask      integer DEFAULT 0,
  p_majority  text[]  DEFAULT NULL,
  p_minority  text[]  DEFAULT NULL,
  p_min_size  integer DEFAULT 2,
  p_max_size  integer DEFAULT 10,
  p_limit     integer DEFAULT 10
)
RETURNS TABLE(cells_key text, cells_mask integer, minority_size smallint, variety integer,
              total_recipes integer, hue_pairs text, overlap integer, is_exact boolean)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH want AS (SELECT pattern_hue_mask(p_majority, p_minority) AS hues,
                       bit_count(p_mask::bit(32))::integer AS n),
  pool AS (
    SELECT l.*, bit_count((l.cells_mask & p_mask)::bit(32))::integer AS overlap
    FROM pattern_layouts l, want
    WHERE l.hue_pairs & want.hues <> 0
      AND l.minority_size BETWEEN p_min_size AND p_max_size
      AND (p_mask = 0 OR l.cells_mask & p_mask <> 0)
  )
  -- hue_pairs goes out as text: JSON numbers lose bits past 2^53.
  SELECT p.cells_key, p.cells_mask, p.minority_size, p.variety, p.total_recipes, p.hue_pairs::text,
         p.overlap, (p.cells_mask = p_mask) AS is_exact
  FROM pool p, want
  ORDER BY (p.cells_mask = p_mask) DESC, p.overlap DESC,
           abs(p.minority_size - CASE WHEN p_mask = 0 THEN p.minority_size ELSE want.n END),
           p.total_recipes DESC
  LIMIT least(greatest(p_limit, 1), 50);
$$;

GRANT EXECUTE ON FUNCTION public.find_pattern_layouts(integer, text[], text[], integer, integer, integer) TO anon, authenticated;
