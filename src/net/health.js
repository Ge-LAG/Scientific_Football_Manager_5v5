// Lecture de /api/health côté client (W-064 A3). Le serveur répond 503 { error: "DEGRADED" } quand la dernière
// sauvegarde des données a échoué : il est joignable et le jeu en ligne reste ouvert (la supervision alerte
// l'exploitant). Seule une absence de réponse, ou une autre erreur, signifie « serveur indisponible ».
export const healthReachable = err => err?.status === 503 && err?.code === "DEGRADED";
