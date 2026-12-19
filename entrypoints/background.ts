const SCRIPT_ID = 'darken';

async function register(domains: string[]) {
  const script = {
    id: SCRIPT_ID,
    js: ['content-scripts/content.js'],
    css: ['content-scripts/content.css'],
    matches: ['<all_urls>'],
    excludeMatches: toMatchPatterns(domains),
    runAt: 'document_start' as const,
  };
  const registered = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (registered.length > 0) await browser.scripting.updateContentScripts([script]);
  else await browser.scripting.registerContentScripts([script]);
}

export default defineBackground(() => {
  // Serialized so concurrent syncs cannot both see "not registered" and register twice.
  let queue = Promise.resolve();
  const sync = (domains: string[]) => {
    const step = queue.then(() => register(domains));
    queue = step.catch((e) => console.error('register failed', e));
    return step;
  };

  browser.runtime.onInstalled.addListener(async () => sync(await excludedDomains.getValue()));
  // Changes synced from other devices arrive only through storage.
  excludedDomains.watch((domains) => sync(domains).catch(() => {}));
  browser.runtime.onMessage.addListener((message: SetExcludedDomains, _sender, sendResponse) => {
    if (message?.type !== 'setExcludedDomains') return;
    const invalid = message.domains.filter((d) => normalizeDomain(d) !== d);
    if (invalid.length > 0) {
      sendResponse({ ok: false, error: `Invalid domains: ${invalid.join(', ')}` });
      return;
    }
    excludedDomains
      .setValue(message.domains)
      .then(() => sync(message.domains))
      .then(
        () => sendResponse({ ok: true }),
        (e: unknown) => sendResponse({ ok: false, error: String(e) }),
      );
    return true;
  });
});
