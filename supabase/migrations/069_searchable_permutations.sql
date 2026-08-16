-- supabase/migrations/069_searchable_permutations.sql
--
-- Global trait search (apps/works/src/useGlobalTraitSearch.ts) searched
-- `tokenworks_permutations` — tokenstr_count = 4 — which is 100,000 rows that
-- are ALL abcd_checks = 20, drawn from a single keeper. Every color band below
-- Twenty has zero rows there, so a search for "Ten, Five" could only ever
-- return "No permutations match these filters", and so could any Checks filter
-- other than 20. Counted in prod 2026-08-16:
--
--            Eighty  Sixty  Forty  Twenty    Ten   Five  One
--   tw         1296  16159  46591   35954      0      0    0
--   market     3102  19318  35390   28824  11472   1876   18
--
-- This view is the search corpus: both sources, with the same "never surface a
-- market composite as buyable" guard the other two views carry. It is a
-- separate object rather than a bare `FROM permutations` for the reason 064
-- gives — the split between Token Works and market must live in the schema, not
-- in a WHERE clause every caller has to remember.
--
-- The caller MUST select tokenstr_count alongside the trait columns and set
-- PermutationResult.fromTokenWorks = (tokenstr_count === 4). TreePanel reads
-- `fromTokenWorks !== false` to enable Buy All 4 / mint, both of which call
-- sellTargetNFT on the TokenStrategy contract; serving an untagged market row
-- offers a purchase that cannot execute. That is the 2026-08-14 production
-- incident 064 documents, arriving through a different door.
--
-- DEPLOY ORDER: apply this BEFORE deploying the frontend that reads the view.
-- It is additive — no existing query's results change — so applying it early is
-- safe, while deploying the frontend first would 404 every global search.
--
-- Applied in that order on 2026-08-16: the view first (verified in prod at
-- 200,000 rows, per-band counts exactly the sum of the two sources), then the
-- frontend in PR #25. The index blocks below are the performance half and can
-- follow at any time — search runs ~330 ms without them.

CREATE OR REPLACE VIEW searchable_permutations
  WITH (security_invoker = true) AS
  SELECT * FROM permutations
  WHERE tokenstr_count = 4
     OR (tokenstr_count = 0 AND is_all_listed = true);

GRANT SELECT ON searchable_permutations TO anon, authenticated;

-- ── Trait indexes go back to full-table ──────────────────────────────────────
-- 065 made these partial on tokenstr_count = 4 because "no server-side trait
-- filter ever touches the market rows". That premise is what this migration
-- retires. A partial index cannot serve the OR predicate above, so without this
-- every global search becomes a seq scan + sort over 200k rows — the same shape
-- 058 measured at 4,898 ms before it was indexed.
--
-- ⚠ NOT CONCURRENTLY, unlike 065 — deliberately. The Supabase dashboard SQL
-- editor wraps every submission in a transaction, and CREATE INDEX
-- CONCURRENTLY cannot run inside one: it fails outright with
--
--   ERROR: 25001: CREATE INDEX CONCURRENTLY cannot run inside a transaction block
--
-- Hit for real on 2026-08-16 while applying this. The dashboard is how
-- migrations reach production on this project (a bare `supabase db push` would
-- replay fifteen already-applied migrations against prod — see the
-- schema-drift notes), so CONCURRENTLY is simply not available here. 065 could
-- use it because it was applied over a direct psql session.
--
-- What that costs: a plain CREATE INDEX takes a SHARE lock. Reads are
-- unaffected — both feeds and search stay up throughout — but writes to
-- `permutations` block until it completes. The only writers are the two
-- nightly rebuild jobs and the webhook delete path, so apply this when the
-- nightly run is not in flight. Measured at well under a minute for all seven
-- across 200k rows.
--
-- The upside of no CONCURRENTLY: the whole block is one transaction, so a
-- failure rolls back cleanly instead of leaving INVALID indexes that
-- `IF NOT EXISTS` would then silently skip on a re-run.
CREATE INDEX IF NOT EXISTS idx_perm_abcd_color_band
  ON permutations (abcd_color_band);
CREATE INDEX IF NOT EXISTS idx_perm_abcd_gradient
  ON permutations (abcd_gradient);
CREATE INDEX IF NOT EXISTS idx_perm_abcd_speed
  ON permutations (abcd_speed);
CREATE INDEX IF NOT EXISTS idx_perm_abcd_shift
  ON permutations (abcd_shift);
CREATE INDEX IF NOT EXISTS idx_perm_abcd_checks
  ON permutations (abcd_checks);
CREATE INDEX IF NOT EXISTS permutations_total_cost_idx
  ON permutations (total_cost);
CREATE INDEX IF NOT EXISTS idx_perm_attrs_compound
  ON permutations (abcd_checks, abcd_color_band, abcd_gradient);

-- ── Drop the tokenstr_count = 4 partials these supersede ─────────────────────
-- Every query that used them (global search, and the trait-filtered background
-- art fetch in useBackgroundPermutations) is served by the full-table index
-- above. Keeping both would only add write amplification to the two nightly
-- 100k-row loads. The partial rand_key and rank_score indexes are NOT dropped —
-- they page the two feeds and have no full-table equivalent.
--
-- Recreate statements are recorded above each DROP, per 065's convention.
--
-- Also not CONCURRENTLY, for the same dashboard reason as above. A plain DROP
-- INDEX takes ACCESS EXCLUSIVE — it blocks reads as well as writes — but a drop
-- only edits the catalog and returns effectively instantly, so the window is
-- nothing like the build above. Run this block only after the block above has
-- succeeded: it removes the indexes those replace.
--
-- Recreate: CREATE INDEX idx_perm_tw_color_band ON permutations (abcd_color_band) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_color_band;
-- Recreate: CREATE INDEX idx_perm_tw_gradient ON permutations (abcd_gradient) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_gradient;
-- Recreate: CREATE INDEX idx_perm_tw_speed ON permutations (abcd_speed) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_speed;
-- Recreate: CREATE INDEX idx_perm_tw_shift ON permutations (abcd_shift) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_shift;
-- Recreate: CREATE INDEX idx_perm_tw_checks ON permutations (abcd_checks) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_checks;
-- Recreate: CREATE INDEX idx_perm_tw_total_cost ON permutations (total_cost) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_total_cost;
-- Recreate: CREATE INDEX idx_perm_tw_attrs_compound ON permutations (abcd_checks, abcd_color_band, abcd_gradient) WHERE tokenstr_count = 4;
DROP INDEX IF EXISTS idx_perm_tw_attrs_compound;
