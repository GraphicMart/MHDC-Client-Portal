import { db } from '../firebase-init.js';
import { collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp } from '../vendor/firebase.js';
import { el, currentUser, isAdmin, pageUrl, signOutAndLeave, showMessage } from '../common.js';
import { renderHub } from '../hub-view.js';
import { mountSidebarTimer } from '../timer.js';

const message = document.getElementById('message');
const FORMATS = ['AI', 'EPS', 'SVG', 'PDF', 'PNG', 'JPG'];
let clients = [];
let items = [];
let kind = 'logo';
let editing = null;      // hub item being edited
let preview = '';        // shrunk preview image for the logo form

// ---------- Start up ----------
const user = await currentUser();
if (!user) {
  window.location.replace(pageUrl('index.html'));
} else if (!(await isAdmin(user))) {
  window.location.replace(pageUrl('client.html'));
} else {
  document.getElementById('loading').hidden = true;
  document.getElementById('app').hidden = false;
  mountSidebarTimer();
  await loadClients();
}

async function loadClients() {
  try {
    const snap = await getDocs(collection(db, 'clients'));
    clients = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    if (!clients.length) { document.getElementById('no-clients').hidden = false; return; }
    const select = document.getElementById('hub-client');
    const wanted = new URLSearchParams(window.location.search).get('client');
    select.replaceChildren(...clients.map((c) => el('option', { value: c.id, text: c.name })));
    if (clients.some((c) => c.id === wanted)) select.value = wanted;
    document.getElementById('editor').hidden = false;
    await loadHub();
  } catch (err) { failed(err, 'Couldn\u2019t load clients. Check that the latest database rules are published.'); }
}

function client() { return clients.find((c) => c.id === document.getElementById('hub-client').value); }

async function loadHub() {
  const c = client();
  document.getElementById('hub-folder').value = c.hubFolderUrl || '';
  document.getElementById('hub-visible').checked = !!c.hubVisible;
  history.replaceState(null, '', `hubs.html?client=${encodeURIComponent(c.id)}`);
  try {
    const snap = await getDocs(collection(db, 'clients', c.id, 'hub'));
    items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    resetForm();
    drawPreview();
  } catch (err) { failed(err, 'Couldn\u2019t load this hub.'); }
}

function drawPreview() {
  const c = client();
  const state = document.getElementById('share-state');
  state.textContent = c.hubVisible ? 'Shared with client' : 'Not shared yet';
  state.className = c.hubVisible ? 'chip done' : 'chip hidden-chip';
  document.getElementById('hub-preview-area').replaceChildren(renderHub(items, c.hubFolderUrl, {
    editTools: (item) => el('div', { class: 'hub-edit' },
      el('button', { type: 'button', class: 'btn-link small', onclick: () => startEdit(item), text: 'Edit' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => move(item, -1), text: 'Move up' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => move(item, 1), text: 'Move down' }),
      el('button', { type: 'button', class: 'btn-link small', onclick: () => remove(item), text: 'Delete' }))
  }));
}

// ---------- Settings ----------
document.getElementById('hub-client').addEventListener('change', loadHub);
document.getElementById('save-settings').addEventListener('click', async () => {
  const c = client();
  const hubFolderUrl = document.getElementById('hub-folder').value.trim();
  const hubVisible = document.getElementById('hub-visible').checked;
  if (hubFolderUrl && !/^https:\/\/\S+$/.test(hubFolderUrl)) { showMessage(message, 'The folder link needs to start with https://', 'error'); return; }
  try {
    await updateDoc(doc(db, 'clients', c.id), { hubFolderUrl, hubVisible, updatedAt: serverTimestamp() });
    Object.assign(c, { hubFolderUrl, hubVisible });
    drawPreview();
    done(hubVisible ? `Saved. ${c.name} can now see their hub in the portal.` : 'Saved. The hub is hidden from the client.');
  } catch (err) { failed(err, 'Couldn\u2019t save the settings.'); }
});

// ---------- Item form ----------
function setKind(next) {
  kind = next;
  document.querySelectorAll('.segmented button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
  document.querySelectorAll('#item-form [data-for]').forEach((n) => { n.hidden = !n.dataset.for.split(' ').includes(kind); });
  document.getElementById('i-name').placeholder = { logo: 'e.g. Primary logo', colour: 'e.g. Ember orange', font: 'e.g. Roboto', file: 'e.g. Brand guidelines' }[kind];
}
document.querySelectorAll('.segmented button').forEach((b) => b.addEventListener('click', () => { if (!editing) setKind(b.dataset.kind); }));

function fileRow(format = '', url = '') {
  const row = el('div', { class: 'format-row' },
    el('input', { class: 'f-format', value: format, placeholder: 'Format', 'aria-label': 'Format' }),
    el('input', { class: 'f-url', type: 'url', value: url, placeholder: 'https://drive.google.com/\u2026', 'aria-label': `Link for ${format || 'format'}` }),
    el('button', { type: 'button', class: 'btn-link small', onclick: () => row.remove(), text: 'Remove' }));
  return row;
}
document.getElementById('add-format').addEventListener('click', () => document.getElementById('i-files').append(fileRow()));

function resetForm() {
  editing = null; preview = '';
  document.getElementById('item-form').reset();
  document.getElementById('i-files').replaceChildren(...FORMATS.map((f) => fileRow(f)));
  document.getElementById('preview-box').hidden = true;
  document.getElementById('save-item').textContent = 'Add to hub';
  document.getElementById('cancel-item').hidden = true;
  setKind(kind);
}
document.getElementById('cancel-item').addEventListener('click', resetForm);

function startEdit(item) {
  resetForm();
  editing = item;
  setKind(item.kind);
  const set = (id, v) => { document.getElementById(id).value = v || ''; };
  set('i-name', item.name); set('i-hex', item.hex); set('i-rgb', item.rgb); set('i-cmyk', item.cmyk); set('i-pantone', item.pantone);
  set('i-weights', item.weights); set('i-usage', item.usage); set('i-url', item.url); set('i-note', item.note);
  document.getElementById('i-background').value = item.background || 'light';
  if (item.kind === 'logo') {
    document.getElementById('i-files').replaceChildren(...(item.files || []).map((f) => fileRow(f.format, f.url)));
    preview = item.preview || '';
    showPreview();
  }
  document.getElementById('save-item').textContent = 'Save changes';
  document.getElementById('cancel-item').hidden = false;
  document.getElementById('item-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// HEX -> RGB, filled in automatically.
document.getElementById('i-hex').addEventListener('input', (e) => {
  let hex = e.target.value.trim().replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    document.getElementById('i-rgb').value = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
  }
});

// Shrink the chosen image into a small preview stored with the hub.
document.getElementById('i-preview').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    preview = await shrink(file);
    showPreview();
  } catch (err) { failed(err, 'That image couldn\u2019t be read. Try a PNG or JPG.'); }
});
document.getElementById('i-background').addEventListener('change', showPreview);

function showPreview() {
  const box = document.getElementById('preview-box');
  box.hidden = !preview;
  box.className = `hub-preview ${document.getElementById('i-background').value === 'dark' ? 'on-dark' : 'on-light'}`;
  box.replaceChildren(preview ? el('img', { src: preview, alt: 'Preview' }) : '');
}

function shrink(file) {
  return new Promise((resolve, reject) => {
    // Read the file as a data: address (allowed by the security policy; blob: addresses aren't).
    const reader = new FileReader();
    const img = new Image();
    reader.onload = () => { img.src = reader.result; };
    reader.onerror = () => reject(new Error('Unreadable file'));
    img.onload = () => {
      const w0 = img.naturalWidth || 800; const h0 = img.naturalHeight || 500;
      for (const max of [900, 700, 500, 360]) {
        const scale = Math.min(1, max / Math.max(w0, h0));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w0 * scale)); canvas.height = Math.max(1, Math.round(h0 * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        for (const type of ['image/png', 'image/webp']) {
          const data = canvas.toDataURL(type, 0.9);
          if (data.startsWith(`data:${type}`) && data.length < 550000) { resolve(data); return; }
        }
      }
      reject(new Error('Image too large'));
    };
    img.onerror = () => reject(new Error('Unreadable image'));
    reader.readAsDataURL(file);
  });
}

document.getElementById('item-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = (id) => document.getElementById(id).value.trim();
  const name = v('i-name');
  if (!name) { showMessage(message, 'Give it a name first.', 'error'); return; }
  const data = { kind, name, updatedAt: serverTimestamp() };
  if (kind === 'logo') {
    const files = [...document.querySelectorAll('#i-files .format-row')]
      .map((r) => ({ format: r.querySelector('.f-format').value.trim().slice(0, 20), url: r.querySelector('.f-url').value.trim() }))
      .filter((f) => f.url);
    if (files.some((f) => !/^https:\/\/\S+$/.test(f.url))) { showMessage(message, 'Each download link needs to start with https://', 'error'); return; }
    Object.assign(data, { background: v('i-background'), preview, files, note: v('i-note') });
  } else if (kind === 'colour') {
    let hex = v('i-hex'); if (hex && !hex.startsWith('#')) hex = `#${hex}`;
    Object.assign(data, { hex: hex.toUpperCase().slice(0, 9), rgb: v('i-rgb'), cmyk: v('i-cmyk'), pantone: v('i-pantone'), note: v('i-note') });
  } else if (kind === 'font') {
    Object.assign(data, { weights: v('i-weights'), usage: v('i-usage'), url: v('i-url') });
  } else {
    Object.assign(data, { url: v('i-url'), note: v('i-note') });
  }
  if (data.url && !/^https:\/\/\S+$/.test(data.url)) { showMessage(message, 'The link needs to start with https://', 'error'); return; }
  const c = client();
  try {
    if (editing) {
      await updateDoc(doc(db, 'clients', c.id, 'hub', editing.id), data);
      Object.assign(editing, data);
    } else {
      const order = Date.now();
      const ref = await addDoc(collection(db, 'clients', c.id, 'hub'), { ...data, order, createdAt: serverTimestamp() });
      items.push({ id: ref.id, ...data, order });
    }
    done(`${name} saved.`);
    resetForm();
    drawPreview();
  } catch (err) { failed(err, 'Couldn\u2019t save that. If it\u2019s a logo, try a smaller preview image.'); }
});

// ---------- Ordering and deleting ----------
async function move(item, dir) {
  const same = items.filter((i) => i.kind === item.kind).sort((a, b) => (a.order || 0) - (b.order || 0));
  const i = same.indexOf(item); const other = same[i + dir];
  if (!other) return;
  const c = client();
  try {
    const [a, b] = [item.order || 0, other.order || 0];
    await Promise.all([
      updateDoc(doc(db, 'clients', c.id, 'hub', item.id), { order: b, updatedAt: serverTimestamp() }),
      updateDoc(doc(db, 'clients', c.id, 'hub', other.id), { order: a, updatedAt: serverTimestamp() })
    ]);
    item.order = b; other.order = a;
    drawPreview();
  } catch (err) { failed(err, 'Couldn\u2019t move that.'); }
}

async function remove(item) {
  if (!window.confirm(`Remove \u201c${item.name}\u201d from the hub? Files in Drive aren\u2019t affected.`)) return;
  try {
    await deleteDoc(doc(db, 'clients', client().id, 'hub', item.id));
    items = items.filter((i) => i !== item);
    drawPreview();
  } catch (err) { failed(err, 'Couldn\u2019t remove that.'); }
}

// ---------- Messages ----------
function done(text) {
  showMessage(message, text, 'success');
  clearTimeout(done.timer);
  done.timer = setTimeout(() => showMessage(message, ''), 3000);
}
function failed(err, text) { console.error(err); showMessage(message, text, 'error'); }

document.getElementById('signout').addEventListener('click', signOutAndLeave);
