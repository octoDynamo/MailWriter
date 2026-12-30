# Mail Writer

A private writing assistant for professional emails and messages that runs entirely on your Windows PC.

Paste an email, say what you want to answer, and Mail Writer drafts the reply in your own style. It uses a local AI model through [Ollama](https://ollama.com), checks grammar with [LanguageTool](https://languagetool.org), and can answer questions about your documents. Your emails, profile and files stay on your computer.

The interface is available in French (default) and English. Emails can be written in French, English or Arabic.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Commands](#commands)
- [Your profile](#your-profile)
- [Privacy and data](#privacy-and-data)
- [How it works](#how-it-works)
- [Configuration](#configuration)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Features

### Writing

| Mode | What it does |
| --- | --- |
| **Reply** | Answers an email you paste in |
| **Email** | Writes a new email from a short description |
| **Message** | Writes a short message for Teams, Slack, WhatsApp, LinkedIn or SMS |
| **Improve** | Corrects and polishes an existing draft |

- Choose the tone, length and language of each draft.
- Refine a draft with one click ("Shorter", "More formal"…) or your own instruction.
- Continue a conversation: earlier exchanges are taken into account, and a pasted reply is matched to the conversation it belongs to.
- Check spelling and grammar, and apply the corrections.
- Get a warning when a draft contains a date, time or amount you never provided, or mentions an attachment. Missing information is written as `[À COMPLÉTER]` ("to be completed").
- Copy the result or open it in your email app.

### Documents

- Add PDF, Word (`.docx`), Excel (`.xlsx`, `.xlsm`), PowerPoint (`.pptx`), CSV, `.txt` and `.md` files, up to 50 MB each.
- Summarize a document, or ask questions across several. Answers cite the passages they use.
- Turn an answer or summary into an email.

Scanned PDFs are not supported, because there is no text recognition (OCR).

### Calendar

- See emails received and written, follow-ups, notes, events, projects and time off.
- Offer your real free slots in an email, based on your working hours and calendar.
- Get reminders for follow-ups and planned sends while the page is open.

> **Mail Writer never sends emails.** It has no access to your mailbox. A "scheduled send" is a reminder to send the email yourself.

## Requirements

| Software | Used for |
| --- | --- |
| Windows | The launcher, `mail.cmd`, is a Windows script |
| [Ollama](https://ollama.com/download) | Running the AI models |
| [Python 3](https://www.python.org/downloads/) (3.9 or later) | The local server; must be on your `PATH` |
| [Java 17](https://adoptium.net) or later | Grammar checking; optional |

[Node.js](https://nodejs.org) is only needed to change the interface: a built version is included in `ui/`.

Allow several GB of disk space for the models (about 5 GB for `qwen3:8b` and 1.2 GB for `bge-m3`), plus about 400 MB for the bundled LanguageTool. The context sizes are chosen for a graphics card with 8 GB of memory.

## Installation

Run these commands in PowerShell, with Ollama running:

```powershell
git clone https://github.com/octoDynamo/MailWriter.git
cd MailWriter

# 1. Download the base model
ollama pull qwen3:8b

# 2. Install the document readers and the document search model
.\mail install

# 3. Create the "mail-writer" model
.\mail update

# 4. Start the app
.\mail
```

Your browser opens at <http://127.0.0.1:8765/>. The interface starts in French; to change it, open **Paramètres** (Settings) and choose the language under **Langue de l'interface**.

Next, fill in **Mon profil** (My profile) so the drafts sound like you.

## Commands

Run these from the project folder. In Command Prompt, type `mail` instead of `.\mail`. To use `mail` from any folder, add the project folder to your `PATH`.

| Command | Action |
| --- | --- |
| `.\mail` | Starts Ollama, the grammar checker and the server if needed, then opens the page |
| `.\mail install` | Installs the Python packages and downloads the `bge-m3` search model |
| `.\mail update` | Rebuilds the model from `profil.txt` |
| `.\mail profil` | Opens `profil.txt` in Notepad, then rebuilds the model |
| `.\mail cli` | Chats with the model in the terminal |
| `.\mail stop` | Stops the server and the grammar checker (Ollama keeps running) |

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Enter` | Send |
| `Shift` + `Enter` | New line |
| `Ctrl` + `Enter` | Send while writing an email or message |
| `Esc` | Stop generating |

## Your profile

The profile tells the model who you are and how you write. The easiest way to edit it is **My profile** in the app, which saves it and rebuilds the model.

It is stored in `profil.txt`, which you can also edit by hand. The section titles and field names are in French, and lines starting with `#` are ignored:

```text
[IDENTITÉ]
Nom complet : Claire Martin
Fonction : Responsable RH
Entreprise : Acme

[SIGNATURE]
Claire Martin
Responsable RH, Acme

[STYLE]
Registre : formel
Formule de politesse : Bien cordialement

[MES EXPRESSIONS]
- Je reste à votre disposition pour tout complément d'information.

[À ÉVITER]
- Pas de point d'exclamation.

[CONTEXTE]
- Je suis joignable du lundi au vendredi, de 9h à 18h.

[RÈGLES]
- Si on me demande un devis, répondre que je l'envoie sous 48h.

[EXEMPLES]
--- EXEMPLE ---
E-mail reçu :
Bonjour, pouvez-vous me confirmer notre rendez-vous de jeudi ?
Ma consigne :
confirmer
Objet de ma réponse : Re: Rendez-vous de jeudi
Ma réponse :
Bonjour,

Je vous confirme notre rendez-vous de jeudi.

Bien cordialement,
Claire Martin
```

After editing the file by hand, run `.\mail update`.

Real examples of your writing help the most; 3 to 10 are enough. **Keep as an example** under a draft adds it to your profile.

## Privacy and data

- The page, the server and the AI models run on your PC. The Mail Writer server and LanguageTool are used through `127.0.0.1`.
- An internet connection is needed for installation and model downloads, not for writing. Ollama may check for its own updates.
- The server only accepts changes coming from the Mail Writer page, so other websites open in your browser cannot use it.

| Data | Location |
| --- | --- |
| Profile and examples | `profil.txt` |
| Generated model definition | `Modelfile`, and the `mail-writer` model in Ollama |
| Text, search index and summaries of your documents | `documents/index.sqlite` |
| Conversations, calendar and settings | Your browser's local storage |

Git ignores `profil.txt`, `Modelfile`, their `.bak` backups and `documents/`, so they are not committed.

Conversations and calendar entries exist only in the browser you use. Clearing its site data deletes them.

## How it works

```text
Browser (React page)
 ├─► Ollama :11434 ─────────── writes drafts, summaries and answers
 └─► serve.py :8765 ────────── serves the page and the local API
      ├─► build_model.py ───── profil.txt → Modelfile → "mail-writer" model
      ├─► docs.py ──────────── reads, indexes and searches documents (bge-m3)
      └─► LanguageTool :8081 ─ checks spelling and grammar
```

- **Profile:** `build_model.py` turns `profil.txt` into a system prompt and example exchanges on top of `qwen3:8b`. This does not train the model.
- **Documents:** `docs.py` splits files into passages and stores their embeddings in SQLite. A search combines similarity of meaning with a bonus for matching words and numbers.
- **Dates:** the page works out dates and free slots itself and gives them to the model, rather than letting the model calculate them.

### Project structure

```text
MailWriter/
├── mail.cmd             Launcher and commands
├── serve.py             Local web server and API
├── build_model.py       Builds the model from the profile
├── docs.py              Document reading, indexing and search
├── requirements.txt     Python packages for the Documents tab
├── frontend/            Interface source (React, TypeScript, Tailwind CSS, Vite)
│   └── src/
│       ├── App.tsx
│       ├── components/  Chat, documents, calendar, profile and settings
│       └── lib/         Prompts, dates, translations and API calls
├── ui/                  Built interface served by serve.py
└── tools/languagetool/  LanguageTool 6.6
```

### Local API

`POST` requests must come from the page's own origin and include the header `X-Mail-Writer: 1`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/profile.json` | Profile summary |
| `GET` | `/api/profile` | Full profile |
| `POST` | `/api/profile` | Save the profile and rebuild the model |
| `POST` | `/api/examples` | Add an example and rebuild the model |
| `POST` | `/api/grammar` | Check a text |
| `GET` | `/api/docs` | List documents |
| `POST` | `/api/docs/upload` | Add a document |
| `POST` | `/api/docs/search` | Find relevant passages |
| `POST` | `/api/docs/blocks` | Get a document's text, ready to summarize |
| `POST` | `/api/docs/summary` | Save a summary |
| `POST` | `/api/docs/delete` | Delete a document |

## Configuration

Signature override, working hours, standing instructions, interface language and model are set in the app's **Settings**. The rest is set in the code:

| Setting | Where | Default |
| --- | --- | --- |
| Base model | `BASE_MODEL` in `build_model.py` | `qwen3:8b` |
| Document search model | `EMBED_MODEL` in `docs.py` | `bge-m3` |
| Page port | `PORT` in `mail.cmd` | `8765` |
| Grammar checker port | `LT_PORT` in `mail.cmd` **and** `LANGUAGETOOL` in `serve.py` | `8081` |
| Maximum document size | `MAX_DOC` in `serve.py` | 50 MB |

- After changing the base model, run `.\mail update`.
- After changing the search model, download it with `ollama pull`, update its name in `mail.cmd`, then delete your documents and add them again.
- Changing the page port gives the browser a new address, so existing conversations and settings will not appear there.

## Development

Build the interface into `ui/`:

```powershell
cd frontend
npm install
npm run build
```

The build checks the TypeScript types and replaces the contents of `ui/`. Commit `ui/` along with your source changes, since users run the built version. Reload the page to see the result.

`npm run dev` starts Vite's development server, but no proxy to `serve.py` is configured. The profile, documents and grammar checking do not work there; use a build to test them.

After changing a Python file, restart the server with `.\mail stop`, then `.\mail`.

To see the generated Modelfile without building the model:

```powershell
python build_model.py --dry-run
```

Interface texts are written in French in the code and translated in `frontend/src/lib/i18n.ts`. Add an English entry there for each new text.

## Troubleshooting

| Problem | Solution |
| --- | --- |
| **"Ollama stopped"** | Start Ollama, then reload the page |
| **"Model not found"** | Run `.\mail update`, then check the model chosen in Settings |
| **The page does not open** | Run `python serve.py` in the project folder to see the error. Check that port 8765 is free |
| **"LanguageTool is not running"** | Check that `java -version` shows 17 or later, then run `.\mail` again. It can take a few seconds to start |
| **"Missing modules"** in Documents | Run `.\mail install`, then `.\mail stop` and `.\mail` |
| **"Search model missing"** | Run `ollama pull bge-m3` |
| **"This PDF has no readable text"** | The PDF is probably scanned. Convert it with an OCR tool first |
| **An old `.xls` file is refused** | Save it as `.xlsx` |

AI drafts can contain mistakes. Read each one before sending it, and check important figures against the source.

## License

This project does not have a license yet.

LanguageTool is bundled in `tools/languagetool/` under its own license: see [`COPYING.txt`](tools/languagetool/COPYING.txt) and [`third-party-licenses/`](tools/languagetool/third-party-licenses).
