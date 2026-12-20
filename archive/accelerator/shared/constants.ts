/** $BLKCHK minted by depositing one single check: 1/64 of MAX_SUPPLY. */
export const SINGLE_CHECK_UNITS = 15_625_000_000_000_000n

/** The Black Check contract, whose ERC-20 side is $BLKCHK. */
export const BLKCHK_ADDRESS = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'

/** BlackCheck.MAX_SUPPLY — hard, and already partly consumed. */
export const BLKCHK_MAX_SUPPLY = 1_000_000_000_000_000_000n

/** Composite route: 10% over the quote for composition gas and market drift. */
export const BUFFER_BPS_COMPOSITE = 1000

/** Buy-single route: 3%. One purchase, no composition gas — market drift only. */
export const BUFFER_BPS_SINGLE = 300

/**
 * How long a pool has to fund once its first deposit lands. The clock starts
 * on activation, not on creation — an Inactive pool waits indefinitely.
 */
export const WINDOW_SECONDS = 3 * 86_400 // 72 hours

/**
 * A new holder's first deposit must clear this floor. It applies only to the
 * deposit that OPENS a position — top-ups have no minimum. The point is to stop
 * dust *positions*, not dust *additions*: every position is an iteration in the
 * payout loop at execution, so the holder count has to stay bounded.
 *
 * ABSOLUTE, not a share of the target. An earlier design floated it at 1% of
 * the live funding target, but the contract cannot see the target — the quote
 * lives off-chain and `minDepositWei` is set once at deploy and is `immutable`.
 * A floating minimum would need an oracle, and an oracle that can raise the
 * minimum is an oracle that can lock depositors out.
 *
 * Must match the value the contract was deployed with, which is the constant in
 * contracts/script/DeployAcceleratorMainnet.s.sol. In chain mode the real value
 * is read from the contract and this is only the mock's stand-in.
 */
export const MIN_DEPOSIT_WEI = 50_000_000_000_000_000n // 0.05 ETH

/**
 * Ceiling on what the pool will reimburse whoever sends the sweep, as a share
 * of what it raised. Mirrors `MAX_REFUND_BPS` in the contract, where it is a
 * `constant` and cannot be changed after deployment.
 */
export const MAX_REFUND_BPS = 1500 // 15%

/** Service fee, denominated in $BLKCHK rather than ETH. */
export const FEE_BPS_UNITS = 100 // 1% of minted supply

/** Display label only. The address below is what actually receives the fee. */
export const FEE_RECIPIENT_ENS = 'checks.0xharsh.eth'

/**
 * Where the fee actually goes. This literal is authoritative, not the ENS name
 * above: a name can be repointed by whoever controls the parent, which is not a
 * risk worth carrying in a contract holding pooled funds. The name resolves
 * here today and is shown only as a label.
 *
 * Confirmed by Harsh 2026-08-17. The contract must store this address, never
 * perform a resolution.
 */
export const FEE_RECIPIENT = '0xb7b14847a686db0C9bE10c22A203836E47b5EbC5'

/** The ladder's rungs, low tier to high. 1 is the terminus, never a rung. */
export const LADDER_TIERS = [80, 40, 20, 10, 5, 4] as const

/**
 * Weight of one token at each tier, in units where a whole single check is 64.
 * Composites are a strict binary tree — two same-tier tokens make one at the
 * next tier — so the weight is 2^tierIndex, not 80/tier.
 */
export const WEIGHT_BY_TIER: Record<number, number> = {
  80: 1, 40: 2, 20: 4, 10: 8, 5: 16, 4: 32, 1: 64,
}

/** A bag composites to exactly one single check when its weights sum to this. */
export const TARGET_WEIGHT = 64
