/**
 * One replay per tool for the /mcp docs page.
 *
 * Free tools: the text the live server returned on 2026-11-14 (list_curated and
 * find_pattern on 2026-11-15) (tools return
 * plain text, not JSON), trimmed to fit a terminal where marked "…". Paid tools: written to the
 * server's exact output format (supabase/functions/mcp/paid.ts) rather than
 * recorded, because recording them spends credits — they are labelled as
 * examples on the page. Wallet addresses are elided.
 */
export type Tier = 'free' | 'paid'

export interface Recording {
  tool: string
  title: string
  tier: Tier
  price?: string
  description: string
  inputs: string[]
  prompt: string
  args: Record<string, unknown>
  output: string
  example?: boolean
}

export const RECORDINGS: Recording[] = [
  {
    tool: 'checkmath_current',
    title: 'Buy or compose?',
    tier: 'free',
    description: 'Whether a single check is cheaper to buy outright or to compose from the cheapest listed pieces, with the exact tokens. Updates hourly.',
    inputs: [],
    prompt: 'Is it cheaper to buy a single check or build one right now?',
    args: {},
    output: `Buying one outright is cheaper right now — 2.157 ETH less, a 1.31× gap.

Buy: cheapest single Black Check 6.880 ETH (#749)
Compose: cheapest set of listed Checks that merges into one, 9.037 ETH across 17 tokens:
  80-checks × 11 — 1.425 ETH: #1262, #997, #4286, #11625, #13708, …
  80-checks (Token Works) × 1 — 0.141 ETH: #1614
  20-checks × 1 — 0.500 ETH: #6080
  10-checks × 2 — 1.990 ETH: #10523, #1388
  5-checks × 2 — 4.980 ETH: #4096, #4321
As of 2026-11-14 08:30 UTC (updates hourly).`,
  },
  {
    tool: 'checkmath_history',
    title: 'Price history',
    tier: 'free',
    description: 'Daily lows for buying vs composing a single, plus sales and composites per day.',
    inputs: ['days — 1 to 365, default 30'],
    prompt: 'How has the compose premium moved this week?',
    args: { days: 5 },
    output: `Daily lows since 2026-11-09 (ETH).
day         buy     compose  compose÷buy  sales
2026-11-09    6.99     8.63         1.23      0
2026-11-10    6.99     9.03         1.29      0
2026-11-11    6.99     8.97         1.28      0
2026-11-12    6.99     8.97         1.28      0
2026-11-13    6.88     9.02         1.29      0
2026-11-14    6.88     8.99         1.31      0`,
  },
  {
    tool: 'find_pattern',
    title: 'Find a pattern by shape & colour',
    tier: 'free',
    description: 'Searches 20-check composite layouts by the cells of a shape and the colour families of shape and background. Describe it in words — the assistant turns "a checkmark" into cells.',
    inputs: ['cells — 0–19, row by row', 'majorityColors, minorityColors', 'minSize, maxSize, limit'],
    prompt: 'Find me a composite with a checkmark in the middle.',
    args: { cells: [7, 8, 10, 13], limit: 2 },
    output: `2 layouts. ■ = the shape (minority colour), · = the background (majority colour).

1. Layout 7,8,10,13 (exact match)
\`\`\`
· · · ·
· · · ■
■ · ■ ·
· ■ · ·
· · · ·
\`\`\`
4-check shape · 86 known recipes · 59 colour pairs: blue on red, yellow on orange, teal on orange, blue on orange, …

2. Layout 7,8,10,13,16 (4/4 of your cells)
\`\`\`
· · · ·
· · · ■
■ · ■ ·
· ■ · ·
■ · · ·
\`\`\`
5-check shape · 127 known recipes · 52 colour pairs: red on red, yellow on red, green on red, teal on red, …`,
  },
  {
    tool: 'list_curated',
    title: 'Community picks',
    tier: 'free',
    description: 'Composites the community has hearted: the colour of every check, its traits, its likes and who found it. Free to browse; the four-token recipe behind one is opened on the site for credits.',
    inputs: ['checks', 'colorBand — "Eighty" … "One"', 'gradient — "None", "Linear", …', 'limit, offset'],
    prompt: 'Show me the most-liked curated composites.',
    args: { limit: 3 },
    output: `3 curated composites. Each grid is the composite's checks in order, one colour per check.

1. 20 checks, One, None gradient · ♥ 3 · curated by 0x6ab9…d3e4
\`\`\`
F2A43A F2399D F2399D F2A43A
F2399D F2399D F2399D F2399D
F2399D F2399D F2A43A F2A43A
F2399D F2399D F2399D F2399D
F2A43A F2399D F2399D F2A43A
\`\`\`
Colours: pink ×14, orange ×6

2. 20 checks, Five, Reflected gradient · ♥ 2 · curated by 0x1002…3063
\`\`\`
371471 3B088C 6C31D7 9741DA
371471 3B088C 6C31D7 9741DA
371471 3B088C 6C31D7 9741DA
371471 3B088C 6C31D7 9741DA
371471 3B088C 6C31D7 9741DA
\`\`\`
Colours: purple ×20

3. 20 checks, Ten, None gradient · ♥ 2 · curated by 0x1002…3063
\`\`\`
6AD1DE 6AD1DE 371471 6AD1DE
6AD1DE 6AD1DE 371471 6AD1DE
6AD1DE 371471 371471 6AD1DE
371471 371471 6C31D7 6AD1DE
6C31D7 6C31D7 6C31D7 6AD1DE
\`\`\`
Colours: teal ×10, purple ×10

See them, and open a recipe for credits, at https://checks.wiki/explore/curated`,
  },
  {
    tool: 'get_check',
    title: 'Look up a token',
    tier: 'free',
    description: 'Traits, price and holder class for one Checks VV token.',
    inputs: ['tokenId — 0 to 20000'],
    prompt: "What's check #749?",
    args: { tokenId: 749 },
    output: `Checks VV #749 — 1 check · speed 2x, shift IR
Listed on OpenSea for 6.880 ETH.`,
  },
  {
    tool: 'search_composites',
    title: 'Search composites by trait',
    tier: 'paid',
    price: '0.5 credits',
    description: 'Every Token Works and fully listed OpenSea composite whose traits match, as a random sample with the total and the cost of each. Each search includes 3 free re-rolls that day for a new sample.',
    inputs: ['checks, colorBand, gradient, speed, shift', 'priceMin, priceMax (ETH)', 'limit'],
    prompt: 'Find buyable 20-check composites with a Reflected gradient under 1 ETH.',
    args: { checks: [20], gradient: ['Reflected'], priceMax: 1 },
    example: true,
    output: `142 composites match · showing a random 3.
Charged 0.5 credits · 41.5 left. 3 free re-rolls of this search left today, each a new sample.

  1. #3120 + #8576, #7267 + #3749 → 20 checks, Forty, Reflected gradient, 1x, UV · 0.710 ETH via Token Works
  2. #5533 + #3351, #4729 + #2877 → 20 checks, Five, Reflected gradient, 2x, UV · 0.880 ETH via OpenSea
  3. #1180 + #9921, #6040 + #2210 → 20 checks, Ten, Reflected gradient, 2x, IR · 0.940 ETH via OpenSea`,
  },
  {
    tool: 'get_composite',
    title: 'One recipe in full',
    tier: 'paid',
    price: '0.25 credits',
    description: 'Each token of a recipe with its traits and price, the resulting composite, and what the four cost today.',
    inputs: ['keeper1, burner1, keeper2, burner2'],
    prompt: 'Break down recipe 5533, 3351, 4729, 2877.',
    args: { keeper1: 5533, burner1: 3351, keeper2: 4729, burner2: 2877 },
    example: true,
    output: `Recipe #5533 + #3351, #4729 + #2877
Result: 20 checks, colour band Five, gradient Reflected, speed 2x, shift UV.

  keeper 1 #5533 — 40 checks, Sixty, None gradient · OpenSea 0.24 ETH
  burner 1 #3351 — 40 checks, Forty, Linear gradient · OpenSea 0.21 ETH
  keeper 2 #4729 — 40 checks, Five, Reflected gradient · OpenSea 0.22 ETH
  burner 2 #2877 — 40 checks, Ten, None gradient · OpenSea 0.21 ETH

To make it today: all 4 listed, 0.88 ETH.
Charged 0.25 credits · 41.25 left.`,
  },
  {
    tool: 'get_pattern_recipes',
    title: 'Recipes for a pattern',
    tier: 'paid',
    price: '0.5 credits',
    description: 'The four-token recipes known to produce a layout from find_pattern, best colour pair first, 10 per page. Further pages of the same layout that day are free.',
    inputs: ['cellsKey — from find_pattern', 'page'],
    prompt: 'Get me recipes for that checkmark.',
    args: { cellsKey: '7,8,10,13' },
    example: true,
    output: `Layout 7,8,10,13 · 4-check shape · 59 colour pairs · 86 recipes
Charged 0.5 credits for this layout · 40.75 left. Its other pages are free until midnight UTC.

  1. #2214 + #9087, #611 + #13002 · blue on red · 3 of 4 listed, 0.62 ETH
  2. #7730 + #145, #5021 + #8890 · yellow on orange · 4 of 4 listed, 0.79 ETH
  …

Page 1 of 9.`,
  },
  {
    tool: 'my_credits',
    title: 'Credit balance',
    tier: 'paid',
    price: 'free',
    description: "The signed-in wallet's credit balance, the prices, and where to top up.",
    inputs: [],
    prompt: 'How many credits do I have left?',
    args: {},
    example: true,
    output: `Wallet 0x…c4d9 has 42 credits.
Prices: pattern recipes 0.5, trait search 0.5, recipe detail 0.25. Everything else is free.
Buy more at https://checks.wiki/explore.`,
  },
]

// Proxied by checks.wiki to the mcp edge function (apps/landing/vercel.json).
export const PAID_URL = 'https://checks.wiki/api/mcp'
export const FREE_URL = `${PAID_URL}/free`
