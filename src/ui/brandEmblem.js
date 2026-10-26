// Pro Scientific Soccer — cotes de l'emblème (repère 128 × 128) : cellule hexagonale, ballon, départ de la traînée,
// ballon agrandi du mode favicon. Nombres seulement : partagés par le dessin (brandArt.js, embarqué dans le jeu) et par
// le générateur de l'hélice (brandHelix.js, outil de construction que le jeu n'importe pas).

const rad = d => (d * Math.PI) / 180;
export const HEX_C = [56.4, 64], HEX_R = 56, RIM = 8, HALO = 14, BALL_R = 20;
const VTX = [HEX_C[0] + HEX_R * Math.cos(rad(-30)), HEX_C[1] + HEX_R * Math.sin(rad(-30))];
export const BALL = [VTX[0] - 2.5, VTX[1] + 1.5]; // posé sur le sommet haut-droit : le ballon sort de la cellule
const ANG = Math.atan2(BALL[1] - HEX_C[1], BALL[0] - HEX_C[0]);
export const TAIL = [HEX_C[0] - HEX_R * Math.cos(ANG), HEX_C[1] - HEX_R * Math.sin(ANG)]; // traînée née au sommet opposé
// Mode favicon (≤ 20 px) : ballon agrandi (r 27, ≈ 7 px à 16 px), recentré pour rester dans le cadre, pentagone central
// grossi (× 1,3 : avec ce ballon plus grand que les r 24 demandés par le jury, il mesure 92 % du pentagone visé, 0,34 ×
// 23,4 × 1,6) et pièces du pourtour gardées (sans elles, le disque se lit comme un œil), liseré sombre épaissi.
// FAV_A : amplitude de l'onde citron qui remplace l'hélice à cette taille.
export const FAV_BALL = [98, 42], FAV_R = 27, FAV_RING = 3, FAV_PENT = 1.3, FAV_A = 13;
export const EMBLEM = Object.freeze({ HEX_C, HEX_R, RIM, HALO, BALL, BALL_R, TAIL, FAV_BALL, FAV_R, FAV_RING, FAV_PENT });
