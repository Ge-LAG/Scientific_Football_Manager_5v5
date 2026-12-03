// Vue 3D de l'Arène : rendu Three.js, interpolation des instantanés serveur, prédiction du joueur local,
// caméras (3e personne, télé, tribune, but, ballon, joueur, libre, réalisateur automatique), effets et sons.
// Envoie les entrées du joueur via onInput et les demandes de changement de joueur via onSwitch.
import * as THREE from "three";
import { createStadium, createAvatar, createBall, createEffects } from "./visual/index.js";
import { createAvatarOverlays, createSpeechBubbles } from "./visual/overlays.js";
import { PSS_BRAND } from "./visual/brandTextures.js";
import { createBubbleMirror } from "../audio/bubbleMirror.js";
import { brandTagline } from "../../shared/brand.js";
import { createMatchAudio, eventAudioRoute, handoffEvents } from "../audio/matchAudio.js";
import { createInput, composeAim } from "./input.js";
import { controlsOf } from "./controls.js";
import { createPuVisuals } from "./puVisuals.js";
import { createCameraRig } from "./cameraRig.js";
import { createPipeline } from "./render/pipeline.js";
import { createQualityManager, createFrameDeferred, detectInitialQuality, normLevel, QUALITY_LEVELS, levelIndex } from "./render/quality.js";
import { createPerfOverlay } from "./render/perfOverlay.js";
import { createGpuTimer } from "./render/gpuTimer.js";
import { createEventTimeline } from "./render/eventTimeline.js";
import { createActionTracker, resolveAction, smoothYaw, ACTION_TIMING, SKILLS } from "./render/avatarState.js";
import { choreoLocal, dribbleLocal, blendBall } from "./render/ballChoreo.js";
import { goalReaction, joinRun, stoppageIdle, endReaction } from "./visual/avatar/celebrations.js";
import { TRAIL_STYLES, classifyShot, classifyPass, shotContext } from "./render/trailStyle.js";
import { createTurfMarks } from "./visual/turf.js";
import { createTeamPatternMarkers } from "./visual/teamPatterns.js";
import { goalReplay, createFeedbackGate, createTouchTracker } from "./render/matchMoments.js";
import { getPlayer, getPowerUp, defaultLoadout, withStats } from "../../shared/data/content.js";
import { buildCustomPlayer } from "../../shared/data/customChars.js";
import { FIELD, GOAL_PAUSE, statOf, stepMovement } from "../../shared/action/sim.js";
const slotPlayer = s => (s?.customChar ? buildCustomPlayer(s.customChar) : getPlayer(s?.charId));
import { reducedFxOn } from "../ui/reducedFx.js";
import { canvasFont, fontsReady } from "../ui/fonts.js";
import { registerPadOwner } from "../ui/padNav.js";
import { createSkillBuffer, createSlotCooldowns, skillCooldown } from "./skillAssist.js";
import { createInputLink, inputBits, routeFrameEdges, inputDue } from "./inputLink.js";
import fr from "../i18n/fr.js";
import en from "../i18n/en.js";

// libellés de l'écran géant et du ruban LED (langue de l'interface, français par défaut) : écran de repos (slogan),
// formules du ruban, bandeau « BUT ! » des LED
function jumboLabels(lang) {
  const c = lang === "en" ? en : fr;
  const t = k => c[k] ?? fr[k] ?? k;
  return { goal: t("arena.jumbo.goal"), replay: t("arena.replay"), halftime: t("mr.halftime").toUpperCase(), fullTime: t("mr.fullTime").toUpperCase(), live: t("arena.jumbo.live"), half: [t("arena.jumbo.half1"), t("arena.jumbo.half2")], ownGoal: t("arena.jumbo.ownGoal"),
    tagline: brandTagline(lang === "en" ? "en" : "fr"), led: [t("arena.led.goalDt"), t("arena.led.chem")] };
}
// répliques des joueurs (bulles) : libellé du journal accessible et ligne « Nom : « texte » » dans la langue
export function bubbleTexts(lang) {
  const c = lang === "en" ? en : fr;
  const tpl = c["comm.bubble"] ?? fr["comm.bubble"];
  return { label: c["comm.bubbles"] ?? fr["comm.bubbles"], line: (name, text) => tpl.split("{name}").join(name).split("{text}").join(text) };
}
// langue de l'interface : attribut lang du document (tenu à jour par le fournisseur i18n), sinon choix mémorisé
const uiLang = () => {
  try { const d = typeof document !== "undefined" ? document.documentElement?.lang : ""; if (d === "en" || d === "fr") return d; } catch { /* pas de document */ }
  try { return localStorage.getItem("ll.lang") === "en" ? "en" : "fr"; } catch { return "fr"; }
};

const INTERP_DELAY = 0.1; // s
// ralenti des buts (render/matchMoments.js) : célébration en direct d'abord, ralenti de l'action ensuite
const SKILL_ACTIONS = SKILLS;
// gestes dont le ballon est chorégraphié (ballon au pied / en main, puis rendu à la simulation)
const CHOREO = new Set([...SKILLS, "throw"]);
const RELEASES = new Set(["nutmeg", "wallpass", "throw"]); // le ballon part au contact
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

export function createArenaView(container, options) {
  let { slots, teams, mySlot, settings, onInput, onEvent, onHud, onSwitch, onMenu, onNotice, interactive = true, timeScale = null, interpDelay = INTERP_DELAY } = options; // timeScale/interpDelay : spectateur Manager (lecture accélérée)
  // l'anticrénelage, la tonalité et les ombres sont gérés par le pipeline de rendu (SMAA / MSAA selon la qualité)
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false });
  const auto = !settings.quality || settings.quality === "auto";
  const quality = auto ? detectInitialQuality(renderer) : normLevel(settings.quality);
  container.appendChild(renderer.domElement);
  const canvas = renderer.domElement; canvas.tabIndex = 0; canvas.style.outline = "none";
  // taille d'affichage = conteneur, quelle que soit la résolution interne (échelle adaptative, pixel ratio) : dans la
  // vue Stade 3D du Manager, la règle « .mv-pitch canvas { width: auto } » réduisait sinon le canevas à 60–85 %
  Object.assign(canvas.style, { display: "block", width: "100%", height: "100%" });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 400);
  const pipeline = createPipeline(renderer, scene, camera, { quality });
  const overlay = createPerfOverlay(container);
  let jumboLang = (options.lang || settings.lang || uiLang()) === "en" ? "en" : "fr";
  // marque (I3) : logo Pro Scientific Soccer (src/ui/brandCanvas.js) sur l'écran géant, le ruban LED et le rond central ;
  // remplaçable à chaud par setBrandDrawer
  const stadium = createStadium(scene, { quality, homeColor: teams[0].color, awayColor: teams[1].color, renderer, labels: jumboLabels(jumboLang), brand: options.brand || PSS_BRAND });
  // libellés de l'écran géant : suivent un changement de langue en cours de session (le fournisseur i18n tient à jour
  // l'attribut lang du document ; setLang reste disponible pour un branchement explicite)
  function setLang(l) { l = l === "en" ? "en" : "fr"; if (l === jumboLang) return; jumboLang = l; stadium.setLabels?.(jumboLabels(l)); mirror?.setLabel(bubbleTexts(l).label); }
  const langObs = typeof MutationObserver !== "undefined" ? new MutationObserver(() => setLang(uiLang())) : null;
  langObs?.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  const effects = createEffects(scene, { quality });
  const ball = createBall({ quality }); scene.add(ball.mesh); scene.add(ball.trail);
  ball.setEnvMap?.(stadium.environment);
  // son du match (W-058, intégration) : UN propriétaire par match — l'Arène crée le sien ; le Manager passe le sien
  // (options.audio), qui reste à lui (B1 : une seule chaîne de sons). Événements joués au temps de rendu : les sons
  // déduits des instantanés (passe, contrôle) attendent le délai d'interpolation et cèdent à une frappe arrivée entre-temps.
  const ownsAudio = !options.audio;
  const audio = options.audio || createMatchAudio({ teamOf: s => slots[s]?.team, cueDelayMs: interpDelay * 1000 });
  let audioReplay = false;
  // visibilité de la page : un événement joué en retard n'est encore entendu que si la page est restée visible pendant
  // tout son retard (retour sur l'onglet : pas de salve des sons accumulés, matchAudio.js eventAudioRoute)
  const pageHidden = () => typeof document !== "undefined" && document.hidden;
  let shownAt = pageHidden() ? performance.now() : -Infinity;
  const onVisibility = () => { if (!pageHidden()) shownAt = performance.now(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  const visibleFor = () => (pageHidden() ? 0 : (performance.now() - shownAt) / 1000);
  // images réellement rendues : mise en route (compilation des shaders) et à-coups du rendu (rendu logiciel : le processus
  // GPU peut retenir les images plusieurs secondes pendant que la page continue de recevoir les instantanés)
  let framesDone = 0, lastFrameAt = -Infinity;
  const AUDIO_STALL_MS = 400; // sans image depuis plus longtemps, la vue ne joue plus le son « à l'heure » (audioLive)
  const puVisuals = createPuVisuals(scene, effects);
  // qualité adaptative sur le temps de travail des images (B10) : on baisse vite, on remonte prudemment (jamais
  // au-dessus du choix du joueur) ; les avatars suivent (contour, ombre portée / ombre douce : B5)
  let avatars = [];
  const gpuTimer = createGpuTimer(renderer);
  // changements appliqués en tête de l'image suivante, juste avant son rendu : la qualité est échantillonnée après le
  // rendu, et redimensionner le canevas à ce moment effacerait l'image affichée (image noire)
  const qualityApply = createFrameDeferred(({ level, scale }) => {
    pipeline.setQuality(level); pipeline.setResolutionScale(scale); stadium.setQuality?.(level); effects.setQuality?.(level); ball.setQuality?.(level);
    applyAvatarQuality(level);
  });
  // 2,5 s de mise en route ignorées : envois de textures, environnement, premiers programmes (un pic de 32 ms de GPU
  // au coup d'envoi faisait descendre d'un niveau pour tout le match sur Iris Xe, mesure de l'étape 6)
  let qmOn = false; // la qualité adaptative mesure à partir du premier jeu (voir frame())
  const qualityLog = [], viewT0 = performance.now(); // diagnostic : changements de niveau { t (s depuis la création), level, scale, reason, mesures }
  const qm = createQualityManager({ initial: quality, max: quality, warmup: 2.5, onChange: s => {
    qualityApply.push(s);
    const m = qm?.stats || {};
    qualityLog.push({ t: +((performance.now() - viewT0) / 1000).toFixed(2), level: s.level, scale: s.scale, reason: s.reason, load: +(m.load || 0).toFixed(2), pacing: +(m.pacing || 0).toFixed(2), gpuMs: m.gpuMs == null ? null : +m.gpuMs.toFixed(1), workMs: +(m.workMs || 0).toFixed(1), fps: +(m.fps || 0).toFixed(1) });
    if (qualityLog.length > 40) qualityLog.shift();
  } });
  if (settings.adaptiveQuality === false) qm.lock(quality);
  const onF3 = e => { if (e.code === "F3") { e.preventDefault(); overlay.toggle(); } };
  window.addEventListener("keydown", onF3);
  const passRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 32), new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
  passRing.rotation.x = -Math.PI / 2; passRing.position.y = 0.03; passRing.visible = false; scene.add(passRing);
  // repère du joueur contrôlé (anneau au sol, suit le changement de joueur)
  const meRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending }));
  meRing.rotation.x = -Math.PI / 2; meRing.position.y = 0.035; meRing.visible = false; scene.add(meRing);
  let controls = controlsOf(settings);
  // perte inattendue du verrouillage (Échap du navigateur) : le menu s'ouvre ; un Échap reçu juste après ne le referme pas
  let ignoreMenuUntil = 0;
  const input = interactive ? createInput(canvas, { sensitivity: settings.sensitivity, invertY: settings.invertY, controls, reducedFx: reducedFxOn(settings), onNotice: n => options.onNotice?.(n),
    onLockLost: () => { if (alive && mySlot != null && !ended && !menuOpen) { setMenuOpen(true); ignoreMenuUntil = performance.now() + 300; } } }) : spectatorInput();
  // manette : réservée au jeu tant que le joueur joue (menu fermé) ; sinon elle navigue dans l'interface
  const padOwner = interactive ? registerPadOwner("view") : null;
  const skillBuf = createSkillBuffer(), skillCds = createSlotCooldowns();
  // gestes (tous les joueurs) : recharge estimée notée à la RÉCEPTION de l'événement, pas au rendu ni au ralenti ;
  // la page reçoit chaque événement une seule fois, dès son arrivée (onEvent)
  const pageOnEvent = onEvent;
  onEvent = ev => { if (ev?.type === "SKILL" && !ev.local) noteSkill(ev); pageOnEvent?.(ev); };

  // étiquette « pseudo » au-dessus des joueurs humains (utile en ligne)
  function tagSprite(text, color) {
    const c = document.createElement("canvas"); c.width = 256; c.height = 48; const g = c.getContext("2d");
    g.fillStyle = "rgba(5,8,20,.8)"; g.beginPath(); g.roundRect?.(2, 4, 252, 40, 12); g.fill?.(); if (!g.roundRect) g.fillRect(2, 4, 252, 40);
    g.strokeStyle = color; g.lineWidth = 3; g.strokeRect(4, 6, 248, 36);
    const label = () => { g.clearRect(8, 10, 240, 28); g.fillStyle = "rgba(5,8,20,.8)"; g.fillRect(8, 10, 240, 28); g.fillStyle = "#fff"; g.font = canvasFont(700, 24); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text.slice(0, 18), 128, 25); };
    label();
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    fontsReady([canvasFont(700, 24)]).then(ok => { if (ok && tex.image) { label(); tex.needsUpdate = true; } });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    sp.scale.set(1.6, 0.3, 1); sp.renderOrder = 10; return sp;
  }
  const dropTag = a => { if (a.tag) { a.group.remove(a.tag); a.tag.material.map.dispose(); a.tag.material.dispose(); a.tag = null; a.tagKey = ""; } };
  function refreshTag(a, s) {
    const key = s.human && s.pseudo && s.slot !== mySlot ? s.pseudo : "";
    if (key === a.tagKey) return;
    dropTag(a);
    if (key) { a.tag = tagSprite("👤 " + key, teams[s.team].color); a.tag.position.y = (slotPlayer(s)?.taille || 1.8) + 0.78; a.group.add(a.tag); a.tagKey = key; }
  }

  // avatars (reconstruits individuellement : personnage ou apparence modifiés) ; étiquettes de nom et marqueurs au sol
  // de tous les joueurs dans un calque instancié partagé (2 appels de dessin au lieu de 2 par joueur, budget A6)
  const overlays = createAvatarOverlays({ max: Math.max(10, slots.length), blob: normLevel(quality) !== "high" && normLevel(quality) !== "ultra" });
  scene.add(overlays.group);
  // répliques des joueurs (W-059 A3, I2) : bulle au-dessus de la tête (calque instancié : 1 appel de dessin quand une
  // bulle est visible, aucun sinon) + journal accessible (lecteurs d'écran) dans le conteneur de la vue
  const bubbles = createSpeechBubbles({ rows: 4 });
  scene.add(bubbles.mesh);
  const mirror = createBubbleMirror(container, { label: bubbleTexts(jumboLang).label });
  const bubbleLog = []; // diagnostic : dernières bulles { slot, text, ms, w }
  let patterns = null; // motifs d'équipe de l'option daltonisme (setTeamPatterns)
  // niveau courant appliqué aux avatars : contour masqué en « low », ombre portée en high / ultra, sinon ombre douce
  function applyAvatarQuality(level) {
    let blob = !avatars.length;
    for (const a of avatars) if (a?.setQuality?.(level)) blob = true;
    overlays.setBlob(blob);
  }
  const lookKey = s => JSON.stringify(s.look || s.customChar?.look || null);
  function makeAvatar(s, i) {
    const p = slotPlayer(s); const team = teams[s.team];
    const app = s.look || s.customChar?.look || undefined;
    // matériaux et géométrie du niveau initial (programmes déjà compilés), réglages du niveau courant (B5)
    const a = createAvatar(p, { teamColor: team.color, teamColor2: "#10131f", isKeeper: s.slot % 5 === 0, quality, appearance: app, ownOverlays: false });
    Object.assign(a, { slot: s.slot, charId: s.charId, team: s.team, lookKey: lookKey(s), tagKey: "", holdT: 0, ctl: null });
    a.setQuality?.(qm.level);
    overlays.setLabel(i, a.labelInfo); overlays.setMarkerColor(i, team.color);
    refreshTag(a, s); scene.add(a.group);
    return a;
  }
  function disposeAvatar(a) { scene.remove(a.group); dropTag(a); a.dispose(); }
  const swapLog = []; // diagnostic : avatars reconstruits lors d'un remplacement (durée de la reconstruction)
  const benchN = [4, 4]; // remplaçants assis sur chaque banc (setBench ; 4 par défaut)
  function syncAvatars(sl) {
    for (let i = 0; i < sl.length; i++) {
      const s = sl[i]; let a = avatars[i];
      if (a && a.charId !== s.charId) { // remplacement (Manager) : seul ce poste est reconstruit, à la même place
        const t0 = performance.now(), from = a.charId, pos = a.group.position.clone(), rot = a.group.rotation.y;
        disposeAvatar(a); a = avatars[i] = makeAvatar(s, i); a.group.position.copy(pos); a.group.rotation.y = rot;
        swapLog.push({ slot: i, from, to: s.charId, ms: +(performance.now() - t0).toFixed(1) }); if (swapLog.length > 12) swapLog.shift();
      }
      else if (!a) a = avatars[i] = makeAvatar(s, i);
      else if (a.lookKey !== lookKey(s)) { a.lookKey = lookKey(s); a.lblVis = undefined; if (a.setAppearance) a.setAppearance(s.look || s.customChar?.look || undefined); }
      refreshTag(a, s);
      a.setHighlight(i === mySlot);
    }
    applyAvatarQuality(qm.level);
  }
  syncAvatars(slots);

  // caméra initiale : derrière son joueur, face au but adverse
  const myTeam = () => (mySlot != null ? slots[mySlot].team : 0);
  input.state.yaw = myTeam() === 0 ? 0 : Math.PI;
  const rig = createCameraRig(camera, canvas, { interactive, mode: interactive ? settings.camera || "near" : settings.specCam || "auto" });
  // effets réduits : ni secousses, ni flashs plein écran, ni lignes de vitesse ; bloom plus doux (style néon conservé)
  let reducedFx = false;
  function applyFx(s) {
    reducedFx = reducedFxOn(s);
    input.setReducedFx?.(reducedFx); // vibrations dosées
    rig.setShake(!reducedFx);
    pipeline.setGrade({ bloomStrength: reducedFx ? 0.28 : null, chroma: reducedFx ? 0 : null, grain: reducedFx ? 0 : null });
  }
  applyFx(settings);

  // ── Instantanés ────────────────────────────────────────
  const buffer = []; let lastRecvLocal = 0, lastSnapT = 0, latest = null;
  const pred = { x: 0, z: 0, vx: 0, vz: 0, facing: 0, stamina: 100, ok: false };
  // événements joués au temps de rendu (B4) et début exact des gestes (B1, B2, B12) ; tous deux rejouables au ralenti
  const timeline = createEventTimeline({ keep: 12 });
  const tracker = createActionTracker({ keep: 10 });
  // marques du gazon (A5) : tirées du flux d'instantanés (rien de manqué sous rendu lent), posées au temps de rendu
  const turfMarks = createTurfMarks(); let pendingMarks = [];

  let replay = null; // { start, end, beginAt (horloge locale), team }
  let passFollow = null; // changement automatique après une passe : { until }
  // son et vibration des actions du joueur local donnés à la réception (le reste au rendu) ; auteur des CSC
  const feedback = createFeedbackGate();
  const touches = createTouchTracker(s => slots[s]?.team ?? -1);
  const ownAuthor = new WeakMap(); // événement GOAL contre son camp → place de l'auteur
  let clockSeen = false; // chrono fourni par la source (l'adaptateur Manager de la vague 1 envoie toujours 0)
  function pushSnapshot(snap, events) {
    // nouveau match (horloge de simulation repartie de zéro) : on repart d'un tampon vide, et d'un stade au calme
    // (dernier buteur, mode « BUT ! » de l'écran géant, foule, marques du gazon)
    if (latest && snap.t < latest.t - 0.5) {
      buffer.length = 0; timeline.reset(); tracker.reset(); turfMarks.reset(); pendingMarks = []; placedScars = []; scarReplay = null;
      ball.setTrailStyle("plain"); goalNow = null; replay = null; lastScorer = null; clockSeen = false; touches.reset();
      stadium.resetMatch?.();
    }
    const prev = buffer[buffer.length - 1] || null;
    buffer.push(snap); while (buffer.length > 2 && buffer[0].t < snap.t - 8) buffer.shift();
    tracker.observe(snap, prev, !!events?.length);
    for (const m of turfMarks.observe(snap, prev)) pendingMarks.push(m);
    for (const [ev, slot] of touches.observe(events, snap)) ownAuthor.set(ev, slot);
    if (snap.c > 0) clockSeen = true;
    latest = snap; lastRecvLocal = performance.now() / 1000; lastSnapT = snap.t;
    // son du match : CHAQUE instantané reçu (phases brèves comme le coup d'envoi jamais sautées sous rendu lent, sons de
    // contact déduits à la cadence du serveur) ; la pose d'écoute suit la caméra à chaque image (frame())
    audio.frame(snap);
    // la page (bandeau, fil du match, défis, commentaire) est prévenue dès réception ; effets et sons au rendu, sauf
    // le son et la vibration des actions du joueur local, donnés tout de suite
    // recharge des gestes (tous les joueurs) notée via onEvent (W-060)
    for (const ev of events || []) if (timeline.push(ev, snap.t)) {
      if (ev.type === "DRILL" && ev.slot === mySlot && mySlot != null) pred.ok = false; // mise en situation : son joueur replacé
      onEvent?.(ev); ownFeedbackNow(ev);
    }
    // onglet masqué : plus d'images (requestAnimationFrame suspendu) → les événements échus sont joués ici, à la
    // réception. L'image n'en garde que l'état (pas de salve d'effets au retour) ; le son part en direct (entendu si
    // « couper le son quand l'onglet est masqué » est désactivé, sinon le moteur est suspendu) — rien ne s'accumule
    if (pageHidden()) for (const e of timeline.due(renderClock())) handleEvent(e.ev, { late: true, soundLate: e.late, t: e.t });
    timeline.trim(snap.t); tracker.trim(snap.t);
  }
  function ownFeedbackNow(ev) {
    if (!interactive || mySlot == null || !alive || (typeof document !== "undefined" && document.hidden)) return;
    const fb = feedback.receipt(ev, mySlot); if (!fb) return;
    if (fb.sound) audio.event(ev); // son complet de l'événement tout de suite ; au rendu, le même id:type est ignoré
    if (fb.rumble) input.rumble?.(...fb.rumble);
    feedbackLog.push({ type: ev.type, t: ev.t, rt: renderClock(), sound: fb.sound?.[0] || null, rumble: !!fb.rumble, w: Math.round(performance.now()) }); if (feedbackLog.length > 20) feedbackLog.shift();
  }
  const feedbackLog = []; // diagnostic : retours immédiats donnés à la réception

  // positions AFFICHÉES (interpolées, prédites ou du ralenti) au moment où l'événement est joué
  const posOf = slot => { const a = avatars[slot]; return a && slot >= 0 ? new THREE.Vector3(a.group.position.x, 0.2, a.group.position.z) : null; };
  // opts.replay : rejoué pendant le ralenti (impacts seulement) ; opts.late : très en retard (onglet masqué…) :
  // seulement les changements d'état, sans salve d'effets ni de sons accumulés
  const firedLog = []; // diagnostic : derniers événements joués { type, t, rt, latest, replay, late }
  function handleEvent(ev, { replay: inReplay = false, late = false, soundLate = late, t: evT = ev.t } = {}) {
    firedLog.push({ type: ev.type, slot: ev.slot, t: evT, rt: inReplay ? null : renderClock(), latest: latest?.t ?? null, replay: inReplay, late, w: Math.round(performance.now()) }); if (firedLog.length > 40) firedLog.shift();
    // son : ralenti → sons du ballon seulement ; en retard → encore joué jusqu'à 4 s si la page est restée visible
    // (rendu lent : le klaxon d'un but n'est pas perdu), sinon muet comme les effets, sauf END (matchAudio.js eventAudioRoute)
    const route = eventAudioRoute(ev, { replay: inReplay, late: soundLate, lag: soundLate ? renderClock() - evT : 0, hidden: pageHidden(), visibleFor: visibleFor() });
    if (route === "replay") audio.replayEvent(ev); else if (route === "live") audio.event(ev);
    const pos = posOf(ev.slot) || new THREE.Vector3(ballPos.x, 0.2, ballPos.z);
    const color = ev.slot >= 0 ? slotPlayer(slots[ev.slot])?.color || "#fff" : "#fff";
    const mine = ev.slot === mySlot && mySlot != null && !inReplay;
    const fx = !late, live = !inReplay;
    // vibration déjà donnée à la réception (actions du joueur local) : pas une deuxième fois au rendu
    const given = live ? feedback.given(ev) : null;
    const rmb = !given?.rumble;
    const ballV = () => new THREE.Vector3(ballPos.x, ballPos.y, ballPos.z);
    switch (ev.type) {
      case "GOAL": {
        const gx = ev.team === 0 ? FIELD.HX : -FIELD.HX;
        if (inReplay) { effects.kickSpark(ballV(), "#ffffff"); break; } // le filet tremble seul (stadium.trackBall) ; replayEvent joue le filet
        // célébration du stade toujours jouée (B8) ; éclair de scène et flash plein écran retirés en effets réduits
        if (fx) { rig.shake(0.35); effects.goalExplosion(new THREE.Vector3(gx, 1.1, 0), teams[ev.team].color); }
        stadium.goal({ team: ev.team, color: teams[ev.team].color, side: gx > 0 ? 1 : -1, reduced: reducedFx || late }); if (!reducedFx && fx) pipeline.flash?.(teams[ev.team].color, 0.2);
        // buteur affiché : contre son camp (slot −1), l'auteur suivi au fil des touches, sinon « CSC » seul
        const author = ev.slot >= 0 ? ev.slot : ownAuthor.get(ev) ?? -1;
        lastScorer = author >= 0 ? { name: slotPlayer(slots[author])?.nom || "", team: slots[author]?.team ?? ev.team, own: !!ev.own }
          : ev.own ? { name: "", team: 1 - ev.team, own: true } : null;
        stadium.netImpact?.(Math.sign(gx), new THREE.Vector3(gx, ballPos.y || 1, ballPos.z));
        if (fx && mySlot != null && slots[mySlot].team === ev.team) input.rumble?.(0.8, 0.6, 450);
        // célébrations déterministes : identifiant du but de la simulation (identique sur tous les écrans, B3)
        goalNow = { key: Number.isFinite(ev.id) ? ev.id : Math.round((evT || 0) * 10), team: ev.team, scorer: ev.slot ?? -1, t: evT };
        // ev.ts : échelle de présentation du Manager accéléré (×2/×4) ; absente dans l'Arène (1) : la fenêtre et la vitesse
        // du ralenti restent exprimées en temps de JEU (goalReplay)
        if (options.replays !== false && fx) replay = { ...goalReplay(ev, evT, performance.now() / 1000), team: ev.team, gx };
        rig.onGoal(ev.slot, ev.team);
        break;
      }
      case "SHOT": {
        // traînée selon le type de frappe (aussi au ralenti) : enveloppée, puissante (anneau de choc et étincelles), neutre
        const kind = ev.slot >= 0 ? shotStyle(ev, evT) : "plain";
        if (!late) ball.setTrailStyle(kind);
        firedLog[firedLog.length - 1].style = kind; // diagnostic : style de traînée choisi
        const tint = kind === "plain" ? "#ffffff" : TRAIL_STYLES[kind].color;
        if (fx) {
          effects.kickSpark(pos, tint);
          if (kind === "power") { effects.ring(new THREE.Vector3(ballPos.x, 0.05, ballPos.z), tint, { radius: 1.8, duration: 0.35, bright: 2.2 }); effects.sparks?.(ballV(), tint, { count: 18, speed: 7 }); }
        }
        if (ev.power > 24 && fx && live) rig.shake(0.12); if (mine && fx && rmb) input.rumble?.(0.35, 0.5, 110); if (live) rig.onShot(ev.slot);
        break;
      }
      case "SAVE": if (fx) effects.ring(pos, "#00F0FF", { radius: 2, duration: 0.6 }); break;
      case "TACKLE": if (fx) { effects.burst(pos, "#8B5CF6", { count: 18, speed: 3 }); effects.dust?.(pos); effects.sparks?.(pos.clone().setY(0.6), "#FFFFFF", { count: 10 }); } if (fx && live && rmb) { if (ev.victim === mySlot) input.rumble?.(0.9, 0.4, 220); else if (mine) input.rumble?.(0.4, 0.3, 120); } break;
      case "POWERUP": {
        if (!fx) break;
        effects.ring(pos, color, { radius: 4, duration: 0.9 }); effects.burst(pos, color, { count: 40, speed: 5, up: 3 }); if (mine && rmb) input.rumble?.(0.3, 0.7, 180);
        if (ev.effect === "shockwave") { (effects.shockwave || effects.ring)(pos, "#FFFFFF", { radius: 4.5, duration: 0.5 }); effects.dust?.(pos); if (live) rig.shake(0.18); for (const h of ev.hit || []) { const q = posOf(h); if (q) effects.burst(q, color, { count: 12, speed: 3, up: 1.5 }); } }
        if (ev.effect === "freezeNearest" && ev.victim >= 0) { const q = posOf(ev.victim); if (q) { effects.burst(q.setY(1), "#BFEFFF", { count: 36, speed: 2.2, up: 1.2, size: 1.2, gravity: -1 }); effects.ring(q.setY(0.1), "#9FE8FF", { radius: 1.3, duration: 1.4 }); } if (live && rmb && ev.victim === mySlot) input.rumble?.(0.6, 0.6, 300); }
        if (ev.effect === "dash") { effects.burst(pos, color, { count: 24, speed: 4, up: 0.4, drag: 2 }); effects.dust?.(pos); }
        break;
      }
      case "FIREWALL": if (fx) effects.ring(pos, "#39FF14", { radius: 3.2, duration: 0.7 }); break;
      case "POST": if (fx) { effects.kickSpark(ballV(), "#ffffff"); if (live) rig.shake(0.1); } break;
      case "BOUNCE": if (fx) { stadium.glassImpact?.({ x: ballPos.x, y: ballPos.y, z: ballPos.z }, (ev.v || 3) / 8); } break;
      case "SECOND_HALF": goalNow = null; break;
      case "KICKOFF": goalNow = null; break;
      case "CALL": if (fx) effects.ring(pos, "#FFD700", { radius: 1.4, duration: 0.5 }); break;
      case "SKILL": if (fx) {
        const mv = ev.move;
        if (mv === "rainbow") {
          effects.burst(pos, "#FF00E5", { count: reducedFx ? 12 : 28, speed: 3.4, up: 2.2 });
          if (!reducedFx) { effects.ring(pos.clone().setY(0.06), "#FFD700", { radius: 1.35, duration: 0.55 }); effects.sparks?.(pos.clone().setY(0.9), "#00F0FF", { count: 14, speed: 3.2, up: 2.6, life: 0.55, gravity: 4.5, bright: 2.4 }); }
        } else if (mv === "elastico") {
          effects.burst(pos, "#00F0FF", { count: reducedFx ? 10 : 24, speed: 3.6, up: 0.7 });
          if (!reducedFx) { effects.ring(pos.clone().setY(0.05), "#00F0FF", { radius: 1.15, duration: 0.42 }); effects.sparks?.(pos, "#B8FF00", { count: 10, speed: 3.8, up: 0.6, life: 0.35, gravity: 3, bright: 2.0 }); }
        } else if (mv === "fakeshot") {
          effects.burst(pos, "#FFD700", { count: reducedFx ? 10 : 20, speed: 2.8, up: 0.5 });
          effects.dust?.(pos);
          if (!reducedFx) effects.ring(pos.clone().setY(0.05), "#FFD700", { radius: 1.05, duration: 0.38 });
        } else if (mv === "nutmeg") {
          effects.burst(pos, "#B8FF00", { count: reducedFx ? 10 : 20, speed: 3.2, up: 0.4 });
          if (!reducedFx) effects.sparks?.(pos, "#FFD700", { count: 10, speed: 3.5, up: 0.4, life: 0.4, gravity: 3, bright: 2.2 });
        } else {
          effects.burst(pos, color, { count: mv === "roulette" ? (reducedFx ? 12 : 24) : 14, speed: 2.6, up: 0.5 });
          if (mv === "roulette" && !reducedFx) effects.ring(pos.clone().setY(0.05), color, { radius: 1.1, duration: 0.45 });
          if (mv === "wallkick" || mv === "wallpass") effects.dust?.(pos);
        }
      } break;
      case "FREEKICK": case "PENALTY": if (fx) { effects.ring(new THREE.Vector3(ev.x ?? pos.x, 0.05, ev.z ?? pos.z), ev.type === "PENALTY" ? "#FF3366" : "#FFD700", { radius: 1.2, duration: 1.2 }); } break;
      case "DRILL": if (fx && pos) effects.ring(pos.setY(0.05), "#39FF14", { radius: 1.6, duration: 0.8 }); break; // entraînement : mise en situation (W-050)
    }
    // réactions du public par équipe (anticipation, joie, consternation, sifflets, applaudissements…)
    if (live) stadium.crowdEvent?.(ev, { teamOf: s => slots[s]?.team ?? -1, x: pos.x });
  }

  // horloge d'interpolation (temps de simulation affiché), figée en pause
  const renderClock = () => pausedRt ?? lastSnapT + (performance.now() / 1000 - lastRecvLocal) - interpDelay;
  // état interpolé au temps de rendu (ou au temps du ralenti)
  function sample(rtOverride) {
    if (!buffer.length) return null;
    const rt = rtOverride ?? renderClock();
    let a = buffer[0], b = buffer[buffer.length - 1];
    for (let i = buffer.length - 1; i > 0; i--) if (buffer[i - 1].t <= rt) { a = buffer[i - 1]; b = buffer[i]; break; }
    const k = b.t > a.t ? Math.max(0, Math.min(1.2, (rt - a.t) / (b.t - a.t))) : 1;
    return { a, b, k, rt };
  }

  // effet Arène actif d'un joueur (bits des power-ups actifs → sélection du slot)
  const loadoutOf = i => slots[i]?.loadout || defaultLoadout(slots[i]?.charId);
  const activeEffect = (i, P) => { const m = P?.[12] || 0; const lo = loadoutOf(i); for (let k = 0; k < lo.length; k++) if (m & (1 << k)) return getPowerUp(lo[k])?.arena?.effect; return null; };
  // tous les effets actifs (deux power-ups possibles)
  const effectsOf = (i, P) => { const m = P?.[12] || 0, lo = loadoutOf(i), out = []; for (let k = 0; k < lo.length; k++) if (m & (1 << k)) { const e = getPowerUp(lo[k])?.arena?.effect; if (e) out.push(e); } return out; };
  // type de frappe d'un tir : power-ups actifs du tireur (juste avant ou au départ) et charge juste avant le départ
  const shotStyle = (ev, evT) => classifyShot({ ...shotContext(buffer, ev.slot, evT, effectsOf), power: ev.power });
  // marques au sol (A5) : sillon d'un tacle glissé, empreinte d'un plongeon, dérapage (visual/turf.js), posées quand
  // l'horloge d'affichage atteint leur temps (une seule fois : jamais rejouées au ralenti)
  const scarLog = []; // diagnostic : dernières marques { kind, x, z, t }
  // marques récentes (réversibles) : pendant le ralenti d'un but, celles laissées après l'instant rejoué sont retirées
  // puis reposées quand le ralenti les atteint (un sillon n'apparaît plus avant la glissade rejouée)
  let placedScars = [], scarReplay = null; // [{ m, tok, hidden }], ralenti pour lequel des marques sont retirées
  const placeScar = m => (stadium.scarUndoable ? stadium.scarUndoable(m) : stadium.scar?.(m) ? true : null);
  function flushMarks(rt) {
    if (!pendingMarks.length || !Number.isFinite(rt)) return;
    const keep = [];
    for (const m of pendingMarks) {
      if (m.t > rt) { keep.push(m); continue; }
      const tok = placeScar(m);
      if (tok) {
        scarLog.push({ kind: m.kind, x: +m.x.toFixed(2), z: +m.z.toFixed(2), t: +m.t.toFixed(2) }); if (scarLog.length > 30) scarLog.shift();
        placedScars.push({ m, tok, hidden: false });
      }
    }
    pendingMarks = keep;
    while (placedScars.length && placedScars[0].m.t < rt - 15) placedScars.shift(); // au-delà de la fenêtre des ralentis
  }
  // ralenti en cours (rt : temps rejoué) ou terminé (null) : retire, repose
  function replayScars(rt) {
    if (rt != null && replay && scarReplay !== replay) {
      restoreScars(); scarReplay = replay;
      for (let i = placedScars.length - 1; i >= 0; i--) { const p = placedScars[i]; if (p.m.t > replay.start && p.tok && p.tok !== true) { stadium.unscar?.(p.tok); p.hidden = true; } }
    }
    if (rt == null) { if (scarReplay) { restoreScars(); scarReplay = null; } return; }
    for (const p of placedScars) if (p.hidden && p.m.t <= rt) { p.tok = placeScar(p.m); p.hidden = false; }
  }
  function restoreScars() { for (const p of placedScars) if (p.hidden) { p.tok = placeScar(p.m); p.hidden = false; } }

  // ── Répliques des joueurs (I2) ──────────────────────────
  const lipLog = []; // diagnostic : dernières impulsions { slot, s, w }
  function showBubble(slot, text, ms = 1500) {
    if (!alive || !Number.isInteger(slot) || !slots[slot] || typeof text !== "string") return false;
    const txt = text.replace(/\s+/g, " ").trim().slice(0, 90);
    if (!txt) return false;
    const s = slots[slot], dur = Math.max(400, Math.min(6000, Number(ms) || 1500));
    bubbles.show(slot, txt, dur, performance.now() / 1000, { color: teams[s.team]?.color || "#00F0FF" });
    mirror.show(bubbleTexts(jumboLang).line(slotPlayer(s)?.nom || "", txt));
    bubbleLog.push({ slot, text: txt, ms: dur, w: Math.round(performance.now()) }); if (bubbleLog.length > 20) bubbleLog.shift();
    return true;
  }
  function lipPulse(slot, strength = 1) {
    const av = Number.isInteger(slot) ? avatars[slot] : null;
    if (!alive || !av?.mouthPulse) return false;
    av.mouthPulse(strength);
    lipLog.push({ slot, s: +(+strength || 0).toFixed(2), w: Math.round(performance.now()) }); if (lipLog.length > 30) lipLog.shift();
    return true;
  }

  // ── Boucle ──────────────────────────────────────────────
  let ctxPress = false, predPauseUntil = 0, replayPrevRt = null, wasReplay = false, cometAcc = 0;
  let raf = 0, sleepTimer = 0, last = performance.now(), alive = true, inputAcc = 0, hudAcc = 0, lastInputSent = null, fpsAcc = 0, fpsN = 0, lastFps = 60, switchAcc = 0, pendingEdges = new Set();
  const ballPos = new THREE.Vector3(), ballVel = new THREE.Vector3();
  let menuOpen = false, boardOpen = false, ended = false;
  let bloomScale = 1; const _camDir = new THREE.Vector3();
  // pause (solo) : l'image reste figée au temps de rendu du moment, sans prédiction ; à la reprise l'horloge
  // d'interpolation repart de ce même instant (pas de saut)
  let pausedRt = null;
  function setMenuOpen(v) {
    v = !!v; if (v === menuOpen || (v && ended)) return; // après la fin : plus de menu (onglet masqué sur l'écran de fin…)
    menuOpen = v; input.setUiMode?.(menuOpen || ended);
    if (v) { input.unlock(); skillBuf.clear(); } else { input.suppressHeld?.(); if (!ended) input.lock(); } // touches encore enfoncées : sans effet
    updatePadOwner();
    onMenu?.(v);
    // HUD mis à jour tout de suite (pas à la prochaine image) : « Reprendre » ferme le menu au clic même si l'image
    // tarde (rendu lent, onglet ralenti) ; Échap / perte du verrouillage l'ouvrent aussitôt (smoke M7)
    if (latest) { hudAcc = 0; onHud?.(hudState()); }
  }
  const updatePadOwner = () => padOwner?.set(alive && mySlot != null && !menuOpen && !ended);
  updatePadOwner();
  // liaison avec le serveur (inputLink.js) : renvoi de l'entrée maintenue toutes les 150 ms, même entre deux images
  // (rendu lent : le tir chargé ou le sprint ne sont pas relâchés faute de nouvelles, smoke M3) ; entrée neutre (idle)
  // si l'onglet est masqué, la page quittée, le match fini ou la vue fermée (B4). L'onglet masqué ouvre aussi le menu
  // (et la pause en solo) : onHidden plus bas, enregistré après la liaison, donc l'entrée neutre part d'abord
  const link = interactive ? createInputLink({ send: m => onInput(m), canSend: () => alive && mySlot != null, keepAliveOn: () => !ended,
    onNeutral: msg => { lastInputSent = JSON.stringify(msg); pendingEdges = new Set(); skillBuf.clear(); } }) : null;
  // geste d'un joueur : recharge estimée, comptée depuis l'instant du geste ; celle de son joueur alimente l'anneau
  // du HUD et le tampon d'appui, celles des autres servent au changement de joueur (setMySlot)
  function noteSkill(ev) {
    const slot = ev.slot, L = latest?.p?.[slot], s = slots[slot]; if (!L || !s) return;
    const lo = loadoutOf(slot); const mask = L[12] || 0;
    const fakeP = { char: withStats(slotPlayer(s), s.stats), stamina: L[5], team: s.team, pus: lo.map((id, k) => ({ def: getPowerUp(id), until: mask & (1 << k) ? 1e9 : 0 })) };
    const len = skillCooldown(ev.move, statOf(fakeP, "Dribble", { time: 0, auras: [], slows: [] }));
    const end = (Number.isFinite(ev.t) ? ev.t : latest.t) + len;
    skillCds.note(slot, end, len);
    if (slot === mySlot && mySlot != null) skillBuf.cooldown(end, len);
  }
  // temps de simulation estimé à l'arrivée au serveur d'un message envoyé maintenant : l'instantané a voyagé ~rtt/2,
  // le message voyagera encore ~rtt/2
  const serverNow = () => (latest ? lastSnapT + (performance.now() / 1000 - lastRecvLocal) + (options.getRtt?.() || 0) : 0);
  function setPaused(v) {
    const now = performance.now() / 1000;
    if (v && pausedRt == null) pausedRt = lastSnapT + (now - lastRecvLocal) - interpDelay;
    else if (!v && pausedRt != null) { lastRecvLocal = now - (pausedRt + interpDelay - lastSnapT); pausedRt = null; lastInputSent = null; }
  }
  const onHidden = () => { if (document.hidden && interactive && mySlot != null) setMenuOpen(true); }; // onglet masqué : menu (et pause en solo)
  document.addEventListener("visibilitychange", onHidden);

  function frame(nowMs) {
    if (!alive) return;
    const frameStart = performance.now();
    // taille et qualité demandées depuis l'image précédente : appliquées ici, juste avant le rendu de cette image
    sizeApply.flush(); qualityApply.flush();
    // pas de temps borné : l'horodatage de la première image peut précéder la création de la vue (dt < 0)
    const realDt = Math.max(0, (nowMs - last) / 1000);
    const dt = Math.min(0.05, realDt); last = Math.max(last, nowMs);
    const nowS = nowMs / 1000; let replayRt = null;
    if (replay && nowS >= replay.beginAt) {
      replayRt = replay.start + (nowS - replay.beginAt) * replay.rate;
      if (replayRt > replay.end || (latest && latest.ph !== "goal")) { replay = null; replayRt = null; }
    }
    const S = sample(replayRt ?? undefined);
    const inp = input.read(dt);
    // passer le ralenti (touche consommée, B11 ; jamais menu ouvert), caméra, menu ; entrées neutres si le menu est
    // ouvert avant ou après cette image, ou après la fin (B10) : inputLink.routeFrameEdges
    const gate = routeFrameEdges(inp.edges, { replaying: replayRt != null, menuOpen, ended, menuReady: performance.now() >= ignoreMenuUntil });
    if (gate.skipReplay) { replay = null; replayRt = null; }
    // filtre « télé » du son pendant le ralenti (passer le ralenti le retire à cette image)
    if ((replayRt != null) !== audioReplay) { audioReplay = replayRt != null; audio.setReplay(audioReplay); }
    if (gate.cycleCam) rig.cycle();
    if (gate.toggleMenu) setMenuOpen(!menuOpen);
    const uiBlocked = gate.uiBlocked;
    boardOpen = inp.board && !uiBlocked;
    // pas d'animation : temps réel borné à 0,25 s (foulée et vitesse du ballon fidèles sous rendu lent, B11), au rythme
    // du ralenti, et accéléré pour le spectateur Manager ×2/×4 (timeScale)
    // rythme de la tranche AFFICHÉE (temps de jeu par seconde de présentation, porté par l'instantané converti du
    // Manager) : au ralenti d'un passage joué à ×4, c'est ×4 et non l'échelle courante (phase de but lue à ×1), sinon
    // jambes et ballon tournaient 4 fois trop lentement pendant le ralenti (I5)
    const ts = S?.b?.ts > 0 ? S.b.ts : timeScale ? timeScale() : 1;
    const animDt = Math.min(0.25, realDt) * (replayRt != null ? replay.rate : 1) * ts;
    const yaw = input.state.yaw;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    // intention → monde (avant = direction caméra, droite = perpendiculaire)
    let mx = inp.fwd * dx + inp.right * -dz, mz = inp.fwd * dz + inp.right * dx;
    const m = Math.hypot(mx, mz); if (m > 1) { mx /= m; mz /= m; }
    if (uiBlocked) { mx = 0; mz = 0; }
    const hasBall = !!latest && latest.b[6] === mySlot && mySlot != null;
    // visée (mêmes valeurs pour la prédiction et le serveur, B7) : souris verrouillée = caméra ; manette = stick gauche,
    // au neutre le regard du joueur côté serveur (B6, sans le forcer) ; clavier = direction de course (sinon la caméra)
    const srvFacing = latest && mySlot != null ? latest.p[mySlot]?.[4] : undefined;
    const { aim, aimFace } = composeAim({ locked: input.state.locked, usingPad: input.state.usingPad, mx, mz, yaw, facing: srvFacing ?? (pred.ok ? pred.facing : undefined) });

    if (S) {
      const { a, b, k } = S;
      const B = a.b.map((v, i) => (i < 6 ? lerp(v, b.b[i], k) : b.b[i]));
      // entrée / sortie du ralenti : les passes peuvent de nouveau colorer la traînée ; traînée doublée au ralenti
      const inReplay = replayRt != null;
      if (inReplay !== wasReplay) { wasReplay = inReplay; for (const av of avatars) if (av) av.passKey = null; }
      ball.setReplay?.(inReplay);
      for (let i = 0; i < avatars.length; i++) {
        const av = avatars[i]; const pa = a.p[i], pb = b.p[i]; if (!pa || !pb) continue;
        let x = lerp(pa[0], pb[0], k), z = lerp(pa[1], pb[1], k), face = lerpAngle(pa[4], pb[4], k);
        const vx = pb[2], vz = pb[3];
        if (i === mySlot && latest && replayRt == null && interactive && latest.ph !== "setpiece" && !(latest.p[i][6] & 256) && nowS >= predPauseUntil) {
          // prédiction locale : on intègre ses propres entrées, recalées doucement sur le serveur
          const L = latest.p[i];
          if (!pred.ok) Object.assign(pred, { x: L[0], z: L[1], vx: L[2], vz: L[3], facing: L[4], ok: true });
          if (pausedRt == null) { // en pause, son joueur reste où il est
            predictStep(pred, i, mx, mz, inp.sprint && !uiBlocked, dt, L, aim, aimFace);
            const lag = Math.min(0.35, (options.getRtt?.() || 0) + (performance.now() / 1000 - lastRecvLocal));
            const ex = L[0] + L[2] * lag - pred.x, ez = L[1] + L[3] * lag - pred.z;
            if (Math.hypot(ex, ez) > 3) { pred.x = L[0]; pred.z = L[1]; } else { const g = Math.min(1, dt * 4); pred.x += ex * g; pred.z += ez * g; }
          }
          x = pred.x; z = pred.z; face = pred.facing;
          if (b.b[6] === i) { B[0] = x + Math.cos(face) * 0.5; B[2] = z + Math.sin(face) * 0.5; B[1] = latest.b[1]; }
        }
        let flags = pb[6], speed = Math.hypot(vx, vz);
        // après un but : course des coéquipiers vers le buteur, célébrations et abattement déterministes ; arrêts de
        // jeu : mur, mains sur les hanches ; fin de match : joie / déception (A3)
        const override = reaction(i, b, S, x, z, speed, pb);
        if (override?.pos) { x = override.pos.x; z = override.pos.z; if (override.pos.facing != null) face = override.pos.facing; speed = override.pos.speed; flags = speed > 5 ? flags | 1 : flags & ~1; }
        const jump = Math.hypot(x - av.group.position.x, z - av.group.position.z) > 2; // remise en place, ralenti
        av.group.position.set(x, 0, z);
        // orientation lissée (le serveur pivote d'un coup) : vitesse angulaire bornée, sauf téléportation
        const yawT = Math.atan2(Math.cos(face), Math.sin(face));
        av.group.rotation.y = jump ? yawT : smoothYaw(av.group.rotation.y, yawT, animDt);
        // geste suivi au temps de rendu (début exact, anticipation de l'élan) puis priorité des états
        const run = tracker.activeAt(i, S.rt, ts); // gestes chorégraphiés en temps de jeu (complets à ×2/×4)
        const ctl = av.ctl = resolveAction({ run, flags, speed, charge: pb[7], owner: b.b[6] === i, override: override?.action ? override : null });
        // passe parfaite (power-up actif au départ du ballon) : traînée cyan
        if (run && (run.action === "pass" || run.action === "throw") && run.tau >= 0 && run.tau < 0.35) {
          const key = Math.round((S.rt - run.tau) * 1000);
          if (av.passKey !== key) { av.passKey = key; const kind = classifyPass({ effects: effectsOf(i, pb) }); if (kind) ball.setTrailStyle(kind); }
        }
        // plongeon : sens en z du monde converti en côté local ; gestes techniques : côté local fourni par la simulation
        ctl.side = SKILL_ACTIONS.has(ctl.action) ? (pb[10] || 1) : Math.sign(-Math.sin(av.group.rotation.y) * (pb[10] || 1)) || 1;
        av.holdT = ctl.action === "hold" ? av.holdT + animDt : 0;
        av.setState({ speed, action: ctl.action, u: ctl.u ?? undefined, actionT: ctl.actionT, diveDir: ctl.side, variant: ctl.variant, dribble: ctl.dribble }, animDt);
        av.setPowerUp(!!(flags & 8), slotPlayer(slots[av.slot])?.color || "#fff");
        if (av.setLookAt) av.setLookAt(ballPos);
      }
      // ballon chorégraphié : au pied pendant les gestes, en main du gardien, poussé à chaque touche de conduite
      choreoBall(B, b.b[6]);
      ballPos.set(B[0], B[1], B[2]); ballVel.set(B[3], B[4], B[5]);
      ball.update({ x: B[0], y: B[1], z: B[2] }, { x: B[3], y: B[4], z: B[5] }, Math.min(0.5, realDt) * (replayRt != null ? replay.rate : 1) * ts, { owned: b.b[6] >= 0 });
      // comète de la frappe puissante : quelques étincelles semées le long du vol (pas en effets réduits)
      if (ball.trailKind === "power" && !reducedFx && ballVel.length() > 12) {
        cometAcc += animDt;
        if (cometAcc > 0.07) { cometAcc = 0; effects.sparks?.(ballPos, TRAIL_STYLES.power.color, { count: 3, speed: 2.2, up: 0.2, life: 0.4, gravity: 3, bright: 2.2 }); }
      }
      const puGlow = puVisuals.update(avatars, i => b.p[i]?.[6] || 0, i => activeEffect(i, b.p[i]), dt, nowS, b.b[6]);
      ball.setGlow(mySlot != null && b.p[mySlot]?.[6] & 16 ? "#FFD700" : puGlow);
    }
    // événements joués au temps de rendu, aux positions affichées (B4) ; pendant le ralenti, les impacts de la
    // séquence (frappes, poteaux, rebonds, tacles, arrêts…) sont rejoués au temps du ralenti
    if (replayRt != null && replay) {
      for (const e of timeline.between(replayPrevRt ?? replay.start, replayRt)) handleEvent(e.ev, { replay: true, t: e.t });
      replayPrevRt = replayRt;
    } else replayPrevRt = null;
    for (const e of timeline.due(renderClock())) handleEvent(e.ev, { late: e.late, t: e.t });
    flushMarks(renderClock());
    replayScars(replayRt);

    // ── Entrées → serveur (30 Hz) ──
    if (mySlot != null && interactive) {
      if (uiBlocked) pendingEdges.clear(); else for (const e of inp.edges) pendingEdges.add(e);
      // touches contextuelles : quand un adversaire a le ballon, Passe maintenue = pressing, Tir = tacle
      // (la passe reste transmise : le serveur ne l'exécute que si l'on a réellement le ballon)
      const oppBall = latest && latest.b[6] >= 0 && slots[latest.b[6]]?.team !== slots[mySlot].team;
      const gkDive = mySlot % 5 === 0 && latest && (latest.ph === "play" || (latest.ph === "setpiece" && latest.sp?.k === "penalty" && latest.sp?.tm !== slots[mySlot].team));
      ctxPress = !uiBlocked && controls.contextKeys && oppBall && !hasBall && latest.ph === "play" && inp.passHeld;
      if (!uiBlocked && controls.contextKeys && !hasBall && inp.edges.has("shootPress") && ((oppBall && latest.ph === "play") || gkDive)) pendingEdges.add("tackle");
      if (inp.edges.has("switch") && !uiBlocked) requestSwitch("auto");
      autoSwitch(dt, hasBall);
      inputAcc += dt;
      if (inputAcc >= 1 / 30) {
        inputAcc = 0;
        const E = pendingEdges; pendingEdges = new Set();
        if (E.has("pass") && hasBall) { onEvent?.({ type: "MY_PASS", slot: mySlot, local: true }); if (controls.autoSwitch !== "off") passFollow = { until: nowS + 2.2 }; }
        if (E.has("lob") && hasBall && controls.autoSwitch !== "off") passFollow = { until: nowS + 2.6 };
        // geste technique : tampon de ~150 ms si la recharge se termine (sinon l'appui est abandonné, rien n'est envoyé)
        if (E.has("skill")) skillBuf.press(nowS);
        const skill = !uiBlocked && skillBuf.take(nowS, serverNow());
        if (skill) predPauseUntil = nowS + 0.6; // geste choisi par le serveur : on suit sa trajectoire
        for (let k = 1; k <= 5; k++) if (E.has("emote" + k)) onEvent?.({ type: "EMOTE_KEY", n: k, local: true });
        // menu ouvert ou fin de match : aucun bouton (B10) ; le tir est sans effet côté serveur si l'on n'a pas le ballon
        const bits = inputBits({ sprint: inp.sprint, press: inp.press || ctxPress, shoot: inp.shoot, edges: E, skill, aimFace, uiBlocked });
        const msg = { mx: +mx.toFixed(3), mz: +mz.toFixed(3), aim: +aim.toFixed(3), b: bits };
        const key = JSON.stringify(msg);
        if (inputDue({ ended, changed: key !== lastInputSent, bits, sinceLastMs: performance.now() - link.lastAt })) { link.send(msg); lastInputSent = key; }
      }
    }

    // indicateur de passe : le coéquipier le mieux aligné avec la visée quand on a le ballon
    passRing.visible = false;
    if (S && hasBall) {
      const me = avatars[mySlot].group.position; const aimYaw = aim;
      let best = null;
      for (const av of avatars) {
        if (av.slot === mySlot || av.team !== slots[mySlot].team) continue;
        const q = av.group.position; const ddx = q.x - me.x, ddz = q.z - me.z, d = Math.hypot(ddx, ddz); if (d < 1.5) continue;
        const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(ddz, ddx) - aimYaw), Math.cos(Math.atan2(ddz, ddx) - aimYaw)));
        if (ang > 1.0) continue; const sc = ang * 3 + d * 0.04; if (!best || sc < best.sc) best = { q, sc };
      }
      if (best) { passRing.visible = true; passRing.position.x = best.q.x; passRing.position.z = best.q.z; passRing.scale.setScalar(1 + Math.sin(nowMs / 150) * 0.08); }
    }
    meRing.visible = mySlot != null && interactive && !!avatars[mySlot];
    if (meRing.visible) { const q = avatars[mySlot].group.position; meRing.position.set(q.x, 0.035, q.z); meRing.material.color.set(teams[slots[mySlot].team].color); meRing.scale.setScalar(1 + Math.sin(nowMs / 220) * 0.05); }

    rig.update(dt, {
      replay: replayRt != null && replay ? { gx: replay.gx, t: nowS - replay.beginAt } : null,
      yaw, pitch: input.state.pitch, zoom: input.state.zoom, me: mySlot != null && interactive ? avatars[mySlot]?.group : null,
      ball: ballPos, ballVel, owner: latest ? latest.b[6] : -1, avatars, phase: latest?.ph,
    });
    // effet de vitesse dynamique : léger élargissement du champ de vision au sprint ou sur un élan (désactivé en effets réduits)
    const meFlags = mySlot != null && latest?.p?.[mySlot] ? (latest.p[mySlot][6] || 0) : 0;
    const targetFov = (!reducedFx && replayRt == null && interactive && mySlot != null && (meFlags & 129)) ? 68 : 62;
    if (Math.abs(camera.fov - targetFov) > 0.04) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }
    // étiquettes de nom : masquées près de la caméra (caméras joueur / proche) et au-dessus de son propre joueur ;
    // marqueurs au sol sous chaque joueur (calque instancié)
    for (let i = 0; i < avatars.length; i++) {
      const av = avatars[i]; if (!av) continue;
      const p = av.group.position;
      const vis = p.distanceTo(camera.position) > 6.5 && !(interactive && av.slot === mySlot);
      overlays.place(i, p.x, p.z, av.labelHeight, vis, true);
    }
    // bulles de parole au-dessus de l'étiquette du joueur (positions affichées, ralenti compris)
    bubbles.update(nowS, s => { const av = avatars[s]; return av ? { x: av.group.position.x, y: av.labelHeight, z: av.group.position.z } : null; }, reducedFx, camera.position);
    stadium.update(dt, nowS, ballPos, camera.position);
    // vue très plongeante (caméra haute près d'un but, tribune) : les lignes néon remplissent l'image et le bloom
    // voile le jeu ; on l'atténue progressivement (angles de caméra habituels inchangés)
    camera.getWorldDirection(_camDir);
    const tanDown = -_camDir.y / Math.max(0.05, Math.hypot(_camDir.x, _camDir.z));
    const bs = Math.round((1 - 0.45 * THREE.MathUtils.smoothstep(tanDown, 1.0, 2.6)) * 20) / 20;
    if (bs !== bloomScale) { bloomScale = bs; pipeline.setGrade({ bloomScale: bs }); }
    // lignes de vitesse quand son joueur sprinte vite
    if (mySlot != null && interactive && latest) { const P = latest.p[mySlot]; const sp = Math.hypot(P[2], P[3]); effects.setSpeedLines?.(P[6] & 1 && !reducedFx ? Math.min(1, Math.max(0, (sp - 6) / 3)) * 0.6 : 0, teams[slots[mySlot].team].color); }
    effects.update(dt, camera);
    if (latest) {
      // excitation propre à chaque équipe (ballon porté vers le but adverse) et ola spontanée après un long calme
      // (temps réel borné à 1 s et non le pas d'animation borné à 50 ms : sous rendu lent, tifo et réactions durent
      // bien leurs quelques secondes)
      const own = latest.b[6], crowdDt = Math.min(1, realDt);
      stadium.crowdTick?.(crowdDt, { ballX: ballPos.x, ownerTeam: own >= 0 ? slots[own]?.team ?? -1 : -1, phase: latest.ph });
      // son du match : écoute = caméra (position au sol + direction du regard) pour le panoramique, sons déduits arrivés
      // à échéance ; l'instantané lui-même (phase, foule, contacts) a été donné à la réception (pushSnapshot)
      audio.frame(latest, { listener: { x: camera.position.x, z: camera.position.z, fx: _camDir.x, fz: _camDir.z } });
      jumboAcc += crowdDt;
      if (jumboAcc >= 0.25) { jumboAcc = 0; stadium.setScoreboard?.({ score: latest.s, clock: clockSeen ? latest.c : null, half: latest.h, phase: latest.ph, replay: replayRt != null, teams: teams.map(t => ({ name: t.name || "", color: t.color })), scorer: lastScorer }); }
    }
    gpuTimer.begin();
    pipeline.render(dt);
    gpuTimer.end();
    framesDone++; lastFrameAt = performance.now();
    if (overlay.visible) overlay.update(renderer, realDt, { level: qm.level, scale: qm.scale, stats: qm.stats });
    // qualité adaptative : temps de travail de cette image (CPU, + GPU si mesurable), pas les images/s (B10) ;
    // mesures à partir du premier jeu (mise en route : écran d'avant-match, coup d'envoi, envois de textures), puis
    // 2,5 s de mise en route ignorées par le gestionnaire (au plus tard 10 s après la création de la vue)
    if (!qmOn && ((latest && latest.ph === "play") || nowMs - viewT0 > 10000)) qmOn = true;
    if (qmOn) qm.sample(realDt, performance.now() - frameStart, gpuTimer.last);

    fpsAcc += realDt; fpsN++;
    if (fpsAcc > 1) { lastFps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; }
    hudAcc += dt;
    if (hudAcc > 0.1 && latest) { hudAcc = 0; onHud?.(hudState()); }
    // sous rendu logiciel lent (> 80 ms par image), laisser 60 ms après le rendu pour vider la file WebSocket
    // image longue (rendu logiciel) : l'entrée maintenue est renvoyée pour rester fraîche côté serveur
    if (mySlot != null && interactive && !document.hidden) link.keepAlive();
    if (performance.now() - frameStart > 80) sleepTimer = setTimeout(() => { if (alive) raf = requestAnimationFrame(frame); }, 60);
    else raf = requestAnimationFrame(frame);
  }

  // ── Changement de joueur ─────────────────────────────────
  let lastSwitchAt = 0;
  function requestSwitch(to) {
    const now = performance.now();
    if (!onSwitch || mySlot == null || now - lastSwitchAt < 300) return;
    if (to !== "auto" && (slots[to]?.human || slots[to]?.left || slots[to]?.team !== slots[mySlot].team || to === mySlot)) return;
    lastSwitchAt = now; onSwitch(to);
  }
  // automatique : suivre le ballon après une passe ; « assist » : en défense, prendre le mieux placé
  function autoSwitch(dt, hasBall) {
    if (controls.autoSwitch === "off" || !latest || latest.ph !== "play") return;
    const owner = latest.b[6]; const nowS = performance.now() / 1000;
    if (passFollow) {
      if (nowS > passFollow.until) passFollow = null;
      else if (owner >= 0 && owner !== mySlot && slots[owner]?.team === slots[mySlot].team && !slots[owner].human && !slots[owner].left) { passFollow = null; requestSwitch(owner); return; }
      else if (owner >= 0 && slots[owner]?.team !== slots[mySlot].team) passFollow = null;
    }
    if (controls.autoSwitch !== "assist" || hasBall) return;
    switchAcc += dt; if (switchAcc < 1.2) return; switchAcc = 0;
    if (owner < 0 || slots[owner]?.team === slots[mySlot].team) return;
    const P = latest.p, bx = latest.b[0], bz = latest.b[2];
    const dMe = Math.hypot(P[mySlot][0] - bx, P[mySlot][1] - bz);
    let best = -1, bd = 1e9;
    for (let i = 0; i < slots.length; i++) { if (slots[i].team !== slots[mySlot].team || slots[i].human || slots[i].left || i % 5 === 0) continue; const d = Math.hypot(P[i][0] - bx, P[i][1] - bz); if (d < bd) { bd = d; best = i; } }
    if (best >= 0 && dMe > 9 && bd < dMe - 5) requestSwitch(best);
  }

  let lastScorer = null, jumboAcc = 1;
  let goalNow = null; // but en cours de célébration, joué au temps de rendu : { key, team, scorer, t }
  const _sc = { x: 0, z: 0 }, _from = { x: 0, z: 0 };
  /**
   * Réaction d'un joueur selon la phase affichée (instantané b) : { action, variant, force } (célébration,
   * abattement, fin de match), { pos } (course vers le buteur), les deux à l'arrivée, attente d'arrêt de jeu, ou null.
   */
  function reaction(i, b, S, x, z, speed, P) {
    const sl = slots[i]; if (!sl) return null;
    const keeper = i % 5 === 0;
    // célébration du but en cours seulement (pas d'un but précédent tant que le nouveau n'est pas encore joué)
    if (b.ph === "goal" && goalNow && S.rt >= goalNow.t - 0.05 && S.rt - goalNow.t < GOAL_PAUSE + 0.5) {
      const r = goalReaction({ goalKey: goalNow.key, slot: i, team: sl.team, keeper, scorer: goalNow.scorer, scoringTeam: goalNow.team, preferred: sl.celebration });
      const A = S.a.p[goalNow.scorer], Bq = S.b.p[goalNow.scorer];
      if (r.kind === "join" && A && Bq) {
        _sc.x = lerp(A[0], Bq[0], S.k); _sc.z = lerp(A[1], Bq[1], S.k); _from.x = x; _from.z = z;
        const pos = joinRun({ tSince: S.rt - goalNow.t, from: _from, scorer: _sc, goalKey: goalNow.key, slot: i });
        return pos.arrived ? { action: r.action, variant: r.variant, force: true, pos } : { pos };
      }
      return { action: r.action, variant: r.variant, force: true };
    }
    if (b.ph === "ended" && b.s) return { ...endReaction({ team: sl.team, slot: i, score: b.s }), force: true };
    return stoppageIdle({ phase: b.ph, sp: b.sp, slot: i, team: sl.team, keeper, x, z, stamina: P[5], speed, owner: b.b[6] === i });
  }

  // ballon chorégraphié : geste en cours du porteur (ou geste qui vient de libérer le ballon), ballon en main du
  // gardien, conduite de balle ; mélangé à la position de la simulation (render/ballChoreo.js)
  const _cb = { x: 0, y: 0, z: 0 }, _root = { x: 0, z: 0, yaw: 0 }, _sim = { x: 0, y: 0, z: 0 };
  function choreoBall(B, owner) {
    let av = null, local = null;
    for (const a of avatars) {
      const c = a?.ctl; if (!c || !CHOREO.has(c.action) || c.u == null) continue;
      const T = ACTION_TIMING[c.action];
      if (a.slot !== owner && !(RELEASES.has(c.action) && c.u < (T?.contact ?? 0) + 0.12)) continue;
      local = choreoLocal(c.action, c.u, c.side, { height: a.height, contact: T?.contact }); av = a; break;
    }
    if (!local && owner >= 0 && avatars[owner]) {
      const a = avatars[owner];
      if (a.ctl?.action === "hold") { local = choreoLocal("hold", a.holdT, 1, { height: a.height }); av = a; }
      else if (a.dribbleWeight > 0.02) { local = dribbleLocal(a.gaitPhase, a.dribbleWeight); av = a; }
    }
    if (!local) return;
    _root.x = av.group.position.x; _root.z = av.group.position.z; _root.yaw = av.group.rotation.y;
    _sim.x = B[0]; _sim.y = B[1]; _sim.z = B[2];
    blendBall(_sim, _root, local, _cb);
    B[0] = _cb.x; B[1] = _cb.y; B[2] = _cb.z;
  }

  function predictStep(p, i, mx, mz, sprint, dt, L, aim, aimFace) {
    const char = withStats(slotPlayer(slots[i]), slots[i].stats); const lo = loadoutOf(i); const mask = L[12] || 0; // mêmes caractéristiques que le serveur
    // élan (dash) décidé par le serveur : on reprend sa vitesse dès qu'il apparaît
    if (L[6] & 128) { if (!p.dashSeen) { p.vx = L[2]; p.vz = L[3]; p.dashSeen = true; } } else p.dashSeen = false;
    // auras d'équipe actives (vitesse) des coéquipiers
    const auras = [];
    for (let j = 0; j < slots.length; j++) { if (slots[j].team !== slots[i].team) continue; const e = activeEffect(j, latest.p[j]); if (e === "teamSpeed") { const pu = loadoutOf(j).map(getPowerUp).find(u => u?.arena?.effect === "teamSpeed"); if (pu) auras.push({ kind: "speed", team: slots[i].team, until: 1e9, value: pu.arena.value || 1.1 }); } }
    const fakeP = { char, stamina: L[5], pus: lo.map((id, k) => ({ def: getPowerUp(id), until: mask & (1 << k) ? 1e9 : 0 })), boostUntil: 0, feintedUntil: L[6] & 512 ? 1e9 : 0, spinUntil: L[8] === "roulette" ? 1e9 : 0, dashUntil: L[6] & 128 ? 1e9 : 0, stunUntil: L[6] & 2 ? 1e9 : 0, diveUntil: L[6] & 4 ? 1e9 : 0, team: slots[i].team, x: p.x, z: p.z, vx: p.vx, vz: p.vz, facing: p.facing, slot: i };
    const fakeSim = { time: 0, auras, slows: [], ball: { owner: latest.b[6] } };
    stepMovement(fakeP, { mx, mz, sprint, aim, aimFace }, fakeSim, dt); // même visée que le message envoyé (B7)
    p.x = fakeP.x; p.z = fakeP.z; p.vx = fakeP.vx; p.vz = fakeP.vz;
    // à l'arrêt sans visée imposée, le regard est celui du serveur (gestes, remises en jeu) : pas de regard prédit périmé
    p.facing = !aimFace && Math.hypot(fakeP.vx, fakeP.vz) <= 0.3 && Number.isFinite(L[4]) ? L[4] : fakeP.facing;
  }

  function hudState() {
    const L = latest; const me = mySlot != null ? L.p[mySlot] : null;
    const lo = mySlot != null ? loadoutOf(mySlot) : [];
    const skillLeft = skillBuf.left(serverNow());
    const nearWall = me ? (FIELD.HZ - Math.abs(me[1]) < 3.0 || (Math.abs(me[1]) > FIELD.GOAL_HW + 0.5 && FIELD.HX - Math.abs(me[0]) < 3.0)) : false;
    return {
      score: L.s, clock: L.c, half: L.h, phase: L.ph, mySlot, sp: L.sp || null, gg: !!L.gg, so: L.so || null,
      me: me && { stamina: me[5], charging: !!(me[6] & 16), charge: me[7], sprinting: !!(me[6] & 1), nearWall, puActive: !!(me[6] & 8), puCd: me[9], hasBall: L.b[6] === mySlot,
        pus: lo.map((id, k) => ({ id, cd: k === 0 ? me[9] : me[11] || 0, active: !!((me[12] || 0) & (1 << k)) })),
        skill: { cd: skillLeft, max: skillBuf.length, pending: skillBuf.pending } },
      fps: lastFps, quality: qm.level, replay: !!replay && performance.now() / 1000 >= replay.beginAt, locked: input.state.locked, menu: menuOpen, paused: pausedRt != null, board: boardOpen, cam: rig.mode, follow: rig.follow, usingPad: input.state.usingPad,
      players: L.p.map(p => ({ stamina: p[5], flags: p[6], x: p[0], z: p[1] })), ball: [L.b[0], L.b[2]], owner: L.b[6],
    };
  }

  function resize() {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    pipeline.setSize(w, h, window.devicePixelRatio || 1); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  // redimensionnement appliqué en tête d'image (comme la qualité) : pas d'image effacée entre deux rendus
  const sizeApply = createFrameDeferred(resize);
  const ro = new ResizeObserver(() => sizeApply.push(true)); ro.observe(container); resize();
  // préchauffage des shaders (B6) : niveaux que la qualité adaptative peut atteindre (rendu direct et en cible
  // flottante, chaînes de post-traitement en réserve) et matériaux pas encore affichés (confettis, auras…)
  avatars[0]?.warmExtras?.(); puVisuals.warm?.();
  const warmMs = pipeline.prewarm?.(qm.locked ? [qm.level] : QUALITY_LEVELS.slice(0, levelIndex(quality) + 1).reverse()) || 0;
  if (typeof window !== "undefined") window.__ll3d = { camera, scene, renderer, pipeline, get latest() { return latest; }, get camMode() { return rig.mode; }, get mySlot() { return mySlot; }, get quality() { return qm.level; }, get stadium() { return stadium; }, get looks() { return avatars.map(a => ({ slot: a.slot, charId: a.charId, outfit: a.appearance?.outfit, hair: a.appearance?.hairStyle })); },
    // diagnostic du rendu (W-057) : états d'animation, mesures de la qualité adaptative, préchauffage, file d'événements
    get anims() { return avatars.map(a => ({ slot: a.slot, state: a.animState, action: a.ctl?.action, u: a.ctl?.u ?? null, variant: a.ctl?.variant ?? null, x: +a.group.position.x.toFixed(2), z: +a.group.position.z.toFixed(2), yaw: +a.group.rotation.y.toFixed(2) })); },
    get ball() { return { x: +ballPos.x.toFixed(2), y: +ballPos.y.toFixed(2), z: +ballPos.z.toFixed(2), sim: latest ? latest.b.slice(0, 3) : null }; },
    get qualityStats() { return { ...qm.stats, level: qm.level, scale: qm.scale, gpuTimer: gpuTimer.available, gpuLast: gpuTimer.last, gpuPending: gpuTimer.pending, gpuDropped: gpuTimer.dropped, warmMs: Math.round(warmMs), spare: pipeline.spareLevels || [], log: qualityLog.slice() }; },
    get events() { return { size: timeline.size, pending: timeline.pending, upcoming: timeline.upcoming, fired: firedLog.slice(), feedback: feedbackLog.slice() }; },
    get renderTime() { return renderClock(); },
    get replay() { return replay ? { ...replay, now: performance.now() / 1000 } : null; },
    get paused() { return pausedRt != null; },
    get trail() { return ball.trailInfo; }, // traînée du ballon : style de frappe courant (A5)
    get ballFx() { return ball; }, // banc d'essai des captures (traînées par type de frappe)
    get scars() { return scarLog.slice(); }, // marques posées sur le gazon (A5)
    get hiddenScars() { return placedScars.filter(p => p.hidden).length; }, // marques retirées pendant le ralenti
    get jumbo() { return { scorer: lastScorer, clockSeen, lang: jumboLang }; }, // écran géant : buteur, chrono, langue
    get audio() { return { owned: ownsAudio, replay: audioReplay, frames: framesDone, live: framesDone > 0 && performance.now() - lastFrameAt < AUDIO_STALL_MS, ...(audio.debug() || {}) }; }, // son du match (propriétaire, sifflets, doublons écartés)
    // répliques des joueurs : bulles ouvertes, journal accessible, bouches qui parlent (I2)
    get bubbles() { const now = performance.now() / 1000; return { active: bubbles.active(now), visible: bubbles.mesh.visible, log: bubbleLog.slice(), mirror: mirror.lines, lips: lipLog.slice(), talking: avatars.filter(a => a?.talking).map(a => a.slot), mouths: avatars.map(a => a?.mouth || "N") }; },
    bubble: (slot, text, ms) => showBubble(slot, text, ms), // banc d'essai (smoke) : même chemin que onBubble
    lip: (slot, s) => lipPulse(slot, s),                     // banc d'essai (smoke) : même chemin que onLip
    get brand() { return stadium.brand; },                   // marque dans le stade : écran géant, ruban LED (I3)
    get swaps() { return swapLog.slice(); },                 // remplacements : avatars reconstruits et coût (I5)
    get bench() { return benchN.slice(); },                  // remplaçants visibles sur chaque banc
    setQualityLevel(l) { qm.lock(l); }, // banc d'essai : forcer un niveau (null : adaptatif)
  }; // inspection (diagnostic)
  raf = requestAnimationFrame(frame);

  return {
    pushSnapshot: (snap, events) => pushSnapshot(snap, events),
    // la vue joue les événements au temps de rendu tant qu'elle rend des images ; avant sa première image (mise en route,
    // compilation des shaders) ou quand le rendu est figé (à-coup de plus de AUDIO_STALL_MS, onglet masqué), la page qui
    // lui a passé son son de match les donne elle-même à la réception (MatchView.jsx ; doublons écartés par id:type)
    get audioLive() { return alive && framesDone > 0 && performance.now() - lastFrameAt < AUDIO_STALL_MS; },
    setSlots(sl) { slots = sl; syncAvatars(sl); },
    setMySlot(s) {
      if (s === mySlot) return;
      avatars[mySlot]?.setHighlight(false); mySlot = s; pred.ok = false; passFollow = null; lastInputSent = null; // renvoyer l'entrée courante
      skillCds.seed(skillBuf, s, serverNow()); updatePadOwner(); // recharge estimée du nouveau joueur (geste d'un bot…)
      syncAvatars(slots);
      if (s != null) { const q = avatars[s]?.group.position; if (q) effects.ring(new THREE.Vector3(q.x, 0.1, q.z), teams[slots[s].team].color, { radius: 1.6, duration: 0.45 }); }
    },
    setTeams(t) { teams = t; stadium.setTeamColors?.(t[0].color, t[1].color); },
    // option daltonisme (W-045, lot interface) : anneau au sol en pointillés pour l'équipe 2 (1 appel de dessin en plus)
    setTeamPatterns(on) {
      if (on && !patterns) patterns = createTeamPatternMarkers({ max: Math.max(10, slots.length), overlays, scene, source: () => ({ avatars, slots, teams }) });
      else if (!on && patterns) { patterns.dispose(); patterns = null; }
      return !!patterns;
    },
    // langue des libellés de l'écran géant (suivie aussi automatiquement via l'attribut lang du document)
    setLang: l => setLang(l),
    // marque : fn(ctx2d, cx, cy, size) (emblème) ou { mark, wordmark, lockup } ; null = logo Pro Scientific Soccer.
    // Redessine l'écran géant, le ruban LED et le rond central
    setBrandDrawer(fn) { stadium.setBrandDrawer?.(fn); },
    // banc de touche : remplaçants visibles par équipe (0..4)
    setBench(team, n) { if (team === 0 || team === 1) { benchN[team] = Math.max(0, Math.min(4, n | 0)); stadium.setBench?.(team, benchN[team]); } },
    // réplique d'un joueur (useMatchCommentary → onBubble) : bulle ~ms au-dessus de sa tête + ligne du journal accessible
    showBubble: (slot, text, ms) => showBubble(slot, text, ms),
    // impulsion de parole (frontière de mot de la synthèse vocale → onLip) : bouche de l'avatar (mouthO / mouthS)
    lipPulse: (slot, strength) => lipPulse(slot, strength),
    setMenu: v => setMenuOpen(v),
    // fin de match : souris libérée (B3), entrée neutre, Tab / Espace et manette rendus à l'interface
    setEnded(v) {
      v = !!v; if (v === ended) return;
      ended = v; input.setEnded?.(v); input.setUiMode?.(menuOpen || ended);
      if (v) { input.unlock(); link?.neutral(); }
      updatePadOwner();
    },
    setPaused: v => setPaused(v),
    setCam(v) { rig.setMode(v); },
    setFollow(slot) { rig.setFollow(slot); },
    zoomCam(d) { rig.setZoom(rig.zoom + d * 0.34); },
    switchTo: to => requestSwitch(to),
    setSettings(s) { applyFx(s); input.setSensitivity(s.sensitivity, s.invertY); controls = controlsOf(s); input.setControls?.(controls); qm.lock(s.adaptiveQuality === false ? qm.level : null); },
    toggleStats: () => overlay.toggle(),
    unlockAudio: () => audio.unlock(),
    touch: input.touch,
    lock: () => input.lock(),
    dispose() {
      if (!ended) link?.neutral(); link?.dispose(); padOwner?.release(); // page quittée en plein match : plus d'entrée maintenue côté serveur (B4)
      alive = false; cancelAnimationFrame(raf); clearTimeout(sleepTimer); ro.disconnect(); langObs?.disconnect(); document.removeEventListener("visibilitychange", onHidden); input.dispose(); rig.dispose(); window.removeEventListener("keydown", onF3); overlay.dispose(); pipeline.dispose();
      for (const a of avatars) disposeAvatar(a); overlays.dispose(); bubbles.dispose(); mirror.dispose(); ball.dispose?.(); passRing.geometry.dispose(); passRing.material.dispose(); meRing.geometry.dispose(); meRing.material.dispose(); effects.dispose(); puVisuals.dispose(); stadium.dispose();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      // son du Manager (il reste à sa page) : les événements reçus mais pas encore joués à l'image lui sont rendus — le
      // klaxon d'un but reçu juste avant le retour à la vue 2D n'est pas perdu (doublons écartés par id:type)
      if (ownsAudio) audio.dispose();
      else {
        if (audioReplay) audio.setReplay(false);
        for (const ev of handoffEvents(timeline.due(Number.MAX_VALUE), { rt: renderClock(), hidden: pageHidden(), visibleFor: visibleFor() })) audio.event(ev);
      }
      gpuTimer.dispose(); renderer.dispose(); canvas.remove();
      patterns?.dispose(); patterns = null;
      // inspection : libérée seulement si elle désigne encore cette scène (une autre vue a pu la remplacer, B16)
      if (typeof window !== "undefined" && window.__ll3d?.scene === scene) delete window.__ll3d;
    },
  };
}

// entrées neutres pour une vue spectateur (match Manager en 3D)
function spectatorInput() {
  const touch = { mx: 0, mz: 0, btn: new Set() };
  return { state: { yaw: 0, pitch: 0.3, zoom: 0, edges: new Set(), locked: false, usingPad: false, touch }, touch, read: () => ({ fwd: 0, right: 0, sprint: false, shoot: false, edges: new Set(), board: false }), rumble() {}, setSensitivity() {}, setControls() {}, setReducedFx() {}, setUiMode() {}, setEnded() {}, suppressHeld() {}, lock() {}, unlock() {}, dispose() {} };
}

export { statOf };
