# Script guidé pour le PO · modèle
#
# À copier sous .method/evidence/scripts/<nom>.ps1 et à adapter : un titre, puis une étape par action.
# Il affiche chaque étape, l'explique, attend un accord avant de la lancer et s'arrête à la première erreur.
# Pour le lancer : clic droit sur le fichier, « Exécuter avec PowerShell », ou dans un terminal :
#   powershell -ExecutionPolicy Bypass -File .method\evidence\scripts\<nom>.ps1

$ErrorActionPreference = 'Stop'

$Titre = 'Fusionner les livraisons vérifiées dans la branche principale'
$Etapes = @(
    @{ Quoi = 'Se placer sur la branche principale'
       Pourquoi = 'La fusion se fait depuis la branche qui reçoit le travail.'
       Commande = 'git switch main' },
    @{ Quoi = 'Fusionner le travail vérifié'
       Pourquoi = 'Le code a passé les contrôles, la relecture et le test d''usage.'
       Commande = 'git merge --no-ff --no-edit NOM-DE-LA-BRANCHE'
       Attendu = 'Un message « Merge made », sans le mot « conflict ».' }
)

Write-Host ''
Write-Host $Titre -ForegroundColor Cyan
Write-Host "Ce script fait $($Etapes.Count) étape(s). Rien ne se lance sans votre accord."
$numero = 0
foreach ($etape in $Etapes) {
    $numero++
    Write-Host ''
    Write-Host "Étape $numero sur $($Etapes.Count) : $($etape.Quoi)" -ForegroundColor Yellow
    Write-Host "  Pourquoi : $($etape.Pourquoi)"
    Write-Host "  Commande : $($etape.Commande)"
    if ($etape.Attendu) { Write-Host "  Vous devez voir : $($etape.Attendu)" }
    $reponse = Read-Host '  Lancer cette étape ? (o = oui, n = arrêter ici)'
    if ($reponse -notmatch '^[oOyY]') {
        Write-Host "Arrêt à l'étape $numero. Rien d'autre n'a été fait." -ForegroundColor Yellow
        exit 0
    }
    $global:LASTEXITCODE = 0
    Invoke-Expression $etape.Commande
    if ($LASTEXITCODE) {
        Write-Host "L'étape $numero a échoué (code $LASTEXITCODE). Le script s'arrête : copiez ce qui est affiché ci-dessus et donnez-le à l'agent." -ForegroundColor Red
        exit 1
    }
}
Write-Host ''
Write-Host 'Terminé. Dites à l''agent que c''est fait, ou écrivez-le dans Retours-PO.md.' -ForegroundColor Green
