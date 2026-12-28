// VibeChat : appels audio et vidéo à deux.
//
// L'audio et la vidéo passent directement d'un appareil à l'autre (WebRTC).
// Firestore ne sert qu'à faire sonner et à échanger les deux descriptions
// techniques. Sans serveur relais (payant), certains réseaux mobiles ne peuvent
// pas se joindre : l'app le dit alors clairement.
//
// Ce module ne connaît pas l'état de app.js : tout ce dont il a besoin lui est
// donné par createCalls().

const RING_FOR = 40_000; // durée de la sonnerie
const CONNECT_FOR = 20_000; // délai pour établir la liaison directe
const SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

export function createCalls(app) {
  const { h, icon, toast } = app;
  let call = null; // appel en cours, un seul à la fois
  const handled = new Set(); // appels déjà refusés ou terminés

  // ───────────── Écran d'appel ─────────────

  function button(name, label, onclick, cls = '') {
    return h('button', { class: `call-btn ${cls}`, type: 'button', 'aria-label': label, title: label, onclick }, icon(name));
  }

  function openScreen() {
    const c = call;
    c.status = h('p', { class: 'call-status', role: 'status' });
    c.controls = h('div', { class: 'call-controls' });
    c.remote = h(c.kind === 'video' ? 'video' : 'audio', { autoplay: true, playsinline: true });
    c.self = h('video', { class: 'call-self', autoplay: true, playsinline: true, hidden: true });
    c.self.muted = true; // on ne s'entend pas soi-même
    c.unmute = h('button', { class: 'btn', type: 'button', text: 'Activer le son', hidden: true, onclick: () => c.remote.play().then(() => { c.unmute.hidden = true; }).catch(() => {}) });
    c.screen = h('dialog', { class: `call ${c.kind}`, 'aria-label': 'Appel' },
      c.remote,
      h('div', { class: 'call-who' }, app.avatar(c.other, 'xl'), h('p', { class: 'person-name', text: app.nameOf(c.other) }), c.status, c.unmute),
      c.self,
      c.controls);
    // Échap ou retour : on raccroche plutôt que de laisser un appel caché.
    c.screen.addEventListener('cancel', (e) => { e.preventDefault(); hangUp(); });
    document.body.append(c.screen);
    c.screen.showModal();
  }

  function say(text) {
    if (call) call.status.textContent = text;
  }

  function showControls() {
    const c = call;
    const mic = button('mic', 'Couper le micro', () => {
      const [track] = c.local.getAudioTracks();
      if (!track) return;
      track.enabled = !track.enabled;
      mic.replaceChildren(icon(track.enabled ? 'mic' : 'micOff'));
      mic.classList.toggle('off', !track.enabled);
      mic.setAttribute('aria-label', track.enabled ? 'Couper le micro' : 'Réactiver le micro');
    });
    const cam = button('video', 'Couper la caméra', () => {
      const [track] = c.local.getVideoTracks();
      if (!track) return;
      track.enabled = !track.enabled;
      cam.replaceChildren(icon(track.enabled ? 'video' : 'videoOff'));
      cam.classList.toggle('off', !track.enabled);
      cam.setAttribute('aria-label', track.enabled ? 'Couper la caméra' : 'Réactiver la caméra');
      c.self.hidden = !track.enabled;
    });
    c.controls.replaceChildren(mic, ...(c.kind === 'video' ? [cam] : []), button('phone', 'Raccrocher', () => hangUp(), 'red hang'));
  }

  // ───────────── Sonnerie ─────────────

  /** Deux notes répétées. Le navigateur peut la refuser tant qu'on n'a rien touché. */
  function ring(c, soft) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      c.tone = new Ctx();
      const beep = () => {
        if (c.tone.state !== 'running') { c.tone.resume().catch(() => {}); return; }
        [0, 0.28].forEach((delay, i) => {
          const osc = c.tone.createOscillator();
          const gain = c.tone.createGain();
          const t = c.tone.currentTime + delay;
          osc.frequency.value = i ? 660 : 520;
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.exponentialRampToValueAtTime(soft ? 0.04 : 0.16, t + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
          osc.connect(gain).connect(c.tone.destination);
          osc.start(t);
          osc.stop(t + 0.26);
        });
        if (!soft && navigator.vibrate) navigator.vibrate([200, 100, 200]);
      };
      beep();
      c.toneTimer = setInterval(beep, 2400);
    } catch { /* pas de sonnerie : l'écran d'appel suffit */ }
  }

  function quiet(c) {
    clearInterval(c.toneTimer);
    if (c.tone && c.tone.state !== 'closed') c.tone.close().catch(() => {});
    c.tone = null;
  }

  // ───────────── Liaison directe ─────────────

  async function openMedia(c) {
    const local = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: c.kind === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false,
    });
    if (call !== c) { local.getTracks().forEach((t) => t.stop()); return false; }
    c.local = local;
    if (c.kind === 'video') { c.self.srcObject = local; c.self.hidden = false; }
    return true;
  }

  function openPeer(c) {
    c.pc = new RTCPeerConnection({ iceServers: SERVERS });
    c.local.getTracks().forEach((t) => c.pc.addTrack(t, c.local));
    c.pc.addEventListener('track', (e) => {
      const [stream] = e.streams;
      if (!stream || c.remote.srcObject === stream) return;
      c.remote.srcObject = stream;
      c.remote.play().catch(() => { c.unmute.hidden = false; });
    });
    c.pc.addEventListener('connectionstatechange', () => {
      if (call !== c) return;
      const state = c.pc.connectionState;
      clearTimeout(c.dropTimer);
      if (state === 'connected') live(c);
      if (state === 'failed') hangUp('La liaison directe a échoué. Essayez tous les deux en Wi-Fi.');
      if (state === 'disconnected') {
        say('Reconnexion…');
        c.dropTimer = setTimeout(() => { if (call === c) hangUp('L\'appel a été coupé par le réseau.'); }, 10_000);
      }
    });
  }

  /** Attend les adresses réseau (2,5 s au plus) pour tout envoyer en une seule écriture. */
  function gathered(pc) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 2500);
      pc.addEventListener('icegatheringstatechange', () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); }
      });
    });
  }

  function live(c) {
    clearTimeout(c.connectTimer);
    quiet(c);
    if (!c.liveAt) {
      c.liveAt = Date.now();
      c.clock = setInterval(() => say(app.durationLabel(Date.now() - c.liveAt)), 1000);
    }
    c.screen.classList.add('live');
    say(app.durationLabel(Date.now() - c.liveAt));
  }

  function connecting(c) {
    quiet(c);
    clearTimeout(c.ringTimer);
    say('Connexion…');
    c.connectTimer = setTimeout(() => {
      if (call === c && !c.liveAt) hangUp('Vos deux réseaux n\'arrivent pas à se joindre directement. Essayez tous les deux en Wi-Fi.');
    }, CONNECT_FOR);
  }

  // ───────────── Appeler ─────────────

  /** « previous » : dernier appel connu de la conversation, à nettoyer s'il a été coupé net. */
  async function start(cid, other, kind, previous) {
    if (call) return;
    const c = { id: app.doc(app.collection(app.db, 'conversations', cid, 'calls')).id, cid, other, kind, mine: true, previousId: previous?.id };
    call = c;
    app.onStart();
    openScreen();
    say('Préparation…');
    showControlsWhenReady(c);
    try {
      if (!await openMedia(c)) return;
      openPeer(c);
      await c.pc.setLocalDescription(await c.pc.createOffer());
      await gathered(c.pc);
      if (call !== c) return;
      const batch = app.writeBatch(app.db);
      batch.set(app.ref.call(cid, c.id), { from: app.me(), kind, offer: c.pc.localDescription.sdp, answer: '', at: app.serverTimestamp() });
      if (previous && previous.state !== 'ended') batch.delete(app.ref.call(cid, previous.id));
      batch.update(app.ref.conv(cid), { call: { id: c.id, from: app.me(), kind, state: 'ringing', at: app.serverTimestamp() } });
      await batch.commit();
      if (call !== c) return;
      c.sent = true;
      app.onRing(cid, kind);
      showControls();
      say('Ça sonne…');
      ring(c, true);
      c.ringTimer = setTimeout(() => { if (call === c) hangUp('Pas de réponse.'); }, RING_FOR);
      c.off = app.onSnapshot(app.ref.call(cid, c.id), async (snap) => {
        const answer = snap.exists() ? snap.data().answer : '';
        if (call !== c || !answer || c.answered) return;
        c.answered = true;
        connecting(c);
        try {
          await c.pc.setRemoteDescription({ type: 'answer', sdp: answer });
        } catch (e) {
          console.warn('Réponse d\'appel illisible :', e);
          if (call === c) hangUp('L\'appel n\'a pas pu s\'établir.');
        }
      }, (e) => console.warn('Suivi de l\'appel arrêté :', e.code || e));
    } catch (e) {
      console.warn('Appel impossible :', e.name || e);
      if (call === c) hangUp(app.explain(e, kind === 'video' ? 'à la caméra et au micro' : 'au micro'));
    }
  }

  function showControlsWhenReady(c) {
    c.controls.replaceChildren(button('phone', 'Annuler l\'appel', () => hangUp(), 'red hang'));
  }

  // ───────────── Recevoir ─────────────

  function incoming(conv) {
    const { id, kind } = conv.call;
    call = { id, cid: conv.cid, other: conv.other, kind, mine: false, sent: true };
    const c = call;
    openScreen();
    say(kind === 'video' ? 'Appel vidéo' : 'Appel audio');
    c.controls.replaceChildren(
      button('phone', 'Refuser', () => hangUp(), 'red hang'),
      button(kind === 'video' ? 'video' : 'phone', 'Répondre', () => accept(c), 'green'),
    );
    ring(c, false);
    c.ringTimer = setTimeout(() => { if (call === c && !c.accepted) close(c, 'Appel manqué'); }, RING_FOR);
  }

  async function accept(c) {
    if (c.accepted) return;
    c.accepted = true;
    app.onStart();
    quiet(c);
    clearTimeout(c.ringTimer);
    say('Préparation…');
    showControlsWhenReady(c);
    try {
      if (!await openMedia(c)) return;
      const snap = await app.getDoc(app.ref.call(c.cid, c.id));
      if (call !== c) return;
      if (!snap.exists()) { close(c, 'L\'appel est déjà terminé.'); return; }
      openPeer(c);
      await c.pc.setRemoteDescription({ type: 'offer', sdp: snap.data().offer });
      await c.pc.setLocalDescription(await c.pc.createAnswer());
      await gathered(c.pc);
      if (call !== c) return;
      const batch = app.writeBatch(app.db);
      batch.update(app.ref.call(c.cid, c.id), { answer: c.pc.localDescription.sdp });
      batch.update(app.ref.conv(c.cid), { 'call.state': 'active' });
      await batch.commit();
      if (call !== c) return;
      showControls();
      if (!c.liveAt) connecting(c);
    } catch (e) {
      console.warn('Réponse impossible :', e.name || e);
      if (call === c) hangUp(app.explain(e, c.kind === 'video' ? 'à la caméra et au micro' : 'au micro'));
    }
  }

  // ───────────── Fin ─────────────

  /** Je mets fin à l'appel : l'autre est prévenu par la conversation. */
  function hangUp(reason = '') {
    const c = call;
    if (!c) return;
    if (c.sent) {
      const batch = app.writeBatch(app.db);
      batch.update(app.ref.conv(c.cid), { 'call.state': 'ended' });
      batch.delete(app.ref.call(c.cid, c.id));
      batch.commit().catch((e) => console.warn('Fin d\'appel non transmise :', e.code || e));
    }
    close(c, reason);
  }

  function close(c, reason) {
    if (call !== c) return;
    call = null;
    handled.add(c.id);
    quiet(c);
    for (const t of [c.ringTimer, c.connectTimer, c.dropTimer]) clearTimeout(t);
    clearInterval(c.clock);
    if (c.off) c.off();
    if (c.pc) c.pc.close();
    if (c.local) c.local.getTracks().forEach((t) => t.stop());
    c.remote.srcObject = null;
    c.self.srcObject = null;
    if (c.screen.contains(document.getElementById('toasts'))) document.body.append(document.getElementById('toasts'));
    if (c.screen.open) c.screen.close();
    c.screen.remove();
    if (reason) toast(reason);
    // Seule la personne qui appelle note l'appel, pour ne pas l'écrire deux fois.
    if (c.mine && c.sent) app.log(c.cid, c.kind, c.liveAt ? Date.now() - c.liveAt : 0);
  }

  /** Appelé à chaque nouvelle des conversations : sonnerie, réponse, fin. */
  function sync(convs) {
    if (call) {
      const now = convs.get(call.cid)?.call;
      if (now?.id === call.id) call.seen = true;
      const replaced = now && call.seen && now.id !== call.id && now.id !== call.previousId; // l'autre m'appelait au même moment
      if (now?.id === call.id && now.state === 'ended') {
        close(call, call.liveAt ? 'Appel terminé' : call.mine ? 'Appel refusé' : 'Appel manqué');
      } else if (now?.id === call.id && now.state === 'active' && !call.mine && !call.accepted) {
        close(call, 'Appel pris sur un autre appareil');
      } else if (replaced || !app.isFriend(call.other)) {
        close(call, 'Appel terminé');
      }
      if (call) return;
    }
    for (const conv of convs.values()) {
      const c = conv.call;
      if (!c || c.state !== 'ringing' || c.from === app.me() || handled.has(c.id)) continue;
      if (app.serverNow() - c.at > RING_FOR || !app.isFriend(conv.other)) continue;
      incoming(conv);
      return;
    }
  }

  window.addEventListener('pagehide', () => hangUp());

  return { start, sync, hangUp: () => hangUp(), active: () => Boolean(call) };
}
