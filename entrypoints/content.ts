const ATTR = 'data-dark-mode-ext';
const INVERT = 'invert(1) hue-rotate(180deg)';
// The root filter does not reach the canvas, so the canvas color is repainted as a bottom layer inside it.
const css = (canvas: string) => `@media screen {
html[${ATTR}="invert"] { filter: ${INVERT} !important; }
html[${ATTR}="invert"] :is(img, video, canvas, iframe, embed, object, image) { filter: ${INVERT} !important; }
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

function inspect(): { dark: boolean; canvas: string } {
  const root = getComputedStyle(document.documentElement);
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
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = css('#fff');

    const update = () => {
      if (!style.isConnected) root.append(style);
      const { dark, canvas } = inspect();
      const text = css(canvas);
      if (style.textContent !== text) style.textContent = text;
      const mode = dark ? 'off' : 'invert';
      if (root.getAttribute(ATTR) !== mode) root.setAttribute(ATTR, mode);
    };

    root.setAttribute(ATTR, 'invert');
    root.append(style);
    const until = performance.now() + LOAD_WATCH_MS;
    const tick = () => {
      update();
      if (document.readyState !== 'complete' || performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    let pending = false;
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        update();
      });
    };
    const observer = new MutationObserver((records) => {
      if (records.some((r) => r.attributeName !== ATTR)) schedule();
    });
    observer.observe(root, { attributes: true, childList: true });
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
        observer.observe(document.head, { childList: true });
      },
      { once: true },
    );
    document.addEventListener('load', (e) => e.target instanceof HTMLLinkElement && schedule(), true);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
  },
});
