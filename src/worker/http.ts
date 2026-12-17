// Kept out of index.ts: the Worker's main module may only export handlers and classes.

/** Largest request body the API accepts. A full CAD entry is well under this. */
export const MAX_BODY_BYTES = 16 * 1024;

/**
 * Sent on every Worker response. Static assets get theirs from public/_headers.
 * API responses are JSON and are never meant to render or be framed.
 */
export const API_SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
};
