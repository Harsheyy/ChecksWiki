// supabase/functions/_shared/recipes.ts
//
// The one place the handle secret is read, shared by every function that
// hands recipes to a browser: `recipes`, `trait-search` and `pattern-recipes`.
import { importHandleKeys, sealRecipe, type HandleKeys, type RecipeIds } from './recipeHandle.ts'

let keys: Promise<HandleKeys> | null = null

/** Rejects if RECIPE_HANDLE_KEY is unset: a guessable default would unseal every recipe. */
export function handleKeys(): Promise<HandleKeys> {
  if (!keys) {
    const secret = Deno.env.get('RECIPE_HANDLE_KEY')
    keys = secret
      ? importHandleKeys(secret)
      : Promise.reject(new Error('RECIPE_HANDLE_KEY is not set'))
    // A failed import must not be cached for the life of the isolate.
    keys.catch(() => { keys = null })
  }
  return keys
}

export async function sealAll(recipes: RecipeIds[]): Promise<string[]> {
  const k = await handleKeys()
  return Promise.all(recipes.map(ids => sealRecipe(k, ids)))
}
