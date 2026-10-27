// Localisation : parité FR/EN, clés utilisées présentes, paramètres identiques, français par défaut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fr from "../src/i18n/fr.js";
import en from "../src/i18n/en.js";
import { narrText } from "../shared/data/content.js";
import { NARRATION_DOMAINE_FR, NARRATION_DEFAULT_FR } from "../shared/data/narration.fr.js";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const files = dir => readdirSync(dir).flatMap(f => { const p = path.join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.jsx?$/.test(f) ? [p] : []; });
const code = files(SRC).filter(f => !f.includes(`${path.sep}i18n${path.sep}`)).map(f => readFileSync(f, "utf8")).join("\n");

test("mêmes clés en français et en anglais", () => {
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
});

test("mêmes paramètres nommés dans les deux langues", () => {
  const params = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(",");
  for (const k of Object.keys(fr)) assert.equal(params(en[k]), params(fr[k]), k);
});

test("toutes les clés statiques utilisées dans le code existent", () => {
  const used = new Set([...code.matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)].map(m => m[1]));
  for (const m of code.matchAll(/\bt\(\s*[^")`][^)]{0,160}/g)) for (const k of m[0].matchAll(/"([a-z]+\.[a-zA-Z0-9_.]+)"/g)) used.add(k[1]);
  const missing = [...used].filter(k => !k.endsWith(".") && !(k in fr));
  assert.deepEqual(missing, []);
});

test("familles de clés dynamiques complètes", () => {
  const families = {
    "role.": ["gk", "def", "mid", "att"], "phase.": ["lobby", "draft", "setup", "playing", "ended"], "report.result.": ["W", "D", "L"], "settings.q.": ["auto", "low", "medium", "high", "ultra"],
    "report.s.": ["possession", "xg", "shots", "onTarget", "passes", "tackles", "saves", "fouls", "powerups", "subs"],
    "controls.": ["move", "camera", "up", "down", "left", "right", "sprint", "shoot", "pass", "lob", "skill", "tackle", "slide", "switch", "call", "pu1", "pu2", "cam", "board", "menu"],
    "cam.": ["auto", "tv", "tactical", "goal", "ball", "player", "free", "auto.hint", "tv.hint", "tactical.hint", "goal.hint", "ball.hint", "player.hint", "free.hint"],
    "settings.autoSwitch.": ["off", "pass", "assist"], "ctl.scheme.": ["arrows", "wasd", "arrows.desc", "wasd.desc"], "ctl.mouse.": ["auto", "on", "off"],
    "ctl.group.": ["move", "ball", "def", "meta", "pu", "sys"], "training.": ["control", "sprint", "skill", "pass", "shoot", "tackle", "power", "switch", "score"],
    "training.mod.": ["bases", "skills", "setpieces", "defense"],
    "training.skills.": ["cut", "feint", "roulette", "stepover", "nutmeg", "wallpass", "wallkick"],
    "training.setpieces.": ["fk_frame", "pen_score", "pen_save"],
    "training.defense.": ["tackle", "press", "nofoul"],
    "training.drill.": ["dribble", "space", "wall", "defend"],
    "chal.": ["a_goals", "a_assists", "a_saves", "a_tackles", "a_powerups", "a_win", "a_mvp", "m_win", "m_goals", "m_shots", "m_possession", "m_strategy_win", "m_beat_bot", "sci_domain_match", "sci_domain_score", "sci_domains3_win"],
    "evtype.": ["GOAL", "MISS", "SAVE", "TACKLE", "INTERCEPT", "FOUL", "DRIBBLE", "PASS", "POWERUP", "SUB", "STRATEGY", "POST", "PENALTY", "FREEKICK", "BLOCK", "HALFTIME", "SECOND_HALF", "END", "FIREWALL", "SHOT", "TALK"],
    "error.": ["PSEUDO_INVALID", "PSEUDO_RESERVED", "PSEUDO_TAKEN", "PASSWORD_INVALID", "BAD_CREDENTIALS", "NOT_FOUND", "RATE_LIMITED", "NETWORK", "UNAUTHORIZED", "BAD_INPUT", "BAD_JSON", "SERVER_ERROR", "ROOM_NOT_FOUND", "BAD_MODE", "SERVER_FULL", "BAD_LINEUP", "PAYLOAD_TOO_LARGE", "METHOD_NOT_ALLOWED"],
  };
  for (const [prefix, ids] of Object.entries(families)) for (const id of ids) assert.ok(fr[prefix + id], prefix + id);
  for (const i of [1, 2, 3, 4]) { assert.ok(fr[`home.f${i}.title`] && fr[`home.f${i}.desc`]); }
  for (const i of [1, 2, 3, 4, 5, 6]) { assert.ok(fr[`help.q${i}`] && fr[`help.a${i}`]); }
  for (const i of [1, 2, 3, 4, 5]) assert.ok(fr[`help.manager.s${i}`] && fr[`help.arena.s${i}`]);
});

test("aucun carton ni exclusion dans les textes du match (Vision §3, B12)", () => {
  for (const cat of [fr, en]) for (const k of ["report.s.cards", "ev.yellow", "ev.red", "ev.return", "evtype.YELLOW", "evtype.RED", "evtype.RETURN"]) assert.equal(cat[k], undefined, k);
  for (const k of ["ev.ownGoal", "mr.ownGoal", "ev.freekick"]) assert.ok(fr[k] && en[k], k);
});

test("narration du match (fautes comprises, FR/EN) : jamais de carton ni d'exclusion (Vision §3, B12)", () => {
  // toutes les lignes que narrText peut afficher, pour chaque domaine et chaque catégorie, dans les deux langues
  const pools = [[null, NARRATION_DEFAULT_FR], ...Object.entries(NARRATION_DOMAINE_FR)];
  let lines = 0;
  for (const [d, cats] of pools) for (const [c, list] of Object.entries(cats)) for (let i = 0; i < list.length; i++) for (const lang of ["fr", "en"]) {
    const txt = narrText({ c, d, i }, { joueur: "Curie" }, lang); lines++;
    assert.ok(txt, `${lang} ${d}/${c}/${i}`);
    assert.doesNotMatch(txt, /\bcartons?\b|\bcards?\b|exclu|expuls|sent off/i, `${lang} ${d}/${c}/${i}`);
  }
  assert.ok(lines > 300, "lignes de narration vérifiées : " + lines);
});

test("le français est la langue par défaut (aucune détection du navigateur)", () => {
  const src = readFileSync(path.join(SRC, "i18n", "index.jsx"), "utf8");
  assert.match(src, /: "fr"/);
  assert.doesNotMatch(src, /navigator\.language/);
});
