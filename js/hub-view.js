// Shows a client's brand asset hub. Used on the client page and as the studio's preview.
import { el } from './common.js';

const SECTIONS = [
  ['logo', 'Logos'],
  ['colour', 'Colours'],
  ['font', 'Fonts'],
  ['file', 'Guidelines and other files']
];

function copyButton(label, value, onCopied) {
  return el('button', { type: 'button', class: 'copy-chip', title: `Copy ${label}`, onclick: async (e) => {
    try {
      await navigator.clipboard.writeText(value);
      const b = e.currentTarget; const before = b.textContent;
      b.textContent = 'Copied'; setTimeout(() => { b.textContent = before; }, 1200);
      if (onCopied) onCopied();
    } catch (err) { /* copying blocked: the value is still visible to select */ }
  } }, el('span', { class: 'copy-label', text: label }), ` ${value}`);
}

function logoCard(item) {
  return el('article', { class: 'hub-logo' },
    el('div', { class: `hub-preview ${item.background === 'dark' ? 'on-dark' : 'on-light'}` },
      item.preview ? el('img', { src: item.preview, alt: `${item.name} preview` }) : el('span', { class: 'muted small', text: 'No preview' })),
    el('div', { class: 'hub-logo-body' },
      el('h4', { text: item.name }),
      item.note ? el('p', { class: 'muted small', text: item.note }) : null,
      el('div', { class: 'hub-formats' }, (item.files || []).filter((f) => f.url).map((f) =>
        el('a', { class: 'btn btn-outline btn-small', href: f.url, target: '_blank', rel: 'noopener', text: f.format || 'Download' })))));
}

function colourCard(item) {
  const hex = (item.hex || '').toUpperCase();
  return el('article', { class: 'hub-colour' },
    el('div', { class: 'swatch', style: /^#[0-9A-F]{3,8}$/.test(hex) ? `background:${hex}` : '' }),
    el('div', { class: 'hub-colour-body' },
      el('h4', { text: item.name }),
      el('div', { class: 'copy-row' },
        hex ? copyButton('HEX', hex) : null,
        item.rgb ? copyButton('RGB', item.rgb) : null,
        item.cmyk ? copyButton('CMYK', item.cmyk) : null,
        item.pantone ? copyButton('Pantone', item.pantone) : null),
      item.note ? el('p', { class: 'muted small', text: item.note }) : null));
}

function fontCard(item) {
  return el('article', { class: 'hub-row' },
    el('div', {}, el('h4', { text: item.name }),
      el('div', { class: 'muted small', text: [item.weights, item.usage].filter(Boolean).join(' \u00b7 ') })),
    item.url ? el('a', { class: 'btn btn-outline btn-small', href: item.url, target: '_blank', rel: 'noopener', text: 'Get the font' }) : null);
}

function fileCard(item) {
  return el('article', { class: 'hub-row' },
    el('div', {}, el('h4', { text: item.name }), item.note ? el('div', { class: 'muted small', text: item.note }) : null),
    item.url ? el('a', { class: 'btn btn-dark btn-small', href: item.url, target: '_blank', rel: 'noopener', text: 'Download' }) : null);
}

export function renderHub(items, folderUrl, { editTools } = {}) {
  const wrap = el('div', { class: 'hub' });
  if (folderUrl) {
    wrap.append(el('div', { class: 'hub-all' },
      el('div', {}, el('strong', { text: 'All your brand files' }), el('div', { class: 'muted small', text: 'Everything in one Google Drive folder.' })),
      el('a', { class: 'btn btn-primary btn-small', href: folderUrl, target: '_blank', rel: 'noopener', text: 'Open the folder' })));
  }
  const sorted = [...items].sort((a, b) => (a.order || 0) - (b.order || 0));
  for (const [kind, title] of SECTIONS) {
    const list = sorted.filter((i) => i.kind === kind);
    if (!list.length) continue;
    const draw = { logo: logoCard, colour: colourCard, font: fontCard, file: fileCard }[kind];
    wrap.append(el('section', { class: 'hub-section' },
      el('h3', { class: 'hub-title', text: title }),
      el('div', { class: `hub-grid hub-${kind}s` }, list.map((item) => {
        const card = draw(item);
        if (editTools) card.append(editTools(item));
        return card;
      }))));
  }
  if (!items.length && !folderUrl) wrap.append(el('p', { class: 'muted', text: 'Nothing here yet.' }));
  return wrap;
}
