"""Local server for Ecartament: serves web/ and lets you edit the data and re-run the model.

Run (from the project root):
    .venv/bin/python tools/server.py          # http://127.0.0.1:8765

API:
    GET  /api/inputs   -> model/inputs.json
    GET  /api/results  -> model/results.json
    POST /api/run      -> applies the edits (allowed fields only), saves, runs the model
"""
import functools
import json
import math
import shutil
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INPUTS = ROOT / "model" / "inputs.json"
RESULTS = ROOT / "model" / "results.json"
BACKUP_DIR = ROOT / "model" / "history"
PY = sys.executable
RUN_LOCK = threading.Lock()
MAX_BODY = 256 * 1024


def num(v, lo, hi, field):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ValueError(f"{field}: must be a number")
    if not lo <= v <= hi:
        raise ValueError(f"{field}: must be between {lo} and {hi}")
    return round(float(v), 2)


def apply_patch(inp, patch):
    """Accepts only: budget, priority weights, segment capacity and hardening cost, tonnes on existing demands."""
    if not isinstance(patch, dict):
        raise ValueError("Invalid format")
    if "budget" in patch:
        inp["budget_meur"] = num(patch["budget"], 0, 1000, "Budget")
    pr = patch.get("priority") or {}
    if not isinstance(pr, dict):
        raise ValueError("Priority: invalid format")
    for p, w in pr.items():
        if p not in inp["products"]:
            raise ValueError(f"Unknown commodity: {p}")
        inp.setdefault("priority", {})[p] = num(w, 1, 10, f"Priority {inp['products'][p]['name']}")
    for eid, ch in (patch.get("edges") or {}).items():
        e = inp["edges"].get(eid)
        if e is None or not isinstance(ch, dict):
            raise ValueError(f"Unknown link: {eid}")
        if "cap" in ch:
            if e.get("uncertain"):
                raise ValueError(f"{eid}: this link is marked unavailable")
            e["cap"] = int(num(ch["cap"], 0, 200000, f"Capacity {eid}"))
        if "harden_meur" in ch:
            if "harden_meur" not in e:
                raise ValueError(f"{eid}: this link cannot be protected")
            e["harden_meur"] = num(ch["harden_meur"], 0.1, 500, f"Protection cost {eid}")
    dem = patch.get("demands") or {}
    if not isinstance(dem, dict):
        raise ValueError("Demands: invalid format")
    for i, t in dem.items():
        i = int(i)
        if not 0 <= i < len(inp["demands"]):
            raise ValueError(f"Unknown demand: {i}")
        inp["demands"][i]["t"] = int(num(t, 0, 200000, f"Demand #{i + 1}"))
    return inp


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/inputs":
            return self.send_json(200, json.loads(INPUTS.read_text()))
        if self.path == "/api/results":
            return self.send_json(200, json.loads(RESULTS.read_text()) if RESULTS.exists() else {})
        return super().do_GET()

    def do_POST(self):
        if self.path != "/api/run":
            return self.send_json(404, {"ok": False, "error": "Not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            return self.send_json(413, {"ok": False, "error": "Request too large"})
        try:
            patch = json.loads(self.rfile.read(n) or b"{}")
            inp = apply_patch(json.loads(INPUTS.read_text()), patch)
        except (ValueError, json.JSONDecodeError) as e:
            return self.send_json(400, {"ok": False, "error": str(e)})
        if not RUN_LOCK.acquire(blocking=False):
            return self.send_json(409, {"ok": False, "error": "A recalculation is already in progress. Please try again in a few seconds."})
        try:
            BACKUP_DIR.mkdir(exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S")
            shutil.copy(INPUTS, BACKUP_DIR / f"inputs-{stamp}.json")
            INPUTS.write_text(json.dumps(inp, ensure_ascii=False, indent=2) + "\n")
            t0 = time.time()
            p = subprocess.run([PY, str(ROOT / "model" / "run.py")], cwd=ROOT, capture_output=True, text=True, timeout=300)
            if p.returncode != 0:
                shutil.copy(BACKUP_DIR / f"inputs-{stamp}.json", INPUTS)  # roll back to the data that worked
                return self.send_json(500, {"ok": False, "error": "Recalculation failed, so your changes were not saved. Please check the values and try again.", "log": p.stderr[-3000:]})
            return self.send_json(200, {"ok": True, "seconds": round(time.time() - t0, 1), "log": p.stdout[-3000:], "results": json.loads(RESULTS.read_text()), "backup": f"model/history/inputs-{stamp}.json"})
        finally:
            RUN_LOCK.release()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(Handler, directory=str(ROOT / "web"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Ecartament: http://127.0.0.1:{port}  (Ctrl+C to stop)", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
