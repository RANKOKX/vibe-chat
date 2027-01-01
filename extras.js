// VibeChat : panneaux secondaires. Visionneuse, emojis, transfert, photos
// partagées, recherche dans une conversation, thèmes, surnoms et notes.
//
// Chargé à part par app.js : si ce fichier manque, la messagerie continue sans
// ces panneaux. Il ne garde aucune donnée : tout vient de app.js ou de Firestore.

const EMOJIS = [
  ['Visages', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🫡 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 😌 😔 😪 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🥳 😎 🤓 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😨 😰 😥 😢 😭 😱 😖 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 💩 🤡 👻 👽 🤖'],
  ['Gestes et personnes', '👋 🤚 ✋ 👌 🤌 🤏 ✌️ 🤞 🫶 🤟 🤘 🤙 👈 👉 👆 👇 👍 👎 ✊ 👊 👏 🙌 👐 🤝 🙏 💪 👀 👂 👄 🧠 🤷 🤦 🙋 🙅 🙆 💁 🏃 💃 🕺 👫 👨‍👩‍👧‍👦'],
  ['Cœurs et symboles', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 💕 💞 💓 💗 💖 💘 💝 💯 💢 💥 💫 💦 💨 💬 💤 ✨ ⭐ 🌟 🔥 ⚡ ✅ ❌ ❓ ❗ ⚠️ 🔔 🎵 ♻️'],
  ['Animaux et nature', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦆 🦉 🐺 🐴 🦄 🐝 🦋 🐌 🐞 🐢 🐍 🐙 🐠 🐬 🐳 🦈 🌵 🌲 🌴 🌱 🍀 🍁 🌸 🌹 🌻 🌙 ☀️ ⛅ 🌧️ ❄️ 🌈 🌊'],
  ['Repas', '🍎 🍌 🍉 🍇 🍓 🍒 🍍 🥥 🥝 🍅 🥑 🌽 🥕 🍞 🥐 🧀 🥚 🍳 🥞 🥓 🍔 🍟 🍕 🌭 🥪 🌮 🥗 🍝 🍜 🍣 🍦 🍩 🍪 🎂 🍫 🍿 ☕ 🍵 🥤 🍺 🍷 🥂'],
  ['Activités et objets', '⚽ 🏀 🏈 🎾 🏐 🏓 🥊 ⛳ 🎿 🏂 🏋️ 🚴 🏆 🥇 🎮 🎲 🎯 🎸 🎧 🎤 🎬 📷 📱 💻 💡 📚 ✏️ 📌 🔑 💰 🎁 🎈 🎉 🚗 🚲 ✈️ 🚀 🏠 🏖️ ⛺ ⏰ 👑 👟 👓'],
];

const THEMES = [
  ['', 'Signature'], ['ocean', 'Océan'], ['foret', 'Forêt'], ['lave', 'Lave'],
  ['cerise', 'Cerise'], ['lavande', 'Lavande'], ['nuit', 'Nuit'], ['cafe', 'Café'],
];

const RECENT = 'vibechat-emojis';

export function createExtras(app) {
  const { h, icon, ref, sheet, modal, toast, busy } = app;

  // ═════════════ Emojis ═════════════

  function recents() {
    try { return JSON.parse(localStorage.getItem(RECENT) || '[]').filter((e) => typeof e === 'string' && e.length <= 16).slice(0, 16); } catch { return []; }
  }

  function remember(emoji) {
    try { localStorage.setItem(RECENT, JSON.stringify([emoji, ...recents().filter((e) => e !== emoji)].slice(0, 16))); } catch { /* stockage bloqué */ }
  }

  /** Grille d'emojis. « keep » : reste ouverte pour en choisir plusieurs. */
  function openEmojis(title, onpick, { keep = false } = {}) {
    const s = sheet(title, { cls: 'emojis' });
    const known = recents();
    const groups = known.length ? [['Récents', known.join(' ')], ...EMOJIS] : EMOJIS;
    s.body.addEventListener('click', (e) => {
      const emoji = e.target.closest('.emoji')?.textContent;
      if (!emoji) return;
      remember(emoji);
      if (!keep) s.close();
      onpick(emoji);
    });
    s.body.append(...groups.map(([name, list]) => h('section', {},
      h('h3', { text: name }),
      h('div', { class: 'emoji-grid' }, list.split(' ').map((e) => h('button', { class: 'emoji', type: 'button', text: e }))))));
  }

  // ═════════════ Visionneuse ═════════════
  // Deux doigts ou double-appui : zoom. Glisser vers le bas : fermer.
  // Glisser de côté : photo suivante ou précédente.

  /** photos : [{ id, from, time }], du plus ancien au plus récent. */
  function openViewer(cid, photos, start, { once = false } = {}) {
    let index = Math.max(0, photos.findIndex((p) => p.id === start));
    const img = h('img', { alt: 'Photo en grand', draggable: 'false' });
    const stage = h('div', { class: 'stage' }, img);
    const who = h('span', { class: 'viewer-who' });
    const save = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Enregistrer la photo', hidden: once, onclick: (e) => busy(e.currentTarget, () => savePhoto(img.src, photos[index])) }, icon('save'));
    const el = h('dialog', { class: 'viewer', 'aria-label': 'Photo' });
    const api = modal(el);
    const prev = h('button', { class: 'icon-btn go prev', type: 'button', 'aria-label': 'Photo précédente', onclick: () => go(-1) }, icon('back'));
    const next = h('button', { class: 'icon-btn go next', type: 'button', 'aria-label': 'Photo suivante', onclick: () => go(1) }, icon('back'));
    el.append(stage, h('header', { class: 'viewer-top' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onclick: api.close }, icon('close')), who, save), prev, next);

    let view = { k: 1, x: 0, y: 0 };
    const place = (animated) => {
      img.classList.toggle('glide', Boolean(animated));
      img.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    };
    const reset = (animated) => { view = { k: 1, x: 0, y: 0 }; el.style.removeProperty('--fade'); place(animated); };
    const limit = () => {
      const w = Math.max(0, (img.offsetWidth * view.k - stage.clientWidth) / 2);
      const t = Math.max(0, (img.offsetHeight * view.k - stage.clientHeight) / 2);
      view.x = Math.min(w, Math.max(-w, view.x));
      view.y = Math.min(t, Math.max(-t, view.y));
    };
    /** Zoome en gardant sous le doigt le point visé. */
    const zoom = (k, cx, cy, animated) => {
      const box = stage.getBoundingClientRect();
      const px = cx - box.left - box.width / 2;
      const py = cy - box.top - box.height / 2;
      const to = Math.min(5, Math.max(1, k));
      view.x = px - ((px - view.x) * to) / view.k;
      view.y = py - ((py - view.y) * to) / view.k;
      view.k = to;
      limit();
      place(animated);
    };

    async function show() {
      const p = photos[index];
      reset(false);
      img.removeAttribute('src');
      who.replaceChildren(h('b', { text: app.authorName(p.from) }), h('span', { text: app.stampLabel(p.time) }));
      prev.hidden = index === 0;
      next.hidden = index === photos.length - 1;
      try {
        const src = await app.loadMedia(cid, p.id);
        if (photos[index] !== p) return;
        if (src) img.src = src;
        else toast('Cette photo n\'est plus disponible', 'error');
      } catch (e) {
        toast(app.explain(e), 'error');
      }
    }

    function go(step) {
      if (!photos[index + step]) { reset(true); return; }
      index += step;
      show();
    }

    const fingers = new Map();
    let drag = null;
    let pinch = null;
    let tapAt = 0;
    stage.addEventListener('pointerdown', (e) => {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture?.(e.pointerId);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
        drag = null;
      } else if (fingers.size === 1) {
        drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, axis: '', at: Date.now() };
      }
    });
    stage.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        zoom((pinch.k * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (view.k > 1) {
        drag.axis = Math.hypot(dx, dy) > 8 ? 'pan' : drag.axis;
        view.x = drag.vx + dx;
        view.y = drag.vy + dy;
        limit();
      } else {
        if (!drag.axis && Math.hypot(dx, dy) > 8) drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        view.x = drag.axis === 'x' ? dx : 0;
        view.y = drag.axis === 'y' ? dy : 0;
        if (drag.axis === 'y') el.style.setProperty('--fade', String(Math.max(0.25, 1 - Math.abs(dy) / 500)));
      }
      place(false);
    });
    const lift = (e) => {
      if (!fingers.delete(e.pointerId)) return;
      if (pinch) {
        if (fingers.size === 0) pinch = null;
        return;
      }
      if (!drag) return;
      const { axis } = drag;
      drag = null;
      if (axis === 'y' && Math.abs(view.y) > 90) { api.close(); return; }
      if (axis === 'x' && Math.abs(view.x) > 60) { go(view.x < 0 ? 1 : -1); return; }
      if (axis === 'pan') return;
      if (axis) { reset(true); return; }
      const now = Date.now();
      if (now - tapAt < 320) { tapAt = 0; zoom(view.k > 1 ? 1 : 2.5, e.clientX, e.clientY, true); return; }
      tapAt = now;
    };
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); zoom(view.k * (e.deltaY < 0 ? 1.15 : 0.87), e.clientX, e.clientY); }, { passive: false });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    });
    show();
    return api;
  }

  /** Téléphone : menu de partage (« Enregistrer l'image »). Ordinateur : téléchargement. */
  async function savePhoto(src, photo) {
    if (!src) return;
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    const day = new Date(photo.time).toISOString().slice(0, 10);
    const file = new File([bytes], `VibeChat-${day}-${photo.id.slice(0, 5)}.jpg`, { type: 'image/jpeg' });
    if (window.matchMedia('(hover: none)').matches && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch((e) => { if (e.name !== 'AbortError') throw e; });
      return;
    }
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('Photo enregistrée');
  }

  // ═════════════ Photos partagées ═════════════

  async function openGallery(cid) {
    const s = sheet('Photos partagées');
    const grid = h('div', { class: 'gallery' });
    const note = h('p', { class: 'fine', text: 'Chargement…' });
    s.body.append(note, grid);
    let photos = [];
    try {
      const snap = await app.getDocs(ref.photosOf(cid));
      photos = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .filter((m) => !m.deleted && !m.once && !app.isOver(app.millis(m.at), app.conv(cid)))
        .map((m) => ({ id: m.id, from: m.from, time: app.millis(m.at) }))
        .sort((a, b) => a.time - b.time);
    } catch (e) {
      note.textContent = app.explain(e);
      return;
    }
    note.textContent = photos.length ? `${photos.length} ${photos.length > 1 ? 'photos' : 'photo'}` : 'Aucune photo pour l\'instant. Celles que vous échangerez apparaîtront ici.';
    // Chaque vignette n'est chargée qu'en approchant de l'écran.
    const watcher = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        watcher.unobserve(e.target);
        app.loadMedia(cid, e.target.dataset.id)
          .then((src) => { if (src) e.target.append(h('img', { src, alt: '' })); })
          .catch((err) => console.warn('Vignette non chargée :', err.code || err));
      }
    }, { root: s.body, rootMargin: '200px 0px' });
    for (const p of [...photos].reverse()) {
      const cell = h('button', { type: 'button', 'data-id': p.id, 'aria-label': `Photo de ${app.authorName(p.from)}, ${app.stampLabel(p.time)}`, onclick: () => openViewer(cid, photos, p.id) });
      grid.append(cell);
      watcher.observe(cell);
    }
  }

  // ═════════════ Transférer ═════════════

  function openForward(cid, m) {
    const s = sheet('Transférer à');
    const chosen = new Set();
    const search = h('input', { type: 'search', placeholder: 'Rechercher', 'aria-label': 'Rechercher une conversation', autocomplete: 'off', autocapitalize: 'off' });
    const list = h('div', { class: 'list checks' });
    const send = h('button', { class: 'btn primary wide', type: 'button', text: 'Envoyer', disabled: true });
    const all = app.destinations();
    const draw = () => {
      const q = app.norm(search.value);
      const items = all.filter((c) => app.norm(c.title).includes(q)).map((c) => ({
        key: c.cid,
        sig: '',
        make: () => {
          const box = h('input', { type: 'checkbox', 'aria-label': c.title });
          box.checked = chosen.has(c.cid);
          box.addEventListener('change', () => {
            if (box.checked && chosen.size >= 5) { box.checked = false; toast('5 destinataires au plus'); return; }
            if (box.checked) chosen.add(c.cid); else chosen.delete(c.cid);
            send.disabled = chosen.size === 0;
            send.textContent = chosen.size > 1 ? `Envoyer (${chosen.size})` : 'Envoyer';
          });
          return h('label', { class: 'row' }, c.avatar(), h('span', { class: 'row-main' }, h('span', { class: 'row-name', text: c.title })), box);
        },
      }));
      if (!items.length) items.push(app.emptyItem('forward', 'Aucun résultat', 'Aucune conversation ne porte ce nom.'));
      app.reconcile(list, items);
    };
    search.addEventListener('input', draw);
    send.addEventListener('click', async () => {
      if (await busy(send, () => app.forward(cid, m, [...chosen]))) { s.close(); toast(chosen.size > 1 ? 'Message transféré' : 'Message transféré'); }
    });
    s.body.append(search, list, send);
    draw();
  }

  // ═════════════ Recherche dans la conversation ═════════════

  let hunt = null; // { q, hits, at }

  function openSearch() {
    if (!app.chat()) return;
    app.$('chat-search').hidden = false;
    const input = app.$('chat-search-input');
    input.value = '';
    hunt = { q: '', hits: [], at: -1 };
    count();
    input.focus();
  }

  function closeSearch() {
    hunt = null;
    app.$('chat-search').hidden = true;
  }

  function count(text) {
    const n = hunt.hits.length;
    app.$('chat-search-count').textContent = text ?? (!hunt.q ? '' : n ? `${n - hunt.at} sur ${n}` : 'Aucun résultat');
    app.$('chat-search-up').disabled = !hunt.q;
    app.$('chat-search-down').disabled = hunt.at >= n - 1;
  }

  function hits() {
    return app.messages().filter((m) => m.kind === 'text' && !m.deleted && app.norm(m.text).includes(hunt.q)).map((m) => m.id);
  }

  function search() {
    hunt.q = app.norm(app.$('chat-search-input').value);
    hunt.hits = hunt.q ? hits() : [];
    hunt.at = hunt.hits.length - 1;
    count();
    if (hunt.at >= 0) app.jumpTo(hunt.hits[hunt.at]);
  }

  /** Plus ancien. Arrivé au bout, on charge la suite de l'historique. */
  async function searchUp(button) {
    if (!hunt?.q) return;
    if (hunt.at > 0) { hunt.at -= 1; count(); app.jumpTo(hunt.hits[hunt.at]); return; }
    const mine = hunt;
    const first = hunt.hits[0];
    button.disabled = true;
    count('Recherche…');
    for (let i = 0; i < 12 && hunt === mine && !app.chat()?.done; i += 1) {
      await app.loadMore();
      if (hunt !== mine) return;
      const found = hits();
      const before = first ? found.indexOf(first) : found.length;
      if (before > 0) { hunt.hits = found; hunt.at = before - 1; count(); app.jumpTo(found[hunt.at]); return; }
    }
    if (hunt !== mine) return;
    hunt.hits = hits();
    hunt.at = hunt.hits.length ? 0 : -1;
    count();
    toast(app.chat()?.done ? 'Début de la conversation atteint' : 'Rien de plus dans les messages chargés. Appuie encore pour continuer.');
  }

  function searchDown() {
    if (!hunt || hunt.at >= hunt.hits.length - 1) return;
    hunt.at += 1;
    count();
    app.jumpTo(hunt.hits[hunt.at]);
  }

  // ═════════════ Thèmes et surnoms ═════════════

  function openThemes(cid) {
    const s = sheet('Thème');
    const now = app.conv(cid)?.theme || '';
    s.body.append(
      h('p', { class: 'fine', text: 'La couleur change pour toutes les personnes de la conversation.' }),
      h('div', { class: 'themes' }, THEMES.map(([id, name]) => h('button', {
        type: 'button', 'data-theme': id, 'aria-pressed': String(id === now), onclick: async (e) => {
          if (await busy(e.currentTarget, () => app.newRules(app.updateDoc(ref.conv(cid), { theme: id })))) { s.close(); toast(`Thème ${name}`); }
        },
      }, h('i'), name))));
  }

  function openNicknames(cid) {
    const c = app.conv(cid);
    if (!c || c.group) return;
    const s = sheet('Surnoms');
    const field = (uid, label) => {
      const id = `f-nick-${uid === c.other ? 'other' : 'me'}`;
      const input = h('input', { id, type: 'text', maxlength: 30, autocomplete: 'off', placeholder: app.nameOf(uid) });
      input.value = c.nick[uid] || '';
      return { uid, input, el: h('div', { class: 'form' }, h('label', { for: id, text: label }), input) };
    };
    const fields = [field(c.other, `Surnom de ${app.nameOf(c.other)}`), field(app.me(), 'Ton surnom')];
    s.body.append(
      h('p', { class: 'fine', text: 'Visibles par vous deux, dans cette conversation seulement. Laisse vide pour garder le vrai nom.' }),
      ...fields.map((f) => f.el),
      h('button', {
        class: 'btn primary wide', type: 'button', text: 'Enregistrer', onclick: async (e) => {
          const change = {};
          for (const f of fields) {
            const value = f.input.value.trim().replace(/\s+/g, ' ');
            if (value !== (c.nick[f.uid] || '')) change[`nick.${f.uid}`] = value || app.deleteField();
          }
          if (!Object.keys(change).length) { s.close(); return; }
          if (await busy(e.currentTarget, () => app.newRules(app.updateDoc(ref.conv(cid), change)))) { s.close(); toast('Surnoms enregistrés'); }
        },
      }));
  }

  // ═════════════ Notes (24 h) ═════════════

  function openMyNote(current) {
    const s = sheet('Ta note');
    const input = h('input', { type: 'text', maxlength: 60, placeholder: 'Une pensée à partager…', 'aria-label': 'Ta note', autocomplete: 'off' });
    input.value = current;
    const left = h('p', { class: 'fine' });
    const share = h('button', { class: 'btn primary wide', type: 'button', text: 'Partager' });
    const refresh = () => { left.textContent = `${60 - input.value.length} caractères restants`; share.disabled = !input.value.trim(); };
    const write = (note) => app.newRules(app.updateDoc(ref.user(app.me()), { note, noteAt: app.serverTimestamp(), updatedAt: app.serverTimestamp() }));
    input.addEventListener('input', refresh);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && !share.disabled) share.click(); });
    share.addEventListener('click', async () => { if (await busy(share, () => write(input.value.trim()))) { s.close(); toast('Note partagée pour 24 h'); } });
    s.body.append(
      h('div', { class: 'person' }, app.avatar(app.me(), 'l'), h('p', { class: 'fine', text: 'Elle s\'affiche en haut des messages de tes amis pendant 24 heures.' })),
      input, left, share,
      current && h('button', { class: 'btn wide danger', type: 'button', text: 'Supprimer la note', onclick: async (e) => { if (await busy(e.currentTarget, () => write(''))) { s.close(); toast('Note supprimée'); } } }) || '');
    refresh();
    input.focus();
  }

  function openFriendNote(uid, note) {
    const s = sheet(app.nameOf(uid), { cls: 'small' });
    s.body.append(
      h('div', { class: 'person' }, app.avatar(uid, 'l', { dot: true }), h('p', { class: 'person-name', text: note.text }), h('p', { class: 'fine', text: app.stampLabel(note.at) })),
      h('button', { class: 'btn primary wide', type: 'button', text: 'Répondre', onclick: () => { s.close(); app.openConversation(uid); } }));
  }

  // ═════════════ Qui a réagi ═════════════

  function openReactions(m, onremove) {
    const s = sheet('Réactions', { cls: 'small' });
    s.body.append(h('div', { class: 'list' }, [...m.reactions].map(([uid, emoji]) => h(uid === app.me() ? 'button' : 'div', {
      class: 'row', ...(uid === app.me() && { type: 'button', onclick: () => { s.close(); onremove(); } }),
    },
    app.avatar(uid, 's'),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-name', text: uid === app.me() ? 'Toi' : app.authorName(uid) }),
      uid === app.me() && h('span', { class: 'row-sub', text: 'Touche pour retirer' })),
    h('span', { class: 'reaction-mark', text: emoji })))));
  }

  return {
    openEmojis, openViewer, openGallery, openForward, openSearch, closeSearch, search, searchUp, searchDown,
    openThemes, openNicknames, openMyNote, openFriendNote, openReactions,
    themeName: (id) => THEMES.find((t) => t[0] === id)?.[1] || THEMES[0][1],
  };
}
