const SCRIPT_ID = 'darken';

async function register(domains: string[]) {
  const registered = await browser.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (registered.length > 0) await browser.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  await browser.scripting.registerContentScripts([
    {
      id: SCRIPT_ID,
      js: ['content-scripts/content.js'],
      matches: ['<all_urls>'],
      excludeMatches: toMatchPatterns(domains),
      runAt: 'document_start',
    },
  ]);
}

export default defineBackground(() => {
  // Serialized so an install-time sync and a storage change cannot interleave unregister/register.
  let queue = Promise.resolve();
  const sync = (domains: string[]) => {
    queue = queue.then(() => register(domains)).catch((e) => console.error('register failed', e));
  };

  browser.runtime.onInstalled.addListener(async () => sync(await excludedDomains.getValue()));
  excludedDomains.watch((domains) => sync(domains));
});
