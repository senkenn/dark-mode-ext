import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
const [, , label, ext] = process.argv;
const args = ext ? [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] : [];
const ctx = await chromium.launchPersistentContext(new URL('../.compare-flash-profile', import.meta.url).pathname, { headless: false, channel: 'chromium', colorScheme: process.env.SCHEME ?? 'dark', locale: 'ja-JP', viewport: { width: 1000, height: 700 }, args });
if (ext) { ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker')); await new Promise((r) => setTimeout(r, 1500)); }
const page = await ctx.newPage();
for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
const cdp = await ctx.newCDPSession(page);
let frames = [];
cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  const png = PNG.sync.read(Buffer.from(data, 'base64'));
  let white = 0, n = 0, sum = 0;
  for (let i = 0; i < png.data.length; i += 4 * 13) {
    const l = (0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2]) / 255;
    sum += l; if (l > 0.85) white++; n++;
  }
  frames.push({ white: white / n, avg: sum / n });
});
const record = async (action) => {
  frames = [];
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 500, maxHeight: 350 });
  await action();
  await page.waitForTimeout(2500);
  await cdp.send('Page.stopScreencast');
  const flashes = frames.filter((f) => f.white > 0.4).length;
  const last = frames.at(-1);
  const active = await page.evaluate(() => {
    const h = document.documentElement;
    if (h.hasAttribute('data-darkreader-scheme') || document.querySelector('style.darkreader')) return 'darkreader';
    return h.getAttribute('data-dark-mode-ext') ?? '-';
  }).catch(() => '?');
  return { active, frames: frames.length, flashes, maxWhite: Math.max(...frames.map((f) => f.white)), endAvg: last?.avg ?? NaN };
};
const dark = 'data:text/html,<body style="background:%23111;margin:0"></body>';
await page.goto('https://www.google.com/search?q=test');
await page.waitForTimeout(1500);
if (/sorry|consent/.test(page.url())) {
  console.log(`${label}: Google asks to confirm you are not a robot; answer it in the opened window (waiting up to 5 minutes)`);
  await page.waitForURL((u) => !/sorry|consent/.test(u.href), { timeout: 300000 });
  await page.waitForTimeout(1500);
}
const queries = ['東京 天気', 'typescript satisfies', 'カレー レシピ', 'chrome extension manifest v3', '円 ドル 為替'];
const out = { open: [], search: [], back: [] };
for (const q of queries) {
  await page.goto(dark);
  out.open.push(await record(() => page.goto(`https://www.google.com/search?q=${encodeURIComponent(q)}`)));
}
for (const q of queries) {
  out.search.push(await record(async () => {
    const box = page.locator('textarea[name=q], input[name=q]').first();
    await box.fill(q + ' とは');
    await box.press('Enter');
  }));
}
for (let i = 0; i < 4; i++) out.back.push(await record(() => page.goBack()));
for (const [k, rs] of Object.entries(out)) {
  const flashRuns = rs.filter((r) => r.flashes > 0).length;
  console.log(`${(label + ' ' + (process.env.SCHEME ?? 'dark')).padEnd(16)} ${k.padEnd(7)} runs with a white frame: ${flashRuns}/${rs.length}  white frames: ${rs.map((r) => r.flashes).join(',')}  max white share: ${Math.max(...rs.map((r) => r.maxWhite)).toFixed(2)}  final avg brightness: ${rs.map((r) => r.endAvg.toFixed(2)).join(',')}  active: ${[...new Set(rs.map((r) => r.active))].join('/')}`);
}
await ctx.close();
