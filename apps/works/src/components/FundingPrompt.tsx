// apps/works/src/components/FundingPrompt.tsx
//
// Shown when charge_credits returns insufficient_balance, or proactively
// from the navbar's credit-balance link. Credits are sold in fixed USD
// packages read from pricing_packages (the three cheapest are offered,
// $1 = 1 credit) — buying is the only
// supported path: pick a package, sign a plain ETH transfer to the
// receiving address from the already-connected wallet (wagmi's
// useSendTransaction). Credits land via credits-webhook, typically within
// a few seconds of the transaction confirming, so this polls the balance
// for a short window afterward and reflects the update reactively
// (useCreditBalance's shared cache means Navbar's chip picks it up too).
import { useState, useEffect } from 'react'
import { supabase } from '@checks-wiki/shared'
import { useAccount, useSendTransaction, useWaitForTransactionReceipt } from 'wagmi'
import { parseEther } from 'viem'
import { useEthUsdPrice } from '../useEthUsdPrice'
import { useCreditBalance } from '../useCreditBalance'
import type { ActionType } from '../usePricing'

interface FundingPromptProps {
  // Omitted when opened proactively (e.g. clicking the navbar balance to
  // top up anytime) rather than in response to a specific blocked action.
  actionType?: ActionType
  priceCredits?: number
  receivingAddress: string
  onClose: () => void
}

const ACTION_LABELS: Record<ActionType, string> = {
  search_query: 'a search',
  recipe_view: 'viewing a recipe',
  pattern_query: "viewing this pattern's matches",
  shuffle: 'a shuffle',
}

// Read from pricing_packages rather than hardcoded, because credits-webhook
// matches an incoming transfer against that same table and credits NOTHING on
// no match — a package offered here but missing there takes the user's ETH and
// gives back nothing. Only the three cheapest tiers are offered: a $5 entry
// point converts better than $10, while larger rows stay in the table so a
// transfer at any listed amount still credits.
const PACKAGES_SHOWN = 3
const FALLBACK_PACKAGES = [
  { usd: 5, credits: 5 },
  { usd: 10, credits: 10 },
  { usd: 25, credits: 25 },
]

function usePackages() {
  const [packages, setPackages] = useState(FALLBACK_PACKAGES)
  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    supabase
      .from('pricing_packages')
      .select('usd_amount, credits')
      .order('usd_amount', { ascending: true })
      .limit(PACKAGES_SHOWN)
      .then(({ data }) => {
        if (cancelled || !data?.length) return
        setPackages((data as { usd_amount: number; credits: number }[])
          .map(r => ({ usd: Number(r.usd_amount), credits: Number(r.credits) })))
      })
    return () => { cancelled = true }
  }, [])
  return packages
}

// How long to keep polling the balance after a payment confirms on-chain,
// waiting for credits-webhook to process it — typically a block or two.
const CREDIT_POLL_WINDOW_MS = 90_000
const CREDIT_POLL_INTERVAL_MS = 4_000

export function FundingPrompt({ actionType, priceCredits, receivingAddress, onClose }: FundingPromptProps) {
  const [buyingUsd, setBuyingUsd] = useState<number | null>(null)
  const [buyError, setBuyError] = useState('')
  const packages = usePackages()
  const ethUsdPrice = useEthUsdPrice()
  const { address } = useAccount()
  const credits = useCreditBalance(address)
  // The balance when the payment was sent, so its arrival can be told apart
  // from the balance that was already there.
  const [balanceAtSend, setBalanceAtSend] = useState<number | null>(null)

  const { sendTransactionAsync, isPending: isSending } = useSendTransaction()
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>(undefined)
  const { isSuccess: isConfirmed } = useWaitForTransactionReceipt({ hash: txHash })

  // Once the payment tx confirms on-chain, poll for the credit to land (the
  // webhook processes it asynchronously, off this tx's timeline).
  const awaitingCredit = isConfirmed
  const refreshCredits = credits.refresh
  useEffect(() => {
    if (!isConfirmed) return
    const start = Date.now()
    const interval = setInterval(() => {
      refreshCredits()
      if (Date.now() - start > CREDIT_POLL_WINDOW_MS) clearInterval(interval)
    }, CREDIT_POLL_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [isConfirmed, refreshCredits])

  const creditReceived = awaitingCredit && balanceAtSend !== null && credits.balance !== null
    && credits.balance > balanceAtSend

  async function handleBuy(pkg: { usd: number; credits: number }) {
    if (!ethUsdPrice || !receivingAddress) return
    setBuyError('')
    setBuyingUsd(pkg.usd)
    setBalanceAtSend(credits.balance)
    try {
      const ethAmount = (pkg.usd / ethUsdPrice).toFixed(18)
      const hash = await sendTransactionAsync({
        to: receivingAddress as `0x${string}`,
        value: parseEther(ethAmount),
      })
      setTxHash(hash)
    } catch (err) {
      // User rejected in their wallet, or the send failed outright.
      setBuyError(err instanceof Error ? err.message : 'Transaction failed or was rejected.')
      setBuyingUsd(null)
    }
  }

  return (
    <div className="funding-prompt-overlay" onClick={onClose}>
      <div className="funding-prompt" onClick={e => e.stopPropagation()}>
        <h3>{creditReceived ? 'Credits added' : awaitingCredit ? 'Payment approved' : actionType ? 'Not enough credits' : 'Add credits'}</h3>

        {creditReceived ? (
          <p className="funding-prompt-success">✓ You're all set{actionType ? ' — go ahead and try again' : ''}.</p>
        ) : awaitingCredit ? (
          <p className="funding-prompt-status">Adding your credits now, just a few seconds…</p>
        ) : (
          <>
          <p>
            {actionType && priceCredits !== undefined
              ? <>{ACTION_LABELS[actionType]} costs {priceCredits} credit{priceCredits === 1 ? '' : 's'}. Pick a package
                below to pay directly from your connected wallet.</>
              : 'Pick a package below to top up your balance, paid directly from your connected wallet.'}
          </p>
          <div className="funding-prompt-packages">
            {packages.map(pkg => {
              const isThisBuying = buyingUsd === pkg.usd && (isSending || (txHash && !isConfirmed))
              return (
                <div key={pkg.usd} className="funding-prompt-package">
                  <span className="funding-prompt-package-usd">${pkg.usd}</span>
                  <span className="funding-prompt-package-credits">{pkg.credits} credits</span>
                  <span className="funding-prompt-package-eth">
                    {ethUsdPrice ? `≈ ${(pkg.usd / ethUsdPrice).toFixed(5)} ETH` : 'loading…'}
                  </span>
                  <button
                    type="button"
                    className="funding-prompt-buy"
                    disabled={!ethUsdPrice || !address || !receivingAddress || isSending || Boolean(txHash && !isConfirmed)}
                    onClick={() => handleBuy(pkg)}
                  >
                    {isThisBuying ? (isSending ? 'Confirm in wallet…' : 'Confirming…') : 'Buy'}
                  </button>
                </div>
              )
            })}
          </div>
          </>
        )}

        {buyError && <p className="funding-prompt-error">{buyError}</p>}

        <button type="button" className="funding-prompt-close" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
