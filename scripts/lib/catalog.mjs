/** Configured model ids the provider's catalog no longer lists. Accepts nested lists (a vision list is an array). */
export function missingFromCatalog(configured, listed) {
  const ids = new Set(listed);
  return [...new Set(configured.flat(Infinity).filter(Boolean))].filter((id) => !ids.has(id));
}
