"""Builds the mail-writer Ollama model from profil.txt.

Usage: python build_model.py [--profile profil.txt] [--model mail-writer] [--dry-run]
(normally run through « mail update » or « mail profil », or from the web page)
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from dataclasses import asdict, dataclass, field

HERE = os.path.dirname(os.path.abspath(__file__))
PROFILE_PATH = os.path.join(HERE, "profil.txt")
MODELFILE_PATH = os.path.join(HERE, "Modelfile")
BASE_MODEL = "qwen3:8b"
MODEL_NAME = "mail-writer"

EMPTY_VALUES = {"", "-", "...", "…"}
IDENTITY_LABELS = ["Nom complet", "Fonction", "Entreprise", "Secteur d'activité", "Ville / pays", "Téléphone",
                   "E-mail", "Site web"]
STYLE_LABELS = ["Registre", "Tutoiement ou vouvoiement", "Longueur préférée", "Langue par défaut",
                "Formule d'appel", "Formule de politesse", "Ton général"]


def _key(text):
    """Uppercase without accents, so « Règles » and « REGLES » match."""
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper().strip()


SECTIONS = {
    "IDENTITE": "identity", "SIGNATURE": "signature", "STYLE": "style", "MES EXPRESSIONS": "expressions",
    "A EVITER": "avoid", "CONTEXTE": "context", "REGLES": "rules", "EXEMPLES": "examples",
}
SECTION_RE = re.compile(r"^\[(.+)\]$")
EXAMPLE_SPLIT_RE = re.compile(r"^-{3,}\s*EXEMPLE\b.*$", re.M | re.I)
EXAMPLE_MARK_RE = re.compile(
    r"^(Plateforme|E-?mail re[çc]u|Message re[çc]u|Ma consigne|Objet de ma r[ée]ponse|Ma r[ée]ponse)\s*:[ \t]*",
    re.M | re.I)


@dataclass
class Example:
    received: str = ""
    intent: str = ""
    subject: str = ""
    reply: str = ""
    platform: str = ""   # set for instant messages (Teams, Slack…), empty for e-mails


@dataclass
class Profile:
    identity: list = field(default_factory=list)   # (label, value) pairs
    style: list = field(default_factory=list)
    signature: str = ""                             # as written; see effective_signature
    expressions: list = field(default_factory=list)
    avoid: list = field(default_factory=list)
    context: list = field(default_factory=list)
    rules: list = field(default_factory=list)
    examples: list = field(default_factory=list)

    @property
    def name(self):
        return next((v for k, v in self.identity if _key(k).startswith("NOM")), "")

    @property
    def effective_signature(self):
        return self.signature or self.name


# ---------------------------------------------------------------- reading

def _fields(lines):
    pairs = []
    for line in lines:
        label, sep, value = line.partition(":")
        if sep and value.strip() not in EMPTY_VALUES:
            pairs.append((label.strip(), value.strip()))
        elif not sep and line.strip().lstrip("- ").strip() not in EMPTY_VALUES:
            pairs.append(("", line.strip().lstrip("- ").strip()))
    return pairs


def _items(lines):
    items = [line.strip().lstrip("-•* ").strip() for line in lines]
    return [i for i in items if i not in EMPTY_VALUES]


def _examples(text):
    examples = []
    for block in EXAMPLE_SPLIT_RE.split(text):
        parts = {}
        marks = list(EXAMPLE_MARK_RE.finditer(block))
        for i, m in enumerate(marks):
            end = marks[i + 1].start() if i + 1 < len(marks) else len(block)
            parts[_key(m.group(1)).replace("-", "")] = block[m.end():end].strip()
        reply = parts.get("MA REPONSE", "")
        if reply in EMPTY_VALUES:
            continue
        examples.append(Example(
            received=parts.get("EMAIL RECU", "") or parts.get("MESSAGE RECU", ""),
            intent=parts.get("MA CONSIGNE", ""),
            subject=parts.get("OBJET DE MA REPONSE", ""),
            reply=reply,
            platform=parts.get("PLATEFORME", ""),
        ))
    return examples


def load_profile(path=PROFILE_PATH):
    profile = Profile()
    if not os.path.exists(path):
        return profile
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()

    raw = {}
    current = None
    for line in text.splitlines():
        if line.lstrip().startswith("#"):
            continue
        m = SECTION_RE.match(line.strip())
        if m and _key(m.group(1)) in SECTIONS:
            current = SECTIONS[_key(m.group(1))]
            raw[current] = []
        elif current:
            raw[current].append(line.rstrip())

    profile.identity = _fields(raw.get("identity", []))
    profile.style = _fields(raw.get("style", []))
    profile.signature = "\n".join(raw.get("signature", [])).strip()
    for key in ("expressions", "avoid", "context", "rules"):
        setattr(profile, key, _items(raw.get(key, [])))
    profile.examples = _examples("\n".join(raw.get("examples", [])))
    return profile


# ---------------------------------------------------------------- web page <-> profile

def _with_standard_labels(pairs, labels):
    """All standard labels (empty ones too, so the page can show them), then any extra lines."""
    values = {_key(k): v for k, v in pairs if k}
    out = [[label, values.pop(_key(label), "")] for label in labels]
    out += [[k, v] for k, v in pairs if not k or _key(k) in values]
    return out


def profile_to_dict(p):
    return {
        "identity": _with_standard_labels(p.identity, IDENTITY_LABELS),
        "style": _with_standard_labels(p.style, STYLE_LABELS),
        "signature": p.signature,
        "expressions": p.expressions, "avoid": p.avoid, "context": p.context, "rules": p.rules,
        "examples": [asdict(e) for e in p.examples],
    }


def profile_from_dict(d):
    def pairs(rows):
        return [(str(k).strip(), str(v).strip()) for k, v in rows if str(v).strip() not in EMPTY_VALUES]

    def items(rows):
        return [str(i).strip() for i in rows if str(i).strip() not in EMPTY_VALUES]

    return Profile(
        identity=pairs(d.get("identity", [])), style=pairs(d.get("style", [])),
        signature=str(d.get("signature", "")).strip(),
        expressions=items(d.get("expressions", [])), avoid=items(d.get("avoid", [])),
        context=items(d.get("context", [])), rules=items(d.get("rules", [])),
        examples=[Example(**{k: str(e.get(k, "")).strip() for k in Example.__dataclass_fields__})
                  for e in d.get("examples", []) if str(e.get("reply", "")).strip()],
    )


# ---------------------------------------------------------------- writing profil.txt

def _safe(text):
    # Lines starting with # would be read back as comments
    return "\n".join(" " + line if line.lstrip().startswith("#") else line for line in text.splitlines())


def profile_to_text(p):
    def fields(pairs, labels):
        rows = _with_standard_labels(pairs, labels)
        return "\n".join(f"{k} : {v}".rstrip() if k else f"- {v}" for k, v in rows)

    def items(values):
        return "\n".join(f"- {_safe(v)}" for v in values) or "-"

    out = [
        "# ==========================================================================",
        "#  MON PROFIL — Mail Writer",
        "# ==========================================================================",
        "#  Modifiable depuis la page Mail Writer (bouton « Mon profil ») ou ici.",
        "#  Après une modification ici, enregistrez (Ctrl+S) puis lancez « mail update ».",
        "#",
        "#  - Les lignes qui commencent par # sont des aides : elles sont ignorées.",
        "#  - Laissez vide tout ce qui ne vous concerne pas.",
        "#  - Ne modifiez pas les titres entre crochets, ex. [IDENTITÉ].",
        "# ==========================================================================",
        "", "",
        "[IDENTITÉ]", "# Qui vous êtes. Le modèle s'en sert pour écrire en votre nom.",
        fields(p.identity, IDENTITY_LABELS), "", "",
        "[SIGNATURE]", "# Votre signature exactement comme elle doit apparaître à la fin des e-mails.",
        "# Plusieurs lignes possibles.",
        _safe(p.signature), "", "",
        "[STYLE]", "# Comment vous écrivez vos e-mails.",
        fields(p.style, STYLE_LABELS), "", "",
        "[MES EXPRESSIONS]", "# Des phrases ou tournures que vous aimez utiliser. Une par ligne, avec un tiret.",
        items(p.expressions), "", "",
        "[À ÉVITER]", "# Ce que le modèle ne doit jamais écrire ou faire. Une règle par ligne.",
        items(p.avoid), "", "",
        "[CONTEXTE]", "# Informations utiles que le modèle doit connaître (projets, clients, horaires…).",
        items(p.context), "", "",
        "[RÈGLES]", "# Comment réagir dans certaines situations. Une règle par ligne.",
        items(p.rules), "", "",
        "[EXEMPLES]",
        "# De vrais e-mails ou messages écrits par vous : le modèle imite leur style.",
        "# « Plateforme » (Teams, Slack, WhatsApp…) n'est rempli que pour un message instantané.",
        "",
    ]
    examples = p.examples or [Example()]
    for ex in examples:
        out.append("--- EXEMPLE ---")
        if ex.platform:
            out.append(f"Plateforme : {ex.platform}")
        out += [f"{'Message' if ex.platform else 'E-mail'} reçu :", _safe(ex.received),
                "Ma consigne :", _safe(ex.intent)]
        if not ex.platform:
            out += [f"Objet de ma réponse : {ex.subject}".rstrip()]
        out += ["Ma réponse :", _safe(ex.reply), ""]
    return "\n".join(out)


def save_profile(p, path=PROFILE_PATH):
    if os.path.exists(path):
        shutil.copyfile(path, path + ".bak")
    with open(path, "w", encoding="utf-8") as f:
        f.write(profile_to_text(p))


# ---------------------------------------------------------------- Modelfile

def build_system(p):
    def bullets(pairs):
        return "\n".join(f"- {k} : {v}" if k else f"- {v}" for k, v in pairs)

    intro = "Tu es un assistant de rédaction d'e-mails professionnels"
    if p.name:
        intro += f" au service de {p.name}. Tu rédiges ses e-mails en son nom, à la première personne"
    out = [intro + ".",
           "L'utilisateur colle un e-mail reçu et explique ce qu'il veut répondre, ou décrit un e-mail à écrire."]

    if p.identity:
        out.append("## Qui je suis\n" + bullets(p.identity))
    if p.effective_signature:
        out.append("## Ma signature (à reproduire exactement à la fin de chaque e-mail ; jamais dans un message instantané)\n"
                   + p.effective_signature)
    if p.style:
        out.append("## Mon style d'écriture pour les e-mails\n" + bullets(p.style) +
                   "\n(Pour un message instantané : reste professionnel mais plus direct, sans formule de politesse, "
                   "et tutoie si mon interlocuteur me tutoie.)")
    if p.expressions:
        out.append("## Expressions que j'utilise volontiers (quand c'est naturel)\n" + bullets(("", e) for e in p.expressions))
    if p.avoid:
        out.append("## À ne jamais faire ni écrire\n" + bullets(("", e) for e in p.avoid))
    if p.context:
        out.append("## Contexte à connaître\n" + bullets(("", e) for e in p.context))
    if p.rules:
        out.append("## Règles particulières\n" + bullets(("", e) for e in p.rules))

    general = [
        "Par défaut, écris en français, dans un registre formel et courtois (vouvoiement), sauf indication contraire ci-dessus.",
        "Une réponse est adressée à l'expéditeur de l'e-mail reçu : salue-le par son nom.",
        "Structure : formule d'appel, rappel bref du message, réponse, formule de politesse, signature.",
        "Orthographe et grammaire irréprochables.",
        "N'invente jamais de faits, dates, heures, montants, noms ou engagements non fournis : écris [À COMPLÉTER] à la place.",
        "Format de sortie d'un e-mail : une ligne « Objet : … », une ligne vide, puis le corps de l'e-mail. Pas de markdown, pas de commentaire.",
        "Pour un message instantané (Teams, Slack, WhatsApp, LinkedIn, SMS…) : uniquement le texte du message, court et naturel, "
        "sans objet, sans formule de politesse d'e-mail et sans signature.",
        "Les consignes données dans la demande (ton, longueur, langue) priment sur ce profil.",
    ]
    if p.examples:
        general.append("Les échanges d'exemple sont de vrais textes que j'ai écrits : imite leur ton, leur longueur et "
                       "leurs formules, mais ne réutilise jamais leur contenu.")
    out.append("## Règles générales\n" + bullets(("", g) for g in general))
    return "\n\n".join(out)


def _example_messages(ex):
    if ex.platform:
        user = [f"Tâche : rédiger un message {ex.platform} (messagerie instantanée), PAS un e-mail."]
        if ex.received:
            user.append("Message reçu auquel je réponds :\n" + ex.received)
        user.append("Ce que je veux dire :\n" + (ex.intent or "Une réponse appropriée."))
        return "\n\n".join(user), ex.reply

    user = ["Tâche : rédiger une réponse à l'e-mail ci-dessous." if ex.received else "Tâche : rédiger un e-mail."]
    if ex.received:
        user.append("E-mail reçu :\n" + ex.received)
    user.append("Ce que je veux répondre :\n" + (ex.intent or "Une réponse appropriée."))
    reply = ex.reply
    if not re.match(r"^\s*Objet\s*:", reply, re.I):
        reply = f"Objet : {ex.subject or 'Re: votre message'}\n\n{reply}"
    return "\n\n".join(user), reply


def build_modelfile(p):
    def quote(text):
        text = text.replace('"""', '"').strip()
        return text + " " if text.endswith('"') else text

    lines = ["# Généré automatiquement depuis profil.txt — modifiez votre profil puis lancez « mail update ».",
             f"FROM {BASE_MODEL}", "PARAMETER temperature 0.4", "", f'SYSTEM """{quote(build_system(p))}"""']
    for ex in p.examples:
        user, reply = _example_messages(ex)
        lines += ["", f'MESSAGE user """{quote(user)}"""', f'MESSAGE assistant """{quote(reply)}"""']
    return "\n".join(lines) + "\n"


def rebuild(profile, model=MODEL_NAME, modelfile_path=MODELFILE_PATH):
    """Writes the Modelfile and runs « ollama create ». Returns (ok, message)."""
    if os.path.exists(modelfile_path):
        shutil.copyfile(modelfile_path, modelfile_path + ".bak")
    with open(modelfile_path, "w", encoding="utf-8") as f:
        f.write(build_modelfile(profile))

    result = subprocess.run(["ollama", "create", model, "-f", modelfile_path], capture_output=True, text=True,
                            encoding="utf-8", errors="replace",
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if result.returncode != 0:
        if os.path.exists(modelfile_path + ".bak"):
            shutil.copyfile(modelfile_path + ".bak", modelfile_path)
        return False, (result.stderr or result.stdout).strip()
    return True, f"Modèle mis à jour ({len(profile.examples)} exemple(s))."


def main():
    try:
        sys.stdout.reconfigure(errors="replace")
    except AttributeError:
        pass
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", default=PROFILE_PATH)
    parser.add_argument("--model", default=MODEL_NAME)
    parser.add_argument("--modelfile", default=MODELFILE_PATH)
    parser.add_argument("--dry-run", action="store_true", help="print the Modelfile without building")
    args = parser.parse_args()

    profile = load_profile(args.profile)
    if args.dry_run:
        print(build_modelfile(profile))
        return 0

    filled = sum(map(len, (profile.identity, profile.style, profile.expressions, profile.avoid,
                           profile.context, profile.rules)))
    print(f"Profil lu : {filled} informations, {len(profile.examples)} exemple(s).")
    print(f"Mise à jour du modèle « {args.model} »…")
    ok, message = rebuild(profile, args.model, args.modelfile)
    if not ok:
        print("Échec de la mise à jour (l'ancien Modelfile a été restauré) :\n" + message)
        return 1
    print(message + " Rechargez la page Mail Writer si elle est ouverte.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
