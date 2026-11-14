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
  const [state, setState] = useState<{ balance: number | null; loading: boolean }>({ balance: null, loading: Boolean(address) })

  useEffect(() => {
    if (!address) return
    const controller = new AbortController()
    setState({ balance: null, loading: true })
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
        setState({ balance: whole + frac, loading: false })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ balance: null, loading: false })
      })
    return () => controller.abort()
  }, [address])

  return state
}

/** 0.000353 → "0.000353", 0.0469 → "0.0469", 0 → "0": four significant digits. */
export function formatBlkchk(v: number): string {
  if (v === 0) return '0'
  return v.toPrecision(4).replace(/\.?0+$/, '')
}
