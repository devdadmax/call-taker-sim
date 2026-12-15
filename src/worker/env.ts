/** Bindings from wrangler.jsonc plus secrets, which `wrangler types` cannot see in CI. */
export type AppEnv = Env & {
  ANTHROPIC_API_KEY?: string;
  VISITOR_HASH_SALT?: string;
};
