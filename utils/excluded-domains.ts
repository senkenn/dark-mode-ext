export const excludedDomains = storage.defineItem<string[]>('sync:excludedDomains', {
  fallback: [],
});

export type SetExcludedDomains = { type: 'setExcludedDomains'; domains: string[] };

export async function setExcludedDomains(domains: string[]): Promise<void> {
  const res: { ok: boolean; error?: string } = await browser.runtime.sendMessage({
    type: 'setExcludedDomains',
    domains,
  } satisfies SetExcludedDomains);
  if (!res.ok) throw new Error(res.error);
}

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/** Accepts a domain or a pasted URL; returns null when it cannot be a match-pattern host. */
export function normalizeDomain(input: string): string | null {
  let host = input.trim().toLowerCase();
  try {
    if (host.includes('/')) host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^\*?\.+/, '').replace(/\.$/, '');
  return DOMAIN.test(host) ? host : null;
}

export function isExcluded(hostname: string, domains: string[]): boolean {
  return domains.some((d) => hostname === d || hostname.endsWith(`.${d}`));
}

export function toMatchPatterns(domains: string[]): string[] {
  return domains.map((d) => `*://*.${d}/*`);
}
