// Lignes du commentateur à partir des événements de match (module pur, W-041) : texte affiché (sous-titres)
// et priorité pour la file (commentary.js). La narration d'origine (shared/data/narration.*.js) est reprise telle
// quelle ; s'y ajoutent des phrases de contexte (i18n `comm.*`) : égalisation, prise d'avantage, doublé, triplé,
// but dans les dernières secondes, mi-temps et fin de match avec le score, arrêts qui NOMMENT le gardien (B10 :
// la narration n'a que 2 lignes génériques d'arrêt, sans nom).
//
// lineForEvent(ev, ctx) → { prio, text, key, kind, ttl? } | null
//   ctx : { t(key, params), lang, nameOf(slot), domainOf(slot), puName(puId, slot), teamName(team),
//           clock?, half?, goals: Map(slot → buts du match), lastKey, rng, n (compteur) }
// Arène : événements de shared/action/sim.js ; Manager (vague 2, même moteur) : mêmes types, plus MISS / PASS /
// DRIBBLE / SUB / STRATEGY qui portent déjà une clé de narration `n`.

import { narrText, narrKey, getPlayer } from "../../shared/data/content.js";
import { NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR } from "../../shared/data/narration.fr.js";
import { NARRATION_DOMAINE_EN, NARRATION_DEFAULT_EN } from "../../shared/data/narration.en.js";
import { PRIO, keyOf } from "./commentary.js";

export const LATE_GOAL_S = 15;   // but dans les 15 dernières secondes de la seconde période
export const SAVE_LINES = 2;     // comm.save.catch.1..2 / comm.save.parry.1..2

// longueur du réservoir d'une clé de narration (pour varier l'indice sans sortir du réservoir)
function poolLen(key) {
  if (!key || typeof key !== "object") return 0;
  return key.d ? NARRATION_DOMAINE_FR[key.d]?.[key.c]?.length || 0 : NARRATION_DEFAULT_FR[key.c]?.length || 0;
}
// clé suivante du même réservoir si la clé vient d'être dite (pas de répétition immédiate)
export function varyKey(key, lastKey) {
  if (!key || keyOf(key) !== lastKey) return key;
  const n = poolLen(key);
  return n > 1 ? { ...key, i: (key.i + 1) % n } : key;
}

const fmtScore = (a, b) => `${a}-${b}`;
const nm = v => (typeof v === "string" ? v : "");

export function lineForEvent(ev, ctx = {}) {
  if (!ev || typeof ev !== "object" || ev.local || typeof ctx.t !== "function") return null;
  const { t } = ctx, lang = ctx.lang === "en" ? "en" : "fr";
  const name = ev.pid ? nm(getPlayer(ev.pid)?.nom) : nm(ctx.nameOf?.(ev.slot));
  const narr = (key, vars) => {
    const k = varyKey(key, ctx.lastKey);
    const text = narrText(k, vars, lang);
    return text ? { text, key: k } : null;
  };
  const withN = (prio, kind, vars = { joueur: name }) => { if (!ev.n) return null; const r = narr(ev.n, vars); return r ? { prio, kind, ...r } : null; };

  switch (ev.type) {
    case "GOAL": {
      let base;
      if (ev.own) base = { text: t("comm.ownGoal", { team: nm(ctx.teamName?.(ev.team)) }), key: "own:" + ev.id };
      else base = (ev.n && narr(ev.n, { joueur: name })) || { text: t("comm.goal", { name }), key: "goal:" + ev.id };
      const extra = goalContext(ev, ctx, name);
      return { prio: PRIO.GOAL, kind: "GOAL", text: extra ? `${base.text} ${extra}` : base.text, key: base.key };
    }
    case "PENALTY": return { prio: PRIO.PENALTY, kind: "PENALTY", text: t("arena.penaltyFor", { name }), key: "pen:" + ev.id };
    case "FREEKICK": return { prio: PRIO.FREEKICK, kind: "FREEKICK", text: t("arena.freekickFor", { name }), key: "fk:" + ev.id };
    case "SAVE": {
      if (ev.n?.d) return withN(PRIO.SAVE, "SAVE");
      // B10 : arrêts nommant le gardien, capté ou repoussé, en alternance
      const kind = ev.parry ? "parry" : "catch", i = ((ctx.n | 0) % SAVE_LINES) + 1;
      return { prio: PRIO.SAVE, kind: "SAVE", text: t(`comm.save.${kind}.${i}`, { name }), key: `save:${kind}:${i}` };
    }
    case "POWERUP": return withN(PRIO.POWERUP, "POWERUP", { joueur: name, pu: nm(ctx.puName?.(ev.pu, ev.slot)) });
    case "POST": return { prio: PRIO.POST, kind: "POST", text: t("ev.post", { name }), key: "post:" + ev.id };
    case "SHOT": {
      if (ev.onTarget !== false || !(ev.slot >= 0)) return null;
      const rng = typeof ctx.rng === "function" ? ctx.rng : Math.random;
      const r = narr(narrKey("tir_rate", ctx.domainOf?.(ev.slot) || null, rng), { joueur: name });
      return r ? { prio: PRIO.MISS, kind: "MISS", ...r } : null;
    }
    case "MISS": return withN(PRIO.MISS, "MISS");
    case "TACKLE": case "INTERCEPT": case "FOUL": case "DRIBBLE": return withN(PRIO[ev.type], ev.type);
    case "SKILL": return ev.ok === false ? null : withN(PRIO.SKILL, "SKILL");
    case "PASS": return withN(PRIO.PASS, "PASS");
    case "HALFTIME": case "END": {
      const s = Array.isArray(ev.score) ? ev.score : Array.isArray(ctx.score) ? ctx.score : null;
      if (!s) return { prio: PRIO[ev.type], kind: ev.type, ttl: 8000, text: t(ev.type === "END" ? "ev.end" : "ev.halftime"), key: ev.type };
      return { prio: PRIO[ev.type], kind: ev.type, ttl: 8000, key: ev.type + ":" + s.join("-"),
        text: t(ev.type === "END" ? "comm.end" : "comm.halftime", { home: nm(ctx.teamName?.(0)), away: nm(ctx.teamName?.(1)), a: s[0], b: s[1] }) };
    }
    case "SECOND_HALF": return { prio: PRIO.SECOND_HALF, kind: "SECOND_HALF", text: t("comm.secondHalf"), key: "2nd" };
    default: return null;
  }
}

// phrase de contexte d'un but : triplé > doublé > dernières secondes > égalisation > prise d'avantage
function goalContext(ev, ctx, name) {
  const { t } = ctx;
  const n = !ev.own && ev.slot >= 0 && ctx.goals instanceof Map ? ctx.goals.get(ev.slot) || 0 : 0;
  if (n === 3) return t("comm.ctx.hattrick", { name });
  if (n === 2) return t("comm.ctx.brace", { name });
  if (ctx.half === 2 && typeof ctx.clock === "number" && ctx.clock <= LATE_GOAL_S) return t("comm.ctx.late");
  const s = Array.isArray(ev.score) ? ev.score : null;
  if (!s || !(ev.team === 0 || ev.team === 1)) return "";
  const me = s[ev.team], them = s[1 - ev.team];
  if (me === them) return t("comm.ctx.equalizer", { score: fmtScore(me, them) });
  if (me === them + 1) return t("comm.ctx.lead", { team: nm(ctx.teamName?.(ev.team)), score: fmtScore(me, them) });
  return "";
}

// ── Façade historique (voice.js → speak) : reconnaître une ligne de but pour lui donner la priorité ──
let goalRes = null;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function isGoalLine(text) {
  if (typeof text !== "string" || !text) return false;
  if (!goalRes) {
    goalRes = [];
    for (const [dom, def] of [[NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR], [NARRATION_DOMAINE_EN, NARRATION_DEFAULT_EN]]) {
      const lines = [...Object.values(dom).flatMap(d => d.but_marque || []), ...(def.but_marque || [])];
      for (const l of lines) goalRes.push(new RegExp("^" + esc(l).replace(/\\\{joueur\\\}|\{joueur\}/g, ".*?")));
    }
  }
  return goalRes.some(re => re.test(text));
}
