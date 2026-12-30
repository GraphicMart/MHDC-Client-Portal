// The "Proofs" section on each job and brand project in the studio dashboard.
import { db } from './firebase-init.js';
import { collection, getDocs } from './vendor/firebase.js';
import { el } from './common.js';
import { STATUS_STUDIO, STATUS_CLASS, latestOfEach, prepareImage, saveProof, deleteProof, setProof, sizeLabel, loadImage, thumbFromDataUrl } from './proofs.js';

const open = new Set();

export async function loadProofs(projects) {
  await Promise.all(projects.map(async (p) => {
    try {
      const snap = await getDocs(collection(db, 'projects', p.id, 'proofs'));
      p.proofs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) { console.error(err); p.proofs = []; }
  }));
}

// Proofs uploaded before previews existed get one made, once, in the background.
export async function addMissingThumbs(projects, onDone) {
  let made = 0;
  for (const p of projects) {
    for (const proof of latestOfEach(p.proofs || [])) {
      if (proof.thumb) continue;
      try {
        const thumb = await thumbFromDataUrl(await loadImage(p.id, proof.id));
        if (!thumb) continue;
        await setProof(p.id, proof, { thumb });
        made++;
      } catch (err) { console.warn('Preview not made for', proof.name, err); }
    }
  }
  if (made && onDone) onDone();
}

// The latest proof matched to an asset, if any.
export function proofForAsset(p, assetId) {
  return latestOfEach(p.proofs || []).find((x) => x.assetId === assetId) || null;
}

// A small preview that opens the proof.
export function proofThumb(p, proof, size = '') {
  const href = `proof.html?project=${p.id}&proof=${proof.id}`;
  return el('a', { class: `proof-thumb ${size}`.trim(), href, title: `Open ${proof.name}` },
    proof.thumb ? el('img', { src: proof.thumb, alt: '' }) : el('span', { class: 'proof-thumb-empty', text: 'Proof' }));
}

export async function deleteProofsOf(p) {
  for (const proof of p.proofs || []) await deleteProof(p.id, proof);
}

// A file picker plus the upload itself; used for new proofs and new versions.
export async function uploadFromFile(p, file, opts, report) {
  report('Preparing image\u2026');
  const image = await prepareImage(file);
  report(`Uploading ${sizeLabel(image.bytes)}\u2026`);
  const saved = await saveProof(p.id, image, opts);
  (p.proofs = p.proofs || []).push(saved);
  return { saved, image };
}

export function proofsBlock(p, { rerender, done, failed }) {
  const proofs = p.proofs || [];
  const latest = latestOfEach(proofs);
  const waiting = latest.filter((x) => x.status === 'review').length;
  const changes = latest.filter((x) => x.status === 'changes').length;
  const box = el('details', { class: 'onboarding schedule-block proofs-block', open: open.has(p.id), ontoggle: (e) => { if (e.target.open) open.add(p.id); else open.delete(p.id); } },
    el('summary', {}, 'Proofs',
      el('span', { class: 'muted next', text: latest.length ? [`${latest.length} proof${latest.length === 1 ? '' : 's'}`, changes ? `${changes} with changes requested` : '', waiting ? `${waiting} waiting on client` : ''].filter(Boolean).join(' \u00b7 ') : 'No proofs yet' })));

  const assets = p.assets || [];
  const order = (x) => { const i = assets.findIndex((a) => a.id === x.assetId); return i < 0 ? -1 : i; };
  latest.sort((x, y) => order(x) - order(y));
  const list = el('div', {}, latest.map((proof) => {
    const versions = proofs.filter((x) => x.series === proof.series).length;
    const a = (p.assets || []).find((x) => x.id === proof.assetId);
    const picker = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        open.add(p.id);
        await uploadFromFile(p, file, { name: proof.name, assetId: proof.assetId, hidden: proof.hidden, series: proof.series, version: proof.version + 1 }, (t) => done(t));
        rerender(); done(`Version ${proof.version + 1} of \u201c${proof.name}\u201d uploaded.`);
      } catch (err) { failed(err, err.message || 'That upload didn\u2019t work.'); }
    } });
    // Changing the asset moves every version of this proof.
    const match = assets.length ? el('select', { class: 'compact proof-asset', 'aria-label': `Asset for ${proof.name}`, onchange: async (e) => {
      try {
        for (const v of proofs.filter((x) => x.series === proof.series)) await setProof(p.id, v, { assetId: e.target.value });
        open.add(p.id); rerender(); done('Saved.');
      } catch (err) { failed(err, 'That change didn\u2019t save.'); }
    } }, el('option', { value: '', text: 'Whole project' }), assets.map((x) => el('option', { value: x.id, selected: x.id === proof.assetId, text: x.name }))) : null;
    return el('div', { class: 'proof-row' },
      proofThumb(p, proof),
      el('div', { class: 'proof-row-main' },
        el('div', {},
          el('a', { href: `proof.html?project=${p.id}&proof=${proof.id}`, class: 'proof-row-name', text: proof.name }),
          el('span', { class: 'muted small', text: `  Version ${proof.version}${versions > 1 ? ` of ${versions}` : ''}` })),
        el('div', { class: 'proof-row-meta' },
          el('span', { class: STATUS_CLASS[proof.status] || 'chip', text: STATUS_STUDIO[proof.status] || proof.status }),
          proof.hidden ? el('span', { class: 'chip hidden-chip', text: 'Hidden from client' }) : null,
          match ? el('label', { class: 'proof-asset-label' }, el('span', { class: 'muted small', text: 'For' }), match) : null)),
      el('span', { class: 'step-links' },
        picker,
        el('button', { type: 'button', class: 'btn-link small', text: 'New version', onclick: () => picker.click() }),
        el('button', { type: 'button', class: 'btn-link small', text: proof.hidden ? 'Show to client' : 'Hide from client', onclick: async () => {
          try { await setProof(p.id, proof, { hidden: !proof.hidden }); open.add(p.id); rerender(); done('Saved.'); } catch (err) { failed(err, 'That change didn\u2019t save.'); }
        } }),
        el('button', { type: 'button', class: 'btn-link small', text: 'Delete', onclick: async () => {
          const all = proofs.filter((x) => x.series === proof.series);
          if (!window.confirm(`Delete \u201c${proof.name}\u201d${all.length > 1 ? ` (all ${all.length} versions)` : ''} and every note on it? This can\u2019t be undone.`)) return;
          try {
            for (const v of all) await deleteProof(p.id, v);
            p.proofs = proofs.filter((x) => x.series !== proof.series);
            open.add(p.id); rerender(); done('Proof deleted.');
          } catch (err) { failed(err, 'Couldn\u2019t delete that.'); }
        } })));
  }));

  // Upload a new proof.
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Proof image', required: true });
  const name = el('input', { maxlength: '200', placeholder: 'Proof name, e.g. Entrance banner', 'aria-label': 'Proof name' });
  const many = assets.length > 1;
  const asset = el('select', { 'aria-label': 'Asset', required: many },
    many ? el('option', { value: '', text: 'Choose an asset\u2026' }) : null,
    el('option', { value: many ? '__job' : '', text: 'Whole project' }),
    assets.map((a) => el('option', { value: a.id, text: a.name })));
  if (assets.length === 1) asset.value = assets[0].id;
  const visible = el('input', { type: 'checkbox', checked: true });
  // Pick the asset whose name appears in the proof name, unless one was chosen by hand.
  let pickedByHand = false;
  asset.addEventListener('change', () => { pickedByHand = true; asset.removeAttribute('aria-invalid'); });
  const autoMatch = () => {
    if (pickedByHand) return;
    const text = name.value.toLowerCase();
    const match = text && assets.find((a) => text.includes(a.name.toLowerCase()));
    if (match) asset.value = match.id;
  };
  file.addEventListener('change', () => {
    const f = file.files[0];
    if (f && !name.value) name.value = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 200);
    autoMatch();
  });
  name.addEventListener('input', autoMatch);
  const button = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Upload proof' });
  const form = el('form', { class: 'session-form is-compact', onsubmit: async (e) => {
    e.preventDefault();
    const f = file.files[0];
    if (!f) { failed(null, 'Choose an image first.'); return; }
    if (many && !asset.value) { asset.setAttribute('aria-invalid', 'true'); asset.focus(); failed(null, 'Choose which asset this proof is for.'); return; }
    button.disabled = true;
    try {
      open.add(p.id);
      const { saved, image } = await uploadFromFile(p, f, { name: name.value.trim() || 'Proof', assetId: asset.value === '__job' ? '' : asset.value, hidden: !visible.checked }, (t) => done(t));
      rerender();
      done(`\u201c${saved.name}\u201d uploaded (${sizeLabel(image.bytes)}${image.kept ? '' : ', resized for the portal'}).${visible.checked && p.visibleToClient ? ' Let your client know it\u2019s ready to review.' : ''}`);
    } catch (err) { button.disabled = false; failed(err, err.message || 'That upload didn\u2019t work.'); }
  } },
    el('div', { class: 'session-grid' },
      el('div', { class: 'session-note' }, el('label', { class: 'small', text: 'Image (PNG, JPG or WebP)' }), file),
      el('div', {}, el('label', { class: 'small', text: 'Name' }), name),
      assets.length ? el('div', {}, el('label', { class: 'small', text: many ? 'For which asset' : 'Asset' }), asset) : null),
    el('div', { class: 'actions' }, button,
      el('label', { class: 'check small' }, visible, 'Client can see this'),
      p.visibleToClient ? null : el('span', { class: 'muted small', text: 'This job is hidden from the client, so they won\u2019t see proofs until you show the job.' })));
  const addArea = el('div', { style: 'padding-top:8px' });
  const addBtn = el('button', { type: 'button', class: 'btn btn-outline btn-small', text: 'Upload proof', onclick: () => addArea.replaceChildren(form) });
  addArea.append(addBtn);
  box.append(list, addArea);
  return box;
}
