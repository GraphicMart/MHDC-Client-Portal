// The "Proofs" section on each job and brand project in the studio dashboard.
import { db } from './firebase-init.js';
import { collection, getDocs } from './vendor/firebase.js';
import { el } from './common.js';
import { STATUS_STUDIO, STATUS_CLASS, latestOfEach, prepareImage, saveProof, deleteProof, setProof, sizeLabel } from './proofs.js';

const open = new Set();

export async function loadProofs(projects) {
  await Promise.all(projects.map(async (p) => {
    try {
      const snap = await getDocs(collection(db, 'projects', p.id, 'proofs'));
      p.proofs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) { console.error(err); p.proofs = []; }
  }));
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
  const box = el('details', { class: 'onboarding schedule-block', open: open.has(p.id), ontoggle: (e) => { if (e.target.open) open.add(p.id); else open.delete(p.id); } },
    el('summary', {}, 'Proofs',
      el('span', { class: 'muted next', text: latest.length ? [`${latest.length} proof${latest.length === 1 ? '' : 's'}`, changes ? `${changes} with changes requested` : '', waiting ? `${waiting} waiting on client` : ''].filter(Boolean).join(' \u00b7 ') : 'No proofs yet' })));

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
    return el('div', { class: 'step session-row proof-row' },
      el('span', { class: 'step-label' },
        el('a', { href: `proof.html?project=${p.id}&proof=${proof.id}`, style: 'font-weight:500', text: proof.name }),
        el('span', { class: 'muted', text: ` \u00b7 version ${proof.version}${versions > 1 ? ` of ${versions}` : ''}${a ? ` \u00b7 ${a.name}` : ''}` }),
        el('span', { class: STATUS_CLASS[proof.status] || 'chip', style: 'margin-left:6px', text: STATUS_STUDIO[proof.status] || proof.status }),
        proof.hidden ? el('span', { class: 'chip', style: 'margin-left:4px', text: 'Hidden from client' }) : null),
      el('span', { class: 'step-links' },
        el('a', { class: 'small', href: `proof.html?project=${p.id}&proof=${proof.id}`, text: 'Open' }),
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
  const asset = el('select', { 'aria-label': 'Asset (optional)' }, el('option', { value: '', text: 'Whole job' }),
    (p.assets || []).map((a) => el('option', { value: a.id, text: a.name })));
  const visible = el('input', { type: 'checkbox', checked: true });
  file.addEventListener('change', () => {
    const f = file.files[0];
    if (f && !name.value) name.value = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').slice(0, 200);
    const match = f && (p.assets || []).find((a) => name.value.toLowerCase().includes(a.name.toLowerCase()));
    if (match && !asset.value) asset.value = match.id;
  });
  const button = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: 'Upload proof' });
  const form = el('form', { class: 'session-form is-compact', onsubmit: async (e) => {
    e.preventDefault();
    const f = file.files[0];
    if (!f) { failed(null, 'Choose an image first.'); return; }
    button.disabled = true;
    try {
      open.add(p.id);
      const { saved, image } = await uploadFromFile(p, f, { name: name.value.trim() || 'Proof', assetId: asset.value, hidden: !visible.checked }, (t) => done(t));
      rerender();
      done(`\u201c${saved.name}\u201d uploaded (${sizeLabel(image.bytes)}${image.kept ? '' : ', resized for the portal'}).${visible.checked && p.visibleToClient ? ' Let your client know it\u2019s ready to review.' : ''}`);
    } catch (err) { button.disabled = false; failed(err, err.message || 'That upload didn\u2019t work.'); }
  } },
    el('div', { class: 'session-grid' },
      el('div', { class: 'session-note' }, el('label', { class: 'small', text: 'Image (PNG, JPG or WebP)' }), file),
      el('div', {}, el('label', { class: 'small', text: 'Name' }), name),
      (p.assets || []).length ? el('div', {}, el('label', { class: 'small', text: 'Asset' }), asset) : null),
    el('div', { class: 'actions' }, button,
      el('label', { class: 'check small' }, visible, 'Client can see this'),
      p.visibleToClient ? null : el('span', { class: 'muted small', text: 'This job is hidden from the client, so they won\u2019t see proofs until you show the job.' })));
  const addArea = el('div', { style: 'padding-top:8px' });
  const addBtn = el('button', { type: 'button', class: 'btn btn-outline btn-small', text: '+ Upload proof', onclick: () => addArea.replaceChildren(form) });
  addArea.append(addBtn);
  if (!latest.length) list.append(el('p', { class: 'muted small', style: 'margin:6px 0', text: 'Upload a PNG or JPG for your client to review. They can pin notes and mark areas on it, then approve it or send changes.' }));
  box.append(list, addArea);
  return box;
}
