import { useState } from 'react'
import { Footer } from '@checks-wiki/shared/Footer'
import { Navbar } from '../Navbar'
import { CollectionLinks } from '../CollectionLinks'
import { CopyButton } from './CopyButton'
import { TerminalReplay } from './TerminalReplay'
import { FREE_URL, PAID_URL, RECORDINGS, type Recording } from './recordings'

const CLIENTS = [
  { id: 'claude-code', name: 'Claude Code', lang: 'shell', code: `claude mcp add --transport http checks-wiki ${PAID_URL}` },
  {
    id: 'json',
    name: 'JSON config',
    lang: 'json',
    code: JSON.stringify({ mcpServers: { 'checks-wiki': { type: 'http', url: PAID_URL } } }, null, 2),
  },
  { id: 'free', name: 'Free only', lang: 'shell', code: `claude mcp add --transport http checks-wiki-free ${FREE_URL}` },
]

const FAQ = [
  {
    q: 'Do I need a wallet?',
    a: 'Not for the free tools. The signed-in endpoint asks you to connect a wallet once, at checks.wiki/connect, and sign one message. That wallet is the one your credits come from — nothing is ever moved from it.',
  },
  {
    q: 'What do credits cost, and where do I get them?',
    a: 'Credits are bought in Explore with ETH. A trait search or a pattern lookup is 0.5 credits, a full recipe 0.25. Repeating the same paid call on the same day is free.',
  },
  {
    q: 'Which assistants work?',
    a: 'Any client that speaks the Model Context Protocol over HTTP: Claude Code, Claude Desktop, Cursor, and others. Sign-in uses standard MCP OAuth, so the client opens the browser for you.',
  },
  {
    q: 'How fresh is the data?',
    a: 'Prices sync hourly from OpenSea and the TokenStrategy vault; token traits and ownership update as they change on-chain.',
  },
]

function ToolCard({ r }: { r: Recording }) {
  return (
    <article className="tool-card" id={r.tool}>
      <header className="tool-card-head">
        <code className="tool-card-name">{r.tool}</code>
        <span className={`tool-badge tool-badge--${r.tier}`}>{r.tier === 'free' ? 'Free' : r.price}</span>
      </header>
      <h3 className="tool-card-title">{r.title}</h3>
      <p className="tool-card-desc">{r.description}</p>
      {r.inputs.length > 0 && (
        <ul className="tool-card-inputs" aria-label="Inputs">
          {r.inputs.map(i => <li key={i}>{i}</li>)}
        </ul>
      )}
      <TerminalReplay prompt={r.prompt} tool={r.tool} args={r.args} output={r.output} label={r.example ? 'example output' : 'recorded output'} />
    </article>
  )
}

export function McpPage() {
  const [client, setClient] = useState(CLIENTS[0].id)
  const active = CLIENTS.find(c => c.id === client)!
  const free = RECORDINGS.filter(r => r.tier === 'free')
  const paid = RECORDINGS.filter(r => r.tier === 'paid')
  const hero = RECORDINGS[0]

  return (
    <div className="landing mcp">
      <Navbar home={false} />

      <main className="mcp-page">
        <section className="mcp-hero">
          <p className="mcp-kicker">MCP SERVER</p>
          <h1 className="mcp-title">
            Ask your AI about <span className="mcp-title-accent">Checks</span>.
          </h1>
          <p className="mcp-sub">
            The Checks Wiki tools — the calculator, the curated feed, the pattern library and trait search — as an MCP
            server. Plug it into Claude or Cursor and ask in plain English.
          </p>

          <div className="mcp-install">
            <div className="mcp-install-bar">
            <div className="mcp-install-tabs" role="tablist" aria-label="Install for">
              {CLIENTS.map(c => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={client === c.id}
                  className="mcp-install-tab"
                  onClick={() => setClient(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
              <CopyButton text={active.code} />
            </div>
            <div className="mcp-install-code">
              <pre><code>{active.code}</code></pre>
            </div>
            <p className="mcp-install-note">
              {client === 'free'
                ? 'The five free tools, no account.'
                : 'Your client opens checks.wiki/connect once to sign in with your wallet. Free tools work either way. JSON works in Claude Desktop, Cursor and most MCP clients.'}
            </p>
          </div>

          <div className="mcp-hero-replay">
            <TerminalReplay prompt={hero.prompt} tool={hero.tool} args={hero.args} output={hero.output} label="recorded output" />
          </div>
        </section>

        <section className="mcp-tiers" aria-label="Free and signed-in">
          <div className="mcp-tier">
            <p className="mcp-tier-h">Free · no sign-in</p>
            <p>{free.length} tools. Live buy-vs-compose pricing, price history, any token's traits, the community's curated composites, and the pattern finder.</p>
          </div>
          <div className="mcp-tier mcp-tier--paid">
            <p className="mcp-tier-h">Signed in · credits</p>
            <p>
              Everything free, plus trait search across every buyable composite, full recipe breakdowns and the recipes
              behind any pattern. Sign in once with your wallet; credits come from{' '}
              <a href="/explore">Explore</a>.
            </p>
          </div>
        </section>

        <section className="mcp-tools" aria-labelledby="free-tools">
          <h2 id="free-tools" className="mcp-h2">Free tools</h2>
          <div className="tool-grid">{free.map(r => <ToolCard key={r.tool} r={r} />)}</div>
        </section>

        <section className="mcp-tools" aria-labelledby="paid-tools">
          <h2 id="paid-tools" className="mcp-h2">Signed-in tools</h2>
          <p className="mcp-note">Outputs marked "example output" follow the server's exact format with illustrative numbers.</p>
          <div className="tool-grid">{paid.map(r => <ToolCard key={r.tool} r={r} />)}</div>
        </section>

        <section className="mcp-faq" aria-labelledby="faq">
          <h2 id="faq" className="mcp-h2">Questions</h2>
          {FAQ.map(f => (
            <details key={f.q} className="mcp-faq-item">
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </section>

        <section className="mcp-cta">
          <p>Ready? Add the server, then ask: “what's the cheapest way to own a single check?”</p>
          <a className="mcp-cta-btn" href="#top" onClick={e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
            Copy the install command ↑
          </a>
        </section>

        <CollectionLinks />
      </main>

      <Footer />
    </div>
  )
}
