/// <reference types="chrome" />
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { PNG } from 'pngjs';

const EXTENSION = path.resolve(import.meta.dirname, '../.output/chrome-mv3');
const ATTR = 'data-dark-mode-ext';
const UNDER = 'data-dark-mode-ext-under';

const PAGES: Record<string, string> = {
  '/light': '<p>light page</p>',
  '/dark': '<body style="background:#121212;color:#eee"><p>dark page</p></body>',
  '/dark-oklch': '<body style="background:oklch(0.145 0 0);color:#eee"><p>oklch</p></body>',
  '/color-scheme': '<meta name="color-scheme" content="dark"><p>color-scheme only</p>',
  '/modal': '<body><div style="position:fixed;inset:0;background:rgba(0,0,0,.6)"></div></body>',
  '/dialog':
    '<dialog style="background:#fff;width:400px;height:300px">modal</dialog><script>document.querySelector("dialog").showModal()</script>',
  '/late-theme':
    '<style>body{transition:background-color .4s}body[data-theme=dark]{background:#111;color:#eee}</style><p>late theme</p>',
  '/style-rewrite': '<style id="theme"></style><p>style rewrite</p>',
  '/late-switches':
    '<link id="dark" rel="stylesheet" href="/dark-now.css" media="not all"><p>late switches</p><style id="body-theme"></style>',
  '/translucent-html': '<style>html{background:rgba(0,0,0,.05)}body{margin:0}</style><p>translucent html</p>',
  '/html-image':
    '<style>html{background:linear-gradient(#0f0,#0f0) no-repeat;background-size:100% 100px}body{margin:0}</style><p>html image</p>',
  '/html-transition': '<style>html{transition:background-color .3s}</style><p>html transition</p>',
  '/mirror':
    '<p>mirror</p><script>new MutationObserver(() => document.body.setAttribute("data-mirror", document.documentElement.className)).observe(document.documentElement, { attributes: true })</script>',
  '/meta-sync':
    '<meta name="theme-color" content="#fff"><p>meta sync</p><script>const m = document.querySelector("meta"); new MutationObserver(() => m.setAttribute("content", "#fff")).observe(document.documentElement, { attributes: true })</script>',
  '/style-sync':
    '<style id="vars"></style><p>style sync</p><script>const v = document.getElementById("vars"); window.runs = 0; new MutationObserver(() => (v.textContent = ":root{--n:" + window.runs++ + "}")).observe(document.documentElement, { attributes: true })</script>',
  '/style-sync-same':
    '<style id="vars"></style><p>style sync</p><script>const v = document.getElementById("vars"); window.runs = 0; new MutationObserver(() => { window.runs++; v.textContent = ":root{--n:0}"; }).observe(document.documentElement, { attributes: true })</script>',
  '/html-fade': '<style>html{opacity:0;transition:opacity 2s}html.in{opacity:1}</style><p>fade</p>',
  '/under-transition':
    '<style>html{transition:background-color .3s 1.5s}body.white{background:#fff}</style><body class="white"><p>under transition</p></body>',
  '/body-link':
    '<p>body link</p><link id="dark" rel="stylesheet" href="/dark-now.css" media="not all">',
  '/body-translucent': '<style>body{background:rgba(0,0,255,.3);margin:0;height:100px}</style><p>translucent</p>',
  '/body-image-slow': '<style>body{background-image:url(/slow.png)}</style><p>slow image</p>',
  '/target-theme':
    '<style>body{min-height:100vh;margin:0}body:has(#dark:target){background:#111;color:#eee}</style><a href="#dark" id="dark">dark</a>',
  '/media-background':
    '<style>html{background:#fff}@media (max-width:600px){html{background:transparent}}</style><p>media</p>',
  '/handler-theme':
    '<style>body{min-height:100vh;margin:0}html.dark body{background:#111;color:#eee}</style><input type="checkbox" id="t" onchange="document.documentElement.classList.toggle(\'dark\', this.checked)">',
  '/load-css':
    '<link rel="stylesheet" href="/very-slow-dark.css" media="print" onload="this.media=\'all\'"><p>loadCSS</p>',
  '/canvas-tones':
    '<style>body{margin:0}canvas{display:block}</style><canvas width="200" height="100"></canvas><script>const c = document.querySelector("canvas").getContext("2d"); c.fillStyle = "#404040"; c.fillRect(0, 0, 100, 100); c.fillStyle = "#c0c0c0"; c.fillRect(100, 0, 100, 100);</script>',
  '/strip':
    '<p>strip</p><script>const h = document.documentElement; new MutationObserver(() => { if (h.hasAttribute("data-dark-mode-ext")) h.removeAttribute("data-dark-mode-ext"); }).observe(h, { attributes: true })</script>',
  '/body-hidden': '<style>body{background:#fff;display:none}</style><p>hidden</p>',
  '/body-contained': '<style>body{background:#fff;contain:paint;height:50px}</style><p>contained</p>',
  '/checkbox-theme':
    '<style>body{min-height:100vh;margin:0}body:has(#dm:checked){background:#111;color:#eee}</style><label><input type="checkbox" id="dm">dark</label>',
  '/body-gradient-short': '<style>html{height:100%}body{background:linear-gradient(#fff,#888)}</style><p>x</p>',
  '/transition-all': '<style>*{transition:all .6s}</style><body style="background:#121212;color:#eee"><p>x</p></body>',
  '/backdrop':
    '<style>dialog::backdrop{background:rgba(255,255,255,.9)}</style><dialog style="width:50px;height:50px">m</dialog><script>document.querySelector("dialog").showModal()</script><p>backdrop</p>',
  '/iframe':
    '<iframe srcdoc="<p>transparent frame</p>" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe>',
  '/body-gradient': '<style>body{margin:0;min-height:100vh;background:linear-gradient(#fff,#999) fixed}</style>',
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
    if (url.pathname === '/dark-now.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end('body { background: #121212; color: #eee; }');
      return;
    }
    if (url.pathname === '/slow.png') {
      const png = new PNG({ width: 1, height: 1 });
      png.data.set([200, 200, 200, 255]);
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(PNG.sync.write(png));
      }, 3000);
      return;
    }
    if (url.pathname === '/feed.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end('<rss version="2.0"><channel><title>feed</title></channel></rss>');
      return;
    }
    if (url.pathname === '/very-slow-dark.css') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/css' });
        res.end('body { background: #121212; color: #eee; }');
      }, 4000);
      return;
    }
    if (url.pathname === '/dark.css' || url.pathname === '/slow-dark.css') {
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

async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  const png = PNG.sync.read(await page.screenshot({ clip: { x, y, width: 1, height: 1 } }));
  return [...png.data.subarray(0, 3)];
}

async function centerLuminance(page: Page): Promise<number> {
  const { width, height } = page.viewportSize()!;
  const png = PNG.sync.read(await page.screenshot({ clip: { x: width / 2, y: height / 2, width: 1, height: 1 } }));
  const [r, g, b] = png.data;
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
}

test.beforeEach(async ({ sw: worker }) => setExcluded(worker, []));

test('inverts a light page without adding nodes to it', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
  expect(await page.evaluate(() => [...document.documentElement.children].map((e) => e.tagName))).toEqual([
    'HEAD',
    'BODY',
  ]);
});

test('inverts a modal dialog, which is painted outside the root filter', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/dialog`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('keeps darkening after document.open replaces the document', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await page.evaluate(() => {
    document.open();
    document.write('<!doctype html><p>rewritten</p>');
    document.close();
  });
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test.describe('theme switches after the load watch ends', () => {
  test.slow();

  test('a body attribute with a background transition', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/late-theme`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => document.body.setAttribute('data-theme', 'dark'));
    await expect.poll(() => centerLuminance(page)).toBeLessThan(0.2);
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('link stylesheets toggled by media or disabled, and styles added or edited inside body', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/late-switches`);
    await page.waitForTimeout(3500);
    const html = page.locator('html');
    await expect(html).toHaveAttribute(ATTR, 'invert');

    await page.evaluate(() => ((document.getElementById('dark') as HTMLLinkElement).media = 'all'));
    await expect(html).toHaveAttribute(ATTR, 'off');
    await page.evaluate(() => ((document.getElementById('dark') as HTMLLinkElement).disabled = true));
    await expect(html).toHaveAttribute(ATTR, 'invert');
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'appended';
      style.textContent = 'body { background: #111; color: #eee; }';
      document.body.append(style);
    });
    await expect(html).toHaveAttribute(ATTR, 'off');
    await page.evaluate(() => document.getElementById('appended')!.remove());
    await expect(html).toHaveAttribute(ATTR, 'invert');

    await page.evaluate(() => {
      document.getElementById('body-theme')!.textContent = 'body { background: #111; color: #eee; }';
    });
    await expect(html).toHaveAttribute(ATTR, 'off');
    await page.evaluate(() => (document.getElementById('body-theme')!.textContent = ''));
    await expect(html).toHaveAttribute(ATTR, 'invert');

    await page.evaluate(() => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = '<style>body { background: #111; color: #eee; }</style>';
      document.body.append(wrapper);
    });
    await expect(html).toHaveAttribute(ATTR, 'off');
  });

  test('a theme switched by a checkbox through :has', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/checkbox-theme`);
    await page.waitForTimeout(3500);
    await page.click('#dm');
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a theme switched by the page\'s own change handler', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/handler-theme`);
    await page.waitForTimeout(3500);
    await page.click('#t');
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a stylesheet the page enables from its load handler', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/load-css`, { waitUntil: 'commit' });
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off', { timeout: 8000 });
  });

  test('a :target theme is decided before the frame that shows it', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/target-theme`);
    await page.waitForTimeout(3500);
    const attr = await page.evaluate(
      () =>
        new Promise<string | null>((resolve) => {
          location.hash = '#dark';
          requestAnimationFrame(() => resolve(document.documentElement.getAttribute('data-dark-mode-ext')));
        }),
    );
    expect(attr).toBe('off');
  });

  test('a theme switched by a link to a :target', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/target-theme`);
    await page.waitForTimeout(3500);
    await page.click('#dark');
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a style rewritten through its text node and then back through textContent', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/light`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'theme';
      document.head.append(style);
      style.textContent = 'body{background:#fff}';
    });
    await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 50));
      (document.getElementById('theme')!.firstChild as Text).data = 'body{background:#111;color:#eee}';
    });
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
    await page.evaluate(() => (document.getElementById('theme')!.textContent = 'body{background:#fff}'));
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  });

  test('a style placed directly under html and written later', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/light`);
    const style = await page.evaluateHandle(() => document.documentElement.appendChild(document.createElement('style')));
    await page.waitForTimeout(3500);
    await style.evaluate((s) => (s.textContent = 'body{background:#111;color:#eee}'));
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a link inside body toggled by media', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/body-link`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => ((document.getElementById('dark') as HTMLLinkElement).media = 'all'));
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a stylesheet @imported by a late style element', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/light`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = '@import url(/slow-dark.css);';
      document.head.append(style);
    });
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('a late stylesheet written by document.open', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/light`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      document.open();
      document.write('<!doctype html><link rel="stylesheet" href="/dark.css"><p>rewritten</p>');
      document.close();
    });
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });

  test('the page replacing its adopted stylesheets', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/light`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => (document.adoptedStyleSheets = [new CSSStyleSheet()]));
    expect(await centerLuminance(page)).toBeLessThan(0.2);
  });

  test('rewriting an existing style element', async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}/style-rewrite`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => {
      document.getElementById('theme')!.textContent = 'body { background: #111; color: #eee; }';
    });
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  });
});

for (const pathname of ['/dark', '/dark-oklch', '/color-scheme']) {
  test(`leaves an already dark page alone: ${pathname}`, async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('dark.test')}${pathname}`);
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
    expect(await centerLuminance(page)).toBeLessThan(0.2);
  });
}

test('shows a transparent iframe with its original light look instead of dark on dark', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/iframe`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  expect(await centerLuminance(page)).toBeGreaterThan(0.8);
});

test('darkens white to the shade of common dark themes, not to black', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  const [r] = await pixel(page, 300, 300);
  expect(r).toBeGreaterThanOrEqual(24);
  expect(r).toBeLessThanOrEqual(32);
});

test('keeps the mid tones of images', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/canvas-tones`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  expect(Math.abs((await pixel(page, 50, 50))[0]! - 0x40)).toBeLessThan(4);
  expect(Math.abs((await pixel(page, 150, 50))[0]! - 0xc0)).toBeLessThan(4);
});

test('inverts a background image on body instead of hiding it', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/body-gradient`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
  const { width, height } = page.viewportSize()!;
  const at = async (y: number) => {
    const png = PNG.sync.read(await page.screenshot({ clip: { x: width / 2, y, width: 1, height: 1 } }));
    return png.data[0]! / 255;
  };
  expect(await at(2)).toBeLessThan(0.15);
  expect(await at(height - 2)).toBeGreaterThan(0.3);
});

test('leaves XML documents untouched', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/feed.xml`);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-dark-mode-ext'))).toBe(false);
});

for (const pathname of ['/translucent-html', '/html-image']) {
  test(`keeps the canvas inside the filter when html has a partial background: ${pathname}`, async ({
    ext: context,
  }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}${pathname}`);
    await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
    expect(await centerLuminance(page)).toBeLessThan(0.2);
  });
}

test('keeps the page\'s own html background image', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/html-image`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  await expect(page.locator('html')).toHaveAttribute(UNDER);
  const png = PNG.sync.read(await page.screenshot({ clip: { x: 640, y: 50, width: 1, height: 1 } }));
  expect(png.data[1]!).toBeGreaterThan(png.data[0]! + 50);
});

test('keeps body\'s background propagated over the whole viewport', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/body-gradient-short`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  await expect(page.locator('html')).not.toHaveAttribute(UNDER);
  const { height } = page.viewportSize()!;
  const png = PNG.sync.read(await page.screenshot({ clip: { x: 640, y: height - 2, width: 1, height: 1 } }));
  expect(png.data[0]! / 255).toBeGreaterThan(0.3);
});

test('decides before the frame in which the page switched its theme', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await page.waitForTimeout(3500);
  const attr = await page.evaluate(
    () =>
      new Promise<string | null>((resolve) =>
        requestAnimationFrame(() => {
          document.body.style.cssText = 'background:#111;color:#eee';
          new ResizeObserver(() => resolve(document.documentElement.getAttribute('data-dark-mode-ext'))).observe(
            document.body,
          );
        }),
      ),
  );
  expect(attr).toBe('off');
});

test('does not hang when the page strips our attribute in answer to every restore', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/strip`, { waitUntil: 'commit' });
  await page.waitForTimeout(1000);
  const responded = await Promise.race([
    page.evaluate(() => document.readyState),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  expect(responded).toBe('complete');
});

test('keeps a translucent body tint across the whole canvas', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/body-translucent`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  const inside = await pixel(page, 300, 50);
  const below = await pixel(page, 300, 400);
  expect(below.reduce((a, b) => a + b)).toBeGreaterThan(60);
  for (const [i, c] of inside.entries()) expect(Math.abs(c - below[i]!)).toBeLessThan(4);
});

test('keeps the canvas dark while a body background image is still loading', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/body-image-slow`, { waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  await page.waitForTimeout(500);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('re-checks when a resize switches html\'s background through a media query', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 600 });
  await page.goto(`${origin('light.test')}/media-background`);
  await expect(page.locator('html')).not.toHaveAttribute(UNDER);
  await page.waitForTimeout(3500);
  await page.setViewportSize({ width: 500, height: 600 });
  await expect(page.locator('html')).toHaveAttribute(UNDER);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('restores attributes stripped twice within one frame', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await page.waitForTimeout(3500);
  await page.evaluate(async () => {
    const html = document.documentElement;
    html.removeAttribute('data-dark-mode-ext');
    await Promise.resolve();
    if (!html.hasAttribute('data-dark-mode-ext')) throw new Error('not restored at once');
    html.removeAttribute('data-dark-mode-ext');
  });
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
});

for (const pathname of ['/body-hidden', '/body-contained']) {
  test(`keeps the canvas dark when body's background does not reach it: ${pathname}`, async ({ ext: context }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}${pathname}`);
    await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
    expect(await centerLuminance(page)).toBeLessThan(0.2);
  });
}

test('a transition on html\'s background neither shows white nor keeps re-checking', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/html-transition`);
  await page.waitForTimeout(3500);
  const events = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = 0;
        document.addEventListener('transitionrun', () => count++, true);
        document.head.append(document.createElement('style'));
        setTimeout(() => resolve(count), 1000);
      }),
  );
  expect(events).toBeLessThan(5);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('does not loop with a page observer that mirrors html attributes onto body', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/mirror`);
  await page.waitForTimeout(3500);
  await page.evaluate(() => document.head.append(document.createElement('style')));
  const responded = await Promise.race([
    page.evaluate(() => true),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), 2000)),
  ]);
  expect(responded).toBe(true);
});

for (const pathname of ['/meta-sync', '/style-sync']) {
  test(`does not hang with a page observer that writes styles on html attribute changes: ${pathname}`, async ({
    ext: context,
  }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}${pathname}`, { waitUntil: 'commit' });
    await page.waitForTimeout(1000);
    const responded = await Promise.race([
      page.evaluate(() => document.readyState),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 2000)),
    ]);
    expect(responded).toBe('complete');
  });
}

for (const pathname of ['/style-sync', '/style-sync-same']) {
  test(`settles with a page observer that rewrites a style on html attribute changes: ${pathname}`, async ({
    ext: context,
  }) => {
    const page = await context.newPage();
    await page.goto(`${origin('light.test')}${pathname}`);
    await page.waitForTimeout(3500);
    await page.evaluate(() => document.head.append(document.createElement('style')));
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => (window as unknown as { runs: number }).runs);
    await page.waitForTimeout(1000);
    const after = await page.evaluate(() => (window as unknown as { runs: number }).runs);
    expect(after - before).toBeLessThan(5);
  });
}

test('restores its attributes when the page removes them', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/light`);
  await page.waitForTimeout(3500);
  await page.evaluate(() => {
    for (const { name } of [...document.documentElement.attributes]) document.documentElement.removeAttribute(name);
  });
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'invert');
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('lets a running transition on html finish', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/html-fade`);
  await page.evaluate(() => document.documentElement.classList.add('in'));
  await page.waitForTimeout(500);
  const opacity = Number(await page.evaluate(() => getComputedStyle(document.documentElement).opacity));
  expect(opacity).toBeLessThan(0.9);
});

test('switches the underlay on without the page\'s background transition', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/under-transition`);
  await expect(page.locator('html')).not.toHaveAttribute(UNDER);
  await page.waitForTimeout(3500);
  await page.evaluate(() => document.body.classList.remove('white'));
  await expect(page.locator('html')).toHaveAttribute(UNDER);
  expect(await centerLuminance(page)).toBeLessThan(0.2);
});

test('inverts the backdrop of a modal dialog', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('light.test')}/backdrop`);
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
  const png = PNG.sync.read(await page.screenshot({ clip: { x: 5, y: 5, width: 1, height: 1 } }));
  expect(png.data[0]! / 255).toBeLessThan(0.2);
});

test('a dark page with `transition: all` never fades from the inverted colors', async ({ ext: context }) => {
  const page = await context.newPage();
  await page.goto(`${origin('dark.test')}/transition-all`, { waitUntil: 'commit' });
  const samples: number[] = [];
  const end = Date.now() + 1000;
  while (Date.now() < end) samples.push(await centerLuminance(page));
  await expect(page.locator('html')).toHaveAttribute(ATTR, 'off');
  expect(Math.max(...samples)).toBeLessThan(0.2);
});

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
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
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
  await expect(page.locator('html')).toHaveAttribute(ATTR, /^invert/);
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
