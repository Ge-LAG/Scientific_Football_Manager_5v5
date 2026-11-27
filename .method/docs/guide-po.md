# Guide du PO · Méthode V9

Ce guide est pour vous, le PO. Il dit ce que vous avez à faire, où, et comment. Les agents ont leurs propres pages ; vous n'avez pas à les lire.

## Ce que fait la méthode

Des agents construisent votre produit. Un orchestrateur, sur le modèle le plus fort, dirige les autres et prend à votre place les décisions de produit, en s'appuyant sur un seul document : `Vision.md`. Vous construisez cette vision au départ, puis vous intervenez quand vous le voulez.

Les agents sont libres de leur façon de travailler. Six règles valent quoi qu'il arrive, et l'outil refuse une livraison qui ne les respecte pas :

1. Livré veut dire prouvé : les contrôles du projet passent sur le code exact qui est livré.
2. Celui qui juge n'a pas construit : dès qu'un comportement change, d'autres agents relisent le code et utilisent le produit comme une personne.
3. Un test n'est jamais affaibli pour passer.
4. Rien n'est inventé : sans preuve, pas de « ça marche ».
5. Ce qui vous revient vous reste.
6. On peut toujours reprendre le travail, dans n'importe quel outil.

## Ce qui vous revient, et rien d'autre

| Vous décidez | Quand |
|---|---|
| Les fondations de la vision (partie A de `Vision.md`) | Au départ, et quand vous voulez les changer |
| Jusqu'où les agents peuvent aller seuls | Au départ, modifiable à tout moment |
| Le budget d'un travail : un nombre de livraisons, une date, ou les deux | À chaque lancement |
| Toute dépense, publication, suppression définitive de données, engagement | À chaque fois, jamais à l'avance |
| Un choix que la vision ne couvre pas et qu'on ne pourrait pas défaire | Quand il se présente |

Tout le reste, l'orchestrateur le décide en citant la vision. Là où la vision ne dit rien, il décide quand même, et vous le montre comme une hypothèse que vous pouvez annuler.

## Démarrer un projet

Tout se fait dans la conversation avec l'agent, dans le dossier du projet.

1. **Installer la méthode.** Demandez à l'agent : « Installe la méthode V9 dans ce projet. » Il copie le kit dans un dossier `.method` et branche votre outil.
2. **Dire jusqu'où les agents vont seuls.** L'agent vous pose la question. Trois réponses possibles :

   | Niveau | Ce que les agents font seuls |
   |---|---|
   | Branche de travail seule (par défaut) | Ils enregistrent leur travail sur une branche. Vous décidez de chaque fusion et de chaque mise en ligne |
   | Fusion et préprod | Ils fusionnent aussi dans la branche principale et déploient en préproduction |
   | Jusqu'à la production | Ils déploient aussi en production. C'est risqué : une erreur que personne n'a vue atteint vos utilisateurs |

3. **Construire la vision.** Demandez : « Lance l'entretien de vision. » L'agent vous pose ses questions par séries. Chaque question vient avec une réponse recommandée : répondre « oui » suffit quand elle vous convient. Relisez ensuite la partie A de `Vision.md`, corrigez, puis dites que vous l'acceptez. C'est le moment qui compte le plus : plus la vision est précise, moins on a besoin de vous ensuite.
4. **Autoriser le test en usage réel, si le produit est une application de bureau.** Pour tester comme une personne, l'agent pilote l'application avec la souris et le clavier. Votre outil vous demande alors l'autorisation, application par application : un agent ne peut pas se l'accorder. Donnez-la avant de laisser le travail tourner seul, sinon le test s'arrêtera en vous attendant. Pour un produit web, l'agent pilote un navigateur et ne vous demande rien de plus.
5. **Lancer le travail.** Dites par exemple : « Lance le travail pour cinq livraisons » ou « jusqu'à vendredi ».

## Suivre le travail

Une seule page à ouvrir : `.method/STATUS.html`. Double-cliquez dessus, elle s'ouvre dans votre navigateur. Si elle semble ancienne, demandez à l'agent « mets à jour la page d'avancement ».

| Rubrique | Ce que vous y trouvez |
|---|---|
| **À vous de jouer** | Une fiche par décision ou par action qui vous attend. Chaque fiche dit quoi, pourquoi maintenant, où, comment pas à pas, et ce qui se passe si vous ne faites rien. S'il n'y a rien, tout continue sans vous |
| **Livré** | Ce qui a été livré, où, qui l'a vérifié, et ce qui n'a pas pu l'être |
| **Décidé à votre place** | Les décisions de produit de l'orchestrateur, hypothèses en tête, avec le passage de la vision sur lequel chacune s'appuie |
| **En cours, en attente, bloqué** | Ce qui avance, ce qui attend quoi, ce qui est encore flou, ce qui a été écarté |
| **Respect de la vision** | Promesse par promesse, ce qui a été constaté tenu |
| **En ligne** | Ce qui est réellement déployé |
| **Coût** | Qui a fait quoi, avec quel modèle, pour combien |

Une étoile à côté d'un modèle signale qu'un petit modèle, ou un modèle non classé, a tenu un rôle de jugement.

## Répondre, réorienter, arrêter

Deux façons, au choix :

- **Parler à l'agent** dans la conversation.
- **Écrire dans `Retours-PO.md`**, à la racine du projet, sans format imposé. Les agents le lisent avant toute livraison, et vos mots passent avant leurs choix.

| Vous voulez | Écrivez |
|---|---|
| Répondre à une fiche | Le titre de la fiche, puis votre réponse |
| Annuler une décision prise à votre place | « Annuler : » suivi du titre de la décision, et ce que vous voulez à la place |
| Confirmer une hypothèse | « Confirmer : » suivi de son titre |
| Demander quelque chose de nouveau | Votre demande, en une ou deux phrases |
| Changer la vision | Ce qui change. Pour la partie A, l'agent vous demandera de confirmer |
| Tout arrêter | `PAUSE` |

Un agent ne peut pas refuser une de vos demandes. Il peut vous dire qu'elle contredit la vision : c'est alors à vous de trancher.

## Quand quelque chose ne va pas

| Vous constatez | Faites |
|---|---|
| Un défaut dans ce qui est livré | Décrivez-le dans `Retours-PO.md` : ce que vous avez fait, ce que vous attendiez, ce que vous avez vu. Il devient un ticket prioritaire |
| Une décision que vous n'auriez pas prise | Annulez-la. L'agent vous proposera d'en faire un exemple de la vision, pour ne plus se tromper sur les cas voisins |
| Trop de décisions annulées | La vision est trop mince à cet endroit : demandez à l'agent de reprendre l'entretien sur ce point |
| Une fiche que vous ne comprenez pas | Dites-le. Une fiche doit se suffire : l'agent la réécrit |
| Le travail s'est arrêté | La page dit pourquoi. Le plus souvent, le budget que vous aviez fixé est atteint : dites si le travail repart, et avec quel budget |

## Reprendre un projet plus tard, ou dans un autre outil

Ouvrez le projet dans l'outil de votre choix et dites : « Reprends ce projet. » L'agent lance la commande `next`, qui lui dit où en est le travail. Rien ne dépend de la mémoire d'une conversation : tout est dans les fichiers du projet, et le point de reprise est aussi écrit dans votre journal de suivi partagé.

## Passer un projet de la V7 ou de la V8 à la V9

Demandez à l'agent : « Passe ce projet à la méthode V9. » Il vous montre d'abord ce qui va se passer, sans rien changer. Après votre accord :

- Les éléments ouverts de l'ancien backlog deviennent des tickets.
- Ce qui vous attendait devient des fiches, que l'agent réécrit une par une au nouveau format.
- La vision, le niveau d'autonomie, les contrôles et les preuves ne changent pas.
- Tout l'ancien état est conservé tel quel dans `.method/archive/`.

Un projet dont un cycle est en cours de vérification doit d'abord finir ce cycle avec ses anciens outils.

## Ce que la méthode ne garantit pas

- Elle ne prouve pas qu'un agent juge un produit aussi bien que vous. Essayez de temps en temps, cinq minutes, un parcours que les agents ont déclaré tenu.
- Le pilotage d'une application de bureau n'est pas disponible dans tous les outils, ni avec tous les modèles. Quand le testeur n'a pas pu s'en servir, la livraison le dit et reste sur la branche de travail.
- Elle ne voit pas ce qu'un agent fait en dehors de l'outil. Un agent qui déploie sans passer par lui commet une faute que l'outil ne détecte pas.
- Le risque d'un changement est déclaré par les agents. Un changement déclaré « sans effet sur le comportement » est livré sur les seuls contrôles automatiques : la page d'avancement le signale.
