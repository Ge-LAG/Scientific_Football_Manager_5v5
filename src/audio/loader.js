// Chargeur unique de la pile audio (moteur, canal vocal), sans React : rien d'audio n'entre dans le paquet initial
// de l'application. Les modules du premier écran (session, page Manager via matchAudio.js / useCommentary.js) passent par ici ;
// les pages chargées à la demande (Arène, réglages audio, vue 3D) importent directement engine.js et partagent le
// même module (même instance du moteur).
//   loadAudio() → Promise<{ engine, voice, commentator }>   un seul chargement (nouvel essai après un échec réseau)
//   audioLoaded() → même objet, ou null tant que le chargement n'est pas terminé
let mods = null, loading = null;

export function loadAudio() {
  if (mods) return Promise.resolve(mods);
  if (!loading) {
    loading = Promise.all([import("./engine.js"), import("./commentator.js")]).then(
      ([e, c]) => (mods = { engine: e.getAudioEngine(), voice: c.getVoiceChannel(), commentator: c }),
      err => { loading = null; throw err; },
    );
  }
  return loading;
}
export const audioLoaded = () => mods;
