// Proofs: images uploaded for a client to review and mark up.
// The free Firebase plan has no file storage, so each image is stored in the database
// in pieces ("chunks") of up to 700,000 characters, and put back together to view.
import { db } from './firebase-init.js';
import { collection, getDocs, doc, writeBatch, serverTimestamp, updateDoc } from './vendor/firebase.js';

const CHUNK = 700000;
const MAX_CHUNKS = 8;
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export const STATUS_STUDIO = { review: 'Waiting on client', changes: 'Changes requested', approved: 'Approved' };
export const STATUS_CLIENT = { review: 'Ready for your review', changes: 'Changes sent', approved: 'Approved' };
export const STATUS_CLASS = { review: 'chip waiting', changes: 'chip progress', approved: 'chip done' };

export function sizeLabel(bytes) {
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

// Latest version of each proof, newest first.
export function latestOfEach(proofs) {
  const map = new Map();
  for (const p of proofs) { const cur = map.get(p.series); if (!cur || p.version > cur.version) map.set(p.series, p); }
  return [...map.values()].sort((a, b) => stamp(b) - stamp(a));
}
export function stamp(x) { return x.createdAt && x.createdAt.toDate ? x.createdAt.toDate().getTime() : Date.now(); }

export async function loadImage(projectId, proofId) {
  const snap = await getDocs(collection(db, 'projects', projectId, 'proofs', proofId, 'chunks'));
  const data = snap.docs.sort((a, b) => Number(a.id) - Number(b.id)).map((d) => d.data().data).join('');
  if (!DATA_URL.test(data)) throw new Error('The proof image is incomplete or damaged.');
  return data;
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result); r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
function canvasBlob(canvas, type, quality) { return new Promise((resolve) => canvas.toBlob(resolve, type, quality)); }

// A small preview (at most 480 px wide, about 10–30 KB) stored on the proof itself, so lists
// can show it without loading the full image. Returns '' if the browser can't make one.
export const THUMB_MAX = 40000;
export async function makeThumb(source, width, height) {
  let max = 480; let quality = 0.78;
  for (let attempt = 0; attempt < 5; attempt++) {
    const scale = Math.min(1, max / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)); const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // transparent areas show on white
    ctx.drawImage(source, 0, 0, w, h);
    let url = canvas.toDataURL('image/webp', quality);
    if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', quality);
    if (url.length <= THUMB_MAX && /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(url)) return url;
    max = Math.round(max * 0.75); quality = Math.max(0.6, quality - 0.06);
  }
  return '';
}

// Make a preview from an image that is already stored (for proofs uploaded before previews existed).
export async function thumbFromDataUrl(dataUrl) {
  const img = new Image(); img.src = dataUrl;
  await img.decode();
  return makeThumb(img, img.naturalWidth, img.naturalHeight);
}

// Get an image ready to store. Small PNG/JPG/WebP files are kept exactly as they are
// (so colours stay true). Big ones are resized to at most 3000 px and saved as a
// high-quality WebP, which keeps transparency and is far smaller.
export async function prepareImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Choose a PNG, JPG or WebP image.');
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const thumb = await makeThumb(bitmap, width, height).catch(() => '');
  if (Math.max(width, height) <= 4000 && file.size * 1.37 + 40 <= CHUNK * MAX_CHUNKS * 0.75) {
    const dataUrl = await readAsDataUrl(file);
    if (DATA_URL.test(dataUrl)) { bitmap.close && bitmap.close(); return { dataUrl, mime: file.type, width, height, bytes: file.size, kept: true, thumb }; }
  }
  let max = 3000; let quality = 0.92;
  for (let attempt = 0; attempt < 8; attempt++) {
    const scale = Math.min(1, max / Math.max(width, height));
    const w = Math.round(width * scale); const h = Math.round(height * scale);
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    let blob = await canvasBlob((ctx.drawImage(bitmap, 0, 0, w, h), canvas), 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') { // older Safari can't make WebP: use JPG on white
      ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      blob = await canvasBlob(canvas, 'image/jpeg', quality);
    }
    const dataUrl = await readAsDataUrl(blob);
    if (dataUrl.length <= CHUNK * (MAX_CHUNKS - 1) && DATA_URL.test(dataUrl)) {
      bitmap.close && bitmap.close();
      return { dataUrl, mime: blob.type, width: w, height: h, bytes: blob.size, kept: false, thumb };
    }
    max = Math.round(max * 0.85); quality = Math.max(0.7, quality - 0.04);
  }
  throw new Error('That image is too large to store. Try exporting it smaller.');
}

// Save a prepared image as a new proof (or a new version of an existing one).
export async function saveProof(projectId, image, { name, assetId = '', hidden = false, series = '', version = 1 }) {
  const ref = doc(collection(db, 'projects', projectId, 'proofs'));
  const pieces = [];
  for (let i = 0; i < image.dataUrl.length; i += CHUNK) pieces.push(image.dataUrl.slice(i, i + CHUNK));
  if (pieces.length > MAX_CHUNKS) throw new Error('That image is too large to store.');
  const data = {
    name: name.slice(0, 200), assetId, series: series || ref.id, version, width: image.width, height: image.height,
    mime: image.mime, bytes: image.bytes, chunks: pieces.length, status: 'review', hidden, decidedBy: '', decidedAt: null,
    createdAt: serverTimestamp()
  };
  if (image.thumb) data.thumb = image.thumb;
  const batch = writeBatch(db);
  batch.set(ref, data);
  pieces.forEach((piece, i) => batch.set(doc(db, 'projects', projectId, 'proofs', ref.id, 'chunks', String(i)), { data: piece }));
  await batch.commit();
  return { id: ref.id, ...data, createdAt: null };
}

export async function deleteProof(projectId, proof) {
  const base = ['projects', projectId, 'proofs', proof.id];
  const [chunks, notes] = await Promise.all([getDocs(collection(db, ...base, 'chunks')), getDocs(collection(db, ...base, 'notes'))]);
  const batch = writeBatch(db);
  chunks.docs.forEach((d) => batch.delete(d.ref));
  notes.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, ...base));
  await batch.commit();
}

export async function setProof(projectId, proof, changes) {
  await updateDoc(doc(db, 'projects', projectId, 'proofs', proof.id), { ...changes, updatedAt: serverTimestamp() });
  Object.assign(proof, changes);
}
