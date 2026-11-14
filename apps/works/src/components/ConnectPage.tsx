// apps/works/src/components/ConnectPage.tsx
//
// checks.wiki/connect (proxied to explore.checks.wiki/connect) — the consent screen for the Checks Wiki MCP
// server's signed-in endpoint. Supabase Auth's OAuth 2.1 server sends the
// person here with ?authorization_id=… when an AI client (Claude etc.) asks
// to connect; this page proves wallet ownership and asks them to approve.
//
//   1. connect a wallet (the site's usual AppKit modal)
//   2. Sign in with Ethereum through Supabase Auth — this makes the wallet a
//      Supabase user whose web3 identity is the wallet address, which is what
//      charge_credits_oauth (migration 088) charges
//   3. approve → Supabase redirects back to the client with an auth code
//
// The approved client can then spend THIS wallet's credits on paid tools at
// the site's prices, and nothing else: it cannot move funds or sign anything.
import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { useSearchParams } from 'react-router'
import { supabase } from '@checks-wiki/shared'

type Step = 'loading' | 'connect' | 'sign' | 'consent' | 'redirecting' | 'error'

interface Details {
  clientName: string
  redirectUri: string
}

// The address a Supabase session's web3 identity is for, lower-cased.
async function sessionWallet(): Promise<string | null> {
  const { data } = await supabase!.auth.getUser()
  const id = data.user?.identities?.find(i => i.provider === 'web3')
  const m = (id?.id ?? '').match(/0x[0-9a-fA-F]{40}/) ??
    JSON.stringify(id?.identity_data ?? {}).match(/0x[0-9a-fA-F]{40}/)
  return m ? m[0].toLowerCase() : null
}

// Where Allow sends the browser. Desktop AI apps (Claude Code, Cursor, Claude
// Desktop) receive the sign-in on a temporary listener on the person's own
// machine, so this is usually localhost — which looks alarming unexplained.
function describeRedirect(uri: string): { host: string; local: boolean } | null {
  try {
    const u = new URL(uri)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
    return { host: u.host, local }
  } catch {
    return null
  }
}

export function ConnectPage() {
  const [params] = useSearchParams()
  const authorizationId = params.get('authorization_id')
  const { address, isConnected, connector } = useAccount()
  const [step, setStep] = useState<Step>('loading')
  const [details, setDetails] = useState<Details | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Decide which step we're on whenever the wallet changes.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!supabase || !authorizationId) {
        setError('This link is missing its authorization request. Start the connection again from your AI app.')
        setStep('error')
        return
      }
      if (!isConnected || !address) { setStep('connect'); return }
      const signedIn = await sessionWallet()
      if (cancelled) return
      if (signedIn !== address.toLowerCase()) {
        // Signed in as another wallet (or not at all): sign in as this one.
        if (signedIn) await supabase.auth.signOut({ scope: 'local' })
        setStep('sign')
        return
      }
      await loadDetails()
    })()
    return () => { cancelled = true }
  }, [isConnected, address, authorizationId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function loadDetails() {
    const { data, error: err } = await supabase!.auth.oauth.getAuthorizationDetails(authorizationId!)
    if (err || !data) {
      setError(`This request has expired or was already used (${err?.message ?? 'not found'}). Start again from your AI app.`)
      setStep('error')
      return
    }
    // Already approved before: Supabase hands back the redirect straight away.
    if ('redirect_url' in data && data.redirect_url) {
      setStep('redirecting')
      window.location.assign(data.redirect_url)
      return
    }
    const d = data as { client?: { name?: string; client_name?: string }; redirect_uri?: string }
    setDetails({
      clientName: d.client?.name ?? d.client?.client_name ?? 'An AI app',
      redirectUri: d.redirect_uri ?? '',
    })
    setStep('consent')
  }

  async function connectWallet() {
    const { openWalletModal } = await import('../appkit')
    await openWalletModal('Connect')
  }

  async function signIn() {
    if (!supabase || !connector) return
    setBusy(true)
    setError('')
    try {
      // wagmi types the provider as unknown; it is the connector's EIP-1193
      // provider, which is exactly what signInWithWeb3's `wallet` takes
      // (supabase-js doesn't export that type for us to name).
      const wallet = await connector.getProvider() as never
      const { error: err } = await supabase.auth.signInWithWeb3({
        chain: 'ethereum',
        wallet,
        statement: 'Connect an AI app to Checks Wiki. It can spend this wallet\'s Checks Wiki credits on paid lookups, at the site\'s prices. It cannot move funds.',
      })
      if (err) throw err
      if ((await sessionWallet()) !== address?.toLowerCase()) throw new Error('signed in as a different wallet')
      await loadDetails()
    } catch (e) {
      setError(`Sign-in didn't complete (${(e as Error).message}).`)
    } finally {
      setBusy(false)
    }
  }

  async function decide(approve: boolean) {
    if (!supabase || !authorizationId) return
    setBusy(true)
    const fn = approve ? supabase.auth.oauth.approveAuthorization : supabase.auth.oauth.denyAuthorization
    const { data, error: err } = await fn.call(supabase.auth.oauth, authorizationId, { skipBrowserRedirect: true })
    if (err || !data?.redirect_url) {
      setBusy(false)
      setError(`Couldn't ${approve ? 'approve' : 'deny'} this request (${err?.message ?? 'no redirect'}).`)
      return
    }
    setStep('redirecting')
    window.location.assign(data.redirect_url)
  }

  const short = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : ''
  const handoff = details ? describeRedirect(details.redirectUri) : null

  return (
    <div className="connect-page">
      <div className="funding-prompt connect-card">
        <h3>Connect an AI app to Checks Wiki</h3>

        {step === 'loading' && <p>Checking your wallet…</p>}

        {step === 'connect' && (<>
          <p>Connect the wallet whose credits the AI app should use.</p>
          <button type="button" className="connect-primary" onClick={connectWallet}>Connect wallet</button>
        </>)}

        {step === 'sign' && (<>
          <p>Sign a message with {short} to prove it's yours. This costs nothing and sends no transaction.</p>
          <button type="button" className="connect-primary" onClick={signIn} disabled={busy}>
            {busy ? 'Waiting for your wallet…' : 'Sign in with wallet'}
          </button>
        </>)}

        {step === 'consent' && details && (<>
          <p><strong>{details.clientName}</strong> wants to use Checks Wiki as {short}.</p>
          <ul className="connect-scope">
            <li>Free: Checkmath, token lookups, curated composites, pattern search.</li>
            <li>Paid, from this wallet's credits at the site's prices: pattern recipes (0.5), trait search (0.5), recipe detail (0.25).</li>
            <li>It can't buy credits, move funds, or sign anything for you.</li>
          </ul>
          {handoff && (
            <p className="connect-handoff">
              {handoff.local
                ? <>After you click Allow, your browser goes to <code>{handoff.host}</code>. That's {details.clientName} running on this computer, picking up the sign-in. The page you see there comes from {details.clientName}, not Checks Wiki.</>
                : <>After you click Allow, you'll go back to <code>{handoff.host}</code>.</>}
            </p>
          )}
          <div className="connect-actions">
            <button type="button" className="connect-primary" onClick={() => decide(true)} disabled={busy}>Allow</button>
            <button type="button" className="connect-secondary" onClick={() => decide(false)} disabled={busy}>Deny</button>
          </div>
        </>)}

        {step === 'redirecting' && <p>Done — returning you to your AI app…</p>}

        {error && <p className="connect-error">{error}</p>}
      </div>
    </div>
  )
}
