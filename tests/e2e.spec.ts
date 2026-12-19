/// <reference types="chrome" />
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { PNG } from 'pngjs';

const EXTENSION = path.resolve(import.meta.dirname, '../.output/chrome-mv3');
const ATTR = 'data-dark-mode-ext';

const PAGES: Record<string, string> = {
  '/light': '<p>light page</p>',
  '/dark': '<body style="background:#121212;color:#eee"><p>dark page</p></body>',
  '/dark-oklch': '<body style="background:oklch(0.145 0 0);color:#eee"><p>oklch</p></body>',
  '/color-scheme': '<meta name="color-scheme" content="dark"><p>color-scheme only</p>',
  '/modal': '<body><div style="position:fixed;inset:0;background:rgba(0,0,0,.6)"></div></body>',
  // The dark stylesheet arrives late and does not block rendering.
  '/late-dark':
    '<link rel="stylesheet" href="/dark.css" media="print" onload="this.media=\'all\'"><p>late dark</p>',
};

let server: Server;
let origin: (host: string) => string;

const test = base.extend<{}, { ext: BrowserContext; sw: Worker }>({
  ext: [
    async ({}, use) => {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        colorScheme: 'dark',
        args: [
          `--disable-extensions-except=${EXTENSION}`,
          `--load-extension=${EXTENSION}`,
          '--host-resolver-rules=MAP *.test 127.0.0.1',
        ],
      });
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  sw: [
    async ({ ext: context }, use) => {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      await use(worker);
    },
    { scope: 'worker' },
  ],
});

test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/dark.css') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/css' });
        res.end('body { background: #121212; color: #eee; }');
      }, 800);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html>${PAGES[url.pathname] ?? ''}`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  origin = (host) => `http://${host}:${port}`;
});

test.afterAll(() => server.close());

async function setExcluded(worker: Worker, domains: string[]) {
  await worker.evaluate((d) => chrome.storage.sync.set({ excludedDomains: d }), domains);
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const [script] = await chrome.scripting.getRegisteredContentScripts();
        // Chrome omits excludeMatches when it is empty.
        return script ? (script.excludeMatches ?? []) : null;
      }),
    )
    .toEqual(domains.map((d) => `*://*.${d}/*`));
}

async function centerLuminance(page: Page): Promise<number> {
  const { width, height } = page.viewportSize()!;
  const png = PNG.sync.read(await page.screenshot({ clip: { x: width / 2, y: height / 2, width: 1, height: 1 } }));
  const [r, g, b] = png.data;
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
}

test.beforeEach(async ({ sw: worker }) => setExcluded(worker, []));

test('inverts a light page', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

for (const pathname of ['/dark', '/dark-oklch', '/color-scheme']) {
  test(`leaves an already dark page alone: ${pathname}`, async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('dark.test')}${pathname}`);
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
    expect(await centerLuminance(page)).toBeLessThan(0.2);
  });
}

test('ignores a semi-transparent overlay when judging the page', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/modal`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
});

test('never paints a light frame while a dark stylesheet loads late', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('dark.test')}/late-dark`, { waitUntil: 'commit' });
  const samples: number[] = [];
  const end = Date.now() + 1500;
  while (Date.now() < end) samples.push(await centerLuminance(page));
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  expect(samples.length).toBeGreaterThan(5);
  expect(Math.max(...samples)).toBeLessThan(0.2);
});

test('excludes a domain together with its subdomains only', async ({ ext: context, sw: worker }) => {
  await setExcluded(worker, ['excluded.test']);
  const page = await context.newPage();
  for (const host of ['excluded.test', 'sub.excluded.test']) {
    await page.goto(`${origin(host)}/light`);
    await expect(page.locator('html')).not.toHaveAttribute(ATTR);
  }
  await page.goto(`${origin('notexcluded.test')}/light`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
});

test('excludes IP addresses and single-label hosts', async ({ ext: context, sw: worker }) => {
  await setExcluded(worker, ['127.0.0.1', 'localhost']);
  const page = await context.newPage();
  for (const host of ['127.0.0.1', 'localhost']) {
    await page.goto(`${origin(host)}/light`);
    await expect(page.locator('html')).not.toHaveAttribute(ATTR);
  }
});

test('does not invert when printing', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  await page.emulateMedia({ media: 'print' });
  expect(await centerLuminance(page)).toBeGreaterThan(0.8);
});

test('setExcludedDomains answers only after the registration is updated', async ({ ext: context, sw: worker }) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
  const send = (domains: string[]) =>
    popup.evaluate((d) => chrome.runtime.sendMessage({ type: 'setExcludedDomains', domains: d }), domains);
  const excludeMatches = () =>
    worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts())[0]?.excludeMatches);

  expect(await send(['a.test'])).toEqual({ ok: true });
  expect(await excludeMatches()).toEqual(['*://*.a.test/*']);

  expect(await send(['[::1]'])).toEqual({ ok: false, error: 'Invalid domains: [::1]' });
  expect(await excludeMatches()).toEqual(['*://*.a.test/*']);
  expect(await worker.evaluate(() => chrome.storage.sync.get('excludedDomains'))).toEqual({
    excludedDomains: ['a.test'],
  });
});

test('popup adds a domain from a pasted URL and rejects invalid input', async ({ ext: context, sw: worker }) => {
  const id = new URL(worker.url()).host;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);

  await popup.locator('#domain').fill('https://Foo.Example.test/some/path');
  await popup.getByRole('button', { name: 'Exclude', exact: true }).click();
  await expect(popup.locator('#list')).toContainText('foo.example.test');
  expect(await worker.evaluate(() => chrome.storage.sync.get('excludedDomains'))).toEqual({
    excludedDomains: ['foo.example.test'],
  });

  await popup.locator('#domain').fill('not a domain');
  await popup.getByRole('button', { name: 'Exclude', exact: true }).click();
  await expect(popup.getByRole('alert')).toHaveText('Enter a domain such as example.com.');

  await popup.getByRole('button', { name: 'Remove' }).click();
  await expect(popup.locator('#list li')).toHaveCount(0);
});
