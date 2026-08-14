-- supabase/migrations/062_sync_all_listed_change_guard.sql
-- Stage 3 of docs/plans/upcoming/2026-08-14-permutations-merge-design.md
--
-- sync_all_listed_permutations() rewrote every row of all_permutations every
-- hour whether or not any value changed. Lifetime n_tup_upd on the table reached
-- 120,217,881. Because an UPDATE writes a new tuple version, each run doubled
-- the heap until autovacuum caught up, leaving pages ~50% full: measured
-- 255.8 on-disk bytes per row against an average tuple size of 118.3.
--
-- Adding the change guard makes the common case — an hour in which no listing
-- moved — touch nothing at all.
--
-- The rewrite computes the new values once in a LATERAL and compares them to
-- the stored pair with a row-wise IS DISTINCT FROM, which handles the NULLs in
-- total_cost correctly (a plain <> would skip rows going to or from NULL).
--
-- Behaviour is otherwise identical to the version in 019/023: same join, same
-- definition of "all four listed", same total_cost sum.

CREATE OR REPLACE FUNCTION sync_all_listed_permutations()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '5min'
AS $$
BEGIN
  UPDATE all_permutations ap
  SET is_all_listed = v.listed,
      total_cost    = v.cost
  FROM all_checks k1,
       all_checks b1,
       all_checks k2,
       all_checks b2,
       LATERAL (
         SELECT
           (k1.eth_price IS NOT NULL AND b1.eth_price IS NOT NULL AND
            k2.eth_price IS NOT NULL AND b2.eth_price IS NOT NULL) AS listed,
           CASE
             WHEN k1.eth_price IS NOT NULL AND b1.eth_price IS NOT NULL AND
                  k2.eth_price IS NOT NULL AND b2.eth_price IS NOT NULL
             THEN k1.eth_price + b1.eth_price + k2.eth_price + b2.eth_price
             ELSE NULL
           END AS cost
       ) v
  WHERE k1.token_id = ap.keeper_1_id
    AND b1.token_id = ap.burner_1_id
    AND k2.token_id = ap.keeper_2_id
    AND b2.token_id = ap.burner_2_id
    -- The guard: skip rows whose stored values already match.
    AND (ap.is_all_listed, ap.total_cost) IS DISTINCT FROM (v.listed, v.cost);
END;
$$;
