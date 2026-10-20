// Plan d'équipe des bots (W-056 A1, design engine §5.2) : ligne défensive et bloc selon la stratégie, décalage
// latéral, presseurs (1 ou 2, déclencheurs de pressing), marquage dédoublonné (un adversaire = un marqueur),
// couverture, défense de transition (restDef) et courses sans ballon (profondeur, appui, dédoublement, 3e homme).
// Calculé pour une équipe toutes les 3 étapes (0,1 s) ou dès que le porteur change ; lu par chaque bot.
import { hyp, clamp, uOf, xOfU, sOf, zOfS, dirOf, laneClear, CALL_GAP } from "./common.js";

export const ROLE = { SHAPE: 0, PRESS: 1, PRESS2: 2, MARK: 3, COVER: 4, RUN: 5, CHASE: 6, REST: 7, OUTLET: 8, HOLD: 9 };

export function newPlan() {
  return { tick: -99, owner: -9, phase: "loose", shapePhase: "defend", trans: "", L: 11, oppLine: 30, bu: 20, bs: 0, chaser: -1, press2: false,
    role: new Int8Array(5), mark: new Int8Array(5).fill(-1), tx: new Float64Array(5), tz: new Float64Array(5), call: new Uint8Array(5) };
}

// ordre de profondeur des postes d'une formation (le plus reculé d'abord), mis en cache
const depthCache = new Map();
function depthOrder(shape) {
  let o = depthCache.get(shape);
  if (!o) { o = [1, 2, 3, 4].sort((a, b) => shape.pos[a].x - shape.pos[b].x || a - b); depthCache.set(shape, o); }
  return o;
}
// point d'appui d'un bloc bas (réglage « outlet ») : l'avant le plus avancé de la forme (égalité → poste le plus bas)
const FWD = new Set(["striker", "runner", "target"]);
const outletCache = new Map();
function outletOf(shape) {
  let o = outletCache.get(shape);
  if (o === undefined) { o = -1; for (let i = 1; i < 5; i++) if (FWD.has(shape.duties[i]) && (o < 0 || shape.pos[i].x > shape.pos[o].x + 1e-9)) o = i; outletCache.set(shape, o); }
  return o;
}

export function planTeam(br, t) {
  const sim = br.sim, P = sim.players, b = sim.ball, tac = br.tactic(t), kn = br.knobs[t], plan = br.plans[t];
  const own = sim.owner(), base = t * 5, time = sim.time, dir = dirOf(t);
  const shape = sim.teamCfg[t].shape, width = tac.width;
  plan.tick = sim.tick; plan.owner = b.owner;
  const phase = own ? (own.team === t ? "attack" : "defend") : "loose";
  const sp = phase === "loose" ? (sim.lastPoss === t ? "attack" : "defend") : phase;
  plan.phase = phase; plan.shapePhase = sp;
  const g = br.gain; plan.trans = time - g.at < 2 ? (g.team === t ? "A" : "D") : "";
  // ballon anticipé (0,3–0,4 s)
  const ax = own ? own.x + own.vx * 0.3 : b.x + b.vx * 0.4, az = own ? own.z + own.vz * 0.3 : b.z + b.vz * 0.4;
  const bu = clamp(uOf(t, ax), 0, 40), bs = clamp(sOf(t, az), -12, 12);
  let oppLine = 0;
  for (let i = 0; i < 10; i++) { const o = P[i]; if (o.team === t || i % 5 === 0) continue; const u = uOf(t, o.x); if (u > oppLine) oppLine = u; }
  // ligne défensive
  let L;
  if (sp === "attack") L = clamp(bu - 6, tac.lineDef, tac.lineAtt);
  else {
    L = clamp(bu - tac.compact * 0.6, tac.lineDef - 2, tac.lineDef + 4);
    if (tac.stepUp && own && own.team !== t && Math.cos(own.facing) * dir > 0.4) L = Math.min(L + 3, tac.lineAtt); // porteur dos au jeu : on remonte
    L = Math.min(L, Math.max(3, bu - 1));
  }
  plan.L = L; plan.oppLine = oppLine; plan.bu = bu; plan.bs = bs;
  const zc = clamp(bs * tac.shift, -4, 4), lax = (1 - kn.discipline) * 0.6;
  const role = plan.role, tx = plan.tx, tz = plan.tz;
  role.fill(0); plan.mark.fill(-1); plan.call.fill(0); plan.press2 = false; plan.chaser = -1;
  const outIdx = tac.outlet > 0 && sp !== "attack" ? outletOf(shape) : -1;
  // cibles de forme par poste
  for (let i = 1; i < 5; i++) {
    const bz = shape.pos[i].z, sg = Math.sign(bz) || 0;
    let u, s;
    switch (shape.duties[i]) {
      case "cb": u = sp === "attack" ? L + 1 : L; s = bz * width + (sp === "attack" ? 0 : zc); break;
      // deux défenseurs « muraille » : en possession, ils ne montent pas au-dessus de leur ligne défensive
      case "holder": u = sp === "attack" ? Math.min(L, tac.lineDef - 0.5) : L; s = bz * width + (sp === "attack" ? 0 : zc); break;
      case "sweeper": u = sp === "attack" ? L + 2 : L - 1; s = bs * (sp === "attack" ? 0.3 : 0.4); break;
      case "pivot": u = L + (sp === "attack" ? 8 : 5); s = bs * (sp === "attack" ? 0.4 : 0.3); break;
      case "box2box": u = L + (sp === "attack" ? 13 : 7); s = bs * (sp === "attack" ? 0.5 : 0.4); break;
      case "wide": u = L + (sp === "attack" ? 12 : 6); s = sg * (sp === "attack" ? 8 : 7) * width + (sp === "attack" ? 0 : zc); break;
      case "striker": u = sp === "attack" ? Math.max(bu + 5, Math.min(oppLine + 1, 34)) : L + tac.compact; s = bs * 0.3; break;
      // 1-1-2 : deux attaquants restent dans le dernier tiers (u ≥ 28 m) en possession — la ligne adverse est en moyenne
      // vers 25 m : « coller » à elle ne suffit pas à fixer deux joueurs haut (pas de hors-jeu dans l'Arène)
      // sans le ballon, ils ne redescendent pas sous u = 27 m (prêts pour la contre-attaque : défense à deux en contrepartie)
      case "runner": u = sp === "attack" ? Math.max(bu + 4, Math.min(Math.max(oppLine + 2, 29), 35)) : Math.max(L + tac.compact, 27); s = sg * 4.5 * width + (sp === "attack" ? bs * 0.2 : zc); break;
      // pivot offensif : reste haut avec le « runner » (point de fixation), décroche ensuite (courses d'appui)
      case "target": u = sp === "attack" ? clamp(Math.max(bu + 7, 28), 12, 33) : Math.max(L + tac.compact, 27); s = sg * 4.5 * width + (sp === "attack" ? bs * 0.3 : zc); break;
      default: u = L + 6; s = bz;
    }
    if (i === outIdx) { u = Math.max(u, tac.outlet); s = bs * 0.25; } // point d'appui : reste haut pour la relance
    if (lax > 0) { u += (bu - u) * lax; s += (bs - s) * lax; } // peu de discipline : on se rapproche du ballon
    u = clamp(u, 1.5, 37.5); s = clamp(s, -10.5, 10.5);
    tx[i] = xOfU(t, u); tz[i] = zOfS(t, s);
  }
  const bot = i => !P[base + i].human;
  const active = q => !q.human || q.pressing || hyp(q.vx, q.vz) > 1.2;
  const m = br.metrics[t]; m.plans++;

  if (phase === "defend") {
    m.defPlans++; m.lineSum += L; // profondeur moyenne de la ligne défensive (identité tactique)
    // presseurs : joueurs de champ classés par distance au porteur
    if (outIdx > 0 && bot(outIdx)) role[outIdx] = ROLE.OUTLET;
    // attaquants d'une formation offensive (1-1-2) : ils pressent s'ils sont les plus proches, mais ne redescendent
    // ni marquer ni couvrir (ils restent haut pour la relance)
    for (let i = 1; i < 5; i++) if (role[i] === 0 && (shape.duties[i] === "runner" || shape.duties[i] === "target") && bot(i)) role[i] = ROLE.HOLD;
    const cand = br.tmp; cand.length = 0;
    for (let i = 1; i < 5; i++) if (active(P[base + i]) && role[i] !== ROLE.OUTLET) cand.push(i);
    cand.sort((a, c) => br.dist(base + a, own.slot) - br.dist(base + c, own.slot) || a - c);
    const r0 = cand[0], r1 = cand[1];
    const d0 = r0 ? br.dist(base + r0, own.slot) : 99;
    // contre-pressing (« gegen ») : juste après la perte du ballon, l'équipe presse de plus loin et à deux
    const gegen = tac.gegen > 0 && plan.trans === "D";
    const engage = bu <= tac.engageU || d0 < 4 || gegen;
    if (r0 && (bu < 13 || (engage && d0 <= Math.max(4, gegen ? Math.max(tac.pressRadius, tac.gegen) : tac.pressRadius)))) {
      if (bot(r0)) role[r0] = ROLE.PRESS;
      // second presseur sur déclencheur (porteur dos au jeu, contre une paroi, à l'arrêt, gardien adverse, contre-pressing)
      if (r1 && kn.pressCoord > 0) {
        const trig = Math.cos(own.facing) * dir > 0.4 || Math.abs(own.z) > 8.5 || (hyp(own.vx, own.vz) < 2 && time - br.ownerAt < 1)
          || (sim.isKeeper(own) && tac.pressers >= 2) || (plan.trans === "D" && time - g.at < 3);
        if (trig) {
          const st = br.p2[t];
          if (st.spell !== g.at) { st.spell = g.at; st.ok = sim.rng() < kn.pressCoord * (tac.pressers >= 2 || gegen ? 1 : 0.5); }
          if (st.ok && bot(r1) && (engage || bu < 13)) {
            role[r1] = ROLE.PRESS2; plan.press2 = true; m.press2++;
            // couper la ligne vers le receveur le plus dangereux (le plus proche de notre but)
            let rcv = null, ru = 99;
            for (let i = 0; i < 10; i++) { const o = P[i]; if (o.team === t || o === own || i % 5 === 0) continue; const u = uOf(t, o.x); if (u < ru) { ru = u; rcv = o; } }
            if (rcv && hyp(rcv.x - own.x, rcv.z - own.z) > 4) { tx[r1] = own.x + (rcv.x - own.x) * 0.4; tz[r1] = own.z + (rcv.z - own.z) * 0.4; }
            else { tx[r1] = own.x - dir * 0.8; tz[r1] = own.z + (own.z > 0 ? -1 : 1) * 0.9; }
          }
        }
      }
    }
    // couverture : le plus reculé des joueurs disponibles, sur la ligne ballon → but, un peu sous la ligne.
    // Une équipe disciplinée la réserve AVANT le marquage (le moins dangereux des adversaires est laissé à la zone) ;
    // un débutant marque d'abord et ne couvre qu'avec le joueur qui reste.
    const setCover = () => {
      for (const i of depthOrder(shape)) {
        if (role[i] !== 0 || !bot(i)) continue;
        const cu = clamp(Math.min(L - 1, bu - 2.5), 1.5, 30), s = bu > 0.1 ? bs * cu / bu : 0;
        role[i] = ROLE.COVER; tx[i] = xOfU(t, cu); tz[i] = zOfS(t, s); return;
      }
    };
    let free = 0; for (let i = 1; i < 5; i++) if (role[i] === 0 && bot(i)) free++;
    if (kn.discipline >= 0.75 && free >= 2) setCover();
    // marquage dédoublonné : adversaires dans (ou près de) notre bloc, par menace décroissante ; un marqueur par adversaire
    const opps = br.tmp2; opps.length = 0;
    for (let i = 0; i < 10; i++) { const o = P[i]; if (o.team === t || o === own || i % 5 === 0) continue; if (uOf(t, o.x) <= L + tac.compact + 3) opps.push(o); }
    opps.sort((a, c) => (uOf(t, a.x) + Math.abs(a.z) * 0.3) - (uOf(t, c.x) + Math.abs(c.z) * 0.3) || a.slot - c.slot);
    const tight = tac.markTight + (1 - kn.discipline) * 1.5, gX = sim.ownGoalX(t);
    for (let k = 0; k < opps.length; k++) {
      const o = opps[k];
      if (kn.discipline < 1 && sim.rng() > 0.35 + 0.65 * kn.discipline) continue; // marquage oublié (niveaux faibles)
      let bi = -1, bc = 20;
      for (let i = 1; i < 5; i++) { if (role[i] !== 0 || !bot(i)) continue; const c = hyp(tx[i] - o.x, tz[i] - o.z); if (c < bc) { bc = c; bi = i; } }
      if (bi < 0) continue;
      const ox = o.x + o.vx * 0.3, oz = o.z + o.vz * 0.3, dx = gX - ox, dz = -oz, dl = hyp(dx, dz) || 1;
      role[bi] = ROLE.MARK; plan.mark[bi] = o.slot; tx[bi] = ox + dx / dl * tight; tz[bi] = oz + dz / dl * tight;
      if (k === 0) m.marked++; // l'adversaire le plus dangereux est marqué
    }
    if (opps.length) m.markable++;
    if (!role.includes(ROLE.COVER)) setCover();
    // indicateurs de discipline (tests A8) : défenseur côté but du ballon, espacement moyen du bloc (un bloc
    // indiscipliné se resserre autour du ballon), adversaire le plus dangereux marqué (ci-dessus)
    let goalSide = false, n = 0, sp2 = 0;
    for (let i = 1; i < 5; i++) { if (uOf(t, P[base + i].x) < bu - 2) goalSide = true; for (let j = i + 1; j < 5; j++) { sp2 += br.dist(base + i, base + j); n++; } }
    if (goalSide) m.goalSide++; m.spacing += n ? sp2 / n : 0;
  } else if (phase === "loose") {
    // ballon libre : le destinataire d'une passe en cours, sinon le joueur de champ le plus proche ; passe en retrait
    // au gardien (chasseur 0) : il la prend dans sa surface, mais hors de la surface un joueur de champ y va aussi
    const pt = br.passTo[t];
    const toKeeperOut = pt.slot % 5 === 0 && !sim.inOwnBox({ team: t, x: b.x, z: b.z });
    if (pt.slot >= 0 && pt.until > time && !P[pt.slot].human && !toKeeperOut) plan.chaser = pt.slot % 5;
    else {
      let bi = -1, bd = 1e9;
      for (let i = 1; i < 5; i++) { const q = P[base + i]; if (!active(q) && q.human) continue; const d = br.bd[base + i]; if (d < bd) { bd = d; bi = i; } }
      plan.chaser = bi >= 0 && bot(bi) ? bi : -1;
    }
    if (plan.chaser > 0) role[plan.chaser] = ROLE.CHASE;
  } else {
    // en possession : défense de transition, courses, soutien, appels
    const order = depthOrder(shape); const carrierIdx = own.slot - base;
    let rest = tac.restDef;
    for (const i of order) {
      if (rest <= 0) break;
      if (i === carrierIdx) { rest--; continue; }
      const u = uOf(t, tx[i]); if (u > L + 2) tx[i] = xOfU(t, L + 2);
      role[i] = ROLE.REST; rest--;
    }
    chooseRuns(br, t, plan, own, bu, bs, oppLine, carrierIdx);
    // un appui court : le partenaire le plus proche du porteur reste à distance de soutien
    let ni = -1, nd = 1e9;
    for (let i = 1; i < 5; i++) { if (i === carrierIdx || role[i] === ROLE.RUN || !bot(i)) continue; const d = hyp(tx[i] - own.x, tz[i] - own.z); if (d < nd) { nd = d; ni = i; } }
    if (ni > 0 && nd > tac.support * 1.4) { const k = tac.support / nd; tx[ni] = own.x + (tx[ni] - own.x) * k; tz[ni] = own.z + (tz[ni] - own.z) * k; }
    // écartement : pas deux cibles à moins de 4 m
    for (let i = 1; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      if (i === carrierIdx || j === carrierIdx) continue;
      const d = hyp(tx[i] - tx[j], tz[i] - tz[j]);
      if (d < 4) { const k = role[j] === ROLE.RUN ? i : j; const o = k === i ? j : i; tz[k] = clamp(tz[k] + (tz[k] >= tz[o] ? 1 : -1) * (4 - d), -10.5, 10.5); }
    }
  }
}

// Courses sans ballon de l'équipe en possession (design §5.2.7). Une course a une cible et une échéance ;
// le coureur démarqué appelle le ballon (événement CALL, au plus une fois toutes les CALL_GAP s).
const FORWARDS = new Set(["striker", "target", "runner"]);
function chooseRuns(br, t, plan, own, bu, bs, oppLine, carrierIdx) {
  const sim = br.sim, P = sim.players, base = t * 5, time = sim.time, tac = br.tactic(t), kn = br.knobs[t];
  const shape = sim.teamCfg[t].shape, dir = dirOf(t);
  const facingFwd = Math.cos(own.facing) * dir > 0.3;
  let d1c = 99; for (let i = 0; i < 10; i++) if (P[i].team !== t) d1c = Math.min(d1c, br.dist(own.slot, i));
  const lp = sim.lastPass;
  for (let i = 1; i < 5; i++) {
    if (i === carrierIdx) continue;
    const q = P[base + i]; if (q.human || plan.role[i] === ROLE.REST) continue;
    const duty = shape.duties[i]; let run = br.runs[q.slot];
    if (run && (run.until <= time || run.team !== t)) { run = null; br.runs[q.slot] = null; }
    if (!run && time >= br.runNext[q.slot]) {
      br.runNext[q.slot] = time + 0.7 + sim.rng() * 0.8;
      const qu = uOf(t, q.x), qs = sOf(t, q.z), R = sim.rng();
      let kind = null, u = 0, s = 0;
      // dédoublement : porteur excentré, partenaire du même côté à sa hauteur ou derrière lui → il passe à l'extérieur
      if ((duty === "wide" || duty === "cb" || duty === "box2box" || duty === "sweeper") && Math.abs(bs) > 4 && Math.sign(qs) === Math.sign(bs) && bu > 10 && bu < 30 && qu < bu + 1 && R < (tac.overlap > 0 ? tac.overlap + 0.15 : 0) * kn.runs) {
        kind = "overlap"; u = bu + 6; s = Math.sign(bs) * 9.5;
      } else if ((duty === "striker" || duty === "runner" || duty === "wide") && 40 - oppLine >= 6 && facingFwd && qu > bu - 4 && R < tac.runs * kn.runs) {
        kind = "inBehind"; u = Math.min(37, Math.max(oppLine + 4, qu + 4)); s = qs * 0.7;
      } else if ((duty === "target" || duty === "striker") && d1c < 2.5 && bu > 8 && bu < 30 && R < 0.6 * kn.runs + 0.2) {
        kind = "checkBack"; u = bu + 6 + sim.rng() * 2; s = bs * 0.5 + (qs - bs) * 0.3;
      } else if ((duty === "box2box" || duty === "pivot" || duty === "wide") && lp && lp.team === t && time - lp.t < 1.5 && lp.to === own.slot && FORWARDS.has(shape.duties[own.slot - base]) && R < 0.5 + 0.5 * tac.runs) {
        kind = "thirdMan"; u = bu + 7; s = -bs * 0.3;
      }
      if (kind) {
        u = clamp(u, 2, 37.5); s = clamp(s, -10.5, 10.5);
        run = br.runs[q.slot] = { kind, team: t, x: xOfU(t, u), z: zOfS(t, s), until: time + 1.5 + sim.rng() * 1.0 };
        const mt = br.metrics[t]; mt.runs++; mt.runKinds[kind] = (mt.runKinds[kind] || 0) + 1;
      }
    }
    if (run) {
      plan.role[i] = ROLE.RUN; plan.tx[i] = run.x; plan.tz[i] = run.z;
      // appel de balle quand on est bien démarqué, que la ligne est libre et que le porteur peut le voir
      // (course en profondeur : porteur tourné vers l'avant ; appui : seulement pour les bons niveaux)
      if ((run.kind !== "checkBack" || kn.runs > 0.5) && (run.kind !== "inBehind" || facingFwd) && time - br.callAt[q.slot] > CALL_GAP) {
        let open = 99; for (let j = 0; j < 10; j++) if (P[j].team !== t) open = Math.min(open, br.dist(q.slot, j));
        if (open > 3.2 && laneClear(sim, own, q.x, q.z, 1.0)) plan.call[i] = 1; // émis par le bot (think)
      }
    }
  }
}
