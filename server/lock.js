// Verrou du fichier de données (W-064 A3) : un seul serveur à la fois sur un même fichier JSON. Deux processus sur
// le même fichier (PM2 en mode cluster, deuxième lancement oublié, deux conteneurs sur le même volume) écraseraient
// mutuellement leurs sauvegardes : le dernier qui écrit gagne, les comptes de l'autre disparaissent.
//
// Fichier « <données>.lock » créé de façon exclusive (O_EXCL) avec { pid, host, boot, startedAt, token } ; sa date de
// modification est rafraîchie toutes les LOCK_BEAT_MS (battement). Un verrou existant est considéré VIVANT :
//  - sur CETTE machine (même nom d'hôte, même démarrage du système) : tant que son processus existe, QUEL QUE SOIT
//    son battement — un serveur suspendu plus de 30 s (veille, docker pause, VM figée) garde son verrou, sinon un
//    second serveur le reprendrait et les deux écriraient le même fichier au réveil du premier (correctif de revue) ;
//    après un redémarrage de la machine (`boot` différent), le processus d'avant est mort même si son PID existe ;
//  - d'une autre machine ou d'un autre conteneur : tant que son battement a moins de LOCK_STALE_MS.
// Sinon il est périmé (arrêt brutal, coupure de courant) et repris, avec un avertissement. Cas du conteneur relancé :
// le serveur y est souvent le PID 1 ; un verrou portant NOTRE PID que ce processus n'a pas posé vient donc d'une vie
// antérieure. Garde-fou complémentaire : avant chaque écriture, le serveur vérifie que le verrou est toujours le sien
// (`owned()`) ; s'il a été repris, la sauvegarde échoue (LOCK_LOST, santé 503) au lieu d'écraser le fichier de l'autre.
// Best effort : deux démarrages strictement simultanés après un arrêt brutal pourraient se croiser (quelques ms).
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

export const LOCK_BEAT_MS = 10_000, LOCK_STALE_MS = 30_000;
export const BOOT_TOLERANCE_S = 120; // écart admis entre deux estimations de l'heure de démarrage du système
/** Heure de démarrage du système (secondes) : identifie un « démarrage » de la machine (le PID d'avant n'y vit plus). */
export const bootTime = () => Math.round(Date.now() / 1000 - os.uptime());
const held = new Set(); // verrous tenus par CE processus : deux ouvertures du même fichier dans un processus

export const lockPathOf = dataFile => `${path.resolve(dataFile)}.lock`;

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } // EPERM : existe, autre utilisateur
}

export async function readLock(file) {
  try {
    const [raw, st] = await Promise.all([fsp.readFile(file, "utf8"), fsp.stat(file)]);
    let info = null; try { info = JSON.parse(raw); } catch { /* en cours d'écriture ou abîmé */ }
    return { info: info && typeof info === "object" ? info : null, mtimeMs: st.mtimeMs };
  } catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

/** Ce verrou appartient-il à un autre serveur encore en marche ? */
export function lockIsLive(lock, { now = Date.now(), host = os.hostname(), pid = process.pid, staleMs = LOCK_STALE_MS, alive = pidAlive, boot = bootTime() } = {}) {
  if (!lock) return false;
  const beating = now - lock.mtimeMs < staleMs;
  const i = lock.info;
  if (!i) return beating;                              // illisible : vivant seulement s'il bat encore (prudence)
  if (i.host !== host) return beating;                 // autre machine ou conteneur : seul le battement renseigne
  if (i.pid === pid) return false;                     // notre PID, posé par une vie antérieure (non tenu par ce processus)
  if (Number.isFinite(i.boot) && Math.abs(i.boot - boot) > BOOT_TOLERANCE_S) return false; // machine redémarrée depuis
  return alive(i.pid);                                 // même machine : un processus vivant garde son verrou, même figé
}

function lockedError(file, info) {
  const who = info ? `processus ${info.pid ?? "?"} sur ${info.host ?? "?"}${info.startedAt ? `, depuis ${info.startedAt}` : ""}` : "un autre processus";
  return Object.assign(new Error(`fichier de données déjà utilisé par un autre serveur (${who}). Arrêtez-le ; si aucun serveur ne tourne, supprimez ${path.basename(file)} (ou attendez ${Math.round(LOCK_STALE_MS / 1000)} s).`), { code: "DATA_LOCKED" });
}

/**
 * Pose le verrou ou échoue (code DATA_LOCKED). Renvoie `release()` (idempotente) qui arrête le battement et
 * supprime le fichier s'il est toujours le nôtre.
 */
export async function acquireLock(file, { staleMs = LOCK_STALE_MS, beatMs = LOCK_BEAT_MS, logger = null, now = () => Date.now(), onLost = null } = {}) {
  const key = path.resolve(file);
  if (held.has(key)) throw lockedError(file, { pid: process.pid, host: os.hostname() });
  const token = randomBytes(8).toString("hex");
  const content = JSON.stringify({ pid: process.pid, host: os.hostname(), boot: bootTime(), startedAt: new Date(now()).toISOString(), token }) + "\n";
  for (let attempt = 0; ; attempt++) {
    try {
      const fh = await fsp.open(file, "wx");
      try { await fh.writeFile(content, "utf8"); await fh.sync(); } finally { await fh.close(); }
      break;
    } catch (e) {
      if (e.code !== "EEXIST" || attempt >= 2) {
        if (e.code === "EACCES" || e.code === "EPERM" || e.code === "EROFS") throw Object.assign(new Error(`impossible de créer le verrou ${path.basename(file)} (${e.code}) : vérifiez les droits d'écriture du dossier de données.`), { code: e.code, cause: e });
        throw e;
      }
      const cur = await readLock(file);
      if (lockIsLive(cur, { staleMs, now: now() })) throw lockedError(file, cur?.info);
      logger?.warn?.("verrou périmé repris (arrêt brutal précédent ?)", { lock: path.basename(file), oldPid: cur?.info?.pid ?? null });
      await fsp.rm(file, { force: true });
    }
  }
  held.add(key);
  let released = false, lost = false;
  // le verrou est-il toujours le nôtre ? (repris par un autre serveur pendant une suspension, ou supprimé à la main)
  async function owned() {
    if (released || lost) return false;
    let cur = null;
    try { cur = await readLock(file); } catch { return true; } // lecture impossible (disque) : l'écriture échouera d'elle-même
    if (cur?.info?.token === token) return true;
    lost = true;
    logger?.error?.("verrou du fichier de données perdu : un autre serveur l'a repris ou il a été supprimé — plus aucune écriture", { lock: path.basename(file), otherPid: cur?.info?.pid ?? null });
    try { onLost?.(cur?.info || null); } catch { /* rien */ }
    return false;
  }
  const beat = setInterval(() => {
    owned().then(ok => { if (ok) { const t = new Date(); return fsp.utimes(file, t, t); } }).catch(() => {});
  }, beatMs);
  beat.unref?.();
  async function release() {
    if (released) return;
    released = true; clearInterval(beat); held.delete(key);
    try { const cur = await readLock(file); if (cur?.info?.token === token) await fsp.rm(file, { force: true }); } catch { /* déjà parti */ }
  }
  release.owned = owned;
  return release;
}
