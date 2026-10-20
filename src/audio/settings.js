// Réglages enregistrés (ll.settings) → réglages de session (module pur, testable sous Node). Une sauvegarde d'une
// version antérieure, partielle ou abîmée garde ses valeurs valides ; les volumes par bus absents prennent leur
// valeur par défaut (l'objet `audio` est fusionné, pas remplacé).
const isObj = v => !!v && typeof v === "object" && !Array.isArray(v);

export function withAudioDefaults(saved, defaults) {
  const s = isObj(saved) ? saved : {};
  const d = isObj(defaults) ? defaults : {};
  return { ...d, ...s, audio: { ...(isObj(d.audio) ? d.audio : {}), ...(isObj(s.audio) ? s.audio : {}) } };
}
