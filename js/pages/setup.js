import { el, currentUser, isAdmin, pageUrl } from '../common.js';
const out = document.getElementById('out');
const user = await currentUser();
if (!user) {
  out.replaceChildren(el('p', { text: 'Sign in first, then come back to this page.' }),
    el('a', { class: 'btn btn-primary', href: pageUrl('index.html'), text: 'Go to sign in' }));
} else if (await isAdmin(user)) {
  out.replaceChildren(el('p', { text: `You're set up as the studio admin (${user.email}).` }),
    el('a', { class: 'btn btn-primary', href: pageUrl('admin.html'), text: 'Open your studio dashboard' }));
} else {
  const id = el('code', { style: 'font-size:16px;background:#f1ece3;padding:8px 10px;border-radius:6px;word-break:break-all', text: user.uid });
  const copy = el('button', { class: 'btn btn-outline btn-small', type: 'button', text: 'Copy ID', onclick: async () => { await navigator.clipboard.writeText(user.uid); copy.textContent = 'Copied'; } });
  out.replaceChildren(
    el('p', { text: `Signed in as ${user.email}. Your account ID is:` }),
    el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center' }, id, copy),
    el('ol', { style: 'padding-left:20px;margin:0;display:flex;flex-direction:column;gap:8px' },
      el('li', { text: 'In the Firebase console, open Build \u2192 Firestore Database \u2192 Data.' }),
      el('li', { text: 'Click \u201cStart collection\u201d and name it admins.' }),
      el('li', { text: 'For Document ID, paste the account ID above.' }),
      el('li', { text: 'Add one field: name = role, type = string, value = owner. Then Save.' }),
      el('li', { text: 'Reload this page. It should say you\u2019re the studio admin.' })));
}
