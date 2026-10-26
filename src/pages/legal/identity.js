// Identité légale du site — À REMPLIR PAR LE PO (Guillaume) avant toute mise en ligne publique (W-064 A5).
// Procédure et conseils : docs/PRODUCTION.md, section « Pages légales ».
//
//   null   = pas encore fourni : la page affiche « [À compléter : …] » en surbrillance et le bandeau « Brouillon » ;
//   false  = volontairement non publié : la ligne correspondante disparaît (ex. pas de numéro d'immatriculation pour
//            un particulier, pas de copie hors site, adresse non publiée par un éditeur non professionnel) ;
//   texte  = affiché tel quel dans les deux langues (noms, adresses, courriels) ;
//   { fr, en } = texte selon la langue de la page (durées, lieux : « 14 jours » / « 14 days »).
//
// Ne jamais inventer d'identité : ces champs restent vides tant que le PO ne les a pas fournis.
// Éditeur non professionnel (particulier) : la loi (LCEN) lui permet de ne publier que les coordonnées de son
// hébergeur, à condition de lui avoir communiqué son identité — mettre alors `false` à l'adresse et au téléphone.
// Exemple d'hébergeur (à vérifier dans les conditions de l'hébergeur retenu, ne pas recopier sans contrôle) :
// Hostinger International Ltd — adresse et téléphone publiés sur le site de Hostinger (« Mentions légales »).
export const LEGAL_IDENTITY = Object.freeze({
  validated: false,      // true quand le PO a relu et validé les trois pages : retire le bandeau « Brouillon »
  updated: "2026-10-20", // date de dernière mise à jour affichée (AAAA-MM-JJ)
  siteUrl: null,         // adresse publique du site, ex. "https://…"
  publisher: Object.freeze({
    name: null,          // nom et prénom, ou raison sociale
    status: null,        // ex. "particulier (éditeur non professionnel)" ou "SAS au capital de … €"
    address: null,       // adresse postale (false : éditeur non professionnel qui ne la publie pas)
    email: null,         // courriel de contact
    phone: null,         // téléphone (false : non publié)
    registration: null,  // RCS / SIREN pour une société (false : particulier)
  }),
  director: null,        // directeur ou directrice de la publication (souvent l'éditeur lui-même)
  host: Object.freeze({
    name: null,          // raison sociale de l'hébergeur
    address: null,       // adresse de l'hébergeur
    phone: null,         // téléphone de l'hébergeur
    website: null,       // site de l'hébergeur
    location: null,      // lieu de stockage, ex. { fr: "dans l'Union européenne (Pays-Bas)", en: "in the European Union (the Netherlands)" }
  }),
  privacyEmail: null,    // courriel pour exercer ses droits (peut être le même que publisher.email)
  proxyLogs: null,       // journaux d'accès de l'hébergeur ou de Nginx : durée, ex. { fr: "14 jours", en: "14 days" } (false : aucun)
  // copie hors site : prestataire, lieu, durée — et « chiffrée » SEULEMENT si le stockage l'est vraiment (remote rclone
  // « crypt » ou chiffrement du bucket : scripts/backup-offsite.mjs ne chiffre pas lui-même), ex.
  // { fr: "Backblaze B2 (UE), chiffrée (rclone crypt), 30 jours", en: "Backblaze B2 (EU), encrypted (rclone crypt), 30 days" } (false : aucune)
  offsiteBackup: null,
  charactersConsent: null, // true quand l'accord écrit des personnes représentées par les scientifiques est obtenu
});

const FIELDS = ["siteUrl", "publisher.name", "publisher.status", "publisher.address", "publisher.email", "publisher.phone",
  "publisher.registration", "director", "host.name", "host.address", "host.phone", "host.website", "host.location",
  "privacyEmail", "proxyLogs", "offsiteBackup", "charactersConsent"];

/** Valeur d'un champ par son chemin (« publisher.name »), ou undefined si le chemin est inconnu. */
export function fieldValue(identity, path) {
  let v = identity;
  for (const k of String(path).split(".")) {
    if (v == null || typeof v !== "object" || !Object.hasOwn(v, k)) return undefined;
    v = v[k];
  }
  return v;
}

/** Champs encore à fournir par le PO (null ou chaîne vide). */
export function missingFields(identity = LEGAL_IDENTITY) {
  return FIELDS.filter(f => { const v = fieldValue(identity, f); return v == null || v === ""; });
}

/** Les pages sont-elles encore un brouillon ? (non validées, ou un champ manque) */
export const isDraft = (identity = LEGAL_IDENTITY) => identity?.validated !== true || missingFields(identity).length > 0;
