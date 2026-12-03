// Textes des pages légales en français et en anglais (W-064 A5) : brouillons à relire et valider par le PO.
// Chargés avec les pages légales seulement (module différé) : ils ne pèsent pas sur le chargement du jeu.
// Parité FR/EN vérifiée par tests/platform-legal.test.js (mêmes sections, mêmes blocs, mêmes champs et paramètres).
//
// Blocs d'une section : "texte" (paragraphe) | { list: [...] } | { table: { head, rows } }
//   | { when: "champ", text } (paragraphe affiché si le champ est fourni, « À compléter » s'il manque, rien s'il vaut false)
//   | { choose: "fonts" | "migration", variants: { … } } (variante choisie selon la situation réelle, voir LegalPage.jsx).
// Dans un texte : **gras**, `code`, [lien](https://… ou #/…), {{champ}} = identité fournie par le PO (identity.js),
// {param} = valeur calculée (marque, durées de conservation appliquées par le serveur). Une ligne de liste ou de
// tableau, ou un paragraphe, qui cite un champ valant false disparaît.

export const LEGAL_TEXTS = {
  fr: {
    ui: {
      draft: "Brouillon en attente de validation par l'éditeur : les éléments « À compléter » doivent être fournis avant la mise en ligne publique.",
      todo: "À compléter : {field}",
      updated: "Mise à jour : {date}",
      toc: "Sur cette page",
      fields: {
        siteUrl: "adresse du site",
        "publisher.name": "nom ou raison sociale de l'éditeur",
        "publisher.status": "statut de l'éditeur (particulier, société…)",
        "publisher.address": "adresse de l'éditeur",
        "publisher.email": "courriel de contact",
        "publisher.phone": "téléphone",
        "publisher.registration": "immatriculation (RCS ou SIREN)",
        director: "directeur ou directrice de la publication",
        "host.name": "nom de l'hébergeur",
        "host.address": "adresse de l'hébergeur",
        "host.phone": "téléphone de l'hébergeur",
        "host.website": "site de l'hébergeur",
        "host.location": "lieu de stockage des données",
        privacyEmail: "courriel pour exercer vos droits",
        proxyLogs: "durée de conservation des journaux d'accès de l'hébergeur",
        offsiteBackup: "copie de sauvegarde hors site (prestataire, lieu, chiffrement, durée)",
        charactersConsent: "accord écrit des personnes représentées",
      },
    },
    notice: {
      title: "Mentions légales",
      lead: "Informations prévues par la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l'économie numérique (LCEN).",
      sections: [
        { id: "publisher", title: "Éditeur du site", blocks: [
          { list: [
            "Site : {{siteUrl}} — jeu **{brand}** (anciennement {legacy})",
            "Éditeur : {{publisher.name}}",
            "Statut : {{publisher.status}}",
            "Adresse : {{publisher.address}}",
            "Courriel : {{publisher.email}}",
            "Téléphone : {{publisher.phone}}",
            "Immatriculation : {{publisher.registration}}",
            "Directeur ou directrice de la publication : {{director}}",
          ] },
        ] },
        { id: "host", title: "Hébergeur", blocks: [
          { list: [
            "Hébergeur : {{host.name}}",
            "Adresse : {{host.address}}",
            "Téléphone : {{host.phone}}",
            "Site : {{host.website}}",
          ] },
        ] },
        { id: "ip", title: "Propriété intellectuelle", blocks: [
          "Le jeu (code, graphismes, logo, textes et personnages) appartient à son éditeur, à l'exception des ressources libres utilisées dans le respect de leurs licences et détaillées dans la page [Licences](#/legal/licences) : sons dans le domaine public (CC0), polices sous licence SIL Open Font License, bibliothèques logicielles sous licence MIT.",
          { when: "charactersConsent", text: "Les scientifiques du jeu s'inspirent de personnes réelles, représentées avec leur accord écrit. Pour toute demande de modification ou de retrait d'un personnage : {{publisher.email}}." },
        ] },
        { id: "contact", title: "Contact et signalement", blocks: [
          "Pour signaler un contenu inapproprié (pseudo, nom de club ou d'équipe), un problème, ou pour toute question : {{publisher.email}}. Le traitement des données personnelles est décrit dans la page [Confidentialité](#/legal/privacy).",
        ] },
        { id: "law", title: "Droit applicable", blocks: [
          "Ces mentions sont régies par le droit français.",
        ] },
      ],
    },
    privacy: {
      title: "Confidentialité",
      lead: "Comment {brand} traite les données personnelles, conformément au règlement général sur la protection des données (RGPD) et à la loi Informatique et Libertés.",
      sections: [
        { id: "summary", title: "En bref", blocks: [
          { list: [
            "Vous pouvez jouer **sans compte** : seules les informations nécessaires aux parties en ligne quittent alors votre navigateur.",
            "Un compte ne demande qu'un **pseudo** et un **mot de passe** : ni courriel, ni nom, ni date de naissance.",
            "**Aucun cookie**, aucune publicité, aucune mesure d'audience, aucun traceur ; aucune donnée n'est vendue ni cédée.",
            "Votre **adresse IP** ne sert qu'à protéger le service contre les abus, en mémoire et pendant quelques minutes.",
            "Vous pouvez **supprimer votre compte** à tout moment depuis votre profil.",
          ] },
        ] },
        { id: "controller", title: "Responsable du traitement", blocks: [
          "{{publisher.name}} (voir les [mentions légales](#/legal/notice)). Pour toute question ou demande sur vos données : {{privacyEmail}}.",
        ] },
        { id: "data", title: "Données traitées, finalités et durées", blocks: [
          { table: {
            head: ["Données", "Pourquoi", "Base légale", "Conservation"],
            rows: [
              ["Pseudo, mot de passe **haché** (scrypt avec un sel aléatoire, jamais conservé en clair), date d'inscription", "Créer et protéger votre compte, vous identifier dans les parties et le classement", "Exécution du service demandé (art. 6.1.b RGPD)", "Jusqu'à la suppression du compte (un compte inactif n'est pas supprimé automatiquement)"],
              ["Progression et préférences : langue, réglages, club, apparence, équipement et répartition des points des scientifiques, XP, succès, statistiques, {historyMax} derniers matchs (avec le nom du club ou de l'équipe adverse)", "Sauvegarder votre progression et la retrouver sur tous vos appareils", "Exécution du service (art. 6.1.b)", "Jusqu'à la suppression du compte"],
              ["Jeton de connexion (le serveur n'en garde qu'une empreinte SHA-256)", "Rester connecté", "Exécution du service (art. 6.1.b)", "Au plus {sessionDays} jours après la dernière utilisation ; effacé à la déconnexion, au changement de mot de passe et à la suppression du compte"],
              ["Résultats des matchs en ligne : mode, date, identifiant technique des comptes participants, résultat", "Fiabilité des classements, lutte contre la triche", "Intérêt légitime (art. 6.1.f)", "Les {matchesMax} matchs les plus récents ; vos lignes sont effacées avec votre compte"],
              ["Nom d'invité (facultatif) et identifiant d'invité tiré au hasard", "Afficher votre nom aux autres joueurs, vous rendre votre place après une coupure", "Exécution du service (art. 6.1.b)", "En mémoire du serveur pendant la partie seulement (l'identifiant reste dans votre navigateur)"],
              ["Noms de club et d'équipe, émoticônes envoyées en partie", "Les montrer aux autres joueurs", "Exécution du service (art. 6.1.b)", "Club : avec le compte ; en partie : le temps de la partie"],
              ["Adresse IP", "Limiter les abus (nombre de requêtes, de connexions et de salles par adresse) et sécuriser le service", "Intérêt légitime (art. 6.1.f)", "En mémoire seulement, le temps de la connexion ou de la partie puis quelques minutes ; jamais écrite sur disque par le jeu (son journal n'en garde qu'une étiquette anonyme qui change à chaque redémarrage)"],
            ],
          } },
          { when: "proxyLogs", text: "Journaux d'accès de l'hébergeur ou du serveur web (adresse IP, date, adresse demandée), tenus pour la sécurité : conservés {{proxyLogs}}." },
        ] },
        { id: "public", title: "Ce qui est visible par tous", blocks: [
          "Avec un compte, votre **pseudo** apparaît dans les parties et dans le **classement**, et votre **page de profil** est publique : pseudo, date d'inscription, club, apparence des scientifiques, XP, succès, statistiques et {historyMax} derniers matchs. Choisissez un pseudo qui ne révèle pas votre identité si vous préférez rester discret.",
        ] },
        { id: "storage", title: "Stockage dans votre navigateur", blocks: [
          "Le jeu enregistre dans votre navigateur (`localStorage`, `sessionStorage` et, pour les portraits des cartes, `IndexedDB` ; **pas de cookie**) uniquement ce qui est nécessaire au service que vous utilisez. Ces informations restent sur votre appareil, sauf la copie de votre profil envoyée au serveur quand vous êtes connecté. Elles sont strictement nécessaires : aucun consentement n'est donc demandé (article 82 de la loi Informatique et Libertés).",
          { table: {
            head: ["Clés", "Contenu"],
            rows: [
              ["`ll.token`", "jeton de connexion (avec un compte)"],
              ["`ll.lang`, `ll.settings`", "langue et réglages (son, graphismes, commandes, accessibilité)"],
              ["`ll.club`, `ll.looks`, `ll.loadouts`, `ll.statAlloc`, `ll.customChars`", "votre club, l'apparence, l'équipement, la répartition des points et vos scientifiques personnalisés"],
              ["`ll.guestName`, `ll.guestId`", "nom et identifiant d'invité"],
              ["`ll.season`, `ll.challenges`, `ll.training`, `ll.tournaments`", "carrière Manager, défis du jour, progression de l'entraînement et tournois locaux"],
              ["`ll.lastRoom`, `ll.reloaded`, `ll.setupSync` (sessionStorage)", "reprendre une partie en ligne après un rechargement de la page ; recharger une seule fois après une mise à jour du jeu ; garder la composition déjà envoyée au Labo Tactique"],
              ["`ll.tactics`, `ll.lastMode`", "plans de jeu enregistrés ; dernier mode joué (bouton « Jouer maintenant »)"],
              ["`ll.headshots` (IndexedDB)", "portraits des scientifiques dessinés par votre appareil pour les cartes (images seulement, recréées si besoin)"],
              ["autres clés `ll.*`", "préférences de jeu de même nature"],
            ],
          } },
          "Pour tout effacer : réglages de votre navigateur (données du site). La déconnexion efface le jeton de connexion.",
        ] },
        { id: "recipients", title: "Destinataires et services tiers", blocks: [
          "Les données ne sont accessibles qu'à l'éditeur et à son hébergeur, {{host.name}}, qui les stocke {{host.location}}. Aucune donnée n'est vendue, louée ni utilisée à des fins publicitaires.",
          { when: "offsiteBackup", text: "Copie de sauvegarde hors site : {{offsiteBackup}}." },
          { choose: "fonts", variants: {
            local: "Polices de caractères, sons et images sont servis par le serveur du jeu : l'affichage du jeu ne contacte aucun service tiers.",
            google: "Les polices de caractères sont actuellement chargées depuis Google Fonts : votre navigateur transmet alors votre adresse IP à Google (États-Unis). Leur hébergement sur le serveur du jeu est en cours ; les sons et images sont déjà servis par le serveur du jeu.",
          } },
          "**Commentaire vocal** : le jeu utilise la synthèse vocale de votre navigateur. Selon le navigateur, certaines voix « en ligne » (par exemple les voix Google de Chrome) envoient le texte lu au fournisseur du navigateur. Le jeu préfère les voix installées sur votre appareil ; vous pouvez choisir la voix ou couper le commentaire dans les Réglages.",
        ] },
        { id: "backups", title: "Sauvegardes", blocks: [
          { choose: "migration", variants: {
            kept: "Le serveur copie ses données chaque jour et garde les copies des {backupDays} derniers jours. Juste avant une mise à jour du format des données, il fait aussi une copie complète, gardée {migrationBackupDays} jours. Après la suppression d'un compte, ses données peuvent donc subsister dans ces copies, sans être utilisées, jusqu'à leur effacement automatique (au plus {maxBackupDays} jours).",
            manual: "Le serveur copie ses données chaque jour et garde les copies des {backupDays} derniers jours. Juste avant une mise à jour du format des données, il fait aussi une copie complète, conservée jusqu'à ce que l'éditeur la supprime après vérification. Après la suppression d'un compte, ses données peuvent subsister dans ces copies, sans être utilisées, jusqu'à leur effacement.",
          } },
        ] },
        { id: "rights", title: "Vos droits", blocks: [
          "Vous disposez des droits d'accès, de rectification, d'effacement, de limitation, d'opposition et de portabilité de vos données.",
          { list: [
            "**Effacement** : bouton « Supprimer mon compte » de votre profil (mot de passe demandé), avec effet immédiat sur le service.",
            "**Accès et rectification** : votre profil et les réglages affichent et modifient vos données ; pour en obtenir une copie complète ou changer de pseudo, écrivez à {{privacyEmail}}.",
            "**Limitation, opposition, portabilité** : même adresse ; réponse sous un mois.",
            "**Réclamation** : vous pouvez saisir la CNIL ([www.cnil.fr](https://www.cnil.fr)).",
          ] },
        ] },
        { id: "security", title: "Sécurité", blocks: [
          "Connexion chiffrée (HTTPS), mots de passe hachés avec scrypt et un sel aléatoire, jetons de connexion conservés sous forme d'empreinte, nombre de tentatives limité, et serveur seul arbitre des parties : tout ce qu'envoie le navigateur est vérifié.",
        ] },
        { id: "changes", title: "Modifications", blocks: [
          "Cette page peut évoluer avec le jeu ; la date de mise à jour figure en haut de la page.",
        ] },
      ],
    },
    licences: {
      title: "Licences",
      lead: "{brand} n'utilise que des ressources libres : sons dans le domaine public (CC0), polices sous licence SIL Open Font License, bibliothèques logicielles sous licence MIT. Tout le reste (code, graphismes, logo, textes, personnages) est original.",
      audio: {
        title: "Sons — CC0 1.0 (domaine public)",
        intro: "Seuls des sons dont la page source indique CC0 au moment du téléchargement sont utilisés. Aucune attribution n'est exigée ; elle est donnée ici par transparence. Chaque son a aussi un remplaçant synthétisé par le jeu.",
        head: ["Œuvre", "Auteur", "Fichiers du jeu"],
        licence: "Licence : [CC0 1.0 Universel](https://creativecommons.org/publicdomain/zero/1.0/deed.fr)",
      },
      fonts: {
        title: "Polices de caractères — SIL Open Font License 1.1",
        intro: "Licence : [SIL Open Font License 1.1](https://openfontlicense.org).",
        missing: "Aucune police déclarée dans le registre.",
      },
      software: {
        title: "Bibliothèques logicielles — licence MIT",
        intro: "Ces bibliothèques sont incluses dans le jeu ou dans son serveur. Leur licence demande de reproduire la mention de droit d'auteur et le texte de la licence (ci-dessous, en anglais, version d'origine).",
        head: ["Bibliothèque", "Rôle", "Droit d'auteur"],
        mit: "Texte de la licence MIT",
      },
      register: {
        title: "Registre complet",
        intro: "Registre de référence du dépôt (fichier `LICENCES.md`, en français), avec les pages sources, dates de téléchargement et traitements appliqués.",
        show: "Afficher le registre",
      },
    },
  },
  en: {
    ui: {
      draft: "Draft awaiting the publisher's approval: the items marked “To be completed” must be supplied before the site goes public.",
      todo: "To be completed: {field}",
      updated: "Updated: {date}",
      toc: "On this page",
      fields: {
        siteUrl: "site address",
        "publisher.name": "publisher's name or company name",
        "publisher.status": "publisher's status (individual, company…)",
        "publisher.address": "publisher's address",
        "publisher.email": "contact email",
        "publisher.phone": "phone number",
        "publisher.registration": "company registration (RCS or SIREN)",
        director: "publication director",
        "host.name": "hosting provider's name",
        "host.address": "hosting provider's address",
        "host.phone": "hosting provider's phone number",
        "host.website": "hosting provider's website",
        "host.location": "where the data is stored",
        privacyEmail: "email address to exercise your rights",
        proxyLogs: "retention period of the hosting provider's access logs",
        offsiteBackup: "off-site backup copy (provider, location, encryption, retention)",
        charactersConsent: "written consent of the people portrayed",
      },
    },
    notice: {
      title: "Legal notice",
      lead: "Information required by French law no. 2004-575 of 21 June 2004 on confidence in the digital economy (LCEN).",
      sections: [
        { id: "publisher", title: "Publisher", blocks: [
          { list: [
            "Site: {{siteUrl}} — the game **{brand}** (formerly {legacy})",
            "Publisher: {{publisher.name}}",
            "Status: {{publisher.status}}",
            "Address: {{publisher.address}}",
            "Email: {{publisher.email}}",
            "Phone: {{publisher.phone}}",
            "Registration: {{publisher.registration}}",
            "Publication director: {{director}}",
          ] },
        ] },
        { id: "host", title: "Hosting provider", blocks: [
          { list: [
            "Hosting provider: {{host.name}}",
            "Address: {{host.address}}",
            "Phone: {{host.phone}}",
            "Website: {{host.website}}",
          ] },
        ] },
        { id: "ip", title: "Intellectual property", blocks: [
          "The game (code, graphics, logo, texts and characters) belongs to its publisher, except for the free resources used in accordance with their licences and listed on the [Licences](#/legal/licences) page: public-domain sounds (CC0), fonts under the SIL Open Font License, and software libraries under the MIT licence.",
          { when: "charactersConsent", text: "The game's scientists are inspired by real people, portrayed with their written consent. To ask for a character to be changed or removed: {{publisher.email}}." },
        ] },
        { id: "contact", title: "Contact and reporting", blocks: [
          "To report inappropriate content (a nickname, club or team name), a problem, or for any question: {{publisher.email}}. How personal data is handled is described on the [Privacy](#/legal/privacy) page.",
        ] },
        { id: "law", title: "Governing law", blocks: [
          "This notice is governed by French law.",
        ] },
      ],
    },
    privacy: {
      title: "Privacy",
      lead: "How {brand} handles personal data, in accordance with the General Data Protection Regulation (GDPR) and the French Data Protection Act.",
      sections: [
        { id: "summary", title: "In short", blocks: [
          { list: [
            "You can play **without an account**: only what online matches need ever leaves your browser.",
            "An account only needs a **nickname** and a **password**: no email, no name, no date of birth.",
            "**No cookies**, no advertising, no audience measurement, no trackers; no data is sold or shared.",
            "Your **IP address** is only used to protect the service against abuse, in memory and for a few minutes.",
            "You can **delete your account** at any time from your profile.",
          ] },
        ] },
        { id: "controller", title: "Data controller", blocks: [
          "{{publisher.name}} (see the [legal notice](#/legal/notice)). For any question or request about your data: {{privacyEmail}}.",
        ] },
        { id: "data", title: "Data processed, purposes and retention", blocks: [
          { table: {
            head: ["Data", "Why", "Legal basis", "Retention"],
            rows: [
              ["Nickname, **hashed** password (scrypt with a random salt, never stored in plain text), sign-up date", "Create and protect your account, identify you in matches and on the leaderboard", "Performance of the service you request (Art. 6(1)(b) GDPR)", "Until the account is deleted (inactive accounts are not deleted automatically)"],
              ["Progress and preferences: language, settings, club, the scientists' looks, loadouts and stat points, XP, achievements, statistics, last {historyMax} matches (with the opposing club or team name)", "Save your progress and find it again on all your devices", "Performance of the service (Art. 6(1)(b))", "Until the account is deleted"],
              ["Sign-in token (the server only keeps a SHA-256 fingerprint of it)", "Keep you signed in", "Performance of the service (Art. 6(1)(b))", "At most {sessionDays} days after it was last used; erased on sign-out, password change and account deletion"],
              ["Online match results: mode, date, technical ID of the participating accounts, result", "Reliable leaderboards, fighting cheating", "Legitimate interest (Art. 6(1)(f))", "The {matchesMax} most recent matches; your rows are erased with your account"],
              ["Guest name (optional) and random guest ID", "Show your name to other players, give you your place back after a disconnection", "Performance of the service (Art. 6(1)(b))", "In the server's memory during the match only (the ID stays in your browser)"],
              ["Club and team names, emotes sent during a match", "Show them to the other players", "Performance of the service (Art. 6(1)(b))", "Club: with the account; in a match: for the duration of the match"],
              ["IP address", "Limit abuse (number of requests, connections and rooms per address) and secure the service", "Legitimate interest (Art. 6(1)(f))", "In memory only, for the connection or the match and a few minutes afterwards; never written to disk by the game (its log only keeps an anonymous tag that changes at every restart)"],
            ],
          } },
          { when: "proxyLogs", text: "Access logs of the hosting provider or web server (IP address, date, requested address), kept for security: retained for {{proxyLogs}}." },
        ] },
        { id: "public", title: "What everyone can see", blocks: [
          "With an account, your **nickname** appears in matches and on the **leaderboard**, and your **profile page** is public: nickname, sign-up date, club, the scientists' looks, XP, achievements, statistics and last {historyMax} matches. Pick a nickname that does not reveal who you are if you prefer to stay discreet.",
        ] },
        { id: "storage", title: "Storage in your browser", blocks: [
          "The game stores in your browser (`localStorage`, `sessionStorage` and, for the card portraits, `IndexedDB`; **no cookies**) only what the service you use needs. This information stays on your device, except for the copy of your profile sent to the server when you are signed in. It is strictly necessary, so no consent is requested (Article 82 of the French Data Protection Act).",
          { table: {
            head: ["Keys", "Content"],
            rows: [
              ["`ll.token`", "sign-in token (with an account)"],
              ["`ll.lang`, `ll.settings`", "language and settings (sound, graphics, controls, accessibility)"],
              ["`ll.club`, `ll.looks`, `ll.loadouts`, `ll.statAlloc`, `ll.customChars`", "your club, your scientists' looks, loadouts, stat points, and your custom scientists"],
              ["`ll.guestName`, `ll.guestId`", "guest name and ID"],
              ["`ll.season`, `ll.challenges`, `ll.training`, `ll.tournaments`", "Manager career, daily challenges, training progress, and local tournaments"],
              ["`ll.lastRoom`, `ll.reloaded`, `ll.setupSync` (sessionStorage)", "resume an online match after reloading the page; reload only once after a game update; keep the line-up already sent in the Tactics Lab"],
              ["`ll.tactics`, `ll.lastMode`", "saved game plans; last mode played (“Play now” button)"],
              ["`ll.headshots` (IndexedDB)", "scientist portraits drawn by your device for the cards (images only, recreated when needed)"],
              ["other `ll.*` keys", "game preferences of the same kind"],
            ],
          } },
          "To erase everything: your browser settings (site data). Signing out erases the sign-in token.",
        ] },
        { id: "recipients", title: "Recipients and third-party services", blocks: [
          "The data is only accessible to the publisher and its hosting provider, {{host.name}}, which stores it {{host.location}}. No data is sold, rented or used for advertising.",
          { when: "offsiteBackup", text: "Off-site backup copy: {{offsiteBackup}}." },
          { choose: "fonts", variants: {
            local: "Fonts, sounds and images are served by the game's own server: displaying the game contacts no third-party service.",
            google: "Fonts are currently loaded from Google Fonts: your browser then sends your IP address to Google (United States). Hosting them on the game's server is in progress; sounds and images are already served by the game's server.",
          } },
          "**Voice commentary**: the game uses your browser's speech synthesis. Depending on the browser, some “online” voices (for example Chrome's Google voices) send the spoken text to the browser vendor. The game prefers the voices installed on your device; you can pick the voice or turn the commentary off in Settings.",
        ] },
        { id: "backups", title: "Backups", blocks: [
          { choose: "migration", variants: {
            kept: "The server copies its data every day and keeps the copies of the last {backupDays} days. Just before an update of the data format, it also makes a full copy, kept for {migrationBackupDays} days. After an account is deleted, its data may therefore remain in these copies, unused, until they are erased automatically (at most {maxBackupDays} days).",
            manual: "The server copies its data every day and keeps the copies of the last {backupDays} days. Just before an update of the data format, it also makes a full copy, kept until the publisher deletes it after checking the update. After an account is deleted, its data may remain in these copies, unused, until they are erased.",
          } },
        ] },
        { id: "rights", title: "Your rights", blocks: [
          "You have the right to access, rectify, erase, restrict, object to the processing of, and port your data.",
          { list: [
            "**Erasure**: the “Delete my account” button on your profile (password required), effective immediately on the service.",
            "**Access and rectification**: your profile and settings show and change your data; to get a full copy or change your nickname, write to {{privacyEmail}}.",
            "**Restriction, objection, portability**: same address; answer within one month.",
            "**Complaint**: you can contact the CNIL, the French data protection authority ([www.cnil.fr](https://www.cnil.fr)).",
          ] },
        ] },
        { id: "security", title: "Security", blocks: [
          "Encrypted connection (HTTPS), passwords hashed with scrypt and a random salt, sign-in tokens stored as fingerprints, limited sign-in attempts, and a server that is the sole referee of every match: everything the browser sends is checked.",
        ] },
        { id: "changes", title: "Changes", blocks: [
          "This page may change as the game evolves; the update date is shown at the top of the page.",
        ] },
      ],
    },
    licences: {
      title: "Licences",
      lead: "{brand} only uses free resources: public-domain sounds (CC0), fonts under the SIL Open Font License, and software libraries under the MIT licence. Everything else (code, graphics, logo, texts, characters) is original.",
      audio: {
        title: "Sounds — CC0 1.0 (public domain)",
        intro: "Only sounds whose source page stated CC0 when they were downloaded are used. No attribution is required; it is given here for transparency. Every sound also has a replacement synthesised by the game.",
        head: ["Work", "Author", "Game files"],
        licence: "Licence: [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)",
      },
      fonts: {
        title: "Fonts — SIL Open Font License 1.1",
        intro: "Licence: [SIL Open Font License 1.1](https://openfontlicense.org).",
        missing: "No font is declared in the register.",
      },
      software: {
        title: "Software libraries — MIT licence",
        intro: "These libraries are included in the game or its server. Their licence asks for the copyright notice and the licence text to be reproduced (below, in the original English).",
        head: ["Library", "Role", "Copyright"],
        mit: "MIT licence text",
      },
      register: {
        title: "Full register",
        intro: "Reference register of the repository (`LICENCES.md` file, in French), with source pages, download dates and the processing applied.",
        show: "Show the register",
      },
    },
  },
};
