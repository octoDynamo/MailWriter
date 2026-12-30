"""Local document library (RAG) for Mail Writer.

Reads PDF, Word, Excel, PowerPoint, CSV and text files, splits them into passages, indexes them with an
Ollama embedding model and finds the passages relevant to a question. Everything stays in documents/ on this PC.
Used by serve.py; generation (summaries, answers) is done by the page itself, like the e-mails.
"""
import csv
import datetime
import io
import json
import os
import re
import sqlite3
import threading
import urllib.error
import urllib.request

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS_DIR = os.path.join(HERE, "documents")
DB_PATH = os.path.join(DOCS_DIR, "index.sqlite")
OLLAMA = "http://127.0.0.1:11434"
EMBED_MODEL = "bge-m3"          # multilingual (fr / en / ar): « ollama pull bge-m3 »

CHUNK_CHARS = 1200              # passage size for search
OVERLAP_CHARS = 200
# Sized for the page's 8k-token context (DOC_OPTIONS in frontend/src/lib/docs.ts)
SINGLE_PASS_CHARS = 16000       # documents up to this size are summarized in one go
BLOCK_CHARS = 10000             # otherwise: summarized part by part, then combined
TABLE_ROWS_PER_SEGMENT = 12   # about one passage, so sources point to precise rows
MAX_TABLE_ROWS = 5000           # rows indexed per sheet (statistics use every row)

SUPPORTED = {".pdf": "pdf", ".docx": "word", ".xlsx": "excel", ".xlsm": "excel", ".pptx": "powerpoint",
             ".csv": "csv", ".txt": "texte", ".md": "texte"}

db_lock = threading.Lock()


class DocError(Exception):
    """Error with a message meant for the user, in French and English (the page's interface language)."""

    def __init__(self, fr, en):
        super().__init__(fr)
        self.messages = {"fr": fr, "en": en}

    def text(self, lang):
        return self.messages.get(lang, self.messages["fr"])


# ---------------------------------------------------------------- extraction
# Each reader returns segments: (location, text), e.g. ("page 3", "…") or ("feuille « Budget », lignes 2–26", "…")

def _read_pdf(data):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        try:
            reader.decrypt("")
        except Exception:
            raise DocError("PDF protégé par un mot de passe.", "Password-protected PDF.")
    segments = [(f"page {i}", page.extract_text() or "") for i, page in enumerate(reader.pages, 1)]
    if not any(t.strip() for _, t in segments):
        raise DocError("Ce PDF ne contient pas de texte lisible (document scanné ?). La reconnaissance d'image n'est pas prise en charge.",
                       "This PDF has no readable text (scanned document?). Text recognition in images is not supported.")
    return segments


def _read_word(data):
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    doc = Document(io.BytesIO(data))
    segments, section, lines = [], "début", []

    def flush():
        if lines:
            segments.append((f"section « {section} »" if section != "début" else "début", "\n".join(lines)))
            lines.clear()

    # Walk the body in order so tables stay next to the paragraphs around them
    for el in doc.element.body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            p = Paragraph(el, doc)
            text = p.text.strip()
            if not text:
                continue
            style = (p.style.name if p.style is not None else "").lower()
            if style.startswith(("heading", "titre", "title")):
                flush()
                section = text[:80]
            lines.append(text)
        elif tag == "tbl":
            for row in Table(el, doc).rows:
                cells = [c.text.strip() for c in row.cells]
                # merged cells repeat their text: drop consecutive duplicates
                cells = [c for i, c in enumerate(cells) if c and (i == 0 or c != cells[i - 1])]
                if cells:
                    lines.append(" | ".join(cells))
    flush()
    return segments


def _cell(value):
    if value is None:
        return ""
    if isinstance(value, datetime.datetime):
        return value.strftime("%Y-%m-%d %H:%M").removesuffix(" 00:00")
    if isinstance(value, datetime.date):
        return value.isoformat()
    if isinstance(value, float):
        return f"{value:.4f}".rstrip("0").rstrip(".")
    return str(value).strip()


def _number(x):
    return f"{x:,.2f}".replace(",", " ").removesuffix(".00")


def _table_segments(title, rows):
    """Rows (raw values) of a sheet or CSV file → an overview with statistics, then the rows as « column = value »."""
    rows = [(n, r) for n, r in enumerate(rows, 1) if any(_cell(v) for v in r)]
    if not rows:
        return []
    header_row, header = rows[0]
    names = [_cell(h) or f"colonne {i}" for i, h in enumerate(header, 1)]
    data = rows[1:]

    overview = [f"Tableau « {title} » : {len(data)} lignes de données, {len(names)} colonnes.",
                "Colonnes : " + ", ".join(names) + "."]
    for i, name in enumerate(names):
        nums = [v for _, r in data if i < len(r) for v in [r[i]]
                if isinstance(v, (int, float)) and not isinstance(v, bool)]
        if nums and len(nums) >= len(data) / 2:
            overview.append(f"Colonne « {name} » : total {_number(sum(nums))}, moyenne {_number(sum(nums) / len(nums))}, "
                            f"min {_number(min(nums))}, max {_number(max(nums))} ({len(nums)} valeurs).")
    if len(data) > MAX_TABLE_ROWS:
        overview.append(f"(Seules les {MAX_TABLE_ROWS} premières lignes sont indexées pour la recherche.)")
    segments = [(f"« {title} », vue d'ensemble", "\n".join(overview))]

    data = data[:MAX_TABLE_ROWS]
    for start in range(0, len(data), TABLE_ROWS_PER_SEGMENT):
        part = data[start:start + TABLE_ROWS_PER_SEGMENT]
        lines = []
        for n, r in part:
            values = [f"{names[i] if i < len(names) else f'colonne {i + 1}'} = {_cell(v)}"
                      for i, v in enumerate(r) if _cell(v)]
            lines.append(f"Ligne {n} : " + " ; ".join(values))
        segments.append((f"« {title} », lignes {part[0][0]}–{part[-1][0]}", "\n".join(lines)))
    return segments


def _read_excel(data):
    import openpyxl
    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise DocError("Fichier Excel illisible. Les anciens fichiers .xls doivent être enregistrés en .xlsx.",
                       "Unreadable Excel file. Old .xls files must be saved as .xlsx.")
    segments = []
    for ws in wb.worksheets:
        segments += _table_segments(f"feuille {ws.title}", ws.iter_rows(values_only=True))
    wb.close()
    return segments


def _read_powerpoint(data):
    from pptx import Presentation
    prs = Presentation(io.BytesIO(data))
    segments = []
    for i, slide in enumerate(prs.slides, 1):
        lines = []
        for shape in slide.shapes:
            if shape.has_text_frame and shape.text_frame.text.strip():
                lines.append(shape.text_frame.text.strip())
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    lines.append(" | ".join(c.text.strip() for c in row.cells if c.text.strip()))
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame.text.strip():
            lines.append("Notes : " + slide.notes_slide.notes_text_frame.text.strip())
        segments.append((f"diapositive {i}", "\n".join(lines)))
    return segments


def _decode(data):
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            pass
    return data.decode("utf-8", "replace")


def _read_csv(data, name):
    text = _decode(data)
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = []
    for row in csv.reader(io.StringIO(text), dialect):
        values = []
        for v in row:
            try:   # keep numbers as numbers for the statistics (accepts « 1 234,5 »)
                values.append(float(v.replace(" ", "").replace(" ", "").replace(",", ".")) if re.fullmatch(r"-?[\d  ]+([.,]\d+)?", v.strip()) else v)
            except ValueError:
                values.append(v)
        rows.append(values)
    return _table_segments(name, rows)


def extract(name, data):
    ext = os.path.splitext(name)[1].lower()
    kind = SUPPORTED.get(ext)
    if not kind:
        formats = ", ".join(sorted(SUPPORTED))
        raise DocError(f"Format non pris en charge ({ext or 'sans extension'}). Formats acceptés : {formats}.",
                       f"Unsupported format ({ext or 'no extension'}). Accepted formats: {formats}.")
    try:
        if kind == "pdf":
            segments = _read_pdf(data)
        elif kind == "word":
            segments = _read_word(data)
        elif kind == "excel":
            segments = _read_excel(data)
        elif kind == "powerpoint":
            segments = _read_powerpoint(data)
        elif kind == "csv":
            segments = _read_csv(data, name)
        else:
            segments = [("", _decode(data))]
    except DocError:
        raise
    except ImportError as e:
        raise DocError(f"Module manquant ({e.name}) : lancez « mail install ».",
                       f"Missing module ({e.name}): run “mail install”.")
    except Exception as e:
        raise DocError(f"Impossible de lire ce fichier : {e}", f"Can't read this file: {e}")
    segments = [(loc, _clean(text)) for loc, text in segments]
    segments = [(loc, text) for loc, text in segments if text]
    if not segments:
        raise DocError("Aucun texte trouvé dans ce fichier.", "No text found in this file.")
    return kind, segments


def _clean(text):
    text = text.replace("\r\n", "\n").replace(" ", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


# ---------------------------------------------------------------- chunking

def _pieces(text, size):
    """Lines of text, with lines longer than size cut at sentence ends (or at size)."""
    for line in text.split("\n"):
        while len(line) > size:
            cut = max(line.rfind(". ", 0, size), line.rfind(" ", 0, size))
            cut = cut + 1 if cut > size // 2 else size
            yield line[:cut].strip()
            line = line[cut:].strip()
        if line:
            yield line


def split(text, size=CHUNK_CHARS, overlap=OVERLAP_CHARS):
    chunks, current = [], ""
    for piece in _pieces(text, size):
        if current and len(current) + len(piece) + 1 > size:
            chunks.append(current)
            tail = current[-overlap:] if overlap else ""
            current = tail[tail.find(" ") + 1:] if " " in tail else tail   # start the overlap on a word
        current = f"{current}\n{piece}" if current else piece
    if current.strip():
        chunks.append(current)
    return chunks


# ---------------------------------------------------------------- embeddings

def embed(texts, query=False):
    # Questions are embedded on the CPU (a few ms): on the GPU, the embedding model would push the chat model out of
    # memory and Ollama would reload it for every question. Documents are indexed on the GPU, which is much faster.
    options = {"num_gpu": 0} if query else {}
    vectors = []
    for start in range(0, len(texts), 16):
        body = json.dumps({"model": EMBED_MODEL, "input": texts[start:start + 16], "options": options}).encode()
        req = urllib.request.Request(f"{OLLAMA}/api/embed", data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                vectors += json.loads(res.read())["embeddings"]
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise DocError(f"Modèle d'indexation manquant : lancez « ollama pull {EMBED_MODEL} ».",
                               f"Search model missing: run “ollama pull {EMBED_MODEL}”.")
            detail = e.read().decode(errors="replace")[:200]
            raise DocError(f"Erreur d'Ollama pendant l'indexation : {detail}", f"Ollama error while indexing: {detail}")
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            raise DocError("Ollama n'est pas démarré.", "Ollama is not running.")
    m = np.asarray(vectors, dtype=np.float32)
    return m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)


# ---------------------------------------------------------------- storage

def _connect():
    os.makedirs(DOCS_DIR, exist_ok=True)
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.executescript("""
        CREATE TABLE IF NOT EXISTS docs (
            id INTEGER PRIMARY KEY, name TEXT, kind TEXT, size INTEGER, added TEXT,
            segments TEXT, chars INTEGER, summary TEXT DEFAULT '');
        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY, doc_id INTEGER, loc TEXT, text TEXT, vec BLOB);
        CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);
    """)
    return con


def _doc_info(row, chunks):
    segments = json.loads(row["segments"])
    return {"id": row["id"], "name": row["name"], "kind": row["kind"], "size": row["size"], "added": row["added"],
            "chars": row["chars"], "parts": len(segments), "chunks": chunks, "summary": row["summary"]}


def list_docs():
    with _connect() as con:
        counts = dict(con.execute("SELECT doc_id, COUNT(*) FROM chunks GROUP BY doc_id").fetchall())
        rows = con.execute("SELECT * FROM docs ORDER BY added DESC").fetchall()
    return [_doc_info(r, counts.get(r["id"], 0)) for r in rows]


def add(name, data):
    """Reads, splits and indexes a file. A file with the same name replaces the previous one."""
    name = os.path.basename(name.replace("\\", "/")).strip() or "document"
    kind, segments = extract(name, data)
    passages = [(loc, chunk) for loc, text in segments for chunk in split(text)]
    # The file name and location help the search find the right passage
    vectors = embed([f"{name} — {loc}\n{text}" for loc, text in passages])
    chars = sum(len(t) for _, t in segments)
    with db_lock, _connect() as con:
        for (old,) in con.execute("SELECT id FROM docs WHERE name = ?", (name,)).fetchall():
            _delete(con, old)
        cur = con.execute("INSERT INTO docs (name, kind, size, added, segments, chars) VALUES (?, ?, ?, ?, ?, ?)",
                          (name, kind, len(data), datetime.datetime.now().isoformat(timespec="seconds"),
                           json.dumps(segments, ensure_ascii=False), chars))
        doc_id = cur.lastrowid
        con.executemany("INSERT INTO chunks (doc_id, loc, text, vec) VALUES (?, ?, ?, ?)",
                        [(doc_id, loc, text, vec.tobytes()) for (loc, text), vec in zip(passages, vectors)])
        row = con.execute("SELECT * FROM docs WHERE id = ?", (doc_id,)).fetchone()
    return _doc_info(row, len(passages))


def _delete(con, doc_id):
    con.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
    con.execute("DELETE FROM docs WHERE id = ?", (doc_id,))


def delete(doc_id):
    with db_lock, _connect() as con:
        _delete(con, int(doc_id))


def save_summary(doc_id, summary):
    with db_lock, _connect() as con:
        con.execute("UPDATE docs SET summary = ? WHERE id = ?", (str(summary), int(doc_id)))


def blocks(doc_id):
    """The document's text, in one block if it is short enough to summarize at once, otherwise in parts."""
    with _connect() as con:
        row = con.execute("SELECT name, segments, chars FROM docs WHERE id = ?", (int(doc_id),)).fetchone()
    if not row:
        raise DocError("Document introuvable.", "Document not found.")
    segments = [f"[{loc}]\n{text}" if loc else text for loc, text in json.loads(row["segments"])]
    if row["chars"] <= SINGLE_PASS_CHARS:
        return {"name": row["name"], "blocks": ["\n\n".join(segments)]}
    parts, current = [], ""
    for seg in segments:
        for piece in (split(seg, BLOCK_CHARS, 0) if len(seg) > BLOCK_CHARS else [seg]):
            if current and len(current) + len(piece) > BLOCK_CHARS:
                parts.append(current)
                current = ""
            current = f"{current}\n\n{piece}" if current else piece
    if current:
        parts.append(current)
    return {"name": row["name"], "blocks": parts}


# ---------------------------------------------------------------- search

def search(question, doc_ids=None, k=8):
    """The k passages closest to the question: meaning (embeddings) plus a bonus for exact words and numbers."""
    question = str(question).strip()
    if not question:
        return []
    with _connect() as con:
        sql = "SELECT c.doc_id, c.loc, c.text, c.vec, d.name FROM chunks c JOIN docs d ON d.id = c.doc_id"
        if doc_ids:
            ids = [int(i) for i in doc_ids]
            rows = con.execute(f"{sql} WHERE c.doc_id IN ({','.join('?' * len(ids))})", ids).fetchall()
        else:
            rows = con.execute(sql).fetchall()
    if not rows:
        return []
    matrix = np.frombuffer(b"".join(r["vec"] for r in rows), dtype=np.float32).reshape(len(rows), -1)
    scores = matrix @ embed([question], query=True)[0]

    terms = set(re.findall(r"\w{4,}|\d{2,}", question.lower()))
    if terms:
        scores = scores + 0.15 * np.array([sum(t in r["text"].lower() for t in terms) / len(terms) for r in rows])

    best = np.argsort(-scores)[:k]
    return [{"doc": rows[i]["doc_id"], "name": rows[i]["name"], "loc": rows[i]["loc"], "text": rows[i]["text"],
             "score": round(float(scores[i]), 3)} for i in best]
