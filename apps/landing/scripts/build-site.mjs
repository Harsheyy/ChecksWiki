// Builds the whole of checks.wiki into apps/landing/dist, so one Vercel
// project (checks-landing) serves every app from its own path:
//
//   /          apps/landing       (home, /mcp)
//   /explore   apps/works         (vite base /explore/)
//   /calc      apps/checkmath     (vite base /calc/)
//
// archive/accelerator is left out on purpose: it was taken off the site in
// December 2026 after the contract exploit. Do not add it back here.
//
// Each app already builds with its path as `base`, so its dist drops into
// the matching folder unchanged. SPA fallbacks live in apps/landing/vercel.json.
import { execSync } from 'node:child_process'
import { cpSync, existsSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const out = join(root, 'apps/landing/dist')

const APPS = [
  { workspace: 'apps/works', path: 'explore' },
  { workspace: 'apps/checkmath', path: 'calc' },
]

function run(cmd) {
  console.log(`\n$ ${cmd}`)
  execSync(cmd, { cwd: root, stdio: 'inherit' })
}

run('npm run build -w apps/landing')

for (const app of APPS) {
  run(`npm run build -w ${app.workspace}`)
  const dest = join(out, app.path)
  if (existsSync(dest)) rmSync(dest, { recursive: true })
  cpSync(join(root, app.workspace, 'dist'), dest, { recursive: true })
  console.log(`copied ${app.workspace}/dist → dist/${app.path}`)
}
