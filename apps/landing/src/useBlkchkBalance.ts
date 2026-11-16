import { useEffect, useState } from 'react'

/** The Black Check contract, which is also the $BLKCHK ERC-20 (18 decimals, max supply 1.0). */
const BLACK_CHECK = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'
const ALCHEMY_KEY = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined
const RPC = ALCHEMY_KEY ? `https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}` : 'https://ethereum-rpc.publicnode.com'

/**
 * A wallet's $BLKCHK balance, as a whole-token number. One raw eth_call to
 * balanceOf — the home page stays off viem/wagmi for a single read.
 * null while loading or if the read fails.
 */
export function useBlkchkBalance(address: string | null): { balance: number | null; loading: boolean } {
  // The last read, and the address it was for. A different address is loading
  // by comparison, so nothing has to be reset when the wallet changes.
  const [read, setRead] = useState<{ address: string; balance: number | null } | null>(null)

  useEffect(() => {
    if (!address) return
    const controller = new AbortController()
    const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`
    fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: BLACK_CHECK, data }, 'latest'] }),
      signal: controller.signal,
    })
      .then(r => r.json())
      .then((j: { result?: string }) => {
        if (!j.result) throw new Error('no result')
        const raw = BigInt(j.result)
        // Split to keep precision: whole part and 18-decimal fraction.
        const whole = Number(raw / 10n ** 18n)
        const frac = Number(raw % 10n ** 18n) / 1e18
        setRead({ address, balance: whole + frac })
      })
      .catch(() => {
        if (!controller.signal.aborted) setRead({ address, balance: null })
      })
    return () => controller.abort()
  }, [address])

  if (!address) return { balance: null, loading: false }
  if (read?.address !== address) return { balance: null, loading: true }
  return { balance: read.balance, loading: false }
}

/** 0.000353 → "0.000353", 0.0469 → "0.0469", 0 → "0": four significant digits. */
export function formatBlkchk(v: number): string {
  if (v === 0) return '0'
  return v.toPrecision(4).replace(/\.?0+$/, '')
}
