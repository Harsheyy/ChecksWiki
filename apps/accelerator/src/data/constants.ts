/** Tickets per pool. Mirrors BlackCheckAccelerator.TICKETS. */
export const TICKETS = 100n

/** $BLKCHK minted by depositing one single check: 1/64 of MAX_SUPPLY. */
export const SINGLE_CHECK_UNITS = 15_625_000_000_000_000n

/** BlackCheck.MAX_SUPPLY — hard, and already partly consumed. */
export const BLKCHK_MAX_SUPPLY = 1_000_000_000_000_000_000n

/** Composite route: 10% over the quote for composition gas and market drift. */
export const BUFFER_BPS_COMPOSITE = 1000

/** Buy-single route: 3%. One purchase, no composition gas — market drift only. */
export const BUFFER_BPS_SINGLE = 300

/** Default service fee the operator screen prefills. Contract caps at 500. */
export const SERVICE_FEE_BPS_DEFAULT = 250
