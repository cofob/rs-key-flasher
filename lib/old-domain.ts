export const OLD_DOMAIN_PARAMETER = "from_old_domain";

/** Returns the URL without the redirect marker, or null when the visitor did not come from the old domain. */
export function withoutOldDomainMarker(href: string): string | null {
  const url = new URL(href);
  if (url.searchParams.get(OLD_DOMAIN_PARAMETER) !== "true") return null;
  url.searchParams.delete(OLD_DOMAIN_PARAMETER);
  return `${url.pathname}${url.search}${url.hash}`;
}
