// Normalisation du texte destiné à la synthèse vocale (module pur, W-041) : le texte AFFICHÉ (fil, sous-titres)
// reste inchangé ; seul ce qui est prononcé est réécrit pour que les voix du navigateur le lisent bien.
//   - émojis, sélecteurs de variante, liants (ZWJ), drapeaux, tons de peau : retirés ;
//   - mots « criés » : BUUUT → « Buuut », GOOOAL → « Gooal », SELECT / ALERTE → casse normale (certaines voix
//     épellent les mots en capitales) ; les sigles courts (URL, CQFD, ADN, SSH…) restent épelés ;
//   - symboles : → « , », * « étoile / star », = « égale / equals », × « fois / times », % « pour cent / percent »,
//     () retirées (fork() → fork), guillemets et caractères de code retirés ;
//   - scores : 1-0 → « un à zéro » / « one-nil », 2-2 → « deux partout » / « two-all » ;
//   - ordinaux FR : 3e → « troisième » ;
//   - longueur bornée (~200 caractères) : au-delà, certaines voix Google s'arrêtent net au bout de ~15 s.

export const MAX_SPEECH_CHARS = 200;

const NUM = {
  fr: ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf", "vingt"],
  en: ["nil", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"],
};
const ORD_FR = ["", "premier", "deuxième", "troisième", "quatrième", "cinquième", "sixième", "septième", "huitième", "neuvième", "dixième"];
const WORDS = {
  fr: { star: "étoile", eq: "égale", times: "fois", div: "divisé par", pct: "pour cent", and: "et", over: "sur", deg: "degrés", plus: "plus", approx: "environ", neq: "différent de", pm: "plus ou moins", all: "partout", to: "à" },
  en: { star: "star", eq: "equals", times: "times", div: "divided by", pct: "percent", and: "and", over: "over", deg: "degrees", plus: "plus", approx: "about", neq: "not equal to", pm: "plus or minus", all: "all", to: "-" },
};
// mots courts criés, à lire comme des mots (les autres mots courts en capitales sont des sigles, épelés)
const SHOUT_SHORT = new Set(["OUI", "NON", "YES", "NO", "BUT", "GO", "OH", "AH", "EH", "HO", "HEY", "WOW", "OLÉ", "OLE", "FROM", "AND", "THE", "ICI", "TOP", "OUF", "AÏE", "WAH", "OUH", "HOP", "VAS", "ALLEZ"]);

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}\u{2700}-\u{27BF}\u{2B00}-\u{2BFF}]/gu;
const ARROWS = /\s*[\u{2190}-\u{21FF}\u{27F0}-\u{27FF}\u{2900}-\u{297F}]+\s*/gu;
const NOT_WORD_BEFORE = "(?<![\\p{L}\\p{N}_])";
const NOT_WORD_AFTER = "(?![\\p{L}\\p{N}_])";

const titleCase = w => w.charAt(0) + w.slice(1).toLocaleLowerCase();

function scoreWords(a, b, lang) {
  const n = NUM[lang];
  const x = +a, y = +b;
  if (!(x <= 20 && y <= 20)) return null;
  if (lang === "fr") return x === y ? `${n[x]} ${WORDS.fr.all}` : `${n[x]} ${WORDS.fr.to} ${n[y]}`;
  return x === y ? (x === 0 ? "nil-nil" : `${n[x]}-${WORDS.en.all}`) : `${n[x]}-${n[y]}`;
}

function clip(s, max = MAX_SPEECH_CHARS) {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf("."), head.lastIndexOf("!"), head.lastIndexOf("?"));
  if (cut > max * 0.5) return head.slice(0, cut + 1).trim();
  const sp = head.lastIndexOf(" ");
  return (sp > max * 0.5 ? head.slice(0, sp) : head).replace(/[\s,;:]+$/u, "") + ".";
}

export function toSpeech(text, lang = "fr") {
  if (text == null) return "";
  const L = lang === "en" ? "en" : "fr", W = WORDS[L];
  let s = String(text).normalize("NFC");
  // flèches → pause ; émojis et pictogrammes → rien
  s = s.replace(ARROWS, ", ").replace(EMOJI, " ");
  // mots criés (avant la casse générique)
  s = s.replace(new RegExp(NOT_WORD_BEFORE + "BU{2,}T+" + NOT_WORD_AFTER, "gu"), "Buuut")
       .replace(new RegExp(NOT_WORD_BEFORE + "GO{2,}A+L+" + NOT_WORD_AFTER, "gu"), "Gooal");
  // scores : 1-0, 2 – 1 (avant toute autre réécriture des tirets)
  s = s.replace(new RegExp(NOT_WORD_BEFORE + "(\\d{1,2})\\s?[-–—]\\s?(\\d{1,2})" + NOT_WORD_AFTER, "gu"), (m, a, b) => scoreWords(a, b, L) ?? m);
  // ordinaux français
  if (L === "fr") {
    s = s.replace(new RegExp(NOT_WORD_BEFORE + "1(er|re)" + NOT_WORD_AFTER, "gu"), (m, suf) => (suf === "er" ? "premier" : "première"))
         .replace(new RegExp(NOT_WORD_BEFORE + "(\\d{1,2})(?:e|ème|eme)" + NOT_WORD_AFTER, "gu"), (m, n) => ORD_FR[+n] || m);
  }
  // symboles mathématiques et de code
  s = s.replace(/\(\s*\)/g, "")                                   // fork() → fork
       .replace(/(\d)\s?%/g, `$1 ${W.pct}`).replace(/%/g, ` ${W.pct} `)
       .replace(/(\d)\s?°/g, `$1 ${W.deg}`)
       .replace(/\s*×\s*/g, ` ${W.times} `).replace(/\s*÷\s*/g, ` ${W.div} `)
       .replace(/\s*≈\s*/g, ` ${W.approx} `).replace(/\s*≠\s*/g, ` ${W.neq} `).replace(/\s*±\s*/g, ` ${W.pm} `)
       .replace(/\s*={1,3}\s*/g, ` ${W.eq} `)
       .replace(/(^|\s)\*(?=\s|$)/g, `$1${W.star}`).replace(/\*/g, " ")
       .replace(/\s+&\s+/g, ` ${W.and} `).replace(/&/g, ` ${W.and} `)
       .replace(/(\d)\s*\+\s*(\d)/g, `$1 ${W.plus} $2`).replace(/\s\+\s/g, ` ${W.plus} `).replace(/\+/g, " ")
       .replace(/(\d)\s*\/\s*(\d)/g, `$1 ${W.over} $2`).replace(/\//g, " ");
  // parenthèses et crochets → courtes pauses ; guillemets et caractères de code → rien
  s = s.replace(/[([{]\s*/g, ", ").replace(/\s*[)\]}]/g, ", ")
       .replace(/(^|[\s,;:])['‘’]([^'‘’]+)['‘’](?=[\s.,;:!?]|$)/gu, "$1$2")
       .replace(/["“”«»„]/g, " ")
       .replace(/[_~^|\\<>`$@#]/g, " ");
  // capitales : mots longs ou criés → casse normale ; sigles courts conservés (épelés)
  s = s.replace(new RegExp(NOT_WORD_BEFORE + "(\\p{Lu}{2,})" + NOT_WORD_AFTER, "gu"), w => (w.length >= 5 || SHOUT_SHORT.has(w) ? titleCase(w) : w));
  // ponctuation et espaces
  s = s.replace(/([!?])[!?]+/g, "$1")
       .replace(/\s+/g, " ")
       .replace(/\s+([,.;])/g, "$1")
       .replace(/,(\s*[,.;:!?])+/g, m => m.replace(/^,\s*/, ""))
       .replace(/([,;:])\s*,/g, "$1")
       .replace(/([.!?…])\s*,\s*/g, "$1 ")
       .replace(/\s+,/g, ",")
       .replace(/^[\s,.;:!?]+/, "")
       .replace(/[\s,;:]+$/, "")
       .trim();
  return clip(s);
}

// Même ligne prononcée ? (comparaison insensible à la casse, aux espaces et à la ponctuation finale)
export const speechKey = text => toSpeech(text, "fr").toLocaleLowerCase().replace(/[\s.,;:!?…]+/g, " ").trim();
