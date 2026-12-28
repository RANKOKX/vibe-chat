// VibeChat : panneau d'administration.
//
// Chargé seulement pour le compte administrateur. Ce fichier ne donne aucun
// droit : c'est firestore.rules (fonction isAdmin) qui décide qui peut lister,
// autoriser ou bannir. Un autre compte qui l'ouvrirait n'obtiendrait rien.
//
// barred/{uid} présent = compte sans accès : « banned » (banni) ou « waiting »
// (nouveau compte qui attend un accord). Absent = accès normal.

const PAGE = 200; // comptes chargés à la fois

export function createAdmin(app) {
  const { h, ref, toast, busy, ask, sheet } = app;
  const bars = new Map(); // uid → { state, at }
  let accounts = new Map(); // uid → profil, du plus récent au plus ancien
  const older = new Map(); // comptes sans accès, inscrits avant les PAGE derniers
  const presence = new Map(); // uid → { online, lastSeen }, lu à l'ouverture
  let approval = false; // un nouveau compte doit-il être validé ?
  let size = PAGE;
  let panel = null; // panneau ouvert

  // Suivi permanent, pour signaler un compte qui attend.
  app.listen('admin:barred', ref.bars(), (snap) => {
    bars.clear();
    for (const d of snap.docs) bars.set(d.id, { state: d.data().state, at: app.millis(d.data({ serverTimestamps: 'estimate' }).at) });
    completeAccounts();
    draw();
    app.render();
  }, { onError: failed });

  function failed(e) {
    toast(app.explain(e), 'error');
  }

  const waiting = () => [...bars.values()].filter((b) => b.state === 'waiting').length;

  // ───────────── Actions ─────────────

  async function setBar(uid, banned) {
    app.requireOnline();
    if (banned) await app.setDoc(ref.bar(uid), { state: 'banned', at: app.serverTimestamp() });
    else await app.deleteDoc(ref.bar(uid));
  }

  async function allow(button, uid) {
    if (await busy(button, () => setBar(uid, false))) toast(`${nameOf(uid)} a accès à VibeChat`);
  }

  async function ban(button, uid) {
    const name = nameOf(uid);
    const refusing = bars.get(uid)?.state === 'waiting';
    const sure = await ask({
      title: refusing ? `Refuser ${name} ?` : `Bannir ${name} ?`,
      text: refusing
        ? 'Ce compte n\'entrera pas dans VibeChat. Tu pourras changer d\'avis plus tard.'
        : 'Ce compte sera déconnecté aussitôt : il ne pourra plus se connecter, lire ni envoyer. Ses messages déjà envoyés restent. Tu pourras l\'autoriser de nouveau.',
      ok: refusing ? 'Refuser' : 'Bannir',
      danger: true,
    });
    if (sure && await busy(button, () => setBar(uid, true))) toast(refusing ? `${name} est refusé` : `${name} est banni`);
  }

  async function toggleApproval(box) {
    const wanted = box.checked;
    const ok = await busy(box, async () => {
      app.requireOnline();
      if (wanted) await app.setDoc(ref.approval(), { at: app.serverTimestamp() });
      else await app.deleteDoc(ref.approval());
    });
    if (!ok) box.checked = !wanted;
    else toast(wanted ? 'Les nouveaux comptes attendront ton accord' : 'Les nouveaux comptes entrent librement');
  }

  // ───────────── Panneau ─────────────

  const profileOf = (uid) => accounts.get(uid) || older.get(uid);
  const nameOf = (uid) => profileOf(uid)?.name || 'Compte sans profil';

  function open() {
    if (panel) return;
    const s = sheet('Administration', {
      onClose: () => {
        panel = null;
        app.stop('admin:users');
        app.stop('admin:approval');
      },
    });
    const box = h('input', { type: 'checkbox', role: 'switch', id: 'f-approval', disabled: true });
    const search = h('input', { type: 'search', placeholder: 'Rechercher un compte', 'aria-label': 'Rechercher un compte', autocomplete: 'off', autocapitalize: 'off' });
    panel = { sheet: s, box, search, count: h('h3', { text: 'Comptes' }), list: h('div', { class: 'list' }), more: h('button', { class: 'btn wide', type: 'button', text: 'Afficher plus de comptes', hidden: true }) };
    box.addEventListener('change', () => toggleApproval(box));
    search.addEventListener('input', draw);
    panel.more.addEventListener('click', () => { size += PAGE; listenAccounts(); });
    s.body.append(
      h('label', { class: 'switch', for: 'f-approval' },
        h('span', {},
          h('strong', { text: 'Valider les nouveaux comptes' }),
          h('span', { class: 'fine', text: 'Un nouveau compte attend ton accord avant d\'entrer. Utile si le lien circule.' })),
        box),
      search, panel.count, panel.list, panel.more);

    app.listen('admin:approval', ref.approval(), (snap) => {
      approval = snap.exists();
      if (!box.classList.contains('busy')) { box.checked = approval; box.disabled = false; }
    }, { onError: failed });
    listenAccounts();
    app.getDocs(ref.presences()).then((snap) => {
      for (const d of snap.docs) presence.set(d.id, { online: d.data().online, lastSeen: app.millis(d.data().lastSeen) });
      draw();
    }).catch((e) => console.warn('Présences illisibles :', e.code || e));
    draw();
  }

  function listenAccounts() {
    app.listen('admin:users', ref.accounts(size), (snap) => {
      accounts = new Map(snap.docs.map((d) => [d.id, d.data({ serverTimestamps: 'estimate' })]));
      for (const [uid, profile] of accounts) app.learn(uid, profile);
      if (panel) { panel.loaded = true; panel.more.hidden = snap.docs.length < size; }
      completeAccounts();
      draw();
    }, { onError: failed });
  }

  /** Un compte en attente ou banni doit apparaître même s'il est ancien. */
  function completeAccounts() {
    if (!panel?.loaded) return;
    for (const uid of bars.keys()) {
      if (profileOf(uid) || older.has(uid)) continue;
      older.set(uid, null); // demande en cours
      app.getDoc(ref.user(uid)).then((d) => {
        if (!d.exists()) return;
        older.set(uid, d.data());
        app.learn(uid, d.data());
        draw();
      }).catch((e) => console.warn('Compte illisible :', e.code || e));
    }
  }

  const rank = (uid) => (bars.get(uid)?.state === 'waiting' ? 0 : 1);

  function sorted() {
    const all = new Map([...older, ...accounts]);
    for (const uid of bars.keys()) if (!all.has(uid)) all.set(uid, null);
    return [...all].map(([uid, p]) => ({ uid, since: p ? app.millis(p.createdAt) : 0 }))
      .sort((a, b) => rank(a.uid) - rank(b.uid) || b.since - a.since);
  }

  function seenLabel(uid) {
    const p = presence.get(uid);
    if (!p) return '';
    if (p.online && app.serverNow() - p.lastSeen < 150_000) return 'en ligne';
    return `vu le ${app.fDate.format(p.lastSeen)}`;
  }

  function statusOf(uid, since) {
    if (uid === app.me()) return 'Toi, administrateur';
    const bar = bars.get(uid);
    const joined = since ? `inscrit le ${app.fDate.format(since)}` : '';
    if (bar?.state === 'waiting') return 'Attend ton accord';
    if (bar) return `Banni le ${app.fDate.format(bar.at)}`;
    const parts = [joined, seenLabel(uid)].filter(Boolean).join(', ');
    return parts.charAt(0).toUpperCase() + parts.slice(1);
  }

  function actions(uid, wide = false) {
    if (uid === app.me()) return [];
    const state = bars.get(uid)?.state;
    const make = (text, cls, run) => h('button', { class: `btn ${wide ? 'wide ' : ''}${cls}`, type: 'button', text, 'aria-label': `${text} ${nameOf(uid)}`, onclick: (e) => run(e.currentTarget, uid) });
    return [
      state && make('Autoriser', state === 'waiting' ? 'primary' : '', allow),
      state !== 'banned' && make(state === 'waiting' ? 'Refuser' : 'Bannir', 'danger', ban),
    ].filter(Boolean);
  }

  function draw() {
    if (!panel) return;
    const wanted = app.norm(panel.search.value);
    const rows = sorted();
    const shown = rows.filter((r) => app.norm(nameOf(r.uid)).includes(wanted));
    const items = shown.map(({ uid, since }) => {
      const label = statusOf(uid, since);
      const state = bars.get(uid)?.state || '';
      return {
        key: uid,
        sig: `${app.avatarSig(uid)}|${nameOf(uid)}|${label}|${state}`,
        make: () => h('div', { class: `row-wrap${state === 'waiting' ? ' two' : ''}` },
          h('button', { class: 'row', type: 'button', onclick: () => openAccount(uid) },
            app.avatar(uid, 'm'),
            h('span', { class: 'row-main' },
              h('span', { class: 'row-name', text: nameOf(uid) }),
              h('span', { class: `row-sub${state ? ' barred' : ''}`, text: label }))),
          actions(uid)),
      };
    });
    if (!panel.loaded) items.push(...app.skeleton(3));
    else if (!items.length) items.push(app.emptyItem('admin', 'Aucun résultat', 'Aucun compte chargé ne porte ce nom.'));
    const n = rows.length;
    panel.count.textContent = !panel.loaded ? 'Comptes' : `${n}${panel.more.hidden ? '' : '+'} ${n > 1 ? 'comptes' : 'compte'}`;
    app.reconcile(panel.list, items);
  }

  /** Fiche d'un compte : de quoi le reconnaître dans la console Firebase. */
  function openAccount(uid) {
    const p = profileOf(uid);
    const s = sheet('Compte');
    const label = statusOf(uid, p ? app.millis(p.createdAt) : 0);
    s.body.append(
      h('div', { class: 'person' },
        app.avatar(uid, 'l'),
        h('p', { class: 'person-name', text: nameOf(uid) }),
        h('p', { class: 'fine', text: label }),
        p?.bio && h('p', { text: p.bio })),
      h('p', { class: 'fine', text: 'Pour voir son adresse e-mail, cherche cet identifiant dans la console Firebase, rubrique Authentication :' }),
      h('p', { class: 'uid', text: uid }),
      h('div', { class: 'stack' },
        h('button', { class: 'btn wide', type: 'button', text: 'Copier l\'identifiant', onclick: () => app.copyText(uid, 'Identifiant copié') }),
        actions(uid, true).map((b) => { b.addEventListener('click', () => s.close()); return b; })));
  }

  return { open, waiting };
}
