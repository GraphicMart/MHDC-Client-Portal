// A small modal built on <dialog>: closes on Escape, Cancel or a click outside.
import { el } from './common.js';

export function modal({ title, body, submitText, onSubmit, secondary }) {
  const err = el('p', { class: 'message error', role: 'alert', hidden: true });
  const fail = (text) => { err.textContent = text; err.hidden = false; return false; };
  const dlg = el('dialog', { class: 'form-dialog', 'aria-label': title });
  const close = () => { if (dlg.open) dlg.close(); };
  const submit = el('button', { class: 'btn btn-dark btn-small', type: 'submit', text: submitText });
  const form = el('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true; submit.disabled = true;
    try { if (await onSubmit(fail)) close(); } finally { submit.disabled = false; }
  } },
    el('h3', { class: 'dialog-title', text: title }), err, ...body,
    el('div', { class: 'actions' }, submit, secondary || null, el('button', { class: 'btn-link small', type: 'button', text: 'Cancel', onclick: close })));
  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  document.body.append(dlg);
  dlg.showModal();
  return { dlg, close, fail };
}
export const field = (label, input, hint) => el('label', { class: 'dialog-field' },
  el('span', { class: 'small', text: label }), input, hint ? el('span', { class: 'muted small', text: hint }) : null);
