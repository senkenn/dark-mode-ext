const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
const url = tab?.url ? new URL(tab.url) : null;
const hostname = url && /^https?:$/.test(url.protocol) ? url.hostname : null;
const host = hostname && normalizeDomain(hostname);

async function save(next: string[]) {
  const before = await excludedDomains.getValue();
  try {
    await setExcludedDomains(next);
  } catch (e) {
    $('error').textContent = `Could not save: ${e instanceof Error ? e.message : e}`;
    return;
  }
  // The registered content script only changes for new page loads.
  if (host && tab?.id != null && isExcluded(host, before) !== isExcluded(host, next)) {
    await browser.tabs.reload(tab.id);
  }
  render(next);
}

function render(domains: string[]) {
  $('host').textContent = hostname ?? '(not a web page)';
  const toggle = $<HTMLButtonElement>('toggle');
  const matched = host ? domains.filter((d) => isExcluded(host, [d])) : [];
  $('status').textContent = !host ? '' : matched.length ? `Excluded by ${matched.join(', ')}` : 'Darkened';
  toggle.hidden = !host;
  toggle.textContent = matched.length ? 'Darken this site' : `Exclude ${host}`;
  toggle.onclick = () =>
    save(matched.length ? domains.filter((d) => !matched.includes(d)) : [...domains, host!]);

  $('list').replaceChildren(
    ...domains.map((d) => {
      const li = document.createElement('li');
      const name = document.createElement('code');
      name.textContent = d;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.onclick = () => save(domains.filter((x) => x !== d));
      li.append(name, remove);
      return li;
    }),
  );
}

$<HTMLFormElement>('add').onsubmit = async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('domain');
  const domain = normalizeDomain(input.value);
  if (!domain) {
    $('error').textContent = 'Enter a domain such as example.com.';
    return;
  }
  $('error').textContent = '';
  input.value = '';
  const domains = await excludedDomains.getValue();
  if (!domains.includes(domain)) await save([...domains, domain]);
};

render(await excludedDomains.getValue());
