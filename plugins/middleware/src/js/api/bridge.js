/** Resolve the current bridge without depending on UI or backend-call adapters. */
export function host() {
  return globalThis.enest || globalThis.window?.enest || null
}
