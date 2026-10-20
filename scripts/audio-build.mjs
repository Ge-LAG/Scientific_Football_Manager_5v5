// Banque d'échantillons CC0 (W-058 A3) : script de développement, jamais exécuté par le jeu ni par `npm test`.
// Prend les fichiers téléchargés (données non fiables, simplement lues par ffmpeg) dans un dossier de travail,
// les découpe, les met en boucle (fondu enchaîné à puissance constante), les normalise (crête ou LUFS EBU R128
// en deux passes) et les encode en MP3 dans src/audio/assets/, puis réécrit src/audio/assets/CREDITS.json.
//
//   node scripts/audio-build.mjs --src <dossier des téléchargements> [--ffmpeg <ffmpeg.exe>] [--work <dossier temporaire>]
//
// <dossier des téléchargements> contient : audio-freesound/fs-<id>.mp3 (aperçus HQ des pages freesound.org
// marquées « Creative Commons 0 »), audio-kenney-<pack>/Audio/*.ogg (packs Kenney.nl, CC0) et
// audio-opengameart/oga-*.ogg (pages OpenGameArt dont la seule licence est CC0). Chaque fichier source est
// vérifié par son empreinte SHA-256 avant usage : un fichier différent de celui dont la licence a été lue est refusé.
// ffmpeg n'est qu'un outil de développement (aucune dépendance d'exécution).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "src", "audio", "assets");
// sons RETENUS (held: true) : écrits hors du dossier empaqueté, crédités sous « held » (manifest.js HELD)
const HELD_ASSETS = path.join(ROOT, "src", "audio", "assets-held");
const HELD_STATUS = "écoute PO requise avant publication";
const HELD_REASON = "Enregistrement du Millerntor (FC St. Pauli) : la licence CC0 couvre l'enregistrement, pas une musique diffusée par la sono ni un chant reconnaissable captés par le micro. Contrôle de périodicité seul (scripts/audio-screen.mjs : rien dans les ~9 LU du lit, en deçà non exclu) ; aucune écoute. Hors du jeu (dossier assets-held, non empaqueté) jusqu'à l'écoute du PO.";
const CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/";
const DOWNLOADED = "2026-10-19"; // date (UTC) des téléchargements et de la lecture des pages de licence

// Empreintes SHA-256 des fichiers téléchargés dont la licence a été vérifiée (refus de tout autre fichier).
const HASHES = {
 "fs-829456": "41b928d988ea51bfdc75376eae09ea5d98eeeead5b8fae82bf0beda2af870ca4",
 "fs-829453": "71acd26f6bccdacb1c30d4cb299ff400917dec2856adc3c9414a8609d04acfdc",
 "fs-678544": "77765a7ec1439e63527e22d323e9699c97c8cd6ce010c310ef5843179f95f402",
 "fs-494362": "1c75d7dcb4833427e7a403275f9dda815c3e8e3a19f723e892d2bf46dd882768",
 "fs-612131": "e3feaa9134f69db9ad01c13ba851e4f44d7ede0748bb3596e8ca82f58f1a51d6",
 "fs-619007": "ab4324ebc6b6f96846df7da0ef6c15471207f353d0621d039a0e77e30d512357",
 "fs-678666": "1bcd53f6803d9c90de43c311ec78357f3afbc845c4d7045e56f0b9cb9d4f98b8",
 "fs-678543": "72f8061dddc5352e786d71384d946f1a9bc3cf5d8080beb454259c601b654b0b",
 "fs-678538": "55eb931d5eabfcd3ed3924cb7d90e67b9f3bce337ffd7c26f4246013184b29d6",
 "fs-764356": "3846a83d3dd5dd49455d164c7425160956f2a363ca0777a67af49b82361226a3",
 "fs-424793": "7e25699488e671e3e8920e4990e6f05dba890dd00ebe7fa22d01fed7ce4b3462",
 "fs-568995": "f2a730ed5678fa0958a291fe934b5c1dda0324a9324a92da845932a3bba67812",
 "fs-538422": "1bc56409d3439a16fd54bc8fa83affb7e2bc69519b15ac49979d924e895910bf",
 "fs-555042": "7b5b6bd8f7567832c98f030e94783dba04108d74fef42fb24d5b2bbf1abb3949",
 "fs-813402": "ca6060707caaf4bc7603363b681086e2bc33a4807e5151c506c5f0ee9f6e6366",
 "fs-446639": "e7ffb0cb9f9daa3a963a5b1f9576591759fa6f7cb3ecbe454ffae2383338d28c",
 "fs-261267": "a3528faad72f837bf06a9bc2f52a5a38d0df2fcf6346c2af2f198bd1069a725c",
 "fs-406490": "3cd54e4b3515b23241ded1f1d65ef86a6fa3d514a38ba358d009d025e4b847c3",
 "fs-816989": "d06264a41ee5eab42bcb2588ca041592f3b8b11c50bfaa2a4b1836266659f44e",
 "fs-813410": "094928cab68000fc6114b50a64e54a132260fb7b7656c5c12c435a4a2342edee",
 "fs-164536": "167d0a5cfe20df2847256590d1bbf7f5d14e66f1ec84f268b1951b1eca6b360b",
 "fs-813394": "2ea99d38dd73ec6e00db5442f8ed8791f8afda504bd243dd9206a0ebe846a3d1",
 "kenney-impact-sounds/impactGlass_light_000.ogg": "d750cf88097d0c3e69920e6e14496e1444e1a9da01aa4cca8f5ec8cb44c57b4f",
 "kenney-impact-sounds/impactGlass_medium_000.ogg": "9252d50bfb85edb17d6073c4a7806e10cdb9de56d3dbfc93a4b9727146d2df6d",
 "kenney-impact-sounds/impactGlass_heavy_000.ogg": "b44b39a940e8948e74b9bd3776bff980df43cf220abdaf0d467dc4c43c0244a5",
 "kenney-impact-sounds/impactMetal_heavy_001.ogg": "83554049f81f4db9209379e103c30bfa63f65c42189a03f300b045c2c82e23ae",
 "kenney-impact-sounds/impactPunch_heavy_000.ogg": "b33a8f14068aec24ec69ba85e5e87fdc41228975f6a1a3e44a6e7d6fc3d9f8d8",
 "kenney-impact-sounds/impactPunch_heavy_001.ogg": "f92f5cb6ba4ff2766497292ffd90865654317eeca976f5652e0708dbdcdc0dd9",
 "kenney-impact-sounds/impactSoft_heavy_000.ogg": "49e7ca88743fca974bb8676ea138b751cfd8f9033b5e7af8736c2a215d6edbc1",
 "kenney-impact-sounds/impactSoft_heavy_001.ogg": "4d0096364ba9e46119d2ff6df493fdc101bd2e1efae061da5e5f77a53b3fdcb6",
 "kenney-sci-fi-sounds/laserLarge_000.ogg": "a56d95794cd732d6c2d66ce488c14cf557fe526c282897c9a77675c2bd9b77e6",
 "kenney-digital-audio/threeTone1.ogg": "bdf21eb12e65507f091d074886fdac820e1ccae51d060caa168e5567acadb84b",
 "kenney-sci-fi-sounds/forceField_000.ogg": "c2916f2a062c8ddd1aca2826d134fe90847037db31342726ffb0f9097afe339c",
 "kenney-digital-audio/phaserUp2.ogg": "8f158744623b8d7a6d68aec5ba0716b8edd76a7461646071120c81f81dc54792",
 "kenney-digital-audio/powerUp1.ogg": "8c361b624b560c0bc30ea3063b71212bc30caebf425c9df2481c13b25561485c",
 "kenney-digital-audio/phaserDown1.ogg": "d2d046cd0247045f8819905fc9719a7237ccbd590b3128ce58a61a81f50d208b",
 "kenney-sci-fi-sounds/lowFrequency_explosion_000.ogg": "3cb48d86dab63140cfb9aaeea4d4a6846abaca5831d157d8adbec0490da26343",
 "kenney-digital-audio/powerUp2.ogg": "83786b43d828a399e14ac20604b63a60ca05385977f5477d00304c2adc696204",
 "kenney-interface-sounds/click_002.ogg": "adcd1f4adc35f1b41bc1b5bbefeff7aa44f2f3f0d96d3199b544140c7c1e761c",
 "kenney-interface-sounds/tick_002.ogg": "869442f54214be902ec7437f79e400dc91c1bfd90d18a6dd2d5b7e41ffbf457b",
 "kenney-interface-sounds/confirmation_001.ogg": "063564703b6094d70718a3e787a55cc9141611e4ecd6b6637f8828f79b4a8c3a",
 "kenney-interface-sounds/back_002.ogg": "61581c58194e3f19f531072edabbc344204c7e0a2887b8ededce4357bcf09195",
 "kenney-interface-sounds/toggle_002.ogg": "1f564f5520cfa0764028ce245ad97599d3ece8f0ab504554c403af92ac72b900",
 "kenney-interface-sounds/error_004.ogg": "0b574cea597d96507e782ae9764f88482ce49f46e931e57054bf7150047f2d69",
 "kenney-music-jingles/Steel jingles/jingles_STEEL02.ogg": "891c2b48d3586744b38be18b8c5a35f46ac30fe06efb48f70f3f5528a0cec0c3",
 "kenney-music-jingles/Steel jingles/jingles_STEEL07.ogg": "206b5cb18870c1faa393047cb857eda28441b9682380c9eb5910119ea04c2ece",
 "kenney-music-jingles/Steel jingles/jingles_STEEL13.ogg": "1eddde22f0894c2267d558198d7fbfb289423929d0a060a3c4f5e1b6ab83be49",
 "kenney-music-jingles/Steel jingles/jingles_STEEL10.ogg": "88a6645658b15dc327a2377ca7354e364625f081cd6ff9fda0b46dc54f664b71",
 "oga-midnight-drive": "0cec2b4468bd7e6ebc9ad0de21cdba7ada6260680d1c9e05bc8f5c733cf3e23f"
};

// ── Sources (page lue, auteur, empreinte du fichier téléchargé) ─────────────────────────────────────────────
const fs = (id, author, title) => ({ file: `audio-freesound/fs-${id}.mp3`, url: `https://freesound.org/people/${author}/sounds/${id}/`, author, title, sha256: HASHES[`fs-${id}`], original: "aperçu HQ MP3 de la page" });
const kenney = (pack, name, file) => ({ file: `audio-kenney-${pack}/Audio/${file}`, url: `https://kenney.nl/assets/${pack}`, author: "Kenney (kenney.nl)", title: `${name} — ${file}`, sha256: HASHES[`kenney-${pack}/${file}`], original: "pack ZIP officiel (License.txt : CC0)" });
const SOURCES = {
  "fs-829456": fs(829456, "itmightgetloud", "CRWDReac-SOCCER_Millerntor Stadium Crowd Reaction Mood Waves 01"),
  "fs-829453": fs(829453, "itmightgetloud", "CRWDReac-SOCCER_Millerntor Stadium Crowd Reaction Excited 01"),
  "fs-678544": fs(678544, "mglennsound", "AF Crowd Cheer LOOP .wav"),
  "fs-494362": fs(494362, "Sandermotions", "Soccer stadium Oehh.wav"),
  "fs-612131": fs(612131, "felix.blume", "Crowd yelling huuuuu (60k persons) during a soccer game in Brazil"),
  "fs-619007": fs(619007, "mrrap4food", "crowd `oh - - disappointed.mp3"),
  "fs-678666": fs(678666, "mglennsound", "AF Crowd Oof Wince 1.wav"),
  "fs-678543": fs(678543, "mglennsound", "AF Crowd Cheer Clapping Natural Ending.wav"),
  "fs-678538": fs(678538, "mglennsound", "AF Crowd Boo Hiss LOOP.wav"),
  "fs-764356": fs(764356, "ShangusBurger", "WHSTMisc_Crowd Whistling With Pitch Movement"),
  "fs-424793": fs(424793, "johnnyguitar01", "crowd clap rhythmic.wav"),
  "fs-568995": fs(568995, "strongbot", "metal whistle.wav"),
  "fs-538422": fs(538422, "Rosa-Orenes256", "Referee whistle sound.wav"),
  "fs-555042": fs(555042, "bittermelonheart", "Soccer Ball Kick"),
  "fs-813402": fs(813402, "Luisa_Sanchez", "Soccer ball kick"),
  "fs-446639": fs(446639, "Nicolas4677", "Ball Kick"),
  "fs-261267": fs(261267, "musita182", "Soccer Kick.wav"),
  "fs-406490": fs(406490, "Anthousai", "hit - metallic - basketball hoop pipe 01.wav"),
  "fs-816989": fs(816989, "Luisa_Sanchez", "soccer net"),
  "fs-813410": fs(813410, "Luisa_Sanchez", "Soccer net"),
  "fs-164536": fs(164536, "martinimeniscus", "Glove Catch 12 FF003.aif"),
  "fs-813394": fs(813394, "Luisa_Sanchez", "Catching a baseball glove"),
  "oga-midnight-drive": { file: "audio-opengameart/oga-midnight_drive.ogg", url: "https://opengameart.org/content/midnight-drive", author: "congusbongus", title: "Midnight Drive", sha256: HASHES["oga-midnight-drive"], original: "midnight_drive.ogg de la page" },
};
const K = (pack, name, file) => { const k = `kenney-${pack}/${file}`; if (!SOURCES[k]) SOURCES[k] = kenney(pack, name, file); return k; };

// ── Recettes ─────────────────────────────────────────────────────────────────────────────────────────────────
// out : chemin sous src/audio/assets ; ss/t : découpe (s) ; ch : canaux ; kbps ; ar : fréquence ;
// norm : { peak: dBFS } (sons courts) ou { lufs } (lits, musique) ; fi/fo : fondus (s) ; loop : durée du
// fondu enchaîné de bouclage (la sortie dure t − loop).
const one = (id, out, src, ss, t, o = {}) => ({ id, out, src, ss, t, ch: 1, kbps: 64, ar: 48000, norm: { peak: -3 }, fi: 0.004, fo: Math.min(0.08, t / 4), ...o });
const RECIPES = [
  // Palier 1 : foule et arbitre
  { id: "crowd.bed", out: "crowd/bed_1.mp3", src: "fs-829456", ss: 200, t: 17.5, loop: 1.5, ch: 2, kbps: 80, ar: 48000, norm: { lufs: -23 }, held: true },
  { id: "crowd.excited", out: "crowd/excited_1.mp3", src: "fs-678544", ss: 2, t: 13.5, loop: 1.5, ch: 2, kbps: 80, ar: 48000, norm: { lufs: -20 } },
  one("crowd.roar", "crowd/roar_1.mp3", "fs-829453", 0.25, 5.75, { fi: 0.01, fo: 0.4, held: true }),
  one("crowd.roar", "crowd/roar_2.mp3", "fs-829453", 7.0, 6.2, { fi: 0.01, fo: 0.4, held: true }),
  one("crowd.ooh", "crowd/ooh_1.mp3", "fs-494362", 2.9, 2.6, { fi: 0.15, fo: 0.6 }),
  one("crowd.ooh", "crowd/ooh_2.mp3", "fs-612131", 31.0, 3.2, { fi: 0.2, fo: 0.8 }),
  one("crowd.aww", "crowd/aww_1.mp3", "fs-619007", 0.3, 1.7, { fi: 0.03, fo: 0.4 }),
  one("crowd.aww", "crowd/aww_2.mp3", "fs-678666", 0.1, 2.8, { fi: 0.03, fo: 0.6 }),
  one("ref.whistle", "ref/whistle_1.mp3", "fs-568995", 12.68, 0.95, { fi: 0.004, fo: 0.06 }),
  one("ref.whistle", "ref/whistle_2.mp3", "fs-568995", 6.70, 0.78, { fi: 0.004, fo: 0.06 }),
  one("ref.whistle", "ref/whistle_3.mp3", "fs-538422", 0.0, 0.52, { fi: 0.004, fo: 0.06 }),
  // Palier 1 : ballon
  one("ball.kick", "ball/kick_1.mp3", "fs-555042", 0.02, 0.3),
  one("ball.kick", "ball/kick_2.mp3", "fs-813402", 0.57, 0.35),
  one("ball.kick", "ball/kick_3.mp3", "fs-813402", 1.93, 0.4),
  one("ball.pass", "ball/pass_1.mp3", "fs-446639", 0.06, 0.32),
  one("ball.pass", "ball/pass_2.mp3", "fs-261267", 0.055, 0.3),
  one("ball.glass", "ball/glass_1.mp3", K("impact-sounds", "Impact Sounds", "impactGlass_light_000.ogg"), 0, 0.22),
  one("ball.glass", "ball/glass_2.mp3", K("impact-sounds", "Impact Sounds", "impactGlass_medium_000.ogg"), 0, 0.32),
  one("ball.glass", "ball/glass_3.mp3", K("impact-sounds", "Impact Sounds", "impactGlass_heavy_000.ogg"), 0, 0.24),
  one("ball.post", "ball/post_1.mp3", "fs-406490", 0, 1.2, { fo: 0.5 }),
  one("ball.post", "ball/post_2.mp3", K("impact-sounds", "Impact Sounds", "impactMetal_heavy_001.ogg"), 0, 0.36, { fo: 0.15 }),
  one("ball.net", "ball/net_1.mp3", "fs-816989", 0.12, 0.6, { fo: 0.2 }),
  one("ball.net", "ball/net_2.mp3", "fs-813410", 1.35, 0.6, { fo: 0.2 }),
  // Palier 2 : foule
  one("crowd.applause", "crowd/applause_1.mp3", "fs-678543", 13, 6, { fi: 0.4, fo: 1.5 }),
  one("crowd.applause", "crowd/applause_2.mp3", "fs-678543", 20, 6, { fi: 0.4, fo: 1.5 }),
  one("crowd.boo", "crowd/boo_1.mp3", "fs-678538", 0, 4.5, { fi: 0.3, fo: 1.2 }),
  one("crowd.whistles", "crowd/whistles_1.mp3", "fs-764356", 1.0, 5, { fi: 0.3, fo: 1.2 }),
  one("crowd.claps", "crowd/claps_1.mp3", "fs-424793", 0, 5, { fi: 0.05, fo: 0.6 }),
  // Palier 2 : gardien, corps, power-ups
  one("keeper.catch", "keeper/catch_1.mp3", "fs-164536", 0.24, 0.4),
  one("keeper.catch", "keeper/catch_2.mp3", "fs-813394", 1.07, 0.4),
  one("keeper.punch", "keeper/punch_1.mp3", K("impact-sounds", "Impact Sounds", "impactPunch_heavy_000.ogg"), 0.005, 0.4),
  one("keeper.punch", "keeper/punch_2.mp3", K("impact-sounds", "Impact Sounds", "impactPunch_heavy_001.ogg"), 0.004, 0.36),
  one("body.thud", "body/thud_1.mp3", K("impact-sounds", "Impact Sounds", "impactSoft_heavy_000.ogg"), 0, 0.42),
  one("body.thud", "body/thud_2.mp3", K("impact-sounds", "Impact Sounds", "impactSoft_heavy_001.ogg"), 0, 0.46),
  one("pu.shot", "pu/shot_1.mp3", K("sci-fi-sounds", "Sci-Fi Sounds", "laserLarge_000.ogg"), 0, 0.45),
  one("pu.pass", "pu/pass_1.mp3", K("digital-audio", "Digital Audio", "threeTone1.ogg"), 0.08, 0.52),
  one("pu.shield", "pu/shield_1.mp3", K("sci-fi-sounds", "Sci-Fi Sounds", "forceField_000.ogg"), 0, 0.72, { fo: 0.2 }),
  one("pu.move", "pu/move_1.mp3", K("digital-audio", "Digital Audio", "phaserUp2.ogg"), 0.08, 0.32),
  one("pu.team", "pu/team_1.mp3", K("digital-audio", "Digital Audio", "powerUp1.ogg"), 0.09, 0.96, { fo: 0.2 }),
  one("pu.slowAura", "pu/slow_1.mp3", K("digital-audio", "Digital Audio", "phaserDown1.ogg"), 0.11, 0.37),
  one("pu.shockwave", "pu/shockwave_1.mp3", K("sci-fi-sounds", "Sci-Fi Sounds", "lowFrequency_explosion_000.ogg"), 0.03, 1.27, { fo: 0.4 }),
  one("pu.generic", "pu/generic_1.mp3", K("digital-audio", "Digital Audio", "powerUp2.ogg"), 0.11, 0.21),
  // Interface (chargée au premier geste dans les menus)
  one("ui.click", "ui/click.mp3", K("interface-sounds", "Interface Sounds", "click_002.ogg"), 0, 0.03, { fo: 0.008, kbps: 48 }),
  one("ui.hover", "ui/hover.mp3", K("interface-sounds", "Interface Sounds", "tick_002.ogg"), 0, 0.03, { fo: 0.008, kbps: 48 }),
  one("ui.confirm", "ui/confirm.mp3", K("interface-sounds", "Interface Sounds", "confirmation_001.ogg"), 0, 0.29, { kbps: 48 }),
  one("ui.back", "ui/back.mp3", K("interface-sounds", "Interface Sounds", "back_002.ogg"), 0, 0.07, { fo: 0.02, kbps: 48 }),
  one("ui.toggle", "ui/toggle.mp3", K("interface-sounds", "Interface Sounds", "toggle_002.ogg"), 0, 0.11, { fo: 0.03, kbps: 48 }),
  one("ui.error", "ui/error.mp3", K("interface-sounds", "Interface Sounds", "error_004.ogg"), 0, 0.1, { fo: 0.03, kbps: 48 }),
  // Musique (diffusée en continu par un élément <audio>, jamais décodée)
  { id: "music.menu", out: "music/menu.mp3", src: "oga-midnight-drive", ss: 0, t: 160, ch: 2, kbps: 112, ar: 44100, norm: { lufs: -16 }, fi: 0.05, fo: 4 },
  one("music.win", "music/win.mp3", K("music-jingles", "Music Jingles", "Steel jingles/jingles_STEEL02.ogg"), 0.015, 1.3, { ch: 2, kbps: 96, ar: 44100, fo: 0.25 }),
  one("music.lose", "music/lose.mp3", K("music-jingles", "Music Jingles", "Steel jingles/jingles_STEEL07.ogg"), 0, 1.5, { ch: 2, kbps: 96, ar: 44100, fo: 0.25 }),
  one("music.draw", "music/draw.mp3", K("music-jingles", "Music Jingles", "Steel jingles/jingles_STEEL13.ogg"), 0.03, 1.02, { ch: 2, kbps: 96, ar: 44100, fo: 0.25 }),
  one("music.levelup", "music/levelup.mp3", K("music-jingles", "Music Jingles", "Steel jingles/jingles_STEEL10.ogg"), 0, 0.91, { ch: 2, kbps: 96, ar: 44100, fo: 0.2 }),
];

// ── Exécution ───────────────────────────────────────────────────────────────────────────────────────────────
function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith("--")) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith("--") ? a[++i] : true;
  return o;
}
const opt = args();
if (!opt.src) { console.error("usage : node scripts/audio-build.mjs --src <dossier des téléchargements> [--ffmpeg <exe>] [--work <dossier>]"); process.exit(2); }
const FFMPEG = opt.ffmpeg || process.env.FFMPEG || "ffmpeg";
const SRC = path.resolve(opt.src);
const WORK = path.resolve(opt.work || path.join(tmpdir(), "pss-audio-build"));
mkdirSync(WORK, { recursive: true });

function ff(argv) {
  const r = spawnSync(FFMPEG, ["-hide_banner", "-nostdin", "-y", ...argv], { maxBuffer: 1 << 26, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg a échoué (${r.status}) : ${(r.stderr || "").slice(-600)}`);
  return r.stderr || "";
}
const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const r3 = v => Math.round(v * 1000) / 1000;

const verified = new Map();
function source(key) {
  const s = SOURCES[key];
  if (!s) throw new Error("source inconnue " + key);
  const file = path.join(SRC, s.file);
  if (!verified.has(key)) {
    const h = sha(file);
    if (!s.sha256 || s.sha256 !== h) throw new Error(`empreinte inattendue pour ${s.file} : ${h}`);
    verified.set(key, h);
  }
  return { ...s, path: file, sha256: verified.get(key) };
}

function render(rc, src) {
  const tmp = path.join(WORK, rc.out.replace(/[\\/]/g, "_") + ".wav");
  const pre = ["-ss", String(rc.ss), "-t", String(rc.t), "-i", src.path];
  if (rc.loop) {
    const n = r3(rc.t - rc.loop), x = rc.loop;
    const fc = `[0:a]aresample=${rc.ar},asplit=2[a][b];[a]atrim=0:${n},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=${x}:curve=qsin[h];` +
      `[b]atrim=${n}:${rc.t},asetpts=PTS-STARTPTS,afade=t=out:st=0:d=${x}:curve=qsin,apad=whole_dur=${n}[q];[h][q]amix=inputs=2:normalize=0:duration=first[o]`;
    ff([...pre, "-filter_complex", fc, "-map", "[o]", "-ac", String(rc.ch), "-ar", String(rc.ar), "-c:a", "pcm_f32le", tmp]);
  } else {
    const fo = Math.max(0.002, rc.fo || 0.002), fi = Math.max(0.001, rc.fi || 0.001);
    ff([...pre, "-af", `aresample=${rc.ar},afade=t=in:st=0:d=${fi},afade=t=out:st=${r3(Math.max(0, rc.t - fo))}:d=${fo}`, "-ac", String(rc.ch), "-ar", String(rc.ar), "-c:a", "pcm_f32le", tmp]);
  }
  return tmp;
}

function normFilter(rc, tmp) {
  if (rc.norm.peak != null) {
    const log = ff(["-i", tmp, "-af", "volumedetect", "-f", "null", "-"]);
    const max = Number((log.match(/max_volume:\s*(-?[\d.]+) dB/) || [])[1]);
    if (!Number.isFinite(max)) throw new Error("volumedetect illisible pour " + rc.out);
    return { filter: `volume=${r3(rc.norm.peak - max)}dB`, measured: { maxDb: max } };
  }
  const target = `I=${rc.norm.lufs}:TP=-2:LRA=20`;
  const log = ff(["-i", tmp, "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"]);
  const m = JSON.parse(log.slice(log.lastIndexOf("{"), log.lastIndexOf("}") + 1));
  return {
    filter: `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=${rc.ar}`,
    measured: { lufs: Number(m.input_i) },
  };
}

function probeDuration(file) {
  const log = ff(["-i", file, "-f", "null", "-"]);
  const t = [...log.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop();
  return t ? r3(Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3])) : null;
}

const credits = {}, held = {};
for (const rc of RECIPES) {
  const src = source(rc.src);
  const tmp = render(rc, src);
  const { filter } = normFilter(rc, tmp);
  const out = path.join(rc.held ? HELD_ASSETS : ASSETS, rc.out);
  mkdirSync(path.dirname(out), { recursive: true });
  ff(["-i", tmp, "-af", filter, "-ac", String(rc.ch), "-ar", String(rc.ar), "-c:a", "libmp3lame", "-b:a", `${rc.kbps}k`, "-map_metadata", "-1", "-id3v2_version", "0", out]);
  rmSync(tmp, { force: true });
  const bytes = statSync(out).size;
  const duration = probeDuration(out);
  const edit = [`extrait ${rc.ss}–${r3(rc.ss + rc.t)} s`, rc.loop ? `boucle (fondu enchaîné ${rc.loop} s, ${r3(rc.t - rc.loop)} s)` : null,
    rc.norm.peak != null ? `crête ${rc.norm.peak} dBFS` : `${rc.norm.lufs} LUFS`, `${rc.ch === 1 ? "mono" : "stéréo"} ${rc.kbps} kb/s`].filter(Boolean).join(", ");
  ((rc.held ? held : credits)[rc.id] ||= []).push({
    file: rc.out, title: src.title, author: src.author, source: src.url, licence: "CC0-1.0", licenceUrl: CC0_URL,
    downloaded: DOWNLOADED, original: src.original, sourceSha256: src.sha256, edit, bytes, duration, channels: rc.ch,
    ...(rc.loop ? { loop: true } : {}),
    ...(rc.held ? { status: HELD_STATUS, reason: HELD_REASON } : {}),
  });
  console.log(`${rc.out.padEnd(26)} ${String(bytes).padStart(8)} o  ${String(duration).padStart(7)} s  ← ${rc.src}`);
}

const doc = {
  licence: "CC0-1.0",
  policy: "Uniquement des sons dont la page source indique CC0 / Creative Commons 0 au moment du téléchargement (Kenney.nl, freesound.org, OpenGameArt.org). Attribution non requise, conservée pour la traçabilité (TD-005).",
  generator: "scripts/audio-build.mjs",
  ids: credits,
  held,
};
writeFileSync(path.join(ASSETS, "CREDITS.json"), JSON.stringify(doc, null, 1) + "\n");
console.log("CREDITS.json écrit :", Object.keys(credits).length, "identifiants");
