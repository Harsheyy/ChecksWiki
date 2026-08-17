// apps/works/src/components/Confetti.tsx
//
// A one-shot confetti burst for the mint success state. Deliberately
// dependency-free: a canvas plus one requestAnimationFrame loop is a fraction
// of the size of canvas-confetti, and the particles are drawn in the real
// Checks palette (EIGHTY_COLORS, the same 80 colors the on-chain art uses) so
// the celebration matches the thing being minted.
//
// Mounts, runs for DURATION_MS, then stops on its own — the parent doesn't
// need to unmount it to end the animation. Honors prefers-reduced-motion by
// rendering nothing at all, consistent with the rest of index.css.
import { useEffect, useRef } from 'react'
import { EIGHTY_COLORS } from '../checksArtJS'

const DURATION_MS = 2500
const PARTICLE_COUNT = 90
const GRAVITY = 0.12
const DRAG = 0.992

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  color: string
  rotation: number
  spin: number
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function Confetti() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (prefersReducedMotion()) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    canvas.width = width * dpr
    canvas.height = height * dpr
    ctx.scale(dpr, dpr)

    // Two side jets angled inward, the way a party popper throws — a single
    // top-down drizzle reads as loading, not celebration.
    const particles: Particle[] = Array.from({ length: PARTICLE_COUNT }, (_, i) => {
      const fromLeft = i % 2 === 0
      const spread = (Math.random() - 0.5) * 2.4
      return {
        x: fromLeft ? 0 : width,
        y: height * (0.55 + Math.random() * 0.2),
        vx: (fromLeft ? 1 : -1) * (3.5 + Math.random() * 4.5),
        vy: -(4 + Math.random() * 5) + spread,
        size: 4 + Math.random() * 5,
        color: `#${EIGHTY_COLORS[Math.floor(Math.random() * EIGHTY_COLORS.length)]}`,
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.3,
      }
    })

    let frame = 0
    const start = performance.now()

    function tick(now: number) {
      const elapsed = now - start
      if (elapsed > DURATION_MS || !ctx) return
      // Fade the whole burst out over the final third so it doesn't just vanish.
      const fadeFrom = DURATION_MS * 0.66
      ctx.globalAlpha = elapsed < fadeFrom ? 1 : 1 - (elapsed - fadeFrom) / (DURATION_MS - fadeFrom)
      ctx.clearRect(0, 0, width, height)

      for (const p of particles) {
        p.vy += GRAVITY
        p.vx *= DRAG
        p.vy *= DRAG
        p.x += p.vx
        p.y += p.vy
        p.rotation += p.spin

        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rotation)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6)
        ctx.restore()
      }

      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      ctx.clearRect(0, 0, width, height)
    }
  }, [])

  if (prefersReducedMotion()) return null
  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />
}
