/**
 * One replay per tool for the /mcp docs page.
 *
 * Free tools: real calls against the live server on 2026-11-14, trimmed to
 * fit a terminal (arrays shortened, marked "…"). Paid tools: written to the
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
    output: `{
  "buy":     { "price": 6.88, "tokenId": 749 },
  "compose": { "price": 9.0765, "items": [
    { "tokenId": 4096,  "checksCount": 5,  "ethPrice": 2.49 },
    { "tokenId": 4321,  "checksCount": 5,  "ethPrice": 2.49 },
    { "tokenId": 10523, "checksCount": 10, "ethPrice": 0.95 },
    … 14 more
  ]},
  "composeWithEditions": 9.0276
}`,
  },
  {
    tool: 'checkmath_history',
    title: 'Price history',
    tier: 'free',
    description: 'Daily lows for buying vs composing a single, plus sales and composites per day.',
    inputs: ['days — 1 to 365, default 30'],
    prompt: 'How has the compose premium moved this week?',
    args: { days: 7 },
    output: `{ "days": [
  { "day": "2026-11-07", "buy_low": 6.99, "compose_low": 8.251, "compose_premium_low": 1.18 },
  { "day": "2026-11-10", "buy_low": 6.99, "compose_low": 9.029, "compose_premium_low": 1.29 },
  { "day": "2026-11-13", "buy_low": 6.88, "compose_low": 9.018, "compose_premium_low": 1.29 },
  … 5 more
]}`,
  },
  {
    tool: 'get_check',
    title: 'Look up a token',
    tier: 'free',
    description: 'Traits, price and holder class for one Checks VV token.',
    inputs: ['tokenId — 0 to 20000'],
    prompt: "What's check #749?",
    args: { tokenId: 749 },
    output: `{
  "tokenId": 749, "checks": 1,
  "speed": "2x", "shift": "IR",
  "listed": true, "ethPrice": 6.88,
  "burned": false, "tokenWorks": false
}`,
  },
  {
    tool: 'list_curated',
    title: 'Community picks',
    tier: 'free',
    description: 'Composites the community has hearted, each a four-token recipe. Filter by checks count, colour band or gradient.',
    inputs: ['checks', 'colorBand — "Eighty" … "One"', 'gradient — "None", "Linear", …', 'limit, offset'],
    prompt: 'Show me the most-liked curated composites.',
    args: { limit: 3 },
    output: `{ "items": [
  { "recipe": [2738, 150, 4236, 15106], "checks": 20, "colorBand": "One",  "gradient": "None",      "likes": 3 },
  { "recipe": [5533, 3351, 4729, 2877], "checks": 20, "colorBand": "Five", "gradient": "Reflected", "likes": 2 },
  { "recipe": [9008, 13220, 2877, 4729], "checks": 20, "colorBand": "Ten", "gradient": "None",      "likes": 2 }
]}`,
  },
  {
    tool: 'find_pattern',
    title: 'Find a pattern by shape & colour',
    tier: 'free',
    description: 'Searches 20-check composite layouts by the cells of a shape and the colour families of shape and background. Describe it in words — the assistant turns "a cross" into cells.',
    inputs: ['cells — 0–19, row by row', 'majorityColors, minorityColors', 'minSize, maxSize, limit'],
    prompt: 'Find me a composite with a cross in the middle.',
    args: { cells: [1, 5, 9, 13, 17, 8, 10], limit: 2 },
    output: `{ "layouts": [
  { "cellsKey": "1,3,5,8,9,10,13,17", "overlap": 7, "recipes": 4,
    "colourFamilies": ["teal on orange", "blue on orange", "blue on blue"] },
  { "cellsKey": "1,5,8,9,10,13,14,17", "overlap": 7, "recipes": 4,
    "colourFamilies": ["blue on red", "yellow on purple"] }
]}`,
  },
  {
    tool: 'search_composites',
    title: 'Search composites by trait',
    tier: 'paid',
    price: '0.5 credits',
    description: 'Every Token Works and fully listed OpenSea composite whose traits match, as a random sample with the total and the cost of each. Repeating a search the same day is free.',
    inputs: ['checks, colorBand, gradient, speed, shift', 'priceMin, priceMax (ETH)', 'limit'],
    prompt: 'Find buyable 20-check composites with a Reflected gradient under 1 ETH.',
    args: { checks: [20], gradient: ['Reflected'], priceMax: 1 },
    example: true,
    output: `142 composites match · showing a random 3.
Charged 0.5 credits · 41.5 left.

  1. #3120 + #8576, #7267 + #3749 → 20 checks, Forty, Reflected gradient, 1x, UV · 0.71 ETH via Token Works
  2. #5533 + #3351, #4729 + #2877 → 20 checks, Five, Reflected gradient, 2x, UV · 0.88 ETH via OpenSea
  3. #1180 + #9921, #6040 + #2210 → 20 checks, Ten, Reflected gradient, 2x, IR · 0.94 ETH via OpenSea`,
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
    prompt: 'Get me recipes for that cross layout.',
    args: { cellsKey: '1,3,5,8,9,10,13,17' },
    example: true,
    output: `Layout 1,3,5,8,9,10,13,17 · 8-check shape · 4 colour pairs · 4 recipes
Charged 0.5 credits for this layout · 40.75 left. Its other pages are free until midnight UTC.

  1. #2214 + #9087, #611 + #13002 · teal on orange · 3 of 4 listed, 0.62 ETH
  2. #7730 + #145, #5021 + #8890 · blue on orange · 4 of 4 listed, 0.79 ETH
  …

Page 1 of 1.`,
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
    output: `{
  "wallet": "0x…",
  "balance": 42,
  "prices": { "search_query": 0.5, "recipe_view": 0.25, "pattern_query": 0.5 }
}`,
  },
]

export const FREE_URL = 'https://wfumeshdazbstfseytcf.supabase.co/functions/v1/mcp'
export const PAID_URL = `${FREE_URL}/wallet`
