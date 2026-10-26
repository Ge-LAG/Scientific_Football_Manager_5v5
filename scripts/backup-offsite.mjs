// Copie HORS SITE des données (W-064 A4) — MODÈLE à configurer par l'exploitant ; jamais lancé par les tests ni par
// le serveur. Les copies quotidiennes du serveur (DATA_DIR/backups/) sont sur le même disque : elles ne protègent pas
// d'une perte du disque ou du VPS. Ce script envoie une copie compressée et VÉRIFIÉE du fichier de données vers un
// stockage distant : tout ce que rclone sait joindre (S3, Backblaze B2, SFTP, Google Drive…) ou S3 avec l'outil aws.
//
// Variables d'environnement :
//   DATA_FILE ou DATA_DIR      fichier à copier (mêmes règles que le serveur ; défaut ./data/lableague.json)
//   OFFSITE_TOOL               rclone (défaut) | aws
//   OFFSITE_REMOTE             destination, sans barre finale :
//                                rclone : « monremote:mon-bucket/lableague » (remote créé une fois par `rclone config`)
//                                aws    : « s3://mon-bucket/lableague » (identifiants : AWS_ACCESS_KEY_ID,
//                                         AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION, ou un profil AWS_PROFILE)
//   OFFSITE_KEEP_DAYS          rclone : copies distantes plus anciennes supprimées (défaut 30 ; 0 = jamais).
//                              aws : utiliser une règle de cycle de vie du bucket (expiration), plus sûre.
//   OFFSITE_ENCRYPTED          1 quand la DESTINATION chiffre (remote rclone de type « crypt », chiffrement du bucket) :
//                              ce script compresse mais NE CHIFFRE PAS ; sans cette déclaration, un avertissement est
//                              affiché à chaque envoi (la page « Confidentialité » ne doit dire « chiffrée » que si
//                              c'est vrai : src/pages/legal/identity.js, champ offsiteBackup).
// Options : --dry-run (affiche ce qui serait fait, n'envoie rien), --source <fichier>, --check <copie.json.gz>
// (test de restauration : décompresse, relit, compte les comptes ; rien n'est modifié).
//
// Planification (exemple cron, tous les jours à 3 h 30, après la copie quotidienne du serveur) :
//   30 3 * * * cd /opt/lableague && DATA_DIR=/var/lib/lableague OFFSITE_REMOTE=b2:mon-bucket/lableague \
//              /usr/bin/node scripts/backup-offsite.mjs >> /var/log/lableague-offsite.log 2>&1
// Les secrets restent dans la configuration de rclone / aws ou l'environnement : jamais dans ce dépôt ni dans le
// journal (les commandes affichées ne contiennent que des chemins).
import { promises as fsp } from "node:fs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PREFIX = "lableague"; // nom d'exploitation historique conservé (deploy/HOSTINGER.md)

export function sourceFile(env = process.env) {
  return env.DATA_FILE || path.join(env.DATA_DIR || path.join(ROOT, "data"), "lableague.json");
}

/** Nom de la copie distante : lableague-AAAAMMJJTHHMMSSZ.json.gz (tri chronologique = tri alphabétique). */
export const offsiteName = (now = new Date()) => `${PREFIX}-${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.json.gz`;

/**
 * Plan d'envoi (pur, testable) : { tool, remote, name, commands: [[programme, [arguments]]] } — ou une erreur
 * explicite si la configuration manque.
 */
export function planOffsiteBackup({ env = process.env, now = new Date(), file = "<copie>" } = {}) {
  const tool = String(env.OFFSITE_TOOL || "rclone").trim().toLowerCase();
  const remote = String(env.OFFSITE_REMOTE || "").trim().replace(/\/+$/, "");
  if (!remote) throw Object.assign(new Error("OFFSITE_REMOTE manquant : destination de la copie (ex. « b2:mon-bucket/lableague » ou « s3://mon-bucket/lableague »)."), { code: "CONFIG" });
  const name = offsiteName(now);
  const encrypted = ["1", "true", "yes", "oui"].includes(String(env.OFFSITE_ENCRYPTED ?? "").trim().toLowerCase());
  const keepDays = Number.isFinite(Number(env.OFFSITE_KEEP_DAYS)) && String(env.OFFSITE_KEEP_DAYS ?? "").trim() !== "" ? Math.max(0, Math.floor(Number(env.OFFSITE_KEEP_DAYS))) : 30;
  if (tool === "rclone") {
    const commands = [["rclone", ["copyto", file, `${remote}/${name}`, "--immutable"]]];
    if (keepDays > 0) commands.push(["rclone", ["delete", remote, "--min-age", `${keepDays}d`, "--include", `${PREFIX}-*.json.gz`]]);
    return { tool, remote, name, keepDays, encrypted, commands };
  }
  if (tool === "aws") {
    if (!/^s3:\/\//.test(remote)) throw Object.assign(new Error("OFFSITE_REMOTE doit commencer par s3:// avec OFFSITE_TOOL=aws."), { code: "CONFIG" });
    return { tool, remote, name, keepDays: null, encrypted, commands: [["aws", ["s3", "cp", file, `${remote}/${name}`, "--only-show-errors"]]] };
  }
  throw Object.assign(new Error(`OFFSITE_TOOL inconnu : « ${tool} » (rclone ou aws)`), { code: "CONFIG" });
}

/** Lit et VÉRIFIE le fichier de données (JSON valide), puis écrit la copie compressée dans `outDir`. */
export async function packBackup(source, outDir, { now = new Date() } = {}) {
  const raw = await fsp.readFile(source); // écriture atomique du serveur (renommage) : version complète, jamais tronquée
  let data;
  try { data = JSON.parse(raw.toString("utf8")); } catch (e) { throw Object.assign(new Error(`fichier de données illisible, copie annulée : ${path.basename(source)}`), { code: "DATA_UNREADABLE", cause: e }); }
  const gz = gzipSync(raw, { level: 9 });
  const file = path.join(outDir, offsiteName(now));
  await fsp.writeFile(file, gz, { mode: 0o600 }); // dossier temporaire 0700 (mkdtemp) et fichier 0600 : hachages des mots de passe
  return { file, bytes: raw.length, gzBytes: gz.length, sha256: createHash("sha256").update(gz).digest("hex"), users: Object.keys(data.users || {}).length, version: data.version ?? 1 };
}

/** Test de restauration d'une copie téléchargée : décompresse, relit, résume (aucune écriture). */
export async function checkBackup(file) {
  const data = JSON.parse(gunzipSync(await fsp.readFile(file)).toString("utf8"));
  if (!data || typeof data !== "object" || typeof data.users !== "object") throw new Error("contenu inattendu (pas de comptes)");
  return { version: data.version ?? 1, users: Object.keys(data.users).length, matches: Array.isArray(data.matches) ? data.matches.length : 0 };
}

const run = (cmd, args) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, { stdio: "inherit", windowsHide: true }); // jamais de shell : arguments passés tels quels
  child.on("error", e => reject(Object.assign(new Error(`${cmd} introuvable ou impossible à lancer (${e.code}) : installez-le et vérifiez le PATH`), { cause: e })));
  child.on("exit", code => (code === 0 ? resolve() : reject(new Error(`${cmd} a échoué (code ${code})`))));
});

async function main(argv) {
  const dry = argv.includes("--dry-run");
  const at = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  if (at("--check")) { console.log(JSON.stringify(await checkBackup(at("--check")))); return; }
  const source = at("--source") || sourceFile();
  const now = new Date();
  const plan = planOffsiteBackup({ now }); // vérifie la configuration AVANT de lire quoi que ce soit
  if (!plan.encrypted) console.warn("avertissement : la copie n'est PAS chiffrée par ce script (hachages des mots de passe, pseudos) — utilisez un remote rclone « crypt » ou le chiffrement du bucket, puis OFFSITE_ENCRYPTED=1.");
  const dir = await fsp.mkdtemp(path.join(tmpdir(), "pss-offsite-"));
  try {
    const pack = await packBackup(source, dir, { now });
    const commands = planOffsiteBackup({ now, file: pack.file }).commands;
    console.log(`${now.toISOString()} copie hors site : ${pack.users} comptes, ${pack.bytes} o → ${pack.gzBytes} o (gzip), sha256 ${pack.sha256}`);
    for (const [cmd, args] of commands) {
      console.log(`${dry ? "[essai] " : ""}${cmd} ${args.join(" ")}`);
      if (!dry) await run(cmd, args);
    }
    console.log(dry ? "essai terminé : rien n'a été envoyé" : `copie envoyée : ${plan.remote}/${plan.name}`);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(e => { console.error(`[copie hors site impossible] ${e.message}`); process.exit(1); });
}
