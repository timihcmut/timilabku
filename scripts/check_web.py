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
import io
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
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import pymupdf
except ImportError:
    pymupdf = None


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
        meta["subject_count"] = len(subjects)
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
            meta["tthcm_mock_count"] = int(subj.get("mockQuestionCount") or 40)
            meta["tthcm_mock_minutes"] = int(subj.get("mockDurationMinutes") or 30)
            mats = bank.get("studyMaterials", [])
            valid_topics = {m.get("topic") for m in mats if isinstance(m, dict) and m.get("topic")}
            report.check(len(mats) == 6, f"{code} co du 6 chuong ly thuyet", f"{len(mats)} chuong")

            esets = bank.get("examSets", [])
            meta["tthcm_exam_set_count"] = len(esets)
            es_map = {e.get("id"): e for e in esets if isinstance(e, dict)}
            report.check(
                {"TTHCM-HK232", "TTHCM-HK241"}.issubset(set(es_map.keys())),
                f"{code} co du 2 examSets (HK232 & HK241)",
                f"ids={sorted(es_map.keys())[:4]}... (total={len(esets)})",
            )
            de_sets = [e for e in esets if isinstance(e, dict) and str(e.get("id", "")).startswith(f"{code}-DE-")]
            seen_de_qids = set()
            de_valid = len(de_sets) == 10 and all(len(e.get("questions", [])) == 40 for e in de_sets)
            if de_valid:
                for e in de_sets:
                    for q in e.get("questions", []):
                        qid = q.get("id")
                        if qid in seen_de_qids:
                            de_valid = False
                        seen_de_qids.add(qid)
            report.check(
                de_valid and len(seen_de_qids) == 400,
                f"{code} co du 10 de luyen co dinh 40 cau khong trung",
                f"{len(de_sets)} de, {len(seen_de_qids)} cau doc nhat",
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
        elif rel_file.replace("\\", "/").endswith("data/lsd.json"):
            meta["lsd_code"] = code
            meta["lsd_count"] = len(qs)
            esets = bank.get("examSets", [])
            meta["lsd_exam_set_count"] = len(esets)
            de_sets = [e for e in esets if isinstance(e, dict) and str(e.get("id", "")).startswith(f"{code}-DE-")]
            seen_de_qids = set()
            de_valid = len(de_sets) == 10 and all(len(e.get("questions", [])) == 40 for e in de_sets)
            if de_valid:
                for e in de_sets:
                    for q in e.get("questions", []):
                        qid = q.get("id")
                        if qid in seen_de_qids:
                            de_valid = False
                        seen_de_qids.add(qid)
            report.check(
                de_valid and len(seen_de_qids) == 400,
                f"{code} co du 10 de luyen co dinh 40 cau khong trung",
                f"{len(de_sets)} de, {len(seen_de_qids)} cau doc nhat",
            )
            mats = bank.get("studyMaterials", [])
            report.check(len(mats) == 3, f"{code} co du 3 chuong ly thuyet", f"{len(mats)} chuong")
            total_fc = sum(len(m.get("flashcards", [])) for m in mats if isinstance(m, dict) and isinstance(m.get("flashcards"), list))
            report.check(total_fc >= 18, f"{code} co flashcard curated cho tung chuong", f"{total_fc} the")
            seen_refs = set()
            for m in mats:
                for rf in (m.get("referenceFiles") or []):
                    rp = str(rf.get("path", "")).strip()
                    if rp and rp not in seen_refs:
                        seen_refs.add(rp)
                        decoded = urllib.parse.unquote(rp.lstrip("./"))
                        pdf_path = (ROOT_DIR / decoded).resolve()
                        report.check(
                            pdf_path.exists(),
                            f"Tai lieu tham khao cua {code} ton tai",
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

    # 1.6 HUONG_DAN_THEM_BOT_MON_HOC.txt at root (UTF-8 BOM + CRLF)
    guide_path = ROOT_DIR / "HUONG_DAN_THEM_BOT_MON_HOC.txt"
    if report.check(guide_path.exists(), "Ton tai HUONG_DAN_THEM_BOT_MON_HOC.txt o thu muc goc"):
        raw_guide = guide_path.read_bytes()
        has_bom = raw_guide.startswith(b"\xef\xbb\xbf")
        has_crlf = b"\r\n" in raw_guide
        bare_lf = b"\n" in raw_guide.replace(b"\r\n", b"")
        guide_txt = guide_path.read_text(encoding="utf-8-sig")
        has_sections = all(
            kw in guide_txt
            for kw in ("TTHCM/", "sources_config.json", "cap_nhat_bo_de.bat", "mo_web_admin.bat", "kiem_tra_web.bat")
        )
        report.check(
            has_bom and has_crlf and not bare_lf and has_sections and len(guide_txt) > 500,
            "HUONG_DAN_THEM_BOT_MON_HOC.txt chuan UTF-8 BOM + CRLF cho Windows Notepad",
            f"{len(raw_guide)} bytes",
            f"bom={has_bom}, crlf={has_crlf}, bare_lf={bare_lf}, has_sections={has_sections}",
        )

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

def start_admin_test_server() -> Tuple[http.server.ThreadingHTTPServer, str]:
    if str(SCRIPTS_DIR) not in sys.path:
        sys.path.insert(0, str(SCRIPTS_DIR))
    import admin_server  # noqa: E402

    handler = functools.partial(admin_server.AdminRequestHandler, directory=str(ROOT_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, f"http://127.0.0.1:{port}"


def build_sample_docx_bytes(paragraphs: List[str]) -> bytes:
    body_xml = "".join(
        f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>"
        for p in paragraphs
    )
    doc_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body_xml}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>')
        zf.writestr("word/document.xml", doc_xml.encode("utf-8"))
    return buf.getvalue()


def build_sample_pdf_bytes(lines: List[str]) -> Optional[bytes]:
    if pymupdf is None:
        return None
    doc = pymupdf.open()
    page = doc.new_page()
    y = 60
    for ln in lines:
        page.insert_text((50, y), ln, fontsize=11)
        y += 20
    data = doc.tobytes()
    doc.close()
    return data


def http_json_request(url: str, payload: Optional[Dict[str, Any]] = None) -> Tuple[int, Dict[str, Any]]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if payload is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            return err.code, json.loads(raw)
        except Exception:
            return err.code, {"ok": False, "error": raw}


def run_lecture_upload_server_checks(report: CheckReport, admin_base_url: str, tthcm_code: str) -> None:
    st_code, st_json = http_json_request(f"{admin_base_url}/api/admin/status")
    report.check(
        st_code == 200 and bool(st_json.get("ok")) and bool(st_json.get("flashcardUpload")),
        "Server API GET /api/admin/status ho tro flashcardUpload",
        str(st_json),
    )

    txt_content = (
        "Chuong 1: Khai niem va phuong phap nghien cuu.\n"
        "Tu tuong Ho Chi Minh la he thong quan diem toan dien va sau sac ve nhung van de co ban cua cach mang Viet Nam.\n"
        "Ket qua cua su van dung va phat trien sang tao chu nghia Mac - Lenin vao dieu kien cu the cua nuoc ta.\n"
        "Nguyen tac phuong phap luan: thong nhat tinh dang va tinh khoa hoc, thong nhat ly luan va thuc tien.\n"
    ).encode("utf-8")
    code_txt, res_txt = http_json_request(
        f"{admin_base_url}/api/flashcards/generate",
        {
            "filename": "bai_giang_test.txt",
            "fileBase64": base64.b64encode(txt_content).decode("ascii"),
            "subjectCode": tthcm_code,
            "subjectName": "Tư tưởng Hồ Chí Minh",
            "deckTitle": "Bài giảng TXT Test",
            "aiConfig": {"provider": "basic"},
        },
    )
    cards_txt = (res_txt.get("deck") or {}).get("cards") or []
    report.check(
        code_txt == 200 and res_txt.get("ok") is True and res_txt.get("generatorMode") == "basic" and len(cards_txt) >= 2,
        "Server API /api/flashcards/generate (.txt basic)",
        f"mode={res_txt.get('generatorMode')}, cards={len(cards_txt)}",
        f"http={code_txt}, res={res_txt}",
    )

    docx_bytes = build_sample_docx_bytes([
        "Chuong 2: Co so hinh thanh tu tuong Ho Chi Minh",
        "Co so thuc tien: Xa hoi Viet Nam cuoi the ky XIX dau the ky XX khung hoang ve duong loi cuu nuoc.",
        "Co so ly luan: Gia tri truyen thong dan toc Viet Nam la tinh than yeu nuoc, doan ket va nhan nghia.",
        "Tinh hoa van hoa phuong Dong va phuong Tay ket hop voi chu nghia Mac - Lenin la nguon goc ly luan quyet dinh.",
    ])
    code_docx, res_docx = http_json_request(
        f"{admin_base_url}/api/flashcards/generate",
        {
            "filename": "bai_giang_test.docx",
            "fileBase64": base64.b64encode(docx_bytes).decode("ascii"),
            "subjectCode": tthcm_code,
            "deckTitle": "Bài giảng DOCX Test",
            "aiConfig": {"provider": "basic"},
        },
    )
    cards_docx = (res_docx.get("deck") or {}).get("cards") or []
    report.check(
        code_docx == 200 and res_docx.get("ok") is True and len(cards_docx) >= 2,
        "Server API /api/flashcards/generate (.docx basic)",
        f"cards={len(cards_docx)}",
        f"http={code_docx}, res={res_docx}",
    )

    pdf_bytes = build_sample_pdf_bytes([
        "Chuong 3: Doc lap dan toc va chu nghia xa hoi",
        "Doc lap dan toc la quyen thieng lieng bat kha xam pham cua tat ca cac dan toc tren the gioi.",
        "Cach mang giai phong dan toc muon thang loi phai di theo con duong cach mang vo san.",
        "Thoi ky qua do len chu nghia xa hoi o Viet Nam la tu mot nuoc nong nghiep lac hau tien thang len CNXH.",
    ])
    if pdf_bytes is not None:
        code_pdf, res_pdf = http_json_request(
            f"{admin_base_url}/api/flashcards/generate",
            {
                "filename": "bai_giang_test.pdf",
                "fileBase64": base64.b64encode(pdf_bytes).decode("ascii"),
                "subjectCode": tthcm_code,
                "deckTitle": "Bài giảng PDF Test",
                "aiConfig": {"provider": "basic"},
            },
        )
        cards_pdf = (res_pdf.get("deck") or {}).get("cards") or []
        report.check(
            code_pdf == 200 and res_pdf.get("ok") is True and len(cards_pdf) >= 2,
            "Server API /api/flashcards/generate (.pdf basic)",
            f"cards={len(cards_pdf)}",
            f"http={code_pdf}, res={res_pdf}",
        )

    code_short, res_short = http_json_request(
        f"{admin_base_url}/api/flashcards/generate",
        {
            "filename": "ngan.txt",
            "fileBase64": base64.b64encode(b"Qua ngan").decode("ascii"),
            "aiConfig": {"provider": "basic"},
        },
    )
    report.check(
        code_short == 400 and res_short.get("ok") is False,
        "Server API /api/flashcards/generate tu choi file qua ngan (<40 ky tu)",
        f"http={code_short}",
        f"http={code_short}, res={res_short}",
    )

    secret_key = "AIzaTEST_SECRET_MUST_NOT_LEAK_987"
    code_redact, res_redact = http_json_request(
        f"{admin_base_url}/api/flashcards/generate",
        {
            "filename": "bai_giang_gemini_fallback.txt",
            "fileBase64": base64.b64encode(txt_content).decode("ascii"),
            "subjectCode": tthcm_code,
            "deckTitle": "Bài giảng Redaction Test",
            "aiConfig": {
                "provider": "gemini",
                "apiKey": secret_key,
                "baseUrl": "http://127.0.0.1:1",
            },
        },
    )
    serialized_redact = json.dumps(res_redact, ensure_ascii=False)
    warning_redact = str(res_redact.get("warning", ""))
    no_leak = (secret_key not in serialized_redact) and ("?key=" not in serialized_redact) and (secret_key not in warning_redact) and ("?key=" not in warning_redact)
    report.check(
        code_redact == 200
        and res_redact.get("ok") is True
        and res_redact.get("generatorMode") == "basic-fallback"
        and no_leak,
        "Server API /api/flashcards/generate an Gemini API key khi fallback",
        f"http={code_redact}, mode={res_redact.get('generatorMode')}, noLeak={no_leak}",
        f"http={code_redact}, res={serialized_redact}",
    )


def run_local_e2e(report: CheckReport, meta: Dict[str, Any]) -> None:
    safe_print("\n=== 2. KIEM THU TUONG TAC TRINH DUYET (HEADLESS EDGE/CHROME) ===")
    admin_cfg = meta.get("admin_cfg", {})
    tthcm_code = meta.get("tthcm_code", "SP1037")
    tthcm_count = int(meta.get("tthcm_count", 583))
    tthcm_set_count = int(meta.get("tthcm_exam_set_count", 12))
    tthcm_mock_count = int(meta.get("tthcm_mock_count", 40))
    tthcm_mock_minutes = int(meta.get("tthcm_mock_minutes", 30))
    lsd_code = meta.get("lsd_code", "SP1039")
    lsd_count = int(meta.get("lsd_count", 400))
    lsd_set_count = int(meta.get("lsd_exam_set_count", 10))
    expected_subj_count = int(meta.get("subject_count", 2))
    browser_path = find_browser()
    if not browser_path:
        report.fail("Tim trinh duyet Edge/Chrome", "Khong tim thay msedge.exe/chrome.exe")
        return

    server, base_url = start_static_server()
    admin_srv, admin_base_url = start_admin_test_server()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        proc: Optional[subprocess.Popen[bytes]] = None
        cdp: Optional[CDPClient] = None
        try:
            proc, cdp = launch_browser_cdp(browser_path, td)
            safe_print(f"  Su dung trinh duyet: {os.path.basename(browser_path)} | Server: {base_url} | AdminServer: {admin_base_url}")

            # Test 1: #home (zero inline action buttons on .subject-card) -> click card -> #subject/<tthcm_code> (4 modes)
            cdp.call("Page.navigate", {"url": f"{base_url}/#home"})
            home_ok = cdp.wait_for(f"document.querySelectorAll('#view-home .subject-card.is-clickable').length === {expected_subj_count}", timeout=10)
            home_info = cdp.eval_js(f"""(() => {{
                const cards = Array.from(document.querySelectorAll('#view-home .subject-card'));
                const inlineBtns = document.querySelectorAll('#view-home .subject-card button').length;
                const actionDivs = document.querySelectorAll('#view-home .subject-card-actions').length;
                const txt = (document.getElementById('view-home') || {{}}).textContent || '';
                return {{
                    cards: cards.length,
                    inlineBtns,
                    actionDivs,
                    hasHero: Boolean(document.querySelector('#view-home .home-hero')),
                    progressBars: document.querySelectorAll('#view-home .progress-track').length,
                    hasCode: txt.includes({json.dumps(tthcm_code)}),
                    hasCount: txt.includes('{tthcm_count}'),
                    hasLsdCode: txt.includes({json.dumps(lsd_code)}),
                    hasLsdCount: txt.includes('{lsd_count}'),
                    hasRemovedOld: txt.includes('MLN111') || txt.includes('IT101')
                }};
            }})()""")
            report.check(
                home_ok
                and home_info["cards"] == expected_subj_count
                and home_info["inlineBtns"] == 0
                and home_info["actionDivs"] == 0
                and home_info["hasHero"]
                and home_info["progressBars"] >= expected_subj_count
                and home_info["hasCode"]
                and home_info["hasCount"]
                and home_info["hasLsdCode"]
                and home_info["hasLsdCount"]
                and not home_info["hasRemovedOld"],
                f"E2E #home: {expected_subj_count} the mon clickable (0 nut inline), {tthcm_code}/{lsd_code}, da xoa MLN111 & IT101",
                str(home_info),
            )

            # Test 1B: Verify SP1039 (#subject & #theory with 3 chapters, curated flashcards & PDF links HTTP 200)
            cdp.eval_js(f"""(() => {{
                const cards = Array.from(document.querySelectorAll('#view-home .subject-card'));
                const target = cards.find(c => c.textContent.includes({json.dumps(lsd_code)}));
                if (target) target.click();
            }})()""")
            lsd_hub_ok = cdp.wait_for("document.querySelectorAll('#view-subject .mode-card').length === 4", timeout=10)
            cdp.eval_js(f"QuizApp.App.navigate('theory', {json.dumps(lsd_code)})")
            lsd_theory_ok = cdp.wait_for("document.querySelectorAll('#view-theory .theory-accordion-card').length === 3", timeout=10)
            cdp.eval_js("""(() => {
                const hb = document.querySelector('#view-theory .theory-handbook-link');
                if (hb) hb.click();
            })()""")
            cdp.wait_for("document.querySelectorAll('a[href*=\"/LSD/\"]').length >= 2", timeout=5)
            lsd_info = cdp.eval_js("""(async () => {
                const links = Array.from(document.querySelectorAll('a[href*="/LSD/"]')).map(a => a.href);
                const uniqueLinks = Array.from(new Set(links));
                const statuses = [];
                for (const href of uniqueLinks) {
                    const r = await fetch(href, { method: 'HEAD' });
                    statuses.push(r.status);
                }
                const closeBtn = document.querySelector('.theory-modal-close, .modal-backdrop:not(.hidden) button[aria-label*="Đóng"]');
                if (closeBtn) closeBtn.click();
                return {
                    chapters: document.querySelectorAll('#view-theory .theory-accordion-card').length,
                    pdfStatuses: statuses,
                    hasFlashcardText: document.getElementById('view-theory').textContent.includes('mở đường')
                };
            })()""")
            report.check(
                lsd_hub_ok and lsd_theory_ok and lsd_info["chapters"] == 3 and len(lsd_info["pdfStatuses"]) >= 2 and all(s == 200 for s in lsd_info["pdfStatuses"]) and lsd_info["hasFlashcardText"],
                f"E2E {lsd_code} (Lich su Dang): 4 che do, 3 chuong ly thuyet, flashcard curated & PDF HTTP 200",
                str(lsd_info),
            )
            # Verify SP1039 Luyen de has 10 fixed 40-question sets and opening Set 01 renders 40 questions
            cdp.eval_js(f"QuizApp.App.navigate('exam', {json.dumps(lsd_code)}, {{ mode: 'sets' }})")
            lsd_sets_ok = cdp.wait_for(f"document.querySelectorAll('#view-exam .exam-set-card').length === {lsd_set_count}", timeout=10)
            lsd_sets_inputs = cdp.eval_js("document.querySelectorAll('#view-exam input, #view-exam select, #view-exam .preset-btn').length")
            cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const de1 = cards.find(c => c.textContent.includes('Đề luyện cố định số 01'));
                if (de1) de1.querySelector('button').click();
            })()""")
            lsd_de1_ok = cdp.wait_for("new Set(Array.from(document.querySelectorAll('#view-exam .nav-q-btn')).map(b => b.textContent.trim())).size === 40", timeout=10)
            cdp.eval_js(f"QuizApp.Storage.clearActiveExamSession({json.dumps(lsd_code)})")
            report.check(
                lsd_sets_ok and lsd_sets_inputs == 0 and lsd_de1_ok,
                f"E2E {lsd_code} Luyen de: {lsd_set_count} bo de co dinh (0 tuy chinh), mo De 01 du 40 cau",
                f"setsOk={lsd_sets_ok}, inputs={lsd_sets_inputs}, de1Ok={lsd_de1_ok}",
            )
            cdp.eval_js("QuizApp.App.navigate('home')")
            cdp.wait_for(f"document.querySelectorAll('#view-home .subject-card.is-clickable').length === {expected_subj_count}", timeout=10)

            # Click SP1037 card -> navigate to #subject/<tthcm_code> with 4 modes
            cdp.eval_js(f"""(() => {{
                const cards = Array.from(document.querySelectorAll('#view-home .subject-card'));
                const target = cards.find(c => c.textContent.includes({json.dumps(tthcm_code)}));
                if (target) target.click();
            }})()""")
            hub_ok = cdp.wait_for("document.querySelectorAll('#view-subject .mode-card').length === 4", timeout=10)
            hub_info = cdp.eval_js("""(() => {
                const titles = Array.from(document.querySelectorAll('#view-subject .mode-card-title')).map(el => el.textContent.trim());
                return { hash: window.location.hash, titles };
            })()""")
            expected_modes = ["Học lý thuyết (theo chương)", "Luyện theo chương", "Luyện đề", "Thi thử"]
            report.check(
                hub_ok
                and hub_info["hash"] == f"#subject/{tthcm_code}"
                and all(m in hub_info["titles"] for m in expected_modes),
                f"E2E #subject/{tthcm_code}: nhap the mon -> trang mon co du 4 che do",
                str(hub_info),
            )

            # Test 2: Click 'Luyện đề' -> #exam/<tthcm_code>?mode=sets (fixed sets, ZERO customization controls, PDF HTTP 200)
            cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-subject .mode-card'));
                const setsCard = cards.find(c => c.textContent.includes('Luyện đề'));
                if (setsCard) setsCard.click();
            })()""")
            exam_ok = cdp.wait_for(f"document.querySelectorAll('#view-exam .exam-set-card').length === {tthcm_set_count}", timeout=10)
            exam_info = cdp.eval_js(f"""(async () => {{
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const titles = cards.map(c => (c.querySelector('.exam-set-title') || {{}}).textContent || '');
                const pdfLinks = Array.from(document.querySelectorAll('#view-exam .exam-set-card a[href]')).map(a => a.href);
                const pdfStatuses = [];
                for (const href of pdfLinks) {{
                    const r = await fetch(href, {{ method: 'HEAD' }});
                    pdfStatuses.push({{ href, status: r.status }});
                }}
                const customInputs = document.querySelectorAll('#view-exam input, #view-exam select, #view-exam .preset-btn').length;
                return {{
                    hash: window.location.hash,
                    count: cards.length,
                    titles,
                    pdfStatuses,
                    customInputs,
                    bodyHasCount: document.getElementById('view-exam').textContent.includes('{tthcm_count}')
                }};
            }})()""")
            pdfs_ok = len(exam_info.get("pdfStatuses", [])) == 2 and all(p["status"] == 200 for p in exam_info["pdfStatuses"])
            report.check(
                exam_ok
                and exam_info["hash"] == f"#exam/{tthcm_code}?mode=sets"
                and any("HK232" in t for t in exam_info["titles"])
                and any("HK241" in t for t in exam_info["titles"])
                and any("Đề luyện cố định số 01" in t for t in exam_info["titles"])
                and any("Đề luyện cố định số 10" in t for t in exam_info["titles"])
                and exam_info["bodyHasCount"]
                and exam_info["customInputs"] == 0
                and pdfs_ok,
                f"E2E #exam/{tthcm_code}?mode=sets (Luyen de): {tthcm_set_count} bo de (HK232/HK241 + 10 de), 0 tuy chinh & PDF 200",
                f"count={exam_info['count']}, customInputs={exam_info['customInputs']}, pdfs={[p['status'] for p in exam_info['pdfStatuses']]}",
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
            cdp.call("Page.navigate", {"url": f"{base_url}/#exam/{tthcm_code}?mode=sets"})
            merged_ok = cdp.wait_for(f"document.querySelectorAll('#view-exam .exam-set-card').length === {tthcm_set_count}", timeout=10)
            merged_titles = cdp.eval_js("Array.from(document.querySelectorAll('#view-exam .exam-set-card .exam-set-title')).map(el => el.textContent)")
            cdp.eval_js("localStorage.removeItem('quiz_app_admin_overrides_v1'); QuizApp.DataLoader.invalidateCache();")
            report.check(
                bool(stale_ok) and merged_ok and len(merged_titles) == tthcm_set_count,
                f"E2E Hoi quy override thieu examSets: van tu gop du {tthcm_set_count} bo de",
                f"count={len(merged_titles)}",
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
            cdp.wait_for("window.location.hash === '#home' || window.location.hash === '#' || window.location.hash === ''", timeout=8)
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

            # Test 4: HK232 real exam in Luyện đề -> select A on Q1 -> submit -> confirm -> retry wrong -> cancel retry -> history detail
            cdp.eval_js(f"QuizApp.App.navigate('exam', {json.dumps(tthcm_code)}, {{ mode: 'sets' }})")
            cdp.wait_for(f"document.querySelectorAll('#view-exam .exam-set-card').length === {tthcm_set_count}", timeout=10)
            cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-exam .exam-set-card'));
                const hk = cards.find(c => c.textContent.includes('HK232'));
                if (hk) hk.querySelector('button').click();
            })()""")
            started_hk232 = cdp.wait_for("new Set(Array.from(document.querySelectorAll('#view-exam .nav-q-btn')).map(b => b.textContent.trim())).size === 32", timeout=10)
            report.check(started_hk232, "E2E HK232 (Luyen de): vao bai thi du 32 cau")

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

            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Làm lại') && b.textContent.includes('câu'));
                if (btn) btn.click();
            })()""")
            retry_started = cdp.wait_for("document.querySelectorAll('#view-exam .nav-q-btn').length >= 1", timeout=8)
            report.check(retry_started, "E2E HK232: mo phien Lam lai cau sai thanh cong")

            # Exit active retry session cleanly so history setup view is visible
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Thoát / Hủy bài đang làm'));
                if (btn) btn.click();
            })()""")
            if cdp.wait_for("!document.getElementById('confirm-modal').classList.contains('hidden')", timeout=5):
                cdp.eval_js("document.getElementById('confirm-modal-confirm').click()")
            hist_ready = cdp.wait_for("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.trim() === 'Xem chi tiết')", timeout=10)
            if hist_ready:
                cdp.eval_js("""(() => {
                    const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.trim() === 'Xem chi tiết');
                    if (btn) btn.click();
                })()""")
            detail_ok = cdp.wait_for("document.getElementById('view-exam').textContent.includes('Chi tiết lần thi cũ')", timeout=8)
            has_detail_retry = cdp.eval_js("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.includes('Làm lại'))")
            report.check(detail_ok and bool(has_detail_retry), "E2E Lich su thi: Xem chi tiet lan thi cu & nut Lam lai")

            # Test 4B: Thi thử (#exam/<tthcm_code>?mode=mock) fixed 40q/30m + shuffle verification
            cdp.eval_js(f"QuizApp.App.navigate('subject', {json.dumps(tthcm_code)})")
            cdp.wait_for("document.querySelectorAll('#view-subject .mode-card').length === 4", timeout=8)
            cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-subject .mode-card'));
                const mockCard = cards.find(c => c.textContent.includes('Thi thử'));
                if (mockCard) mockCard.click();
            })()""")
            mock_setup_ok = cdp.wait_for("window.location.hash.includes('mode=mock') && Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.trim() === 'Bắt đầu thi thử')", timeout=8)
            mock_setup_info = cdp.eval_js(f"""(() => {{
                const txt = (document.getElementById('view-exam') || {{}}).textContent || '';
                const inputs = document.querySelectorAll('#view-exam input, #view-exam select, #view-exam .preset-btn').length;
                return {{ hasCount: txt.includes('{tthcm_mock_count} câu'), hasMins: txt.includes('{tthcm_mock_minutes} phút'), inputs }};
            }})()""")
            report.check(
                mock_setup_ok and mock_setup_info["hasCount"] and mock_setup_info["hasMins"] and mock_setup_info["inputs"] == 0,
                f"E2E Thi thu (?mode=mock): quy tac co dinh {tthcm_mock_count} cau / {tthcm_mock_minutes} phut, khong co o tuy chinh",
                str(mock_setup_info),
            )

            def start_mock_and_sample_stems() -> List[str]:
                cdp.eval_js("""(() => {
                    const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.trim() === 'Bắt đầu thi thử');
                    if (btn) btn.click();
                })()""")
                cdp.wait_for("new Set(Array.from(document.querySelectorAll('#view-exam .nav-q-btn')).map(b => b.textContent.trim())).size === 40", timeout=10)
                stems: List[str] = []
                for idx in range(5):
                    s = cdp.eval_js("(document.querySelector('#view-exam .question-stem') || {}).textContent || ''")
                    stems.append(str(s).strip())
                    if idx < 4:
                        cdp.eval_js("""(() => {
                            const nextBtn = Array.from(document.querySelectorAll('#view-exam .question-actions button')).find(b => b.textContent.includes('Câu tiếp'));
                            if (nextBtn) nextBtn.click();
                        })()""")
                return stems

            stems_run1 = start_mock_and_sample_stems()
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Thoát / Hủy bài đang làm'));
                if (btn) btn.click();
            })()""")
            if cdp.wait_for("!document.getElementById('confirm-modal').classList.contains('hidden')", timeout=5):
                cdp.eval_js("document.getElementById('confirm-modal-confirm').click()")
            cdp.wait_for("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.trim() === 'Bắt đầu thi thử')", timeout=8)
            stems_run2 = start_mock_and_sample_stems()
            report.check(
                len(stems_run1) == 5 and len(stems_run2) == 5 and stems_run1 != stems_run2,
                "E2E Thi thu: du 40 cau & xao tron thu tu cau hoi giua cac luot",
                f"run1[0]={stems_run1[0][:35]!r}, run2[0]={stems_run2[0][:35]!r}",
            )

            # Reset to Q1 in active mock exam for R3 persistence test
            cdp.eval_js("document.querySelector('#view-exam .exam-sidebar .nav-q-btn').click()")
            cdp.wait_for("(document.querySelector('#view-exam .question-number') || {}).textContent.includes('Câu 1 / 40')", timeout=5)

            # Test 4C: R3 Anti-Reset F5 & Navigation Session Persistence (ExamView + StudyView)
            cdp.eval_js("""(() => {
                const opts = document.querySelectorAll('#view-exam .option-btn');
                if (opts[1]) opts[1].click();
                const markBtn = document.querySelector('#view-exam .mark-review-btn');
                if (markBtn) markBtn.click();
                const nextBtn = Array.from(document.querySelectorAll('#view-exam .question-actions button')).find(b => b.textContent.includes('Câu tiếp'));
                if (nextBtn) nextBtn.click();
            })()""")
            cdp.wait_for("(document.querySelector('#view-exam .question-number') || {}).textContent.includes('Câu 2 / 40')", timeout=5)
            q2_stem_before = cdp.eval_js("(document.querySelector('#view-exam .question-stem') || {}).textContent.trim()")
            time.sleep(1.6)
            timer_before = cdp.eval_js("(document.querySelector('#view-exam .exam-timer') || {}).textContent.trim()")

            cdp.call("Page.reload", {"ignoreCache": True})
            f5_restored = cdp.wait_for("Boolean(document.querySelector('#view-exam .question-stem')) && (document.querySelector('#view-exam .question-number') || {}).textContent.includes('Câu 2 / 40')", timeout=10)
            f5_info = cdp.eval_js("""(() => {
                const qNum = (document.querySelector('#view-exam .question-number') || {}).textContent || '';
                const stem = (document.querySelector('#view-exam .question-stem') || {}).textContent || '';
                const pill = (document.querySelector('#view-exam .exam-progress-pill') || {}).textContent || '';
                const timer = (document.querySelector('#view-exam .exam-timer') || {}).textContent || '';
                const q1Nav = document.querySelector('#view-exam .exam-sidebar .nav-q-btn');
                return {
                    hash: window.location.hash,
                    qNum: qNum.trim(),
                    stem: stem.trim(),
                    pill: pill.trim(),
                    timer: timer.trim(),
                    q1Answered: Boolean(q1Nav && q1Nav.classList.contains('is-answered')),
                    q1Marked: Boolean(q1Nav && q1Nav.classList.contains('is-marked'))
                };
            })()""")
            report.check(
                f5_restored
                and "mode=mock" in f5_info["hash"]
                and f5_info["stem"] == q2_stem_before
                and f5_info["pill"] == "Đã làm 1/40"
                and f5_info["q1Answered"]
                and f5_info["q1Marked"]
                and f5_info["timer"] != "30:00",
                "E2E R3 Thi thu F5 Reload: khoi phuc dung che do, cau 2, dap an Q1, danh dau & dong ho",
                f"timer {timer_before} -> {f5_info['timer']}, pill={f5_info['pill']}",
                str(f5_info),
            )

            # Navigate away to #subject/<tthcm_code> -> click resume banner -> verify still Q2 & answered
            cdp.eval_js(f"QuizApp.App.navigate('subject', {json.dumps(tthcm_code)})")
            resume_banner_ok = cdp.wait_for("Boolean(document.querySelector('#view-subject .subject-resume-banner'))", timeout=8)
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-subject .subject-resume-banner button')).find(b => b.textContent.includes('Tiếp tục'));
                if (btn) btn.click();
            })()""")
            nav_restored = cdp.wait_for("Boolean(document.querySelector('#view-exam .question-stem')) && (document.querySelector('#view-exam .question-number') || {}).textContent.includes('Câu 2 / 40')", timeout=8)
            nav_stem = cdp.eval_js("(document.querySelector('#view-exam .question-stem') || {}).textContent.trim()")
            nav_pill = cdp.eval_js("(document.querySelector('#view-exam .exam-progress-pill') || {}).textContent.trim()")
            report.check(
                resume_banner_ok and nav_restored and nav_stem == q2_stem_before and nav_pill == "Đã làm 1/40",
                "E2E R3 Chuyen muc khac -> quay lai: banner Tiep tuc & khoi phuc nguyen trang thai thi",
                f"pill={nav_pill}",
            )

            # Cleanly cancel active exam session
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-exam button')).find(b => b.textContent.includes('Thoát / Hủy bài đang làm'));
                if (btn) btn.click();
            })()""")
            if cdp.wait_for("!document.getElementById('confirm-modal').classList.contains('hidden')", timeout=5):
                cdp.eval_js("document.getElementById('confirm-modal-confirm').click()")
            cdp.wait_for("Array.from(document.querySelectorAll('#view-exam button')).some(b => b.textContent.trim() === 'Bắt đầu thi thử')", timeout=8)

            # StudyView F5 persistence check
            cdp.eval_js(f"localStorage.removeItem('quiz_app_active_study_v1_' + {json.dumps(tthcm_code)}); QuizApp.App.navigate('study', {json.dumps(tthcm_code)}, {{ mode: 'chapter' }});")
            cdp.wait_for("document.querySelectorAll('#view-study .option-btn').length === 4", timeout=10)
            cdp.eval_js("""(() => {
                const opt = document.querySelector('#view-study .option-btn');
                if (opt) opt.click();
                const nextBtn = Array.from(document.querySelectorAll('#view-study .question-actions button')).find(b => b.textContent.includes('Câu tiếp'));
                if (nextBtn) nextBtn.click();
            })()""")
            cdp.wait_for("(document.querySelector('#view-study .question-number') || {}).textContent.includes('Câu 2 /')", timeout=5)
            study_q2_stem = cdp.eval_js("(document.querySelector('#view-study .question-stem') || {}).textContent.trim()")
            cdp.call("Page.reload", {"ignoreCache": True})
            study_f5_ok = cdp.wait_for("Boolean(document.querySelector('#view-study .question-stem')) && (document.querySelector('#view-study .question-number') || {}).textContent.includes('Câu 2 /')", timeout=10)
            study_f5_info = cdp.eval_js("""(() => {
                const q1Btn = document.querySelector('#view-study .study-nav-strip .nav-q-btn');
                return {
                    hash: window.location.hash,
                    stem: ((document.querySelector('#view-study .question-stem') || {}).textContent || '').trim(),
                    q1Answered: Boolean(q1Btn && (q1Btn.classList.contains('is-correct') || q1Btn.classList.contains('is-wrong')))
                };
            })()""")
            report.check(
                study_f5_ok and "mode=chapter" in study_f5_info["hash"] and study_f5_info["stem"] == study_q2_stem and study_f5_info["q1Answered"],
                "E2E R3 Luyen tap StudyView F5 Reload: giu che do chuong, cau 2 & dap an cau 1",
                str(study_f5_info["hash"]),
            )
            cdp.eval_js(f"localStorage.removeItem('quiz_app_active_study_v1_' + {json.dumps(tthcm_code)});")

            # Test 5: Study View (#study/<tthcm_code>) -> answer wrong -> retry banner -> enter & exit + chapter pill exits retryWrongIds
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

            # Gate 2 regression: StudyView chapter pill exits retryWrongIds mode and switches chapter
            cdp.eval_js(f"localStorage.removeItem('quiz_app_active_study_v1_' + {json.dumps(tthcm_code)}); QuizApp.App.navigate('study', {json.dumps(tthcm_code)}, {{ mode: 'chapter' }});")
            ch_ready = cdp.wait_for("document.querySelectorAll('#view-study .chapter-pill-btn').length >= 2 && document.querySelectorAll('#view-study .option-btn').length === 4", timeout=10)
            ch_wrong = False
            if ch_ready:
                ch_wrong = bool(cdp.eval_js(f"""(() => {{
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
            ch_retry_banner = cdp.wait_for("Array.from(document.querySelectorAll('#view-study .study-session-banner button')).some(b => b.textContent.includes('Làm lại'))", timeout=8)
            if ch_retry_banner:
                cdp.eval_js("""(() => {
                    const b = Array.from(document.querySelectorAll('#view-study .study-session-banner button')).find(x => x.textContent.includes('Làm lại'));
                    if (b) b.click();
                })()""")
            in_retry_mode = cdp.wait_for("Boolean(document.querySelector('#view-study .study-session-banner')) && document.querySelector('#view-study .study-session-banner').textContent.includes('Đang làm lại câu sai')", timeout=8)
            clicked_pill_title = ""
            if in_retry_mode:
                clicked_pill_title = str(cdp.eval_js("""(() => {
                    const pills = Array.from(document.querySelectorAll('#view-study .chapter-pill-btn'));
                    const target = pills.find(p => !p.classList.contains('is-selected')) || pills[1];
                    if (!target) return '';
                    const titleEl = target.querySelector('.chapter-pill-title');
                    const title = titleEl ? titleEl.textContent.trim() : '';
                    target.click();
                    return title;
                })()""") or "")
            switched_ok = cdp.wait_for(f"(!document.querySelector('#view-study .study-session-banner') || !document.querySelector('#view-study .study-session-banner').textContent.includes('Đang làm lại câu sai')) && ((document.querySelector('#view-study .question-topic') || {{}}).textContent || '').trim() === {json.dumps(clicked_pill_title)}", timeout=8) if clicked_pill_title else False
            cdp.eval_js(f"localStorage.removeItem('quiz_app_active_study_v1_' + {json.dumps(tthcm_code)});")
            report.check(
                ch_ready and ch_wrong and in_retry_mode and bool(clicked_pill_title) and switched_ok,
                "E2E Gate 2 hoi quy StudyView: bam .chapter-pill-btn thoat che do Lam lai & chuyen chuong",
                f"target={clicked_pill_title}",
            )

            # Test 6: R4 Theory View (#theory/<tthcm_code>) accordion, handbook modal, flipcard, slide notes
            cdp.eval_js(f"QuizApp.App.navigate('theory', {json.dumps(tthcm_code)})")
            theory_ok = cdp.wait_for("document.querySelectorAll('#view-theory .theory-accordion-card').length === 6", timeout=10)
            theory_struct = cdp.eval_js("""(() => {
                const badges = Array.from(document.querySelectorAll('#view-theory .theory-num-badge')).map(b => b.textContent.trim());
                const practiceBtns = Array.from(document.querySelectorAll('#view-theory .theory-practice-btn')).map(b => b.textContent.trim());
                const hasFocus = Boolean(document.querySelector('#view-theory .theory-focus-list'));
                const hasHandbookLink = Boolean(document.querySelector('#view-theory .theory-handbook-link'));
                const hasSlideToggle = Boolean(document.querySelector('#view-theory .theory-slide-notes-toggle'));
                return { count: badges.length, badges, practiceBtns, hasFocus, hasHandbookLink, hasSlideToggle };
            })()""")
            report.check(
                theory_ok
                and theory_struct["badges"] == ["01", "02", "03", "04", "05", "06"]
                and "Luyện chương 1" in theory_struct["practiceBtns"]
                and theory_struct["hasFocus"]
                and theory_struct["hasHandbookLink"]
                and theory_struct["hasSlideToggle"],
                f"E2E R4 #theory/{tthcm_code}: 6 chuong accordion 01..06, Trong tam, Cam nang, Slide notes & nut Luyen chuong 1",
                str(theory_struct["badges"]),
            )

            # Handbook modal open & close
            cdp.eval_js("document.querySelector('#view-theory .theory-handbook-link').click()")
            hb_open = cdp.wait_for("Boolean(document.getElementById('theory-handbook-title'))", timeout=5)
            if hb_open:
                cdp.eval_js("""(() => {
                    const btn = Array.from(document.querySelectorAll('#view-theory .modal-footer button')).find(b => b.textContent.trim() === 'Đóng');
                    if (btn) btn.click();
                })()""")
            hb_closed = cdp.wait_for("!document.getElementById('theory-handbook-title')", timeout=5)

            # Flashcard flip + Cần ôn lại + Tiếp + Trước + Đã nhớ + Slide notes toggle
            fc_info = cdp.eval_js("""(() => {
                const card = document.querySelector('#view-theory .theory-flashcard-card');
                const wasFlipped = card ? card.classList.contains('is-flipped') : false;
                if (card) card.click();
                const isFlipped = card ? card.classList.contains('is-flipped') : false;
                const revBtn = Array.from(document.querySelectorAll('#view-theory .theory-flashcard-actions button')).find(b => b.textContent.includes('Cần ôn lại'));
                if (revBtn) revBtn.click();
                const filterTextAfterRev = (document.querySelector('#view-theory .theory-review-filter-btn') || {}).textContent || '';
                const navBtns = Array.from(document.querySelectorAll('#view-theory .theory-flashcard-nav button'));
                const nextBtn = navBtns.find(b => b.textContent.trim() === 'Tiếp');
                if (nextBtn) nextBtn.click();
                const counterAfterNext = (document.querySelector('#view-theory .theory-flashcard-nav span') || {}).textContent || '';
                const prevBtn = Array.from(document.querySelectorAll('#view-theory .theory-flashcard-nav button')).find(b => b.textContent.trim() === 'Trước');
                if (prevBtn) prevBtn.click();
                const remBtn = Array.from(document.querySelectorAll('#view-theory .theory-flashcard-actions button')).find(b => b.textContent.includes('Đã nhớ'));
                if (remBtn) remBtn.click();
                const memLabel = (document.querySelector('#view-theory .theory-memory-label') || {}).textContent || '';
                const slideBtn = document.querySelector('#view-theory .theory-slide-notes-toggle');
                if (slideBtn) slideBtn.click();
                const slideOpen = Boolean(document.querySelector('#view-theory .theory-slide-notes-body'));
                return { wasFlipped, isFlipped, filterTextAfterRev, counterAfterNext, memLabel, slideOpen };
            })()""")
            report.check(
                hb_open
                and hb_closed
                and not fc_info["wasFlipped"]
                and fc_info["isFlipped"]
                and "1" in fc_info["filterTextAfterRev"]
                and fc_info["counterAfterNext"].startswith("2 /")
                and fc_info["memLabel"].startswith("1/")
                and fc_info["slideOpen"],
                "E2E R4 #theory: cam nang modal, lat the 3D, Can on lai, Truoc/Tiep, Da nho & Ghi chu slide",
                str(fc_info),
            )

            # Test 6B: Server API & Browser Lecture Upload E2E via admin_server.py
            run_lecture_upload_server_checks(report, admin_base_url, tthcm_code)
            cdp.call("Page.navigate", {"url": f"{admin_base_url}/#theory/{tthcm_code}"})
            srv_ready = cdp.wait_for("document.getElementById('view-theory') && document.getElementById('view-theory').textContent.includes('Máy chủ cục bộ sẵn sàng')", timeout=10)
            cdp.eval_js("""(() => {
                const btn = Array.from(document.querySelectorAll('#view-theory .theory-upload-header button')).find(b => b.textContent.includes('Tải bài giảng lên'));
                if (btn) btn.click();
            })()""")
            upload_form_ok = cdp.wait_for("Boolean(document.getElementById('theory-lecture-file'))", timeout=5)
            if upload_form_ok:
                cdp.eval_js("""(() => {
                    const inp = document.getElementById('theory-lecture-file');
                    const content = [
                        'Chuong 1: Tu tuong Ho Chi Minh la he thong quan diem toan dien va sau sac ve cach mang Viet Nam.',
                        'Chu nghia Mac - Lenin la co so the gioi quan va phuong phap luan cua tu tuong Ho Chi Minh.',
                        'Phuong phap nghien cuu gom thong nhat tinh dang va tinh khoa hoc, thong nhat ly luan va thuc tien.'
                    ].join('\\n');
                    const file = new File([content], 'bai_giang_e2e.txt', { type: 'text/plain' });
                    const dt = new DataTransfer();
                    dt.items.add(file);
                    inp.files = dt.files;
                    inp.dispatchEvent(new Event('change', { bubbles: true }));
                    const form = inp.closest('form');
                    if (form) form.requestSubmit();
                })()""")
            deck_created = cdp.wait_for("document.querySelectorAll('#view-theory .theory-accordion-card').length === 7", timeout=10)
            deck_flip_ok = False
            if deck_created:
                deck_flip_ok = bool(cdp.eval_js("""(() => {
                    const cards = Array.from(document.querySelectorAll('#view-theory .theory-accordion-card'));
                    const bgCard = cards[cards.length - 1];
                    const fc = bgCard ? bgCard.querySelector('.theory-flashcard-card') : null;
                    if (!fc) return false;
                    fc.click();
                    const flipped = fc.classList.contains('is-flipped');
                    const remBtn = Array.from(bgCard.querySelectorAll('.theory-flashcard-actions button')).find(b => b.textContent.includes('Đã nhớ'));
                    if (remBtn) remBtn.click();
                    return flipped;
                })()"""))
            cdp.eval_js(f"localStorage.removeItem('quiz_app_lecture_decks_v1_' + {json.dumps(tthcm_code)});")
            report.check(
                srv_ready and upload_form_ok and deck_created and deck_flip_ok,
                "E2E R4 Upload bai giang qua admin_server.py -> tao bo the BG1, lat the & danh dau Da nho",
                f"srvReady={srv_ready}, deckCreated={deck_created}, deckFlip={deck_flip_ok}",
            )

            # Switch back to static server for remaining tests
            cdp.call("Page.navigate", {"url": f"{base_url}/#home"})
            cdp.wait_for(f"document.querySelectorAll('#view-home .subject-card').length === {expected_subj_count}", timeout=10)

            # Test 7: Admin View (#admin) -> rename code SP1039->SP1039_T & 5s undo delete question
            session_obj = {
                "username": admin_cfg.get("username", "admin"),
                "configUpdatedAt": admin_cfg.get("updatedAt"),
                "expiresAt": int((time.time() + 3600) * 1000),
                "localToken": None,
            }
            cdp.eval_js(f"sessionStorage.setItem('quiz_app_admin_session_v1', {json.dumps(json.dumps(session_obj))}); QuizApp.App.navigate('admin');")
            admin_ready = cdp.wait_for(f"document.querySelectorAll('#view-admin .admin-row-card').length >= {expected_subj_count}", timeout=10)

            clicked_edit = cdp.eval_js(f"""(() => {{
                const rows = Array.from(document.querySelectorAll('#view-admin .admin-row-card'));
                const row = rows.find(r => r.textContent.includes({json.dumps(lsd_code)}));
                if (!row) return false;
                const btn = Array.from(row.querySelectorAll('button')).find(b => b.textContent.trim() === 'Sửa');
                if (btn) {{ btn.click(); return true; }}
                return false;
            }})()""")
            code_editable = cdp.wait_for("(() => { const inp = document.querySelector('#view-admin input[placeholder*=\"PLDC\"]'); return inp && !inp.disabled; })()", timeout=6)
            if code_editable:
                cdp.eval_js(f"""(() => {{
                    const inp = document.querySelector('#view-admin input[placeholder*=\"PLDC\"]');
                    inp.value = {json.dumps(lsd_code + '_T')};
                    inp.dispatchEvent(new Event('input', {{ bubbles: true }}));
                    document.querySelector('#view-admin form').requestSubmit();
                }})()""")
            renamed_ok = cdp.wait_for(f"Array.from(document.querySelectorAll('#view-admin .admin-row-card .badge-code')).some(b => b.textContent.trim() === {json.dumps(lsd_code + '_T')})", timeout=8)
            report.check(admin_ready and clicked_edit and code_editable and renamed_ok, f"E2E Admin: sua va doi ma mon {lsd_code} -> {lsd_code}_T")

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

            # Test 8: Theme toggle + R1 Background Customizer (all 5 groups + F5 reload persistence)
            cdp.call("Page.navigate", {"url": f"{base_url}/#home"})
            cdp.wait_for(f"document.querySelectorAll('#view-home .subject-card').length === {expected_subj_count}", timeout=8)
            t0 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            cdp.eval_js("document.getElementById('btn-theme-toggle').click()")
            t1 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            cdp.eval_js("document.getElementById('btn-theme-toggle').click()")
            t2 = cdp.eval_js("document.documentElement.getAttribute('data-theme')")
            report.check(t0 != t1 and t0 == t2, "E2E Giao dien: chuyen doi Sang / Toi", f"{t0} -> {t1} -> {t2}")

            cdp.eval_js("document.getElementById('btn-bg-customizer').click()")
            bg_modal_ok = cdp.wait_for("!document.getElementById('bg-customizer-modal').classList.contains('hidden') && document.querySelectorAll('#bg-customizer-modal .bg-tab-btn').length === 5", timeout=5)

            # 1) Gradient preset
            bg_grad_ok = bool(cdp.eval_js("""(() => {
                const btn = document.querySelector('#bg-customizer-modal [data-preset-id="indigo"]');
                if (!btn) return false;
                btn.click();
                return document.documentElement.getAttribute('data-custom-bg') === 'true'
                    && document.getElementById('app-bg-layer').getAttribute('data-bg-preset') === 'indigo';
            })()"""))

            # 2) Solid color
            bg_solid_ok = bool(cdp.eval_js("""(() => {
                document.querySelector('#bg-customizer-modal [data-bg-tab="solid"]').click();
                const hexInp = document.querySelector('#bg-customizer-modal .bg-hex-input');
                hexInp.value = '#1e1b4b';
                const applyBtn = Array.from(document.querySelectorAll('#bg-customizer-modal button')).find(b => b.textContent.trim() === 'Áp dụng màu');
                if (!applyBtn) return false;
                applyBtn.click();
                const cfg = JSON.parse(localStorage.getItem('quiz_app_bg_config_v1') || '{}');
                return cfg.mode === 'solid' && cfg.solidColor === '#1e1b4b';
            })()"""))

            # 3) Image URL (1x1 transparent PNG data:image/png)
            tiny_png_data = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
            cdp.eval_js(f"""(() => {{
                document.querySelector('#bg-customizer-modal [data-bg-tab="image"]').click();
                const urlInp = document.querySelector('#bg-customizer-modal input[type="url"]');
                urlInp.value = {json.dumps(tiny_png_data)};
                const applyBtn = Array.from(document.querySelectorAll('#bg-customizer-modal button')).find(b => b.textContent.trim() === 'Áp dụng URL');
                if (applyBtn) applyBtn.click();
            }})()""")
            bg_img_url_ok = cdp.wait_for("Boolean(document.querySelector('#app-bg-layer img.app-bg-media'))", timeout=5)

            # 4) Animated preset (aurora-wave)
            bg_anim_preset_ok = bool(cdp.eval_js("""(() => {
                document.querySelector('#bg-customizer-modal [data-bg-tab="anim-preset"]').click();
                const card = document.querySelector('#bg-customizer-modal [data-anim-id="aurora-wave"]');
                if (!card) return false;
                card.click();
                return Boolean(document.querySelector('#app-bg-layer .bg-anim-aurora-wave'));
            })()"""))

            # 5) Animated upload (valid 1x1 GIF via DataTransfer) -> F5 reload persistence check
            tiny_gif_b64 = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
            cdp.eval_js(f"""(() => {{
                document.querySelector('#bg-customizer-modal [data-bg-tab="anim-upload"]').click();
                const panels = Array.from(document.querySelectorAll('#bg-customizer-modal .bg-panel'));
                const animPanel = panels.find(p => !p.classList.contains('hidden'));
                const inp = animPanel ? animPanel.querySelector('input[type="file"]') : null;
                if (!inp) return false;
                const bin = atob({json.dumps(tiny_gif_b64)});
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const file = new File([bytes], 'bg_anim.gif', {{ type: 'image/gif' }});
                const dt = new DataTransfer();
                dt.items.add(file);
                inp.files = dt.files;
                inp.dispatchEvent(new Event('change', {{ bubbles: true }}));
                return true;
            }})()""")
            bg_anim_upload_ok = cdp.wait_for("Boolean(document.querySelector('#app-bg-layer img.app-bg-media')) && (JSON.parse(localStorage.getItem('quiz_app_bg_config_v1') || '{}').mode === 'anim-upload')", timeout=6)
            cdp.eval_js("QuizApp.BgCustomizer.closeModal()")
            cdp.call("Page.reload", {"ignoreCache": True})
            bg_reload_ok = cdp.wait_for("document.documentElement.getAttribute('data-custom-bg') === 'true' && Boolean(document.querySelector('#app-bg-layer img.app-bg-media'))", timeout=10)
            cdp.eval_js("""(() => {
                document.getElementById('btn-bg-customizer').click();
                const rst = Array.from(document.querySelectorAll('#bg-customizer-modal button')).find(b => b.textContent.trim() === 'Khôi phục mặc định');
                if (rst) rst.click();
                QuizApp.BgCustomizer.closeModal();
            })()""")
            report.check(
                bg_modal_ok and bg_grad_ok and bg_solid_ok and bg_img_url_ok and bg_anim_preset_ok and bg_anim_upload_ok and bg_reload_ok,
                "E2E R1 Tuy chinh hinh nen 5 nhom (gradient, solid, URL, anim preset, anim GIF upload) + ben vung sau F5",
                f"grad={bg_grad_ok}, solid={bg_solid_ok}, url={bg_img_url_ok}, animPreset={bg_anim_preset_ok}, animUp={bg_anim_upload_ok}, f5={bg_reload_ok}",
            )

            # Test 9: Desktop (1440x900) & Mobile (390x844) horizontal overflow check across key views
            overflow_issues: List[str] = []
            for vp_name, w, h, mobile_flag in (("desktop", 1440, 900, False), ("mobile", 390, 844, True)):
                cdp.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": mobile_flag})
                for route_hash, ready_expr in (
                    ("#home", f"document.querySelectorAll('#view-home .subject-card').length === {expected_subj_count}"),
                    (f"#subject/{tthcm_code}", "document.querySelectorAll('#view-subject .mode-card').length === 4"),
                    (f"#theory/{tthcm_code}", "document.querySelectorAll('#view-theory .theory-accordion-card').length === 6"),
                    (f"#exam/{tthcm_code}?mode=sets", f"document.querySelectorAll('#view-exam .exam-set-card').length === {tthcm_set_count}"),
                ):
                    cdp.eval_js(f"window.location.hash = {json.dumps(route_hash)}")
                    cdp.wait_for(ready_expr, timeout=8)
                    dims = cdp.eval_js("({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })")
                    if dims["sw"] > dims["cw"] + 2:
                        overflow_issues.append(f"{vp_name} {route_hash}: scrollWidth={dims['sw']} > clientWidth={dims['cw']}")
            cdp.call("Emulation.clearDeviceMetricsOverride")
            report.check(
                len(overflow_issues) == 0,
                "E2E Bo cuc Desktop (1440x900) & Mobile (390x844): khong tran chieu ngang",
                "8/8 man hinh dat",
                "; ".join(overflow_issues),
            )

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
            admin_srv.shutdown()
            admin_srv.server_close()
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
            clicked_card = cdp.eval_js("""(() => {
                const cards = Array.from(document.querySelectorAll('#view-home .subject-card'));
                const card = cards.find(c => c.textContent.includes('Tư tưởng Hồ Chí Minh') || c.textContent.includes('SP1037'));
                if (!card) return false;
                card.click();
                return true;
            })()""")
            hub_ok = home_ok and bool(clicked_card) and cdp.wait_for("document.querySelectorAll('#view-subject .mode-card').length === 4", timeout=15)
            clicked_sets = False
            if hub_ok:
                clicked_sets = bool(cdp.eval_js("""(() => {
                    const cards = Array.from(document.querySelectorAll('#view-subject .mode-card'));
                    const setsCard = cards.find(c => c.textContent.includes('Luyện đề'));
                    if (!setsCard) return false;
                    setsCard.click();
                    return true;
                })()"""))
            ok = hub_ok and clicked_sets and cdp.wait_for("document.querySelectorAll('#view-exam .exam-set-card').length >= 12", timeout=15)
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
            report.check(ok and info["count"] >= 12, "Live site hien du bo de co dinh & HK232/HK241", str(info))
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
