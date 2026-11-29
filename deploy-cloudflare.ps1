# ══════════════════════════════════════════════════════════════════
#  souanpt.hub — Déploiement DIRECT sur Cloudflare Pages (production = branche main)
#  Usage : .\deploy-cloudflare.ps1   (le script se place lui-même à la racine du dépôt)
#  Reproduit .github/workflows/deploy-cloudflare.yml, sauf le Worker Analytics (à part) :
#    1. le commit déployé doit être celui de origin/main (production = main) ;
#    2. artefact à liste blanche (scripts/prepare-deploy.mjs) ;
#    3. configuration Pages (liaison KV HUB_PAIR…) écrite à la racine (scripts/write-pages-config.mjs) ;
#    4. Wrangler lancé DEPUIS LA RACINE : il y lit functions/ (lancé ailleurs, les relais tombent en 404) ;
#    5. --branch=main --commit-hash=<SHA> (sans ça, Wrangler publie un simple aperçu) ;
#    6. contrôle du marqueur build-info.json (scripts/verify-site-deploy.mjs).
#  Prérequis : Node.js LTS (nodejs.org). Au premier lancement, Wrangler ouvre une page de connexion Cloudflare.
#  Les messages affichés sont sans accents : PowerShell 5.1 lit ce fichier comme ANSI.
# ══════════════════════════════════════════════════════════════════
param(
  [string]$Project = "souanpthub",          # projet Pages (domaine : souanptjub.pages.dev)
  [string]$Wrangler = "wrangler@4.110.0"    # version utilisee et verifiee le 29/11/2026
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Stop-Deploy([string]$Message) {
  Write-Host ""
  Write-Host "  $Message" -ForegroundColor Red
  Write-Host ""
  pause
  exit 1
}

if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npx -ErrorAction SilentlyContinue)) {
  Stop-Deploy "Node.js n'est pas installe : installe la version LTS sur https://nodejs.org, rouvre cette fenetre et relance."
}

# 1. Production = main : on ne publie que le commit de origin/main.
git fetch origin main --quiet
if ($LASTEXITCODE -ne 0) { Stop-Deploy "Impossible de lire origin/main (reseau ou acces GitHub)." }
$sha = (git rev-parse HEAD).Trim()
$main = (git rev-parse origin/main).Trim()
if ($sha -ne $main) { Stop-Deploy "Production = main. Ce dossier est sur $sha, origin/main sur $main : avance et pousse main d'abord." }

# 2. Artefact à liste blanche, dans un dossier unique (aucun artefact existant n'est écrasé).
$dist = Join-Path $env:TEMP "souanpt-hub-dist-$([guid]::NewGuid().ToString('N'))"
$env:GITHUB_SHA = $sha
$build = node scripts/prepare-deploy.mjs --channel=cloudflare "--output=$dist"
if ($LASTEXITCODE -ne 0) { Stop-Deploy "La preparation de l'artefact a echoue." }
$buildInfo = $build | ConvertFrom-Json

# 3. Configuration Pages à la racine (wrangler.toml, ignoré par Git, jamais publié).
node scripts/write-pages-config.mjs $dist | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-Deploy "La configuration Pages (wrangler.toml) n'a pas pu etre ecrite." }

# 4-5. Publication en production depuis la racine.
Write-Host ""
Write-Host "  Deploiement de $($buildInfo.version) ($sha) vers Cloudflare Pages, projet $Project..." -ForegroundColor Green
Write-Host ""
npx --yes $Wrangler pages deploy $dist --project-name=$Project --branch=main --commit-hash=$sha
if ($LASTEXITCODE -ne 0) { Stop-Deploy "Wrangler a echoue : aucune publication n'est confirmee." }

# 6. Le site de production doit servir exactement ce commit.
$env:EXPECTED_SHA = $sha
$env:SITE_URL = "https://souanptjub.pages.dev"
$env:SITE_CHANNEL = "cloudflare"
node scripts/verify-site-deploy.mjs
if ($LASTEXITCODE -ne 0) { Stop-Deploy "Envoi fait, mais la production ne sert pas encore le commit $sha." }

Write-Host ""
Write-Host "  Termine : https://souanptjub.pages.dev sert $($buildInfo.version) ($sha)." -ForegroundColor Green
Write-Host "  Le Worker Analytics n'est pas redeploye par ce script (voir deploy-cloudflare.yml)."
pause
