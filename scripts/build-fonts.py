# Polices auto-hébergées (W-062 A2) : outil de développement, jamais exécuté par le jeu ni par `npm test`.
#
# Sources : dépôt officiel Google Fonts (https://github.com/google/fonts, dossiers ofl/<famille>/), licence SIL Open
# Font License 1.1 relue dans chaque OFL.txt téléchargé (aucun « Reserved Font Name » pour les fichiers retenus).
# Les fichiers téléchargés sont des données non fiables : ils sont seulement lus par fontTools (jamais exécutés).
#
# Traitement : instanciation des axes variables (fontTools.varLib.instancer : largeur fixée, graisse bornée), puis
# sous-ensembles WOFF2 « latin » et « latin-ext » (mêmes plages Unicode que Google Fonts, plus flèches et quelques
# symboles de l'interface dans « latin »), toutes les fonctionnalités OpenType conservées (chiffres tabulaires tnum…),
# noms de copyright et de licence conservés dans la table name. Les OFL.txt sont copiés à côté des fichiers.
#
# Usage (Python 3.11 + fontTools[woff] 4.55, par exemple via uv, depuis un dossier qui ne contient pas les sources) :
#   uv run --no-project --python 3.11 --with "fonttools[woff]==4.55.0" python -I scripts/build-fonts.py \
#       --src <dossier des téléchargements> --out public/fonts --woff2-out src/assets/fonts
# (licences OFL-*.txt et registre CREDITS.json : public/fonts/, servis tels quels ; fichiers WOFF2 : src/assets/fonts/,
# publiés par Vite sous /assets/ avec une empreinte dans le nom, donc mis en cache un an)
# <dossier des téléchargements> contient fonts-inter/, fonts-saira/, fonts-unbounded/ (TTF variables + OFL.txt).
import argparse, hashlib, io, json, os, shutil, sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset

LATIN = ("U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,"
         "U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD")
LATIN_UI = "U+2190-2199,U+21BA-21BB,U+25A0-25FF,U+2605,U+2713"  # flèches, ↺ ↻, ▶ ● ■, ★, ✓ (si la police les dessine)
LATIN_EXT = ("U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,"
             "U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF")
SUBSETS = {"latin": LATIN + "," + LATIN_UI, "latin-ext": LATIN_EXT}

# famille CSS → source, réglage des axes, licence
FACES = [
    {"id": "inter", "family": "Inter", "dir": "fonts-inter", "file": "Inter[opsz,wght].ttf", "axes": {"opsz": 14, "wght": (400, 800)}},
    {"id": "saira-condensed", "family": "Saira Condensed", "dir": "fonts-saira", "file": "Saira[wdth,wght].ttf", "axes": {"wdth": 75, "wght": (400, 800)}},
    {"id": "saira", "family": "Saira", "dir": "fonts-saira", "file": "Saira[wdth,wght].ttf", "axes": {"wdth": 100, "wght": (400, 800)}},
    {"id": "unbounded", "family": "Unbounded", "dir": "fonts-unbounded", "file": "Unbounded[wght].ttf", "axes": {"wght": (500, 900)}},
]


def ranges(spec):
    out = []
    for part in spec.split(","):
        a, _, b = part.strip()[2:].partition("-")
        out.extend(range(int(a, 16), int(b or a, 16) + 1))
    return out


def build(src, out, woff2_out=None):
    woff2_out = woff2_out or out
    os.makedirs(out, exist_ok=True)
    os.makedirs(woff2_out, exist_ok=True)
    manifest = []
    for face in FACES:
        path = os.path.join(src, face["dir"], face["file"])
        raw = open(path, "rb").read()
        font = instancer.instantiateVariableFont(TTFont(io.BytesIO(raw)), dict(face["axes"]))  # nombre = axe fixé, (min, max) = axe borné
        lic_src = os.path.join(src, face["dir"], "OFL.txt")
        lic_name = "OFL-" + face["dir"].split("-", 1)[1] + ".txt"
        shutil.copyfile(lic_src, os.path.join(out, lic_name))
        for sub, spec in SUBSETS.items():
            opts = subset.Options()
            opts.flavor = "woff2"
            opts.layout_features = ["*"]
            opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
            opts.notdef_outline = True
            sub_font = TTFont(io.BytesIO(_save(font)))
            s = subset.Subsetter(opts)
            s.populate(unicodes=ranges(spec))
            s.subset(sub_font)
            name = f'{face["id"]}-{sub}.woff2'
            target = os.path.join(woff2_out, name)
            sub_font.flavor = "woff2"
            sub_font.save(target)
            cmap = sub_font.getBestCmap() or {}
            manifest.append({"file": name, "family": face["family"], "subset": sub, "unicodeRange": spec,
                             "weight": list(face["axes"]["wght"]), "source": f'https://github.com/google/fonts/blob/main/ofl/{face["dir"].split("-", 1)[1]}/{face["file"]}',
                             "sourceSha256": hashlib.sha256(raw).hexdigest(), "axes": {k: (list(v) if isinstance(v, tuple) else v) for k, v in face["axes"].items()},
                             "glyphs": len(cmap), "bytes": os.path.getsize(target), "licence": lic_name})
            print(f'{name:34} {os.path.getsize(target):>7} octets  {len(cmap):>4} caractères', flush=True)
    return manifest


def _save(font):
    b = io.BytesIO(); font.save(b); return b.getvalue()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--woff2-out", default=None)
    ap.add_argument("--manifest")
    a = ap.parse_args()
    m = build(a.src, a.out, a.woff2_out)
    if a.manifest:
        with open(a.manifest, "w", encoding="utf-8") as f: json.dump(m, f, indent=1, ensure_ascii=False)
