export const TOKEN_STRATEGY_ADDRESS = '0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc' as const

export const tokenStrategyAbi = [
  {
    name: 'nftForSale',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  // Takes ONE argument. The ETH is sent as the transaction's `value`, not as a
  // parameter — so the call is `sellTargetNFT(tokenId)` with `value: price`.
  //
  // This entry used to declare a leading `payableAmount` parameter, which does
  // not exist: Etherscan's write tab renders a synthetic `payableAmount (ether)`
  // field above the real inputs of any payable function, and that field was
  // transcribed here as if it were one. The resulting two-arg selector
  // (0x7d7e5e66) is absent from the deployed implementation, so any call using
  // it reverts. Verified against the live contract on 2026-08-12: TokenStrategy
  // is an EIP-1967 proxy whose implementation (0x4839e62b…) contains
  // 0x24abf962 = sellTargetNFT(uint256), and not the two-arg form.
  //
  // Nothing calls this today — buying goes through ChecksRecipeMinter.mintRecipe
  // (see checksRecipeMinterAbi.ts), whose Solidity interface has always had the
  // arity right. It is kept correct here so a future direct-buy path starts from
  // the real signature rather than re-deriving the same mistake.
  {
    name: 'sellTargetNFT',
    type: 'function',
    stateMutability: 'payable',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [],
  },
] as const
