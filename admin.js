// VibeChat : fenêtre d'administration (comptes, réglages, journal).
//
// Chargée seulement pour le compte administrateur. Ce fichier ne donne aucun
// droit : c'est firestore.rules (fonction isAdmin) et le serveur Vercel
// (ADMIN_EMAIL) qui décident. Un autre compte qui l'ouvrirait n'obtiendrait rien.
//
// Chaque action laisse une ligne dans adminLog/, écrite dans la même opération.
//
// barred/{uid} présent = compte sans accès : « banned » (banni) ou « waiting »
// (nouveau compte qui attend un accord). Absent = accès normal.

const PAGE = 200; // comptes chargés à la fois

export function createAdmin(app) {
  const { h, ref, toast, busy, ask, sheet, lifeLabel, LIVES } = app;
  const bars = new Map(); // uid → { state, at }
  let accounts = new Map(); // uid → profil, du plus récent au plus ancien
  const older = new Map(); // comptes sans accès, inscrits avant les PAGE derniers
  const presence = new Map(); // uid → { online, lastSeen }, lu à l'ouverture
  const drives = new Map(); // uid → Google Drive connecté ?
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

  const trace = (batch, action, detail, entry = ref.log()) => {
    batch.set(entry, { by: app.me(), action, detail: detail.slice(0, 500), at: app.serverTimestamp() });
    return entry.id;
  };

  async function setBar(uid, banned) {
    app.requireOnline();
    const batch = app.writeBatch();
    if (banned) batch.set(ref.bar(uid), { state: 'banned', at: app.serverTimestamp() });
    else batch.delete(ref.bar(uid));
    batch.set(ref.drive(uid), { barred: banned }, { merge: true }); // l'accès change dans la même opération
    trace(batch, banned ? 'ban' : 'allow', `${nameOf(uid)} (${uid})`);
    await batch.commit();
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
      const batch = app.writeBatch();
      if (wanted) batch.set(ref.approval(), { at: app.serverTimestamp() });
      else batch.delete(ref.approval());
      trace(batch, 'approval', wanted ? 'Validation des nouveaux comptes activée' : 'Validation des nouveaux comptes coupée');
      await batch.commit();
    });
    if (!ok) box.checked = !wanted;
    else toast(wanted ? 'Les nouveaux comptes attendront ton accord' : 'Les nouveaux comptes entrent librement');
  }

  async function unlink(button, uid) {
    const name = nameOf(uid);
    const sure = await ask({
      title: `Déconnecter le Drive de ${name} ?`,
      text: 'VibeChat se fermera chez cette personne jusqu\'à ce qu\'elle le reconnecte. En attendant, ses photos, vocaux et fichiers déjà envoyés ne s\'ouvrent plus chez les autres.',
      ok: 'Déconnecter',
      danger: true,
    });
    if (sure && await busy(button, () => app.server({ a: 'unlink', uid }))) toast(`Drive de ${name} déconnecté`);
  }

  // ───────────── Réglages ─────────────

  const row = (id, title, text, box) => h('label', { class: 'switch', for: id }, h('span', {}, h('strong', { text: title }), h('span', { class: 'fine', text })), box);
  const toggle = (id, on) => { const b = h('input', { type: 'checkbox', role: 'switch', id }); b.checked = on; return b; };
  const choice = (id, values, label, now) => {
    const el = h('select', { id }, values.map((v) => h('option', { value: v, text: label(v) })));
    el.value = String(now);
    return el;
  };
  const NAMES = { ttl: 'Durée par défaut', ttls: 'Durées proposées', fileMax: 'Taille des fichiers', voiceMax: 'Durée des vocaux', blocked: 'Types refusés', files: 'Fichiers', calls: 'Appels', groups: 'Création de groupes', signups: 'Inscriptions', notice: 'Annonce' };
  /** Valeur lisible dans le journal. */
  const shown = (k, v) => {
    if (typeof v === 'boolean') return v ? 'activé' : 'coupé';
    if (k === 'ttl') return lifeLabel(v);
    if (k === 'ttls') return v.map(lifeLabel).join(', ');
    if (k === 'fileMax') return `${v} Mo`;
    if (k === 'voiceMax') return voiceLabel(v);
    return (Array.isArray(v) ? v.join(', ') : v) || 'aucun';
  };
  const voiceLabel = (s) => (s < 60 ? `${s} secondes` : `${s / 60} minute${s > 60 ? 's' : ''}`);

  function settingsView() {
    const now = app.conf();
    const ttls = LIVES.map((x) => { const b = h('input', { type: 'checkbox', value: x }); b.checked = now.ttls.includes(x); return b; });
    const ttl = h('select', { id: 'a-ttl' });
    const allowed = () => ttls.filter((b) => b.checked).map((b) => Number(b.value));
    const fillTtl = (wanted) => {
      ttl.replaceChildren(...allowed().map((x) => h('option', { value: x, text: lifeLabel(x) })));
      ttl.value = String(allowed().includes(wanted) ? wanted : allowed().at(-1) ?? '');
    };
    fillTtl(now.ttl);
    for (const b of ttls) b.addEventListener('change', () => { if (!allowed().length) { b.checked = true; toast('Garde au moins une durée.'); } fillTtl(Number(ttl.value)); });
    const size = h('input', { type: 'number', id: 'a-size', min: 1, max: 25, step: 1, inputmode: 'numeric' });
    size.value = String(now.fileMax);
    const voice = choice('a-voice', [...new Set([30, 60, 120, 180, 300, now.voiceMax])].sort((a, b) => a - b), voiceLabel, now.voiceMax);
    const blocked = h('input', { type: 'text', id: 'a-blocked', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    blocked.value = now.blocked.join(', ');
    const notice = h('input', { type: 'text', id: 'a-notice', maxlength: 200, autocomplete: 'off', placeholder: 'Aucune annonce' });
    notice.value = now.notice;
    const files = toggle('a-files', now.files);
    const calls = toggle('a-calls', now.calls);
    const groups = toggle('a-groups', now.groups);
    const signups = toggle('a-signups', now.signups);
    const field = (label, el, note) => h('div', { class: 'form' }, h('label', { for: el.id, text: label }), el, note && h('p', { class: 'fine', text: note }));

    const save = h('button', { class: 'btn primary wide', type: 'button', text: 'Enregistrer les réglages' });
    save.addEventListener('click', async () => {
      const wanted = {
        ttl: Number(ttl.value), ttls: allowed(), fileMax: Number(size.value), voiceMax: Number(voice.value),
        blocked: [...new Set(blocked.value.toLowerCase().split(/[\s,;]+/).map((x) => x.replace(/^\.+/, '')).filter(Boolean))],
        files: files.checked, calls: calls.checked, groups: groups.checked, signups: signups.checked, notice: notice.value.trim(),
      };
      if (!Number.isInteger(wanted.fileMax) || wanted.fileMax < 1 || wanted.fileMax > 25) { toast('La taille des fichiers va de 1 à 25 Mo.', 'error'); return; }
      if (wanted.blocked.length > 40 || !wanted.blocked.every((x) => /^[a-z0-9]{1,10}$/.test(x))) { toast('Types refusés : des extensions comme « exe, apk », 40 au plus.', 'error'); return; }
      const old = app.conf();
      const changed = Object.keys(wanted).filter((k) => JSON.stringify(wanted[k]) !== JSON.stringify(old[k]));
      if (!changed.length) { toast('Rien n\'a changé'); return; }
      const cuts = [['files', 'l\'envoi de fichiers'], ['calls', 'les appels'], ['groups', 'la création de groupes'], ['signups', 'les inscriptions']].filter(([k]) => old[k] && !wanted[k]).map(([, t]) => t);
      if (cuts.length && !await ask({ title: 'Couper une fonction ?', text: `Tu vas couper ${cuts.join(', ')} pour tout le monde.`, ok: 'Couper', danger: true })) return;
      const ok = await busy(save, async () => {
        app.requireOnline();
        const batch = app.writeBatch();
        const log = trace(batch, 'settings', changed.map((k) => `${NAMES[k]} : ${shown(k, old[k])} → ${shown(k, wanted[k])}`).join(' ; '));
        batch.set(ref.conf(), { ...wanted, log, at: app.serverTimestamp() });
        await batch.commit();
      });
      if (ok) toast('Réglages enregistrés');
    });

    const apply = async (button, all) => {
      const label = lifeLabel(app.conf().ttl);
      const sure = await ask({
        title: all ? `Passer toutes les conversations à ${label} ?` : 'Corriger les durées non permises ?',
        text: `${all ? 'Le choix fait dans chaque conversation est remplacé.' : `Seules les conversations dont la durée n'est plus permise passent à ${label}.`} Les messages plus vieux que la nouvelle durée seront supprimés pour tout le monde, même non lus. C'est définitif.`,
        ok: 'Appliquer',
        danger: true,
      });
      if (!sure) return;
      let result;
      if (await busy(button, async () => { result = await app.server({ a: 'life', all }); })) toast(result.changed ? `${result.changed} ${result.changed > 1 ? 'conversations réglées' : 'conversation réglée'} sur ${lifeLabel(result.ttl)}` : 'Aucune conversation à changer');
    };
    const health = h('p', { class: 'fine', role: 'status', text: 'Vérifie les variables de Vercel, le compte de service et ton accès administrateur.' });
    const test = h('button', { class: 'btn wide', type: 'button', text: 'Tester le serveur Drive', onclick: (e) => busy(e.currentTarget, async () => {
      health.textContent = 'Test en cours…';
      try { await app.server({ a: 'state' }); health.textContent = 'Le serveur répond et il est bien réglé.'; } catch (err) { health.textContent = app.explain(err); }
    }) });

    return h('div', { class: 'admin-view' },
      h('h3', { text: 'Messages' }),
      h('fieldset', { class: 'checks-line' }, h('legend', { text: 'Durées de vie proposées' }), LIVES.map((x, i) => h('label', {}, ttls[i], lifeLabel(x)))),
      field('Durée par défaut', ttl, 'Utilisée par les nouvelles conversations et les nouveaux groupes. Celles qui existent gardent leur réglage.'),
      h('h3', { text: 'Médias' }),
      row('a-files', 'Fichiers joints', 'Photos et vocaux ne sont pas concernés.', files),
      field('Taille maximale d\'un fichier, en Mo (1 à 25)', size),
      field('Types de fichiers refusés', blocked, 'Extensions séparées par des virgules.'),
      field('Durée maximale d\'un vocal', voice),
      h('h3', { text: 'Application' }),
      row('a-calls', 'Appels', 'Audio et vidéo.', calls),
      row('a-groups', 'Création de groupes', 'Les groupes existants continuent.', groups),
      row('a-signups', 'Nouvelles inscriptions', 'Coupées, seuls les comptes existants entrent.', signups),
      field('Annonce en haut de l\'app', notice),
      save,
      h('h3', { text: 'Actions immédiates' }),
      h('button', { class: 'btn wide', type: 'button', text: 'Corriger les durées non permises', onclick: (e) => apply(e.currentTarget, false) }),
      h('button', { class: 'btn wide danger', type: 'button', text: 'Appliquer la durée par défaut partout', onclick: (e) => apply(e.currentTarget, true) }),
      test, health);
  }

  // ───────────── Journal ─────────────

  const ACTIONS = { ban: 'Compte banni', allow: 'Compte autorisé', approval: 'Validation des comptes', settings: 'Réglages', unlink: 'Drive déconnecté', life: 'Durée de vie appliquée' };
  const when = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function logView() {
    const list = h('div', { class: 'admin-log' }, h('p', { class: 'fine', text: 'Chargement…' }));
    app.getDocs(ref.logs(50)).then((snap) => {
      const items = snap.docs.map((d) => d.data()).map((d) => h('div', {},
        h('strong', { text: ACTIONS[d.action] || d.action }),
        h('time', { class: 'fine', text: when.format(app.millis(d.at)) }),
        h('p', { text: d.action === 'unlink' ? nameOf(d.detail) : d.detail })));
      list.replaceChildren(...(items.length ? items : [h('p', { class: 'fine', text: 'Aucune action pour l\'instant.' })]));
    }).catch((e) => list.replaceChildren(h('p', { class: 'notice error', text: app.explain(e) })));
    return h('div', { class: 'admin-view' }, h('p', { class: 'fine', text: 'Les 50 dernières actions. Le journal ne peut être ni modifié ni effacé depuis l\'app.' }), list);
  }

  // ───────────── Fenêtre ─────────────

  const profileOf = (uid) => accounts.get(uid) || older.get(uid);
  const nameOf = (uid) => profileOf(uid)?.name || 'Compte sans profil';

  function open() {
    if (panel) return;
    const s = sheet('Administration', {
      cls: 'admin',
      onClose: () => {
        panel = null;
        app.stop('admin:users');
        app.stop('admin:approval');
        app.stop('admin:drives');
      },
    });
    const box = h('input', { type: 'checkbox', role: 'switch', id: 'f-approval', disabled: true });
    const search = h('input', { type: 'search', placeholder: 'Rechercher un compte', 'aria-label': 'Rechercher un compte', autocomplete: 'off', autocapitalize: 'off' });
    panel = { sheet: s, box, search, count: h('h3', { text: 'Comptes' }), list: h('div', { class: 'list' }), more: h('button', { class: 'btn wide', type: 'button', text: 'Afficher plus de comptes', hidden: true }) };
    box.addEventListener('change', () => toggleApproval(box));
    search.addEventListener('input', draw);
    panel.more.addEventListener('click', () => { size += PAGE; listenAccounts(); });
    const accountsView = h('div', { class: 'admin-view' },
      h('label', { class: 'switch', for: 'f-approval' },
        h('span', {},
          h('strong', { text: 'Valider les nouveaux comptes' }),
          h('span', { class: 'fine', text: 'Un nouveau compte attend ton accord avant d\'entrer. Utile si le lien circule.' })),
        box),
      search, panel.count, panel.list, panel.more);
    const stage = h('div', {}, accountsView);
    const views = { Comptes: () => accountsView, Réglages: settingsView, Journal: logView };
    const tabs = h('div', { class: 'filters', role: 'group', 'aria-label': 'Rubriques' }, Object.keys(views).map((name, i) => h('button', {
      type: 'button',
      text: name,
      'aria-pressed': String(i === 0),
      onclick: (e) => {
        for (const b of tabs.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        stage.replaceChildren(views[name]());
      },
    })));
    s.body.append(tabs, stage);

    app.listen('admin:approval', ref.approval(), (snap) => {
      approval = snap.exists();
      if (!box.classList.contains('busy')) { box.checked = approval; box.disabled = false; }
    }, { onError: failed });
    app.listen('admin:drives', ref.drives(), (snap) => {
      drives.clear();
      for (const d of snap.docs) drives.set(d.id, d.data().ok === true);
      draw();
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
    const parts = [joined, seenLabel(uid), !drives.get(uid) && 'Drive non connecté'].filter(Boolean).join(', ');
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
        drives.get(uid) && uid !== app.me() && h('button', { class: 'btn wide', type: 'button', text: 'Déconnecter son Google Drive', onclick: async (e) => { await unlink(e.currentTarget, uid); s.close(); } }),
        h('button', { class: 'btn wide', type: 'button', text: 'Copier l\'identifiant', onclick: () => app.copyText(uid, 'Identifiant copié') }),
        actions(uid, true).map((b) => { b.addEventListener('click', () => s.close()); return b; })));
  }

  return { open, waiting };
}
