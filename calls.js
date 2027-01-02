// VibeChat : appels audio et vidéo à deux.
//
// L'audio et la vidéo passent directement d'un appareil à l'autre (WebRTC).
// Firestore ne sert qu'à faire sonner et à échanger les descriptions techniques.
// Sans serveur relais (payant), certains réseaux mobiles ne peuvent pas se
// joindre : l'app le dit alors clairement.
//
// Un appel (« call ») et sa liaison (« link ») sont deux choses différentes. La
// liaison peut être refaite en plein appel sans que rien ne sonne : réseau qui
// change, app qui revient au premier plan, page rechargée, ou passage du téléphone
// à l'ordinateur. Chaque nouvelle liaison est numérotée (link.n) dans
// calls/{id} : la plus récente gagne, l'autre personne y répond toute seule.
//
// Ce module ne connaît pas l'état de app.js : tout ce dont il a besoin lui est
// donné par createCalls().

const RING_FOR = 40_000; // durée de la sonnerie
const CONNECT_FOR = 20_000; // délai pour établir la première liaison
const AWAY_FOR = 180_000; // l'autre est passé en arrière-plan ou sans réseau : on l'attend
const LEFT_FOR = 45_000; // l'autre a fermé ou rechargé la page : on l'attend moins longtemps
const RETRY = 14_000; // entre deux essais de liaison
const BEAT = 45_000; // l'appel se signale vivant, pour pouvoir être repris ailleurs
const BEAT_FOR = 130_000; // sans nouvelles depuis ce délai, il n'est plus proposé
const SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

export function createCalls(app) {
  const { h, icon, toast } = app;
  const dev = app.randomId().slice(0, 16); // cette page, le temps qu'elle est ouverte
  let call = null; // appel en cours ici, un seul à la fois
  let elsewhere = null; // appel en cours sur un autre de mes appareils
  let latest = new Map(); // dernières conversations connues
  const handled = new Set(); // appels déjà refusés ou terminés : ils ne sonnent plus

  // ───────────── Écran d'appel ─────────────

  function button(name, label, onclick, cls = '') {
    return h('button', { class: `call-btn ${cls}`, type: 'button', 'aria-label': label, title: label, onclick }, icon(name));
  }

  function openScreen() {
    const c = call;
    c.status = h('p', { class: 'call-status', role: 'status' });
    c.hint = h('p', { class: 'call-hint' });
    c.controls = h('div', { class: 'call-controls' });
    c.remote = h('video', { class: 'call-remote', autoplay: true, playsinline: true });
    c.self = h('video', { class: 'call-self', autoplay: true, playsinline: true, hidden: true });
    c.self.muted = true; // on ne s'entend pas soi-même
    c.unmute = h('button', { class: 'btn', type: 'button', text: 'Activer le son', hidden: true, onclick: () => playRemote(c) });
    c.top = h('div', { class: 'call-top', hidden: true },
      button('shrink', 'Réduire l\'appel et revenir à l\'app', () => shrink(), 'small'),
      h('span', { class: 'grow' }),
      c.pipBtn = button('pip', 'Image flottante par-dessus les autres apps', () => floatOut(c), 'small'),
      c.fitBtn = button('fit', 'Remplir ou adapter l\'image', () => { c.fill = !c.screen.classList.contains('fill'); fit(c); }, 'small'));
    c.screen = h('dialog', { class: 'call', 'aria-label': `Appel avec ${app.nameOf(c.other)}` },
      c.remote,
      c.self,
      h('div', { class: 'call-who' }, app.avatar(c.other, 'xl'), h('p', { class: 'person-name', text: app.nameOf(c.other) }), c.status, c.hint, c.unmute),
      c.top,
      c.controls);
    // Échap ou retour : l'appel continue en petit, on ne raccroche jamais par erreur.
    c.screen.addEventListener('cancel', (e) => { e.preventDefault(); shrink(); });
    for (const v of [c.remote, c.self]) for (const type of ['resize', 'loadedmetadata']) v.addEventListener(type, () => fit(c));
    // iPhone met parfois la vidéo en pause en revenant dans l'app.
    c.remote.addEventListener('pause', () => { if (call === c && c.liveAt) setTimeout(() => playRemote(c), 200); });
    setupDrag(c);
    document.body.append(c.screen);
    c.screen.showModal();
    look(c);
  }

  function say(c, text) {
    if (call === c && c.status.textContent !== text) c.status.textContent = text;
  }

  function playRemote(c) {
    if (!c.remote.srcObject) return;
    c.remote.play().then(() => { c.unmute.hidden = true; })
      .catch((e) => { if (e.name === 'NotAllowedError') c.unmute.hidden = false; });
  }

  /** Apparence selon les caméras allumées des deux côtés. */
  function look(c) {
    const seen = Boolean(c.peerCam && c.remote.srcObject);
    c.screen.classList.toggle('seen', seen); // je vois l'autre
    c.screen.classList.toggle('live', Boolean(c.liveAt));
    c.screen.classList.toggle('lost', Boolean(c.lostAt));
    c.self.hidden = !(c.cam || c.sharing);
    c.self.classList.toggle('mirror', !c.sharing && c.facing !== 'environment');
    if (c.self.hidden || !seen) c.screen.classList.remove('swap');
    c.top.hidden = !(c.mine || c.accepted);
    c.pipBtn.hidden = !seen || !canFloat(c);
    c.fitBtn.hidden = !seen;
    c.hint.textContent = c.lostAt ? '' : [
      c.peerPaused && c.peerHidden ? 'Sur une autre app : t\'entend, mais son micro est en pause' : c.peerHidden && 'En arrière-plan',
      c.peerMic === false && !(c.peerPaused && c.peerHidden) && 'Micro coupé',
      c.liveAt && c.wantsVideo && !seen && !c.peerHidden && 'Caméra coupée',
    ].filter(Boolean).join(', ');
    fit(c);
  }

  /**
   * Une image large (ordinateur) s'affiche large, une image haute (téléphone) reste
   * haute : on ne remplit l'écran que si presque rien n'est coupé.
   */
  function fit(c) {
    for (const v of [c.remote, c.self]) {
      const ratio = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 0;
      if (ratio) c.screen.style.setProperty(v === c.self ? '--self' : '--remote', ratio.toFixed(3));
    }
    const big = c.screen.classList.contains('swap') ? c.self : c.remote;
    const ratio = big.videoWidth && big.videoHeight ? big.videoWidth / big.videoHeight : 0;
    const area = c.screen.clientHeight ? c.screen.clientWidth / c.screen.clientHeight : 0;
    const kept = ratio && area ? Math.min(ratio, area) / Math.max(ratio, area) : 1;
    const auto = kept > 0.72;
    c.screen.classList.toggle('fill', c.screen.classList.contains('mini') || (c.fill ?? auto));
    if (c.screen.classList.contains('mini')) keepInside(c);
  }

  window.addEventListener('resize', () => { if (call) fit(call); });

  // ── Petite fenêtre flottante ──

  function shrink() {
    const c = call;
    if (!c || !(c.mine || c.accepted) || c.screen.classList.contains('mini')) return;
    const toasts = document.getElementById('toasts');
    if (c.screen.contains(toasts)) document.body.append(toasts);
    c.screen.close();
    c.screen.classList.add('mini');
    c.screen.show(); // non modale : toute l'app reste utilisable autour
    c.screen.setAttribute('tabindex', '0');
    document.activeElement?.blur();
    fit(c);
  }

  function expand() {
    const c = call;
    if (!c || !c.screen.classList.contains('mini')) return;
    c.screen.close();
    c.screen.classList.remove('mini');
    c.screen.style.left = '';
    c.screen.style.top = '';
    c.screen.showModal();
    fit(c);
  }

  function keepInside(c) {
    const { offsetWidth: w, offsetHeight: hgt } = c.screen;
    const x = c.spot ? c.spot.x : window.innerWidth - w - 12;
    const y = c.spot ? c.spot.y : 76;
    c.screen.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x))}px`;
    c.screen.style.top = `${Math.max(8, Math.min(window.innerHeight - hgt - 8, y))}px`;
  }

  /** Glisser la petite fenêtre, ou mon image. Un simple appui agrandit ou échange. */
  function setupDrag(c) {
    let drag = null;
    c.screen.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || e.button !== 0) return;
      const mini = c.screen.classList.contains('mini');
      const small = c.screen.classList.contains('swap') ? c.remote : c.self;
      if (!mini && e.target !== small) return;
      const el = mini ? c.screen : small;
      const at = el.getBoundingClientRect();
      drag = { el, mini, x: e.clientX, y: e.clientY, left: at.left, top: at.top, w: at.width, h: at.height, moved: false };
      c.screen.setPointerCapture(e.pointerId);
    });
    c.screen.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 8) return;
      drag.moved = true;
      if (drag.mini) {
        c.spot = { x: drag.left + dx, y: drag.top + dy };
        keepInside(c);
      } else {
        drag.el.style.transition = 'none';
        drag.el.style.translate = `${dx}px ${dy}px`;
      }
    });
    c.screen.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (!d.moved) {
        if (d.mini) expand();
        else { c.screen.classList.toggle('swap'); fit(c); }
      } else if (!d.mini) {
        // Mon image se range dans le coin le plus proche.
        d.el.style.translate = '';
        d.el.style.transition = '';
        const x = d.left + d.w / 2 + e.clientX - d.x;
        const y = d.top + d.h / 2 + e.clientY - d.y;
        c.screen.classList.toggle('self-left', x < window.innerWidth / 2);
        c.screen.classList.toggle('self-top', y < window.innerHeight / 2);
      }
    });
    c.screen.addEventListener('pointercancel', () => { if (drag?.el) drag.el.style.translate = ''; drag = null; });
    c.screen.addEventListener('keydown', (e) => {
      if (e.target === c.screen && c.screen.classList.contains('mini') && e.key === 'Enter') expand();
    });
  }

  // ── Image flottante du système, par-dessus les autres apps ──

  const canFloat = (c) => Boolean((document.pictureInPictureEnabled && c.remote.requestPictureInPicture)
    || c.remote.webkitSupportsPresentationMode?.('picture-in-picture'));

  async function floatOut(c) {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled && c.remote.requestPictureInPicture) await c.remote.requestPictureInPicture();
      else c.remote.webkitSetPresentationMode('picture-in-picture');
    } catch (e) {
      console.warn('Image flottante :', e.name || e);
      toast('L\'image flottante n\'est pas disponible pour l\'instant.');
    }
  }

  // ── Boutons ──

  function showControls(c) {
    const toggle = (name, offName, label, offLabel, on, run) => {
      const b = button(on() ? name : offName, on() ? label : offLabel, async () => {
        b.disabled = true;
        try { await run(); } finally { if (call === c) showControls(c); }
      }, on() ? '' : 'off');
      return b;
    };
    const mic = toggle('mic', 'micOff', 'Couper le micro', 'Réactiver le micro', () => c.mic, () => {
      c.mic = !c.mic;
      for (const t of c.local.getAudioTracks()) t.enabled = c.mic;
      tell(c);
    });
    const cam = videoSender(c.link) && toggle('video', 'videoOff', 'Couper la caméra', 'Activer la caméra', () => c.cam, () => setCam(c, !c.cam));
    const flip = c.cam && !c.sharing && c.cameras > 1 && button('flip', 'Retourner la caméra', () => flipCam(c));
    const share = videoSender(c.link) && !app.isIos && navigator.mediaDevices.getDisplayMedia && window.matchMedia('(hover: hover)').matches
      && button('screen', c.sharing ? 'Arrêter le partage d\'écran' : 'Partager mon écran', () => shareScreen(c), c.sharing ? 'off' : '');
    c.controls.replaceChildren(...[mic, cam, flip, share, button('phone', 'Raccrocher', () => hangUp(), 'red hang')].filter(Boolean));
  }

  function onlyHangUp(c, label) {
    c.controls.replaceChildren(button('phone', label, () => hangUp(), 'red hang'));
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

  // ───────────── Micro et caméra ─────────────

  const SOUND = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  // Aucune forme imposée : un ordinateur filme en large, un téléphone dans le sens
  // où on le tient.
  const SIGHT = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };

  async function openMedia(c) {
    const local = await navigator.mediaDevices.getUserMedia({
      audio: SOUND,
      video: c.kind === 'video' ? { ...SIGHT, facingMode: 'user' } : false,
    });
    if (call !== c) { local.getTracks().forEach((t) => t.stop()); return false; }
    c.local = local;
    c.mic = true;
    c.cam = c.kind === 'video';
    c.facing = 'user';
    watchTracks(c);
    if (c.cam) { c.self.srcObject = local; await countCameras(c); }
    look(c);
    return true;
  }

  async function countCameras(c) {
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      c.cameras = list.length;
      c.cameraIds = list.map((d) => d.deviceId).filter(Boolean);
    } catch { c.cameras = 1; }
  }

  /**
   * iPhone coupe lui-même le micro et la caméra d'une app web dès qu'on la quitte :
   * aucune ligne de code ne peut l'empêcher. Il le signale par « mute », puis les rend
   * au retour par « unmute ». On prévient donc l'autre personne dans les deux cas.
   */
  function watch(c, track) {
    track.addEventListener('ended', () => { if (call === c && document.visibilityState === 'visible') revive(c); });
    for (const type of ['mute', 'unmute']) track.addEventListener(type, () => { if (call === c && c.local.getTracks().includes(track)) tell(c); });
  }

  function watchTracks(c) {
    for (const t of c.local.getTracks()) watch(c, t);
  }

  /** Coupé par le système, pas par moi. */
  const held = (track) => Boolean(track && (track.muted || track.readyState === 'ended'));

  const videoSender = (link) => link?.video?.sender || null;

  /** Remplace ma vidéo partout, sans refaire la liaison. */
  async function putVideo(c, track) {
    for (const t of c.local.getVideoTracks()) if (t !== track) { c.local.removeTrack(t); t.stop(); }
    if (track && !c.local.getVideoTracks().includes(track)) c.local.addTrack(track);
    await Promise.all([c.link, c.next].map((l) => videoSender(l)?.replaceTrack(track)));
    c.self.srcObject = track ? new MediaStream([track]) : null;
    if (track) c.self.play().catch(() => {});
  }

  async function grabCamera(c, wanted) {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { ...SIGHT, ...wanted } });
    const [track] = stream.getVideoTracks();
    if (call !== c) { track.stop(); return null; }
    watch(c, track);
    return track;
  }

  async function setCam(c, on) {
    try {
      if (c.sharing) stopSharing(c);
      if (on) {
        const track = await grabCamera(c, { facingMode: c.facing || 'user' });
        if (!track) return;
        c.cam = true;
        c.wantsVideo = true;
        await putVideo(c, track);
        await countCameras(c);
      } else {
        c.cam = false;
        await putVideo(c, null); // le voyant de la caméra s'éteint vraiment
      }
    } catch (e) {
      console.warn('Caméra :', e.name || e);
      toast(app.explain(e, 'à la caméra'), 'error');
    }
    tell(c);
    if (call === c) look(c);
  }

  /** Avant ou arrière sur un téléphone, caméra suivante sur un ordinateur. */
  async function flipCam(c) {
    if (c.flipping) return;
    c.flipping = true;
    const before = c.facing;
    const [old] = c.local.getVideoTracks();
    const oldId = old?.getSettings().deviceId;
    const byFacing = Boolean(old?.getSettings().facingMode) || app.isIos;
    try {
      // Un téléphone n'ouvre qu'une caméra à la fois : l'ancienne s'arrête d'abord.
      if (old) { c.local.removeTrack(old); old.stop(); }
      c.facing = before === 'environment' ? 'user' : 'environment';
      let wanted = { facingMode: { ideal: c.facing } };
      if (!byFacing && c.cameraIds?.length > 1) {
        c.facing = 'user';
        wanted = { deviceId: { exact: c.cameraIds[(c.cameraIds.indexOf(oldId) + 1) % c.cameraIds.length] } };
      }
      const track = await grabCamera(c, wanted);
      if (track) await putVideo(c, track);
    } catch (e) {
      console.warn('Autre caméra indisponible :', e.name || e);
      c.facing = before;
      toast('L\'autre caméra n\'est pas disponible.', 'error');
      const back = await grabCamera(c, oldId ? { deviceId: oldId } : { facingMode: before }).catch(() => null);
      if (back) await putVideo(c, back);
      else if (call === c) { c.cam = false; await putVideo(c, null); tell(c); }
    } finally {
      c.flipping = false;
      if (call === c) { look(c); showControls(c); }
    }
  }

  async function shareScreen(c) {
    if (c.sharing) { const was = c.camBefore; stopSharing(c); await setCam(c, was); if (call === c) showControls(c); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } } });
      const [track] = stream.getVideoTracks();
      if (call !== c) { track.stop(); return; }
      c.camBefore = c.cam;
      c.cam = false;
      c.sharing = true;
      track.addEventListener('ended', () => { if (call === c && c.sharing) shareScreen(c); });
      await putVideo(c, track);
      tell(c);
      look(c);
      showControls(c);
    } catch (e) {
      if (e.name !== 'NotAllowedError') { console.warn('Partage d\'écran :', e.name || e); toast('Le partage d\'écran a échoué.', 'error'); }
    }
  }

  function stopSharing(c) {
    c.sharing = false;
    for (const t of c.local.getVideoTracks()) { c.local.removeTrack(t); t.stop(); }
  }

  /** De retour dans l'app : le système a pu couper le micro ou la caméra. */
  async function revive(c) {
    if (!c.local || c.reviving || c.flipping) return;
    c.reviving = true;
    try {
      const dead = (t) => !t || held(t);
      // iPhone les rend souvent tout seul, en une ou deux secondes. Les redemander trop
      // tôt peut laisser une caméra noire : on lui laisse d'abord sa chance.
      const waiting = () => c.local.getTracks().some((t) => t.muted && t.readyState === 'live');
      for (let i = 0; i < 10 && waiting(); i += 1) {
        await new Promise((ok) => { setTimeout(ok, 200); });
        if (call !== c || document.visibilityState !== 'visible') return;
      }
      const [voice] = c.local.getAudioTracks();
      if (dead(voice)) {
        const fresh = (await navigator.mediaDevices.getUserMedia({ audio: SOUND })).getAudioTracks()[0];
        if (call !== c) { fresh.stop(); return; }
        fresh.enabled = c.mic;
        watch(c, fresh);
        if (voice) { c.local.removeTrack(voice); voice.stop(); }
        c.local.addTrack(fresh);
        await Promise.all([c.link, c.next].map((l) => l?.audio?.sender.replaceTrack(fresh)));
      }
      if (c.cam && dead(c.local.getVideoTracks()[0])) {
        const track = await grabCamera(c, { facingMode: c.facing });
        if (track) await putVideo(c, track);
      }
    } catch (e) {
      console.warn('Micro ou caméra non repris :', e.name || e);
      if (call === c) toast('Ton micro ou ta caméra n\'a pas repris. Coupe-le puis réactive-le.', 'error');
    } finally {
      c.reviving = false;
      if (call === c) tell(c);
    }
  }

  // ───────────── Liaison directe ─────────────

  function newLink(c) {
    const pc = new RTCPeerConnection({ iceServers: SERVERS });
    const link = { pc, stream: new MediaStream(), born: Date.now(), n: 0, audio: null, video: null };
    // Petits messages directs : caméra, micro, arrière-plan, raccroché.
    link.dc = pc.createDataChannel('vibechat', { negotiated: true, id: 1 });
    link.dc.addEventListener('open', () => { if (call === c) tell(c, link); });
    link.dc.addEventListener('message', (e) => hear(c, link, e.data));
    pc.addEventListener('track', (e) => {
      link.stream.addTrack(e.track);
      // Une app plus ancienne n'annonce pas sa caméra : on regarde si l'image arrive.
      if (e.track.kind === 'video') e.track.addEventListener('unmute', () => { if (call === c && c.link === link && !link.told) { c.peerCam = true; look(c); } });
    });
    pc.addEventListener('connectionstatechange', () => {
      if (call !== c) return;
      const state = pc.connectionState;
      if (state === 'connected' && c.next === link) promote(c, link);
      else if (state === 'connected' && c.link === link) live(c);
      else if (c.link === link && c.liveAt && !c.moved && (state === 'failed' || state === 'disconnected')) {
        // L'autre change d'appareil : la nouvelle liaison arrive, inutile d'inquiéter.
        const soon = c.next && Date.now() - c.next.born < 6000;
        if (soon) setTimeout(() => { if (call === c && c.link === link) lost(c); }, 4000);
        else lost(c);
      }
      else if (c.link === link && !c.liveAt && state === 'failed') hangUp('La liaison directe a échoué. Essayez tous les deux en Wi-Fi.');
    });
    return link;
  }

  /** J'appelle, ou je refais la liaison : une place pour la voix, une pour l'image. */
  async function offer(c, link) {
    const [voice] = c.local.getAudioTracks();
    const [image] = c.local.getVideoTracks();
    const options = { direction: 'sendrecv', streams: [c.local] };
    link.audio = link.pc.addTransceiver(voice || 'audio', options);
    link.video = link.pc.addTransceiver(image || 'video', options);
    await link.pc.setLocalDescription(await link.pc.createOffer());
    await gathered(link.pc);
    return link.pc.localDescription.sdp;
  }

  async function answer(c, link, sdp) {
    await link.pc.setRemoteDescription({ type: 'offer', sdp });
    for (const t of link.pc.getTransceivers()) {
      const { kind } = t.receiver.track;
      link[kind] = t;
      t.direction = 'sendrecv';
      if (t.sender.setStreams) t.sender.setStreams(c.local);
      const track = c.local.getTracks().find((x) => x.kind === kind);
      if (track) await t.sender.replaceTrack(track);
    }
    await link.pc.setLocalDescription(await link.pc.createAnswer());
    await gathered(link.pc);
    return link.pc.localDescription.sdp;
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

  function drop(link) {
    if (link) link.pc.close();
  }

  /** La nouvelle liaison marche : elle remplace l'ancienne, l'écran ne bouge pas. */
  function promote(c, link) {
    const old = c.link;
    c.link = link;
    c.next = null;
    showStream(c);
    drop(old);
    live(c);
    showControls(c);
  }

  function showStream(c) {
    if (c.remote.srcObject !== c.link.stream) c.remote.srcObject = c.link.stream;
    playRemote(c);
  }

  function live(c) {
    clearTimeout(c.connectTimer);
    clearInterval(c.recoverTimer);
    c.recoverTimer = null;
    c.lostAt = 0;
    c.left = false;
    c.peerHidden = false;
    c.peerPaused = false;
    quiet(c);
    showStream(c);
    if (!c.liveAt) {
      c.liveAt = Date.now();
      c.clock = setInterval(() => { if (!c.lostAt) say(c, app.durationLabel(Date.now() - c.liveAt)); }, 1000);
      c.beatTimer = setInterval(() => beat(c), BEAT);
      beat(c);
      keepAwake(c);
      announce(c);
    }
    say(c, app.durationLabel(Date.now() - c.liveAt));
    look(c);
  }

  function beat(c) {
    if (app.serverNow() - (c.beatAt || 0) < BEAT - 5000) return; // l'autre vient de le faire
    c.beatAt = app.serverNow();
    app.updateDoc(app.ref.conv(c.cid), { 'call.beat': app.serverTimestamp() })
      .catch((e) => console.warn('Appel non signalé :', e.code || e));
  }

  // ── Messages directs entre les deux apps ──

  function tell(c, link = c.link, extra = {}) {
    if (link?.dc?.readyState !== 'open') return;
    const [voice] = c.local.getAudioTracks();
    const [image] = c.local.getVideoTracks();
    try {
      link.dc.send(JSON.stringify({
        cam: Boolean(c.cam || c.sharing) && !held(image), mic: c.mic && !held(voice), paused: c.mic && held(voice), hidden: document.visibilityState !== 'visible', since: c.liveAt ? Date.now() - c.liveAt : 0, ...extra,
      }));
    } catch { /* liaison qui se ferme */ }
  }

  function hear(c, link, raw) {
    if (call !== c) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    link.told = true;
    c.peerCam = m.cam === true;
    c.peerMic = m.mic !== false;
    c.peerHidden = m.hidden === true;
    c.peerPaused = m.paused === true;
    c.left = m.left === true;
    if (c.peerCam) c.wantsVideo = true;
    // Appel repris sur cet appareil : la durée continue au lieu de repartir de zéro.
    if (c.joined && c.liveAt && Number.isFinite(m.since) && m.since > Date.now() - c.liveAt) c.liveAt = Date.now() - m.since;
    if (c.left) lost(c);
    look(c);
  }

  // ───────────── Liaison perdue, retour dans l'app, autre appareil ─────────────

  function lost(c) {
    if (c.lostAt) return;
    c.lostAt = Date.now();
    look(c);
    clearInterval(c.recoverTimer);
    c.recoverTimer = setInterval(() => recover(c), 1000);
    recover(c);
  }

  function recover(c) {
    if (call !== c || !c.lostAt) return;
    const since = Date.now() - c.lostAt;
    const name = app.nameOf(c.other).split(/\s+/)[0];
    say(c, !navigator.onLine ? 'Pas de réseau, l\'appel reprendra…' : since < 9000 ? 'Reconnexion…' : `${name} a quitté l'app, l'appel l'attend…`);
    if (since > (c.left ? LEFT_FOR : AWAY_FOR)) { hangUp('L\'appel s\'est terminé : la liaison n\'est pas revenue.'); return; }
    // Chacun son tour : l'un essaie après 3 s, l'autre après 8 s.
    const first = app.me() < c.other ? 3000 : 8000;
    if (since < first || !navigator.onLine || document.visibilityState !== 'visible') return;
    if (c.next && Date.now() - c.next.born < RETRY) return;
    relink(c);
  }

  async function relink(c) {
    const link = newLink(c);
    drop(c.next);
    c.next = link;
    try {
      const sdp = await offer(c, link);
      if (call !== c || c.next !== link) return;
      const n = await app.runTransaction(app.db, async (tx) => {
        const d = await tx.get(app.ref.call(c.cid, c.id));
        if (!d.exists()) return 0;
        const next = (d.data().link?.n || 0) + 1;
        tx.update(app.ref.call(c.cid, c.id), { link: { n: next, by: app.me(), dev, offer: sdp, answer: '', at: app.serverTimestamp() } });
        return next;
      });
      if (call !== c) return;
      if (!n) { close(c, 'Appel terminé'); return; }
      link.n = n;
      c.seenN = Math.max(c.seenN, n);
      if (c.doc) onDoc(c, c.doc); // la réponse a pu arriver avant
    } catch (e) {
      console.warn('Nouvelle liaison impossible :', e.code || e.name || e);
      if (c.next === link) { c.next = { ...link, born: Date.now() - RETRY + 4000 }; }
      if (e.code === 'permission-denied' && call === c) {
        if (c.joined && !c.liveAt) close(c, 'Reprendre un appel attend la publication des nouvelles règles Firestore.');
      }
    }
  }

  function followDoc(c) {
    c.off = app.onSnapshot(app.ref.call(c.cid, c.id), (snap) => {
      if (call !== c || !snap.exists()) return;
      c.doc = snap.data();
      onDoc(c, c.doc);
    }, (e) => console.warn('Suivi de l\'appel arrêté :', e.code || e));
  }

  function onDoc(c, data) {
    // Première réponse à mon appel.
    if (c.mine && !c.joined && data.answer && !c.answered) {
      c.answered = true;
      connecting(c);
      c.link.pc.setRemoteDescription({ type: 'answer', sdp: data.answer }).catch((e) => {
        console.warn('Réponse d\'appel illisible :', e);
        if (call === c && !c.liveAt) hangUp('L\'appel n\'a pas pu s\'établir.');
      });
    }
    const l = data.link;
    if (!l) return;
    if (l.by !== app.me()) {
      if (l.n <= c.seenN) return;
      c.seenN = l.n;
      answerLink(c, l);
    } else if (l.dev === dev) {
      const link = c.next;
      if (l.answer && link && link.n === l.n && !link.answered) {
        link.answered = true;
        link.pc.setRemoteDescription({ type: 'answer', sdp: l.answer }).catch((e) => console.warn('Liaison refusée :', e.name || e));
      }
    } else if (l.n > c.seenN && l.answer) {
      c.seenN = l.n;
      moved(c);
    }
  }

  /** L'autre refait la liaison, ou a changé d'appareil : on répond sans rien montrer. */
  async function answerLink(c, l) {
    if (!c.local) return;
    const link = newLink(c);
    link.n = l.n;
    drop(c.next);
    c.next = link;
    try {
      const sdp = await answer(c, link, l.offer);
      if (call !== c || c.next !== link) return;
      await app.updateDoc(app.ref.call(c.cid, c.id), { 'link.answer': sdp });
    } catch (e) {
      console.warn('Réponse à la nouvelle liaison impossible :', e.code || e.name || e);
    }
  }

  /** L'appel continue sur un autre de mes appareils : celui-ci se retire en silence. */
  function moved(c) {
    if (c.local) c.local.getTracks().forEach((t) => { t.enabled = false; }); // pas d'écho entre les deux
    say(c, 'L\'appel continue sur ton autre appareil');
    c.lostAt = 0;
    clearInterval(c.recoverTimer);
    c.moved = true;
    setTimeout(() => close(c, 'L\'appel continue sur ton autre appareil'), 1500);
  }

  /** Reprend ici un appel en cours sur un autre de mes appareils, sans sonner. */
  async function takeOver(conv = elsewhere) {
    if (call || !conv?.call) return;
    const { id, kind, from } = conv.call;
    const c = { id, cid: conv.cid, other: conv.other, kind, mine: from === app.me(), joined: true, accepted: true, sent: true, seenN: 0, wantsVideo: kind === 'video' };
    call = c;
    setElsewhere(null);
    app.onStart();
    openScreen();
    say(c, 'Reprise de l\'appel…');
    onlyHangUp(c, 'Annuler');
    try {
      if (!await openMedia(c)) return;
      const d = await app.getDocFromServer(app.ref.call(c.cid, c.id));
      if (call !== c) return;
      if (!d.exists()) { close(c, 'L\'appel est déjà terminé.'); return; }
      c.seenN = d.data().link?.n || 0;
      followDoc(c);
      relink(c);
      let tries = 0;
      c.connectTimer = setInterval(() => {
        if (call !== c || c.liveAt) { clearInterval(c.connectTimer); return; }
        tries += 1;
        if (tries >= 3) { clearInterval(c.connectTimer); close(c, 'La reprise n\'a pas abouti. L\'appel continue peut-être sur ton autre appareil.'); } else relink(c);
      }, RETRY);
    } catch (e) {
      console.warn('Reprise impossible :', e.code || e.name || e);
      if (call === c) close(c, app.explain(e, kind === 'video' ? 'à la caméra et au micro' : 'au micro'));
    }
  }

  function setElsewhere(conv) {
    if (elsewhere === conv) return;
    elsewhere = conv;
    app.onElsewhere(conv);
  }

  // ── Garder l'appel en vie ──

  /** L'écran ne se verrouille pas tout seul pendant l'appel. */
  async function keepAwake(c) {
    try {
      if (!navigator.wakeLock || document.visibilityState !== 'visible' || (c.lock && !c.lock.released)) return;
      const lock = await navigator.wakeLock.request('screen');
      if (call === c) c.lock = lock; else lock.release();
    } catch { /* batterie faible, ou pas pris en charge */ }
  }

  /** Le système affiche l'appel et sait qu'un son est en cours. */
  function announce(c) {
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'play-and-record';
      if (!navigator.mediaSession) return;
      navigator.mediaSession.metadata = new MediaMetadata({ title: `Appel avec ${app.nameOf(c.other)}`, artist: 'VibeChat', artwork: [{ src: './icon-192.png', sizes: '192x192', type: 'image/png' }] });
      navigator.mediaSession.playbackState = 'playing';
      for (const [name, run] of [['hangup', () => hangUp()], ['enterpictureinpicture', () => { if (call?.peerCam) call.remote.requestPictureInPicture().catch(() => {}); }]]) {
        try { navigator.mediaSession.setActionHandler(name, run); } catch { /* action inconnue ici */ }
      }
    } catch { /* simple confort */ }
  }

  function unannounce() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'auto';
      if (!navigator.mediaSession) return;
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      for (const name of ['hangup', 'enterpictureinpicture']) try { navigator.mediaSession.setActionHandler(name, null); } catch { /* action inconnue ici */ }
    } catch { /* simple confort */ }
  }

  document.addEventListener('visibilitychange', () => {
    const c = call;
    if (!c?.liveAt) return;
    tell(c);
    if (document.visibilityState !== 'visible') { c.leftAt = Date.now(); return; }
    keepAwake(c);
    playRemote(c);
    const paused = c.mic && held(c.local.getAudioTracks()[0]);
    const away = Date.now() - (c.leftAt || Date.now());
    revive(c).then(() => {
      // Dit une fois par appel : sinon on croit avoir été entendu.
      if (call !== c || !paused || away < 2000 || c.told || held(c.local.getAudioTracks()[0])) return;
      c.told = true;
      toast('Micro réactivé. iPhone l\'a mis en pause pendant que tu étais sur une autre app.');
    });
    if (c.lostAt || c.link.pc.connectionState !== 'connected') {
      lost(c);
      if (!c.next || Date.now() - c.next.born > 5000) relink(c); // c'est moi qui reviens : j'essaie tout de suite
    }
  });

  window.addEventListener('online', () => {
    const c = call;
    if (c?.lostAt && document.visibilityState === 'visible') relink(c);
  });

  // Page fermée ou rechargée en plein appel : l'autre attend un peu, et l'appel peut
  // être repris. Avant que ça décroche, fermer annule l'appel.
  window.addEventListener('pagehide', () => {
    const c = call;
    if (!c) return;
    if (c.liveAt) tell(c, c.link, { left: true });
    else if (c.mine && !c.joined) hangUp();
  });

  // ───────────── Appeler ─────────────

  function connecting(c) {
    quiet(c);
    clearTimeout(c.ringTimer);
    say(c, 'Connexion…');
    c.connectTimer = setTimeout(() => {
      if (call === c && !c.liveAt) hangUp('Vos deux réseaux n\'arrivent pas à se joindre directement. Essayez tous les deux en Wi-Fi.');
    }, CONNECT_FOR);
  }

  /** « conv » : la conversation, dont le dernier appel peut être à reprendre ou à nettoyer. */
  async function start(cid, other, kind, conv) {
    if (call) { expand(); return; }
    if (elsewhere && elsewhere.cid === cid) { takeOver(); return; }
    const previous = conv?.call;
    const c = { id: app.doc(app.collection(app.db, 'conversations', cid, 'calls')).id, cid, other, kind, mine: true, previousId: previous?.id, seenN: 0, wantsVideo: kind === 'video' };
    call = c;
    setElsewhere(null);
    app.onStart();
    openScreen();
    say(c, 'Préparation…');
    onlyHangUp(c, 'Annuler l\'appel');
    try {
      if (!await openMedia(c)) return;
      c.link = newLink(c);
      const sdp = await offer(c, c.link);
      if (call !== c) return;
      const batch = app.writeBatch(app.db);
      batch.set(app.ref.call(cid, c.id), { from: app.me(), kind, offer: sdp, answer: '', at: app.serverTimestamp() });
      if (previous && previous.state !== 'ended') batch.delete(app.ref.call(cid, previous.id));
      batch.update(app.ref.conv(cid), { call: { id: c.id, from: app.me(), kind, state: 'ringing', at: app.serverTimestamp() } });
      await batch.commit();
      if (call !== c) return;
      c.sent = true;
      app.onRing(cid, kind);
      showControls(c);
      say(c, 'Ça sonne…');
      ring(c, true);
      c.ringTimer = setTimeout(() => { if (call === c) hangUp('Pas de réponse.'); }, RING_FOR);
      followDoc(c);
    } catch (e) {
      console.warn('Appel impossible :', e.name || e);
      if (call === c) hangUp(app.explain(e, kind === 'video' ? 'à la caméra et au micro' : 'au micro'));
    }
  }

  // ───────────── Recevoir ─────────────

  function incoming(conv) {
    const { id, kind } = conv.call;
    call = { id, cid: conv.cid, other: conv.other, kind, mine: false, sent: true, seenN: 0, wantsVideo: kind === 'video' };
    const c = call;
    openScreen();
    say(c, kind === 'video' ? 'Appel vidéo' : 'Appel audio');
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
    say(c, 'Préparation…');
    onlyHangUp(c, 'Annuler l\'appel');
    look(c);
    try {
      if (!await openMedia(c)) return;
      const snap = await app.getDoc(app.ref.call(c.cid, c.id));
      if (call !== c) return;
      if (!snap.exists()) { close(c, 'L\'appel est déjà terminé.'); return; }
      c.link = newLink(c);
      const sdp = await answer(c, c.link, snap.data().offer);
      if (call !== c) return;
      const batch = app.writeBatch(app.db);
      batch.update(app.ref.call(c.cid, c.id), { answer: sdp });
      batch.update(app.ref.conv(c.cid), { 'call.state': 'active' });
      await batch.commit();
      if (call !== c) return;
      followDoc(c);
      showControls(c);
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
    // Repris mais jamais relié ici : l'appel de l'autre appareil n'est pas coupé.
    if (c.moved || (c.joined && !c.liveAt)) { close(c, reason); return; }
    if (c.sent) {
      const batch = app.writeBatch(app.db);
      batch.update(app.ref.conv(c.cid), { 'call.state': 'ended' });
      batch.delete(app.ref.call(c.cid, c.id));
      batch.commit().catch((e) => console.warn('Fin d\'appel non transmise :', e.code || e));
      handled.add(c.id);
      c.over = true;
    }
    close(c, reason);
  }

  function close(c, reason) {
    if (call !== c) return;
    call = null;
    handled.add(c.id);
    quiet(c);
    for (const t of [c.ringTimer, c.connectTimer, c.recoverTimer, c.clock, c.beatTimer]) { clearTimeout(t); clearInterval(t); }
    if (c.off) c.off();
    drop(c.next);
    drop(c.link);
    if (c.local) c.local.getTracks().forEach((t) => t.stop());
    if (c.lock) c.lock.release().catch(() => {});
    unannounce();
    if (document.pictureInPictureElement === c.remote) document.exitPictureInPicture().catch(() => {});
    c.remote.srcObject = null;
    c.self.srcObject = null;
    const toasts = document.getElementById('toasts');
    if (c.screen.contains(toasts)) document.body.append(toasts);
    if (c.screen.open) c.screen.close();
    c.screen.remove();
    if (reason) toast(reason);
    // Seule la personne qui appelle note l'appel, pour ne pas l'écrire deux fois.
    const going = c.moved || (c.joined && !c.liveAt);
    if (going) sync(latest); // l'appel continue ailleurs : proposer aussitôt de le reprendre ici
    if (c.mine && c.sent && !going) app.log(c.cid, c.kind, c.liveAt ? Date.now() - c.liveAt : 0);
  }

  /** Appelé à chaque nouvelle des conversations : sonnerie, réponse, fin. */
  function sync(convs) {
    latest = convs;
    if (call) {
      const now = convs.get(call.cid)?.call;
      if (now?.id === call.id) { call.seen = true; call.beatAt = Math.max(call.beatAt || 0, now.beat || 0); }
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
    let going = null;
    for (const conv of convs.values()) {
      const c = conv.call;
      if (!c || !app.isFriend(conv.other)) continue;
      // Quelqu'un est en ligne avec mon compte, mais pas ici : proposer de continuer ici.
      if (c.state === 'active' && c.beat && app.serverNow() - c.beat < BEAT_FOR) going = conv;
      if (c.state !== 'ringing' || c.from === app.me() || handled.has(c.id)) continue;
      if (app.serverNow() - c.at > RING_FOR) continue;
      setElsewhere(null);
      incoming(conv);
      return;
    }
    setElsewhere(going);
  }

  return { start, sync, takeOver: () => takeOver(), hangUp: () => hangUp(), active: () => Boolean(call) };
}
