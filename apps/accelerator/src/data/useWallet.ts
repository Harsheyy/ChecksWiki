import { useAccount, useBalance, useSwitchChain } from 'wagmi'
import { targetChain, isChainMode, targetChainId,} from './chain'
import { describeChainError } from './chainErrors'

/**
 * The two ways a wallet is not ready, checked before anyone clicks.
 *
 * Both of these otherwise surface as a failed transaction: the wrong network
 * throws a chain-mismatch deep inside the wallet, and an over-balance deposit
 * comes back as "insufficient funds" after the user has already approved it.
 * Neither is a mistake worth making the person discover from a rejected
 * signature, and both are knowable from a read.
 *
 * Inert in the mock — there is no wallet to be on the wrong network of — but
 * the hook is still called, because a hook that runs in one mode and not the
 * other changes the hook order between modes.
 */
export function useWalletReadiness() {
  const onChain = isChainMode()
  const { address, chainId, isConnected } = useAccount()
  const { switchChainAsync, isPending } = useSwitchChain()
  const { data: balance } = useBalance({
    address,
    chainId: targetChainId,
    query: { enabled: onChain && Boolean(address), refetchInterval: 12_000 },
  })

  return {
    /** Connected, but the wallet is pointed somewhere the contract is not. */
    wrongNetwork: onChain && isConnected && chainId !== undefined && chainId !== targetChainId,
    expectedChainName: targetChain.name,
    switching: isPending,
    /** null in the mock, and until the first read lands. */
    balanceWei: onChain ? balance?.value ?? null : null,
    async switchNetwork() {
      try {
        await switchChainAsync({ chainId: targetChainId })
      } catch (e) {
        console.error('switch network failed', e)
        throw new Error(describeChainError(e))
      }
    },
  }
}
