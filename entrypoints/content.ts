const ATTR = 'data-dark-mode-ext';
const INVERT = 'invert(1) hue-rotate(180deg)';
// The root filter does not reach the canvas, so the canvas color is repainted as a bottom layer inside it.
const MEDIA = 'img, video, canvas, iframe, embed, object, image';
const css = (canvas: string) => `@media screen {
html[${ATTR}="invert"] { filter: ${INVERT} !important; }
html[${ATTR}="invert"] :is(${MEDIA}) { filter: ${INVERT} !important; }
html[${ATTR}="invert"] :is(:modal, :popover-open, :fullscreen) { filter: ${INVERT} !important; }
html[${ATTR}="invert"] :is(${MEDIA}):fullscreen { filter: none !important; }
html[${ATTR}="invert"]::before {
  content: "" !important; position: fixed !important; inset: 0 !important;
  z-index: -2147483648 !important; pointer-events: none !important; background: ${canvas} !important;
}
}`;
const LOAD_WATCH_MS = 3000;

// Computed colors keep their color space (e.g. oklch), so let a canvas convert them to sRGB.
const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;

function luminance(color: string): { lum: number; opaque: boolean } {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return { lum: 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b), opaque: a >= 230 };
}

function inspect(html: HTMLElement): { dark: boolean; canvas: string } {
  const root = getComputedStyle(html);
  const body = document.body && getComputedStyle(document.body);
  const bodyBg = body && luminance(body.backgroundColor);
  const rootBg = luminance(root.backgroundColor);
  const canvas = rootBg.opaque ? 'transparent' : bodyBg?.opaque ? body!.backgroundColor : '#fff';
  if (bodyBg?.opaque) return { dark: bodyBg.lum < 0.2, canvas };
  if (rootBg.opaque) return { dark: rootBg.lum < 0.2, canvas };
  return { dark: luminance((body ?? root).color).lum > 0.5, canvas };
}

export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    // Adopted, not inserted: an extra node under <html> breaks whole-document hydration.
    const sheet = new CSSStyleSheet();
    let sheetText = css('#fff');
    sheet.replaceSync(sheetText);
    const adopt = () => {
      if (!document.adoptedStyleSheets.includes(sheet)) {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
    };

    const observer = new MutationObserver((records) => {
      if (records.some((r) => r.attributeName !== ATTR)) schedule();
    });
    let observed: (HTMLElement | null)[] = [];
    const attach = () => {
      const { documentElement, head, body } = document;
      if (observed[0] === documentElement && observed[1] === head && observed[2] === body) return;
      observed = [documentElement, head, body];
      observer.disconnect();
      observer.observe(document, { childList: true });
      observer.observe(documentElement, { attributes: true, childList: true });
      if (head) observer.observe(head, { childList: true, subtree: true, characterData: true });
      if (body) observer.observe(body, { attributes: true });
    };

    const update = () => {
      const html = document.documentElement;
      if (!html) return;
      attach();
      adopt();
      const { dark, canvas } = inspect(html);
      const text = css(canvas);
      if (sheetText !== text) sheet.replaceSync((sheetText = text));
      const mode = dark ? 'off' : 'invert';
      if (html.getAttribute(ATTR) !== mode) html.setAttribute(ATTR, mode);
    };

    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        update();
      });
    };

    document.documentElement.setAttribute(ATTR, 'invert');
    adopt();
    attach();
    let parsedAt = document.readyState === 'loading' ? Infinity : performance.now();
    document.addEventListener('DOMContentLoaded', () => (parsedAt = performance.now()), { once: true });
    const tick = () => {
      update();
      if (performance.now() < parsedAt + LOAD_WATCH_MS) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    const onRootChange = (e: Event) =>
      (e.target === document.documentElement || e.target === document.body) && schedule();
    for (const type of ['transitionend', 'transitioncancel', 'animationend']) {
      document.addEventListener(type, onRootChange, true);
    }
    document.addEventListener('load', (e) => e.target instanceof HTMLLinkElement && schedule(), true);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
  },
});
