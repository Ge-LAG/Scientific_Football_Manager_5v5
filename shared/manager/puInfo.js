// Effets d'un power-up tels qu'ils s'appliquent depuis W-055 (D-002 « un seul moteur ») — source des textes de
// l'interface (choix des power-ups emportés, fiche du scientifique, bibliothèque) :
// - dans les deux modes : l'effet de jeu de l'Arène (pare-feu, onde de choc, gel, élan…) et les bonus de
//   caractéristiques du lanceur (négatifs compris), pendant `arena.duration` s de jeu, recharge `arena.cooldown` s ;
// - au Labo Tactique (Manager) en plus : malus adverses (dans le rayon de l'aura de ralentissement, sinon toute
//   l'équipe adverse) et énergie rendue à l'équipe (fatigue de match) ;
// - dans l'Arène en plus : le malus de l'aura de ralentissement (Sang-froid −8 dans son rayon, B9).
// Le moteur (shared/action/sim.js, activatePowerUp/statOf) fait foi ; tests/powerup-texts.test.js vérifie l'accord.
import { ARENA_AURA_MALUS } from "../action/tactics.js";
import { attrName, puText } from "../data/content.js";

export function puEffects(pu) {
  const a = pu?.arena || {};
  const aura = a.effect === "slowAura";
  return {
    duration: a.duration || 0, cooldown: a.cooldown || 0,
    buffs: Object.entries(pu?.buffs || {}),
    manager: {
      opp: pu?.debuffOpponents ? { list: Object.entries(pu.debuffOpponents), radius: aura ? a.radius || 0 : 0 } : null,
      energy: pu?.healStamina || 0,
    },
    arena: { opp: aura ? { list: Object.entries(ARENA_AURA_MALUS), radius: a.radius || 0 } : null },
  };
}

const signed = v => (v > 0 ? "+" : "−") + Math.abs(v);
const statList = (list, lang) => list.map(([k, v]) => `${attrName(k, lang)} ${signed(v)}`).join(", ");
const oppText = (opp, t, lang) => (opp.radius ? t("pu.oppNear", { r: opp.radius, list: statList(opp.list, lang) }) : t("pu.oppAll", { list: statList(opp.list, lang) }));

// Lignes de texte localisées (t = fonction de traduction de l'interface) : { effect, bonus, manager, arena, timing }
// (bonus : bonus du lanceur, plus le malus adverse quand il est le même dans les deux modes ; manager / arena :
// effets propres à ce mode, ou null).
export function puLines(pu, t, lang) {
  const x = puEffects(pu), tx = puText(pu, lang);
  const mOpp = x.manager.opp ? oppText(x.manager.opp, t, lang) : null, aOpp = x.arena.opp ? oppText(x.arena.opp, t, lang) : null;
  const same = !!mOpp && mOpp === aOpp; // ex. Catalyse Sociale : Sang-froid −8 à moins de 9 m dans les deux modes
  const both = [x.buffs.length && t("pu.bonus", { list: statList(x.buffs, lang) }), same && mOpp].filter(Boolean);
  const mgr = [!same && mOpp, x.manager.energy && t("pu.energy", { n: x.manager.energy })].filter(Boolean);
  return {
    effect: tx.arena || "",
    bonus: both.join(" · "),
    manager: mgr.length ? mgr.join(" · ") : null,
    arena: !same && aOpp ? aOpp : null,
    timing: t("pu.timing", { d: x.duration, c: x.cooldown }),
  };
}

// Résumé d'une ligne pour le choix des power-ups emportés : effet, bonus, effets propres au mode, durée et recharge.
export function puSummary(pu, t, lang, mode = "manager") {
  const l = puLines(pu, t, lang);
  return [l.effect, l.bonus, mode === "manager" ? l.manager : l.arena, l.timing].filter(Boolean).join(" · ");
}
