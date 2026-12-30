# Serves the Mail Writer UI on 127.0.0.1 only (reachable from this PC only),
# plus a small local API: profile, examples, grammar checking (LanguageTool) and the document library (docs.py).
import functools
import http.server
import json
import os
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request

import build_model

try:
    import docs
except ImportError:   # documents need extra packages; the rest of the app works without them
    docs = None

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
UI_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ui")
LANGUAGETOOL = "http://127.0.0.1:8081/v2/check"
ALLOWED_ORIGINS = {f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"}
MAX_BODY = 2 * 1024 * 1024
MAX_DOC = 50 * 1024 * 1024

rebuild_lock = threading.Lock()


class Handler(http.server.SimpleHTTPRequestHandler):
    # pythonw has no console, so the default request logging would crash
    def log_message(self, format, *args):
        pass

    def lang(self):
        """The page's interface language, sent in the X-UI-Lang header."""
        return "en" if self.headers.get("X-UI-Lang") == "en" else "fr"

    def say(self, fr, en):
        return en if self.lang() == "en" else fr

    # ---------------------------------------------------------------- routing
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/profile.json":
            return self.send_json(self.profile_summary())
        if path == "/api/profile":
            return self.send_json(build_model.profile_to_dict(build_model.load_profile()))
        if path == "/api/docs":
            return self.send_json({"docs": docs.list_docs() if docs else []})
        super().do_GET()

    def do_POST(self):
        # Only the Mail Writer page itself may call the API (blocks other websites open in the browser)
        if self.headers.get("Origin") not in ALLOWED_ORIGINS or self.headers.get("X-Mail-Writer") != "1":
            return self.send_json({"error": "forbidden"}, 403)
        path = self.path.split("?")[0]
        if path.startswith("/api/docs/") and not docs:
            return self.send_json({"error": self.say("Modules manquants : lancez « mail install ».",
                                                     "Missing modules: run “mail install”.")}, 503)
        if path == "/api/docs/upload":
            return self.upload_doc()
        try:
            length = int(self.headers.get("Content-Length", 0))
            if length > MAX_BODY:
                return self.send_json({"error": "too large"}, 413)
            data = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            return self.send_json({"error": "invalid json"}, 400)

        if path == "/api/profile":
            return self.save_profile(build_model.profile_from_dict(data))
        if path == "/api/examples":
            profile = build_model.load_profile()
            example = build_model.profile_from_dict({"examples": [data]}).examples
            if not example:
                return self.send_json({"error": self.say("Exemple vide.", "Empty example.")}, 400)
            # Same reply already kept: nothing to add, no rebuild
            if any(e.reply.strip() == example[0].reply.strip() for e in profile.examples):
                return self.send_json({"ok": True, "message": "", "examples": len(profile.examples), "duplicate": True})
            profile.examples.append(example[0])
            return self.save_profile(profile)
        if path == "/api/grammar":
            return self.check_grammar(data)
        if path.startswith("/api/docs/"):
            return self.docs_api(path.removeprefix("/api/docs/"), data)
        self.send_json({"error": "not found"}, 404)

    # ---------------------------------------------------------------- handlers
    def profile_summary(self):
        try:
            p = build_model.load_profile()
            # "knowledge": everything the model was told, so the UI doesn't flag those facts as invented
            knowledge = [v for _, v in p.identity + p.style] + p.expressions + p.context + p.rules
            return {"name": p.name, "signature": p.effective_signature, "knowledge": "\n".join(knowledge),
                    "examples": len(p.examples)}
        except Exception:
            return {"name": "", "signature": "", "knowledge": "", "examples": 0}

    def save_profile(self, profile):
        with rebuild_lock:
            build_model.save_profile(profile)
            ok, message = build_model.rebuild(profile)
        if ok:   # otherwise: Ollama's own error
            n = len(profile.examples)
            message = self.say(f"Modèle mis à jour ({n} exemple{'s' if n > 1 else ''}).",
                               f"Model updated ({n} example{'' if n == 1 else 's'}).")
        self.send_json({"ok": ok, "message": message, "examples": len(profile.examples)}, 200 if ok else 500)

    def check_grammar(self, data):
        form = urllib.parse.urlencode({
            "text": str(data.get("text", "")),
            "language": str(data.get("language", "auto")),
        }).encode()
        try:
            with urllib.request.urlopen(LANGUAGETOOL, data=form, timeout=30) as res:
                return self.send_json(json.loads(res.read()))
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            return self.send_json({"error": self.say("LanguageTool n'est pas démarré.", "LanguageTool is not running.")}, 503)

    def upload_doc(self):
        # The file is sent as is (not JSON), its name in a header
        try:
            length = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return self.send_json({"error": "invalid length"}, 400)
        if length > MAX_DOC:
            mb = MAX_DOC // 1024 // 1024
            return self.send_json({"error": self.say(f"Fichier trop volumineux (max. {mb} Mo).",
                                                     f"File too large (max. {mb} MB).")}, 413)
        name = urllib.parse.unquote(self.headers.get("X-Filename", ""))
        data = self.rfile.read(length)
        try:
            return self.send_json({"doc": docs.add(name, data)})
        except docs.DocError as e:
            return self.send_json({"error": e.text(self.lang())}, 400)

    def docs_api(self, action, data):
        try:
            if action == "delete":
                docs.delete(data.get("id"))
                return self.send_json({"ok": True})
            if action == "summary":
                docs.save_summary(data.get("id"), data.get("summary", ""))
                return self.send_json({"ok": True})
            if action == "blocks":
                return self.send_json(docs.blocks(data.get("id")))
            if action == "search":
                return self.send_json({"passages": docs.search(data.get("question", ""), data.get("ids"))})
        except docs.DocError as e:
            return self.send_json({"error": e.text(self.lang())}, 400)
        except (TypeError, ValueError):
            return self.send_json({"error": "invalid request"}, 400)
        self.send_json({"error": "not found"}, 404)

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


handler = functools.partial(Handler, directory=UI_DIR)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler).serve_forever()
