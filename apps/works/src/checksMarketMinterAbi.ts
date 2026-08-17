// Address is set only after the contract is deployed. Until then every market
// mint surface stays hidden, exactly as CHECKS_RECIPE_MINTER_ADDRESS gates the
// Token Works one — so this can ship before the contract exists.
export const CHECKS_MARKET_MINTER_ADDRESS = (
  import.meta.env.VITE_CHECKS_MARKET_MINTER_ADDRESS as `0x${string}` | undefined
)

export const checksMarketMinterAbi = [
  {
    name: 'serviceFee',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    // There is deliberately no `quote` counterpart to ChecksRecipeMinter's:
    // Seaport listings are off-chain signed orders, so no price is readable
    // on-chain. Cost comes from the market-fulfillment edge function.
    name: 'mintRecipe',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      { name: 'seaport', type: 'address' },
      { name: 'seaportCalls', type: 'bytes[]' },
      { name: 'values', type: 'uint256[]' },
      { name: 'k1', type: 'uint256' },
      { name: 'b1', type: 'uint256' },
      { name: 'k2', type: 'uint256' },
      { name: 'b2', type: 'uint256' },
      { name: 'maxFee', type: 'uint256' },
    ],
    outputs: [],
  },
] as const
