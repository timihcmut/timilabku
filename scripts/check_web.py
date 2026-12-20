#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Automated static integrity + headless Edge/Chrome CDP E2E verifier for QuizApp.
Uses ONLY Python 3 standard library modules (no pip install required).

Usage:
  python scripts/check_web.py                 # static checks + local headless E2E
  python scripts/check_web.py --skip-browser  # static checks only
  python scripts/check_web.py --url https://timihcmut.github.io/timilabku/
"""

from __future__ import annotations

import argparse
import base64
import functools
import hashlib
import http.server
import json
import os
import py_compile
import re
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
JS_DIR = ROOT_DIR / "js"
SCRIPTS_DIR = ROOT_DIR / "scripts"
INDEX_HTML = ROOT_DIR / "index.html"

BROWSER_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
]


def safe_print(msg: str) -> None:
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        enc = sys.stdout.encoding or "ascii"
        print(msg.encode(enc, errors="replace").decode(enc), flush=True)


class CheckReport:
    def __init__(self) -> None:
        self.passed = 0
        self.failed = 0
        self.errors: List[str] = []

    def ok(self, label: str, detail: str = "") -> None:
        self.passed += 1
        suffix = f" ({detail})" if detail else ""
        safe_print(f"  [PASS] {label}{suffix}")

    def fail(self, label: str, detail: str = "") -> None:
        self.failed += 1
        msg = f"{label}: {detail}" if detail else label
        self.errors.append(msg)
        safe_print(f"  [FAIL] {msg}")

    def check(self, cond: bool, label: str, ok_detail: str = "", fail_detail: str = "") -> bool:
        if cond:
            self.ok(label, ok_detail)
            return True
        self.fail(label, fail_detail or ok_detail)
        return False


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


# ============================================================================
# 1. Static & Data Integrity Checks
# ============================================================================

def validate_question_item(q: Any, idx: int, ctx: str) -> List[str]:
    errs: List[str] = []
    if not isinstance(q, dict):
        return [f"{ctx}[{idx}] is not an object"]
    qid = q.get("id")
    if not isinstance(qid, str) or not qid.strip():
        errs.append(f"{ctx}[{idx}] missing id")
    stem = q.get("question")
    if not isinstance(stem, str) or not stem.strip():
        errs.append(f"{ctx}[{idx}] ({qid}) missing question text")
    opts = q.get("options")
    if not isinstance(opts, dict):
        errs.append(f"{ctx}[{idx}] ({qid}) missing options dict")
    else:
        for k in ("A", "B", "C", "D"):
            val = opts.get(k)
            if not isinstance(val, str) or not val.strip():
                errs.append(f"{ctx}[{idx}] ({qid}) missing option {k}")
    ans = str(q.get("answer", "")).strip().upper()
    if ans not in ("A", "B", "C", "D"):
        errs.append(f"{ctx}[{idx}] ({qid}) invalid answer={ans!r}")
    topic = q.get("topic")
    if not isinstance(topic, str) or not topic.strip():
        errs.append(f"{ctx}[{idx}] ({qid}) missing topic")
    return errs


def run_static_checks(report: CheckReport) -> Dict[str, Any]:
    safe_print("\n=== 1. KIEM TRA TINH & TOAN VEN DU LIEU ===")
    meta: Dict[str, Any] = {}

    # 1.1 JSON files
    subjects_path = DATA_DIR / "subjects.json"
    admin_cfg_path = DATA_DIR / "admin_config.json"
    sources_cfg_path = SCRIPTS_DIR / "sources_config.json"

    for p in (subjects_path, admin_cfg_path, sources_cfg_path):
        report.check(p.exists(), f"Ton tai {p.relative_to(ROOT_DIR)}")

    try:
        subjects_data = load_json(subjects_path)
        subjects = subjects_data.get("subjects", [])
        report.check(isinstance(subjects, list) and len(subjects) > 0, "data/subjects.json hop le", f"{len(subjects)} mon")
    except Exception as exc:
        report.fail("Doc data/subjects.json", str(exc))
        return meta

    try:
        admin_cfg = load_json(admin_cfg_path)
        ok_cfg = bool(admin_cfg.get("username") and admin_cfg.get("salt") and admin_cfg.get("passwordHash"))
        report.check(ok_cfg, "data/admin_config.json hop le", f"username={admin_cfg.get('username')}")
        meta["admin_cfg"] = admin_cfg
    except Exception as exc:
        report.fail("Doc data/admin_config.json", str(exc))

    try:
        sources_cfg = load_json(sources_cfg_path)
        report.check(isinstance(sources_cfg, dict), "scripts/sources_config.json hop le")
    except Exception as exc:
        report.fail("Doc scripts/sources_config.json", str(exc))

    # 1.2 Every subject bank
    for subj in subjects:
        code = subj.get("code", "?")
        rel_file = subj.get("dataFile", "")
        bank_path = (ROOT_DIR / rel_file.lstrip("./")).resolve()
        if not report.check(bank_path.exists(), f"Tep du lieu mon {code}", rel_file):
            continue
        try:
            bank = load_json(bank_path)
        except Exception as exc:
            report.fail(f"Doc JSON mon {code}", str(exc))
            continue

        qs = bank.get("questions", [])
        expected_count = subj.get("questionCount")
        report.check(
            isinstance(qs, list) and len(qs) == expected_count,
            f"So cau mon {code} khop subjects.json",
            f"{len(qs)} cau",
            f"subjects.json={expected_count}, thuc te={len(qs)}",
        )

        q_errs: List[str] = []
        for idx, q in enumerate(qs):
            q_errs.extend(validate_question_item(q, idx, f"{code}.questions"))
        report.check(
            len(q_errs) == 0,
            f"Cau hoi chinh mon {code} day du A-D/answer/topic",
            f"{len(qs)} cau hop le",
            "; ".join(q_errs[:3]),
        )

        if rel_file.replace("\\", "/").endswith("data/tthcm.json"):
            meta["tthcm_code"] = code
            meta["tthcm_count"] = len(qs)
            mats = bank.get("studyMaterials", [])
            valid_topics = {m.get("topic") for m in mats if isinstance(m, dict) and m.get("topic")}
            report.check(len(mats) == 6, f"{code} co du 6 chuong ly thuyet", f"{len(mats)} chuong")

            esets = bank.get("examSets", [])
            es_map = {e.get("id"): e for e in esets if isinstance(e, dict)}
            report.check(
                {"TTHCM-HK232", "TTHCM-HK241"}.issubset(set(es_map.keys())),
                f"{code} co du 2 examSets (HK232 & HK241)",
                f"ids={sorted(es_map.keys())}",
            )
            for eid, expected_n in (("TTHCM-HK232", 32), ("TTHCM-HK241", 40)):
                es = es_map.get(eid)
                if not es:
                    continue
                eqs = es.get("questions", [])
                es_errs: List[str] = []
                for i, q in enumerate(eqs):
                    es_errs.extend(validate_question_item(q, i, eid))
                    if q.get("topic") not in valid_topics:
                        es_errs.append(f"{eid}[{i}] topic la: {q.get('topic')!r}")
                    exp = q.get("explanation")
                    if not isinstance(exp, str) or not exp.strip():
                        es_errs.append(f"{eid}[{i}] thieu giai thich")
                report.check(
                    len(eqs) == expected_n and len(es_errs) == 0,
                    f"Bo de {eid} hop le",
                    f"{len(eqs)} cau, du A-D/topic/explanation",
                    f"len={len(eqs)}/{expected_n}, errs={es_errs[:3]}",
                )
                src = str(es.get("sourceFile", "")).strip()
                if src:
                    decoded = urllib.parse.unquote(src.lstrip("./"))
                    pdf_path = (ROOT_DIR / decoded).resolve()
                    report.check(
                        pdf_path.exists(),
                        f"File PDF goc cua {eid} ton tai",
                        decoded,
                        f"Khong thay: {decoded}",
                    )

    # 1.3 index.html local refs & cache busting
    html = INDEX_HTML.read_text(encoding="utf-8")
    refs = re.findall(r'(?:src|href)=["\'](\./(?:js|css)/[^"\']+)["\']', html)
    report.check(len(refs) >= 10, "index.html co du tham chieu CSS/JS", f"{len(refs)} tep")
    missing_refs = []
    unbusted_refs = []
    for ref in refs:
        if "?v=" not in ref and "&v=" not in ref:
            unbusted_refs.append(ref)
        clean = ref.split("?", 1)[0].lstrip("./")
        if not (ROOT_DIR / clean).exists():
            missing_refs.append(ref)
    report.check(len(missing_refs) == 0, "Tat ca CSS/JS trong index.html ton tai", f"{len(refs)} tep OK", str(missing_refs))
    report.check(len(unbusted_refs) == 0, "Tat ca CSS/JS trong index.html co ?v= chong cache", f"{len(refs)} tep", str(unbusted_refs))

    # 1.4 Zero innerHTML across js/*.js
    inner_hits: List[str] = []
    for js_file in sorted(JS_DIR.glob("*.js")):
        txt = js_file.read_text(encoding="utf-8")
        if "innerHTML" in txt:
            inner_hits.append(js_file.name)
    report.check(len(inner_hits) == 0, "Khong dung innerHTML trong js/*.js", "0 vi tri", str(inner_hits))

    # 1.5 py_compile scripts/*.py
    py_errs: List[str] = []
    for py_file in sorted(SCRIPTS_DIR.glob("*.py")):
        try:
            py_compile.compile(str(py_file), doraise=True)
        except Exception as exc:
            py_errs.append(f"{py_file.name}: {exc}")
    report.check(len(py_errs) == 0, "Bien dich cu phap scripts/*.py", f"{len(list(SCRIPTS_DIR.glob('*.py')))} tep OK", str(py_errs))

    return meta


# ============================================================================
# 2. Minimal Stdlib RFC-6455 WebSocket Client for Chrome DevTools Protocol
# ============================================================================

class CDPClient:
    def __init__(self, ws_url: str, timeout: float = 15.0) -> None:
        parsed = urllib.parse.urlparse(ws_url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 80
        path = parsed.path + (f"?{parsed.query}" if parsed.query else "")

        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode("ascii"))

        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("WebSocket handshake closed prematurely")
            buf += chunk
        hdr, self._recv_buf = buf.split(b"\r\n\r\n", 1)
        if b"101" not in hdr.splitlines()[0]:
            raise RuntimeError(f"WebSocket handshake failed: {hdr.splitlines()[0]!r}")

        self._next_id = 1
        self.events: List[Dict[str, Any]] = []

    def _read_exact(self, n: int) -> bytes:
        while len(self._recv_buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise RuntimeError("WebSocket connection closed")
            self._recv_buf += chunk
        out = self._recv_buf[:n]
        self._recv_buf = self._recv_buf[n:]
        return out

    def _send_frame(self, opcode: int, payload: bytes) -> None:
        mask_key = os.urandom(4)
        length = len(payload)
        header = bytearray([0x80 | opcode])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask_key)
        masked = bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked)

    def _recv_message(self) -> str:
        fragments: List[bytes] = []
        while True:
            b1, b2 = self._read_exact(2)
            fin = bool(b1 & 0x80)
            opcode = b1 & 0x0F
            masked = bool(b2 & 0x80)
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            mask_key = self._read_exact(4) if masked else b""
            data = self._read_exact(length)
            if masked:
                data = bytes(b ^ mask_key[i % 4] for i, b in enumerate(data))

            if opcode == 0x8:  # close
                raise RuntimeError("WebSocket closed by browser")
            if opcode == 0x9:  # ping
                self._send_frame(0xA, data)
                continue
            if opcode == 0xA:  # pong
                continue
            if opcode in (0x1, 0x2, 0x0):
                fragments.append(data)
                if fin:
                    return b"".join(fragments).decode("utf-8", errors="replace")

    def call(self, method: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        cid = self._next_id
        self._next_id += 1
        msg = {"id": cid, "method": method}
        if params:
            msg["params"] = params
        self._send_frame(0x1, json.dumps(msg).encode("utf-8"))
        while True:
            raw = self._recv_message()
            obj = json.loads(raw)
            if "id" in obj and obj["id"] == cid:
                if "error" in obj:
                    raise RuntimeError(f"CDP error in {method}: {obj['error']}")
                return obj.get("result", {})
            if obj.get("method") == "Inspector.targetCrashed":
                raise RuntimeError("Headless browser renderer crashed (Inspector.targetCrashed).")
            self.events.append(obj)

    def eval_js(self, expression: str) -> Any:
        res = self.call(
            "Runtime.evaluate",
            {
                "expression": expression,
                "awaitPromise": True,
                "returnByValue": True,
            },
        )
        if "exceptionDetails" in res:
            details = res["exceptionDetails"]
            txt = details.get("text", "JS exception")
            exc_val = details.get("exception", {}).get("description", "")
            raise RuntimeError(f"JS eval error: {txt} {exc_val}")
        val_obj = res.get("result", {})
        return val_obj.get("value")

    def wait_for(self, js_predicate: str, timeout: float = 10.0, interval: float = 0.15) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.eval_js(f"Boolean({js_predicate})"):
                return True
            time.sleep(interval)
        return False

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


# ============================================================================
# 3. Local Static Server & Browser Session Helpers
# ============================================================================

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt: str, *args: Any) -> None:
        return


def start_static_server() -> Tuple[http.server.ThreadingHTTPServer, str]:
    handler = functools.partial(QuietHandler, directory=str(ROOT_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, f"http://127.0.0.1:{port}"


def find_browser() -> Optional[str]:
    for c in BROWSER_CANDIDATES:
        if os.path.exists(c):
            return c
    return None


def launch_browser_cdp(browser_path: str, profile_dir: str) -> Tuple[subprocess.Popen[bytes], CDPClient]:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    debug_port = sock.getsockname()[1]
    sock.close()

    proc = subprocess.Popen(
        [
            browser_path,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--remote-allow-origins=*",
            "--window-size=1280,900",
            f"--remote-debugging-port={debug_port}",
            f"--user-data-dir={profile_dir}",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    page_ws: Optional[str] = None
    deadline = time.time() + 15.0
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{debug_port}/json/list", timeout=1) as resp:
                tabs = json.loads(resp.read().decode("utf-8"))
                for tab in tabs:
                    if tab.get("type") == "page" and tab.get("webSocketDebuggerUrl"):
                        page_ws = tab["webSocketDebuggerUrl"]
                        break
            if page_ws:
                break
        except Exception:
            time.sleep(0.2)

    if not page_ws:
        proc.terminate()
        raise RuntimeError("Could not connect to headless browser CDP endpoint")

    cdp = CDPClient(page_ws, timeout=20.0)
    cdp.call("Runtime.enable")
    cdp.call("Page.enable")
    cdp.call("Network.enable")
    return proc, cdp


def collect_browser_issues(cdp: CDPClient, allow_api_status_404: bool = True) -> Tuple[List[str], List[str], List[str]]:
    js_exceptions: List[str] = []
    console_errors: List[str] = []
    http_errors: List[str] = []

    for ev in cdp.events:
        method = ev.get("method")
        params = ev.get("params", {})
        if method == "Runtime.exceptionThrown":
            desc = params.get("exceptionDetails", {}).get("exception", {}).get("description")
            txt = params.get("exceptionDetails", {}).get("text", "")
            js_exceptions.append(desc or txt)
        elif method == "Runtime.consoleAPICalled" and params.get("type") == "error":
            args = [str(a.get("value", a.get("description", ""))) for a in params.get("args", [])]
            msg = " ".join(args)
            if allow_api_status_404 and "/api/admin/status" in msg and "404" in msg:
                continue
            console_errors.append(msg)
        elif method == "Network.responseReceived":
            resp = params.get("response", {})
            status = int(resp.get("status", 0))
            url = str(resp.get("url", ""))
            if status >= 400:
                if allow_api_status_404 and "/api/admin/status" in url and status == 404:
                    continue
                http_errors.append(f"HTTP {status} {url}")
    return js_exceptions, console_errors, http_errors


# ============================================================================
# 4. E2E Tests
# ============================================================================

def run_local_e2e(report: CheckReport, meta: Dict[str, Any]) -> None:
    safe_print("\n=== 2. KIEM THU TUONG TAC TRINH DUYET (HEADLESS EDGE/CHROME) ===")
    admin_cfg = meta.get("admin_cfg", {})
    tthcm_code = meta.get("tthcm_code", "SP1037")
    tthcm_count = int(meta.get("tthcm_count", 617))
    browser_path = find_browser()
    if not browser_path:
        report.fail("Tim trinh duyet Edge/Chrome", "Khong tim thay msedge.exe/chrome.exe")
        return

    server, base_url = start_static_server()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        proc: Optional[subprocess.Popen[bytes]] = None
        cdp: Optional[CDPClient] = None
        try:
            proc, cdp = launch_browser_cdp(browser_path, td)
            safe_print(f"  Su dung trinh duyet: {os.path.basename(browser_path)} | Server: {base_url}")

            # Test 1: #home
            cdp.call("Page.navigate", {"url": f"{base_url}/#home"})
            home_ok = cdp.wait_for("document.querySelectorAll('#view-home .subject-card').length >= 3", timeout=10)
            home_info = cdp.eval_js("""({
                cards: document.querySelectorAll('#view-home .subject-card').length,
                hasHero: Boolean(document.querySelector('#view-home .home-hero')),
                progressBars: document.querySelectorAll('#view-home .progress-track').length
            })""")
            report.check(
                home_ok and home_info["cards"] == 3 and home_info["hasHero"] and home_info["progressBars"] >= 3,
                "E2E #home: 3 the mon, banner hero & thanh tien do",
                str(home_info),
            )

            # Test 2: #exam/<tthcm_code> (clean)
            cdp.eval_js(f"window.location.hash = '#exam/{tthcm_code}'")
            exam_ok = cdp.wait_for("document.querySelectorAll('#view-exam .exam-set-card').length === 2", timeout=10)
            exam_info = cdp.eval_js(f"""(async () => {{
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const titles = cards.map(c => (c.querySelector('.exam-set-title') || {{}}).textContent || '');
                const pdfLinks = Array.from(document.querySelectorAll('#view-exam .exam-set-card a[href]')).map(a => a.href);
                const pdfStatuses = [];
                for (const href of pdfLinks) {{
                    const r = await fetch(href, {{ method: 'HEAD' }});
                    pdfStatuses.push({{ href, status: r.status }});
                }}
                return {{ count: cards.length, titles, pdfStatuses, bodyHasCount: document.getElementById('view-exam').textContent.includes('{tthcm_count}') }};
            }})()""")
            pdfs_ok = len(exam_info.get("pdfStatuses", [])) == 2 and all(p["status"] == 200 for p in exam_info["pdfStatuses"])
            report.check(
                exam_ok
                and any("HK232" in t for t in exam_info["titles"])
                and any("HK241" in t for t in exam_info["titles"])
                and exam_info["bodyHasCount"]
                and pdfs_ok,
                f"E2E #exam/{tthcm_code} (sach): hien {tthcm_count} cau, HK232, HK241 & PDF HTTP 200",
                f"titles={exam_info['titles']}, pdfs={[p['status'] for p in exam_info['pdfStatuses']]}",
                str(exam_info),
            )

            # Test 3: Active Admin Override without examSets still merges HK232 & HK241 from disk
            stale_ok = cdp.eval_js(f"""(async () => {{
                const bank = QuizApp.DataLoader.getCachedSubjectData({json.dumps(tthcm_code)});
                const withoutSets = {{
                    subjectCode: {json.dumps(tthcm_code)},
                    subjectName: bank.subjectName,
                    studyMaterials: bank.studyMaterials,
                    examSets: [],
                    questions: bank.questions
                }};
                QuizApp.DataLoader.saveAdminBankOverride({json.dumps(tthcm_code)}, withoutSets, 'data/tthcm.json');
                return true;
            }})()""")
            cdp.call("Page.navigate", {"url": f"{base_url}/#exam/{tthcm_code}"})
            merged_ok = cdp.wait_for("document.querySelectorAll('#view-exam .exam-set-card').length === 2", timeout=10)
            merged_titles = cdp.eval_js("Array.from(document.querySelectorAll('#view-exam .exam-set-card .exam-set-title')).map(el => el.textContent)")
            cdp.eval_js("localStorage.removeItem('quiz_app_admin_overrides_v1'); QuizApp.DataLoader.invalidateCache();")
            report.check(
                bool(stale_ok) and merged_ok and len(merged_titles) == 2,
                "E2E Hoi quy override thieu examSets: van tu gop HK232 & HK241",
                str(merged_titles),
            )

            # Test 3B: Stale pre-push localStorage override (TTHCM 828, no baseSignature) auto-clears on #home reload
            cdp.eval_js("""(() => {
                const legacy = {
                    subjects: [
                        { code: 'TTHCM', name: 'Tư tưởng Hồ Chí Minh', description: 'old', dataFile: 'data/tthcm.json', questionCount: 828, chapterCount: 6, hasStudyMaterials: true }
                    ],
                    banks: {
                        TTHCM: {
                            subjectCode: 'TTHCM',
                            subjectName: 'Tư tưởng Hồ Chí Minh',
                            dataFile: 'data/tthcm.json',
                            studyMaterials: [],
                            questions: Array.from({ length: 5 }, (_, i) => ({
                                id: 'OLD-' + i,
                                question: 'Old Q ' + i,
                                options: { A: '1', B: '2', C: '3', D: '4' },
                                answer: 'A',
                                explanation: '',
                                topic: 'Old'
                            }))
                        }
                    },
                    deletedFiles: []
                };
                localStorage.setItem('quiz_app_admin_overrides_v1', JSON.stringify(legacy));
            })()""")
            cdp.call("Page.navigate", {"url": f"{base_url}/#home"})
            cdp.call("Page.reload", {"ignoreCache": True})
            auto_clear_ok = cdp.wait_for(
                f"document.getElementById('view-home') && document.getElementById('view-home').textContent.includes({json.dumps(tthcm_code)}) && document.getElementById('view-home').textContent.includes('{tthcm_count}')",
                timeout=10,
            )
            ov_after = cdp.eval_js("localStorage.getItem('quiz_app_admin_overrides_v1')")
            home_txt = cdp.eval_js("document.getElementById('view-home') ? document.getElementById('view-home').textContent.slice(0, 300) : 'NULL'")
            home_txt_has_old = cdp.eval_js("Boolean(document.getElementById('view-home') && document.getElementById('view-home').textContent.includes('828'))")
            report.check(
                auto_clear_ok and ov_after is None and not home_txt_has_old,
                f"E2E Hoi quy ban nhap cu TTHCM 828: tu xoa & hien {tthcm_code} ({tthcm_count} cau)",
                f"overrideCleared={ov_after is None}, has828={home_txt_has_old}",
                f"auto_clear_ok={auto_clear_ok}, overrideCleared={ov_after is None}, has828={home_txt_has_old}, home_txt={home_txt!r}",
            )

            # Re-open #exam/<tthcm_code> for Test 4
            cdp.eval_js(f"QuizApp.App.navigate('exam', {json.dumps(tthcm_code)})")
            cdp.wait_for("document.querySelectorAll('#view-exam .exam-set-card').length === 2", timeout=10)

            # Test 4: HK232 real exam -> select A on Q1 -> submit -> confirm -> retry wrong -> history detail
            cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const hk = cards.find(c => c.textContent.includes('HK232'));
                hk.querySelector('button').click();
            })()""")
            started_hk232 = cdp.wait_for("new Set(Array.from(document.querySelectorAll('#view-exam .nav-q-btn')).map(b => b.textContent.trim())).size === 32", timeout=10)
            report.check(started_hk232, "E2E HK232: vao bai thi du 32 cau")

            cdp.eval_js("""(() => {
                const opt = document.querySelector('#view-exam .option-btn');
                if (opt) opt.click();
                const submitBtn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.trim() === 'Nộp bài');
                if (submitBtn) submitBtn.click();
            })()""")
            confirm_open = cdp.wait_for("!document.getElementById('confirm-modal').classList.contains('hidden')", timeout=5)
            if confirm_open:
                cdp.eval_js("document.getElementById('confirm-modal-confirm').click()")
            result_ok = cdp.wait_for("document.querySelectorAll('#view-exam .kpi-card').length >= 4", timeout=8)
            retry_btn_text = cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Làm lại') && b.textContent.includes('câu'));
                return btn ? btn.textContent.trim() : '';
            })()""")
            report.check(result_ok and bool(retry_btn_text), "E2E HK232: nop bai, hien KPI & nut Lam lai cau sai", retry_btn_text)

            # Click retry wrong button -> verify retry session starts
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Làm lại') && b.textContent.includes('câu'));
                if (btn) btn.click();
            })()""")
            retry_started = cdp.wait_for("document.querySelectorAll('#view-exam .nav-q-btn').length >= 1", timeout=8)
            report.check(retry_started, "E2E HK232: mo phien Lam lai cau sai thanh cong")

            # Return to #exam/<tthcm_code> -> open history detail
            cdp.eval_js(f"QuizApp.App.navigate('exam', {json.dumps(tthcm_code)})")
            hist_ready = cdp.wait_for("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.trim() === 'Xem chi tiết')", timeout=10)
            if hist_ready:
                cdp.eval_js("""(() => {
                    const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.trim() === 'Xem chi tiết');
                    if (btn) btn.click();
                })()""")
            detail_ok = cdp.wait_for("document.getElementById('view-exam').textContent.includes('Chi tiết lần thi cũ')", timeout=8)
            has_detail_retry = cdp.eval_js("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.includes('Làm lại'))")
            report.check(detail_ok and bool(has_detail_retry), "E2E Lich su thi: Xem chi tiet lan thi cu & nut Lam lai")

            # Test 5: Study View (#study/<tthcm_code>) -> answer wrong -> retry banner -> enter & exit
            cdp.eval_js(f"QuizApp.App.navigate('study', {json.dumps(tthcm_code)})")
            study_ready = cdp.wait_for("document.querySelectorAll('#view-study .option-btn').length === 4", timeout=10)
            wrong_clicked = False
            if study_ready:
                wrong_clicked = bool(cdp.eval_js(f"""(() => {{
                    const bank = QuizApp.DataLoader.getCachedSubjectData({json.dumps(tthcm_code)});
                    const stem = (document.querySelector('#view-study .question-stem') || {{}}).textContent || '';
                    const match = bank.questions.find(q => q.question.trim() === stem.trim());
                    const buttons = Array.from(document.querySelectorAll('#view-study .option-btn'));
                    for (const btn of buttons) {{
                        const txt = (btn.querySelector('.option-text') || {{}}).textContent || '';
                        if (!match || txt.trim() !== (match.options[match.answer] || '').trim()) {{
                            btn.click();
                            return true;
                        }}
                    }}
                    return false;
                }})()"""))
            banner_ok = cdp.wait_for("Boolean(document.querySelector('#view-study .study-session-banner')) && Array.from(document.querySelectorAll('#view-study .study-session-banner button')).some(b => b.textContent.includes('Làm lại'))", timeout=8)
            if banner_ok:
                cdp.eval_js("""(() => {
                    const b = Array.from(document.querySelectorAll('#view-study .study-session-banner button')).find(x => x.textContent.includes('Làm lại'));
                    if (b) b.click();
                })()""")
            exit_ok = cdp.wait_for("Array.from(document.querySelectorAll('#view-study .study-session-banner button')).some(b => b.textContent.includes('Thoát làm lại'))", timeout=8)
            if exit_ok:
                cdp.eval_js("""(() => {
                    const b = Array.from(document.querySelectorAll('#view-study .study-session-banner button')).find(x => x.textContent.includes('Thoát làm lại'));
                    if (b) b.click();
                })()""")
            report.check(study_ready and wrong_clicked and banner_ok and exit_ok, f"E2E #study/{tthcm_code}: lam sai -> banner lam lai -> thoat lam lai")

            # Test 6: Theory View (#theory/<tthcm_code>)
            cdp.eval_js(f"QuizApp.App.navigate('theory', {json.dumps(tthcm_code)})")
            theory_ok = cdp.wait_for("document.querySelectorAll('#view-theory .theory-chapter-item').length === 6", timeout=10)
            theory_info = cdp.eval_js("""(() => {
                const first = document.querySelector('#view-theory .theory-chapter-item');
                if (first) first.click();
                const hasHeading = Boolean(document.querySelector('#view-theory .theory-chapter-heading'));
                const hasExerciseBtn = Array.from(document.querySelectorAll('#view-theory button')).some(b => b.textContent.includes('Làm bài tập'));
                return { chapters: document.querySelectorAll('#view-theory .theory-chapter-item').length, hasHeading, hasExerciseBtn };
            })()""")
            report.check(
                theory_ok and theory_info["hasHeading"] and theory_info["hasExerciseBtn"],
                f"E2E #theory/{tthcm_code}: 6 chuong, noi dung ly thuyet & nut bai tap",
                str(theory_info),
            )

            # Test 7: Admin View (#admin) -> rename code IT101->IT102 & 5s undo delete question
            session_obj = {
                "username": admin_cfg.get("username", "admin"),
                "configUpdatedAt": admin_cfg.get("updatedAt"),
                "expiresAt": int((time.time() + 3600) * 1000),
                "localToken": None,
            }
            cdp.eval_js(f"sessionStorage.setItem('quiz_app_admin_session_v1', {json.dumps(json.dumps(session_obj))}); QuizApp.App.navigate('admin');")
            admin_ready = cdp.wait_for("document.querySelectorAll('#view-admin .admin-row-card').length >= 3", timeout=10)

            # Click Sửa on IT101
            clicked_edit = cdp.eval_js("""(() => {
                const rows = Array.from(document.querySelectorAll('#view-admin .admin-row-card'));
                const row = rows.find(r => r.textContent.includes('IT101'));
                if (!row) return false;
                const btn = Array.from(row.querySelectorAll('button')).find(b => b.textContent.trim() === 'Sửa');
                if (btn) { btn.click(); return true; }
                return false;
            })()""")
            code_editable = cdp.wait_for("(() => { const inp = document.querySelector('#view-admin input[placeholder*=\"PLDC\"]'); return inp && !inp.disabled; })()", timeout=6)
            if code_editable:
                cdp.eval_js("""(() => {
                    const inp = document.querySelector('#view-admin input[placeholder*=\"PLDC\"]');
                    inp.value = 'IT102';
                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                    document.querySelector('#view-admin form').requestSubmit();
                })()""")
            renamed_ok = cdp.wait_for("Array.from(document.querySelectorAll('#view-admin .admin-row-card .badge-code')).some(b => b.textContent.trim() === 'IT102')", timeout=8)
            report.check(admin_ready and clicked_edit and code_editable and renamed_ok, "E2E Admin: sua va doi ma mon IT101 -> IT102")

            # Switch to Questions tab -> scroll down -> immediate delete -> floating Undo 5s banner in viewport -> restore
            cdp.eval_js("""(() => {
                const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm'));
                if (tab) tab.click();
            })()""")
            q_ready = cdp.wait_for("document.querySelectorAll('#view-admin .admin-row-card').length >= 1", timeout=8)
            before_count = cdp.eval_js("""(() => {
                const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm'));
                const m = tab ? tab.textContent.match(/\\((\\d+)\\)/) : null;
                return m ? Number(m[1]) : 0;
            })()""")
            cdp.eval_js("""(() => {
                window.scrollTo(0, 1200);
                const rows = Array.from(document.querySelectorAll('#view-admin .admin-row-card'));
                const targetRow = rows[Math.min(5, rows.length - 1)];
                const delBtn = Array.from(targetRow.querySelectorAll('button')).find(b => b.textContent.trim() === 'Xóa');
                if (delBtn) delBtn.click();
            })()""")
            undo_banner_ok = cdp.wait_for("Boolean(document.querySelector('#admin-undo-floating-host .admin-undo-banner'))", timeout=5)
            banner_in_viewport = cdp.eval_js("""(() => {
                const b = document.querySelector('#admin-undo-floating-host .admin-undo-banner');
                if (!b) return false;
                const r = b.getBoundingClientRect();
                return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 100;
            })()""")
            after_del_count = cdp.eval_js("""(() => {
                const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm'));
                const m = tab ? tab.textContent.match(/\\((\\d+)\\)/) : null;
                return m ? Number(m[1]) : -1;
            })()""")
            if undo_banner_ok:
                cdp.eval_js("""(() => {
                    const b = Array.from(document.querySelectorAll('#admin-undo-floating-host .admin-undo-banner button')).find(x => x.textContent.includes('Hoàn tác'));
                    if (b) b.click();
                })()""")
            restored_ok = cdp.wait_for(f"(() => {{ const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm')); const m = tab ? tab.textContent.match(/\\((\\d+)\\)/) : null; return m && Number(m[1]) === {before_count}; }})()", timeout=6)
            report.check(
                q_ready and before_count > 0 and undo_banner_ok and bool(banner_in_viewport) and after_del_count == before_count - 1 and restored_ok,
                "E2E Admin: cuon trang -> xoa -> Undo 5s noi trong man hinh -> khoi phuc",
                f"{before_count} -> {after_del_count} -> {before_count}, inViewport={banner_in_viewport}",
            )

            # Delete again WITHOUT undoing -> reload page -> verify deletion persists!
            cdp.eval_js("""(() => {
                const firstRow = document.querySelector('#view-admin .admin-row-card');
                const delBtn = Array.from(firstRow.querySelectorAll('button')).find(b => b.textContent.trim() === 'Xóa');
                if (delBtn) delBtn.click();
            })()""")
            del_again_ok = cdp.wait_for(f"(() => {{ const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm')); const m = tab ? tab.textContent.match(/\\((\\d+)\\)/) : null; return m && Number(m[1]) === {before_count - 1}; }})()", timeout=6)
            cdp.call("Page.reload", {"ignoreCache": True})
            reloaded_admin = cdp.wait_for("document.querySelectorAll('#view-admin .tab-btn').length >= 3", timeout=10)
            cdp.eval_js("""(() => {
                const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm'));
                if (tab) tab.click();
            })()""")
            reloaded_q_ok = cdp.wait_for(f"(() => {{ const tab = Array.from(document.querySelectorAll('#view-admin .tab-btn')).find(b => b.textContent.includes('Câu hỏi trắc nghiệm')); const m = tab ? tab.textContent.match(/\\((\\d+)\\)/) : null; return m && Number(m[1]) === {before_count - 1}; }})()", timeout=8)
            has_del_key = cdp.eval_js(f"""(() => {{
                const raw = localStorage.getItem('quiz_app_admin_overrides_v1');
                if (!raw) return false;
                const parsed = JSON.parse(raw);
                const bank = parsed && parsed.banks && parsed.banks[{json.dumps(tthcm_code)}];
                return Boolean(bank && Array.isArray(bank.deletedQuestionKeys) && bank.deletedQuestionKeys.length >= 1);
            }})()""")
            cdp.eval_js("localStorage.removeItem('quiz_app_admin_overrides_v1'); QuizApp.DataLoader.invalidateCache();")
            report.check(
                del_again_ok and reloaded_admin and reloaded_q_ok and bool(has_del_key),
                "E2E Admin: xoa cau hoi -> F5 tai lai trang -> giu nguyen & luu deletedQuestionKeys",
                f"expected={before_count - 1}, hasDelKey={has_del_key}",
            )

            # Test 8: Theme toggle
            t0 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            cdp.eval_js("document.getElementById('btn-theme-toggle').click()")
            t1 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            cdp.eval_js("document.getElementById('btn-theme-toggle').click()")
            t2 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            report.check(t0 != t1 and t0 == t2, "E2E Giao dien: chuyen doi Sang / Toi", f"{t0} -> {t1} -> {t2}")

            # Browser console / exception / HTTP audit
            js_exc, con_err, http_err = collect_browser_issues(cdp, allow_api_status_404=True)
            report.check(len(js_exc) == 0, "Khong co loi JS ngoai le", "0 loi", str(js_exc[:3]))
            report.check(len(con_err) == 0, "Khong co console.error", "0 loi", str(con_err[:3]))
            report.check(len(http_err) == 0, "Khong co loi HTTP >= 400 bat thuong", "0 loi", str(http_err[:3]))

        finally:
            if cdp:
                cdp.close()
            if proc:
                proc.terminate()
                try:
                    proc.wait(timeout=4)
                except Exception:
                    proc.kill()
            server.shutdown()
            server.server_close()


def run_remote_url_check(report: CheckReport, target_url: str) -> None:
    safe_print(f"\n=== KIEM TRA TRANG LIVE: {target_url} ===")
    browser_path = find_browser()
    if not browser_path:
        report.fail("Tim trinh duyet Edge/Chrome", "Khong tim thay msedge.exe/chrome.exe")
        return

    base = target_url.rstrip("/")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        proc: Optional[subprocess.Popen[bytes]] = None
        cdp: Optional[CDPClient] = None
        try:
            proc, cdp = launch_browser_cdp(browser_path, td)
            cdp.call("Page.navigate", {"url": f"{base}/#home"})
            home_ok = cdp.wait_for("document.querySelectorAll('#view-home .subject-card').length >= 1", timeout=15)
            clicked = cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-home .subject-card'));
                const card = cards.find(c => c.textContent.includes('Tư tưởng Hồ Chí Minh'));
                if (!card) return false;
                const btn = Array.from(card.querySelectorAll('button')).find(b => b.textContent.trim() === 'Ôn thi');
                if (btn) { btn.click(); return true; }
                return false;
            })()""")
            ok = home_ok and clicked and cdp.wait_for("document.querySelectorAll('#view-exam .exam-set-card').length === 2", timeout=15)
            info = cdp.eval_js("""(async () => {
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const titles = cards.map(c => (c.querySelector('.exam-set-title') || {}).textContent || '');
                const pdfs = Array.from(document.querySelectorAll('#view-exam .exam-set-card a[href]')).map(a => a.href);
                const statuses = [];
                for (const h of pdfs) {
                    const r = await fetch(h, { method: 'HEAD' });
                    statuses.push({ href: h, status: r.status });
                }
                const headerText = (document.getElementById('view-exam') || {}).textContent || '';
                const m = headerText.match(/Ngân hàng hiện có\\s+(\\d+)\\s+câu hỏi/);
                return { count: cards.length, titles, questionCount: m ? Number(m[1]) : -1, statuses };
            })()""")
            report.check(ok and info["count"] == 2, "Live site hien du 2 de HK232 & HK241", str(info))
            js_exc, con_err, http_err = collect_browser_issues(cdp, allow_api_status_404=True)
            report.check(len(js_exc) == 0, "Live site khong co loi JS", "0 loi", str(js_exc[:3]))
            report.check(len(con_err) == 0, "Live site khong co console.error", "0 loi", str(con_err[:3]))
            report.check(len(http_err) == 0, "Live site khong co HTTP >= 400", "0 loi", str(http_err[:3]))
        finally:
            if cdp:
                cdp.close()
            if proc:
                proc.terminate()
                try:
                    proc.wait(timeout=4)
                except Exception:
                    proc.kill()


def main() -> int:
    parser = argparse.ArgumentParser(description="Automated verification tool for QuizApp.")
    parser.add_argument("--skip-browser", action="store_true", help="Run static/data checks only.")
    parser.add_argument("--url", default="", help="Check a live deployed URL instead of local static server.")
    args = parser.parse_args()

    report = CheckReport()
    if args.url:
        run_remote_url_check(report, args.url)
    else:
        meta = run_static_checks(report)
        if not args.skip_browser:
            run_local_e2e(report, meta)

    safe_print("\n===========================================")
    safe_print(f"TONG KET: {report.passed} PASS | {report.failed} FAIL")
    safe_print("===========================================")
    if report.failed > 0:
        for err in report.errors:
            safe_print(f" - {err}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
