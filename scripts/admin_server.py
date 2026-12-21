#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Local static + Admin direct-save server for QuizApp.
Binds strictly to 127.0.0.1 and allows authenticated Admin sessions to save
CRUD edits directly into data/*.json on disk.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import hmac
import json
import os
import secrets
import sys
import time
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import flashcard_generator  # noqa: E402

ROOT_DIR = SCRIPT_DIR.parent
DATA_DIR = (ROOT_DIR / "data").resolve()
ADMIN_CONFIG_PATH = DATA_DIR / "admin_config.json"
PROTECTED_DATA_FILES = {"admin_config.json", "ai_explanations_cache.json"}
SESSION_TTL_SECONDS = 2 * 60 * 60
MAX_UPLOAD_DECODED_BYTES = 20 * 1024 * 1024

ACTIVE_SESSIONS: Dict[str, Dict[str, Any]] = {}


def load_admin_config() -> Optional[Dict[str, Any]]:
    if not ADMIN_CONFIG_PATH.exists():
        return None
    try:
        data = json.loads(ADMIN_CONFIG_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def verify_admin_credentials(username: str, password: str) -> Tuple[bool, str]:
    cfg = load_admin_config()
    if not cfg:
        return False, "Chua cau hinh data/admin_config.json."
    expected_user = str(cfg.get("username", "")).strip()
    salt = str(cfg.get("salt", ""))
    iterations = int(cfg.get("iterations", 120000) or 120000)
    expected_hash = str(cfg.get("passwordHash", "")).lower()
    if not expected_user or not salt or not expected_hash:
        return False, "Tep admin_config.json khong hop le."

    if not hmac.compare_digest(username.strip(), expected_user):
        return False, "Tai khoan hoac mat khau khong dung."

    derived = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        iterations,
        dklen=32,
    ).hex()

    if not hmac.compare_digest(derived, expected_hash):
        return False, "Tai khoan hoac mat khau khong dung."

    return True, expected_user


def resolve_safe_data_path(raw_rel_path: str) -> Optional[Path]:
    if not isinstance(raw_rel_path, str):
        return None
    cleaned = raw_rel_path.strip().replace("\\", "/")
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if not cleaned or cleaned.startswith("/") or ".." in cleaned.split("/"):
        return None
    if not cleaned.startswith("data/"):
        return None
    candidate = (ROOT_DIR / cleaned).resolve()
    if candidate.parent != DATA_DIR:
        return None
    if candidate.suffix.lower() != ".json":
        return None
    if candidate.name.lower() in PROTECTED_DATA_FILES:
        return None
    return candidate


def cleanup_expired_sessions() -> None:
    now = time.time()
    expired = [tok for tok, meta in ACTIVE_SESSIONS.items() if meta.get("expiresAt", 0) <= now]
    for tok in expired:
        ACTIVE_SESSIONS.pop(tok, None)


def validate_session_token(token: str) -> bool:
    if not token:
        return False
    cleanup_expired_sessions()
    meta = ACTIVE_SESSIONS.get(token)
    if not meta:
        return False
    if meta.get("expiresAt", 0) <= time.time():
        ACTIVE_SESSIONS.pop(token, None)
        return False
    return True


class AdminRequestHandler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> Optional[Dict[str, Any]]:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if length <= 0 or length > 30 * 1024 * 1024:
            return None
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    def do_GET(self) -> None:
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/admin/status":
            self.send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "mode": "local-write",
                    "flashcardUpload": True,
                    "serverAiConfigured": flashcard_generator.has_server_ai_configured(),
                },
            )
            return
        super().do_GET()

    def do_POST(self) -> None:
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/admin/login":
            self.handle_login()
            return
        if path_only == "/api/admin/logout":
            self.handle_logout()
            return
        if path_only == "/api/admin/save":
            self.handle_save()
            return
        if path_only == "/api/flashcards/generate":
            self.handle_flashcards_generate()
            return
        self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Endpoint khong ton tai."})

    def handle_login(self) -> None:
        body = self.read_json_body()
        if not body:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Du lieu dang nhap khong hop le."})
            return
        username = str(body.get("username", ""))
        password = str(body.get("password", ""))
        ok, info = verify_admin_credentials(username, password)
        if not ok:
            self.send_json(HTTPStatus.UNAUTHORIZED, {"ok": False, "error": info})
            return
        token = secrets.token_hex(32)
        ACTIVE_SESSIONS[token] = {
            "username": info,
            "expiresAt": time.time() + SESSION_TTL_SECONDS,
        }
        self.send_json(HTTPStatus.OK, {"ok": True, "token": token, "username": info})

    def handle_logout(self) -> None:
        token = self.headers.get("X-Admin-Token", "").strip()
        if token:
            ACTIVE_SESSIONS.pop(token, None)
        self.send_json(HTTPStatus.OK, {"ok": True})

    def handle_save(self) -> None:
        token = self.headers.get("X-Admin-Token", "").strip()
        if not validate_session_token(token):
            self.send_json(
                HTTPStatus.UNAUTHORIZED,
                {"ok": False, "error": "Phien dang nhap may chu cuc bo da het han. Vui long dang nhap lai."},
            )
            return

        body = self.read_json_body()
        if not body:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Noi dung luu khong hop le."})
            return

        saved_files: List[str] = []
        subjects_list = body.get("subjects")
        banks_map = body.get("banks")
        deleted_files = body.get("deletedFiles")

        subject_file_by_code: Dict[str, str] = {}
        if isinstance(subjects_list, list):
            for s in subjects_list:
                if isinstance(s, dict) and s.get("code") and s.get("dataFile"):
                    subject_file_by_code[str(s["code"]).strip()] = str(s["dataFile"]).strip()
            subjects_path = resolve_safe_data_path("data/subjects.json")
            if not subjects_path:
                self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Duong dan subjects.json khong hop le."})
                return
            subjects_path.write_text(
                json.dumps({"subjects": subjects_list}, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            saved_files.append("data/subjects.json")

        # Fall back to existing subjects.json if subjects_list was not provided
        if not subject_file_by_code:
            existing_subj_path = DATA_DIR / "subjects.json"
            if existing_subj_path.exists():
                try:
                    existing_idx = json.loads(existing_subj_path.read_text(encoding="utf-8"))
                    for s in existing_idx.get("subjects", []):
                        if isinstance(s, dict) and s.get("code") and s.get("dataFile"):
                            subject_file_by_code[str(s["code"]).strip()] = str(s["dataFile"]).strip()
                except Exception:
                    pass

        if isinstance(banks_map, dict):
            for code, bank_payload in banks_map.items():
                if not isinstance(bank_payload, dict):
                    continue
                rel_file = bank_payload.get("dataFile") or subject_file_by_code.get(str(code).strip())
                if not rel_file:
                    self.send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"Khong xac dinh duoc tep dataFile cho mon {code}."},
                    )
                    return
                target_path = resolve_safe_data_path(str(rel_file))
                if not target_path:
                    self.send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": f"Duong dan tep khong an toan: {rel_file}"},
                    )
                    return
                clean_payload = {
                    "subjectCode": str(bank_payload.get("subjectCode") or code).strip(),
                    "subjectName": str(bank_payload.get("subjectName") or code).strip(),
                    "studyMaterials": bank_payload.get("studyMaterials")
                    if isinstance(bank_payload.get("studyMaterials"), list)
                    else [],
                    "questions": bank_payload.get("questions")
                    if isinstance(bank_payload.get("questions"), list)
                    else [],
                }
                if isinstance(bank_payload.get("examSets"), list) and len(bank_payload.get("examSets")) > 0:
                    clean_payload["examSets"] = bank_payload["examSets"]
                raw_deleted_keys = bank_payload.get("deletedQuestionKeys")
                if isinstance(raw_deleted_keys, list) and len(raw_deleted_keys) > 0:
                    seen_keys = set()
                    clean_deleted_keys: List[str] = []
                    for dk in raw_deleted_keys:
                        val = str(dk).strip() if isinstance(dk, str) else ""
                        if val and val not in seen_keys:
                            seen_keys.add(val)
                            clean_deleted_keys.append(val)
                    if clean_deleted_keys:
                        clean_payload["deletedQuestionKeys"] = clean_deleted_keys
                target_path.write_text(
                    json.dumps(clean_payload, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                saved_files.append(f"data/{target_path.name}")

        if isinstance(deleted_files, list):
            for rel_del in deleted_files:
                del_path = resolve_safe_data_path(str(rel_del))
                if del_path and del_path.exists() and del_path.name != "subjects.json":
                    del_path.unlink()

        self.send_json(HTTPStatus.OK, {"ok": True, "savedFiles": saved_files})

    def handle_flashcards_generate(self) -> None:
        body = self.read_json_body()
        if not body:
            self.send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "Dữ liệu yêu cầu không hợp lệ hoặc vượt quá giới hạn 30 MB."},
            )
            return

        filename = str(body.get("filename", "")).strip()
        if not filename:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Thiếu tên tệp bài giảng (filename)."})
            return

        ext = Path(filename).suffix.lower()
        if ext not in flashcard_generator.ALLOWED_EXTENSIONS:
            self.send_json(
                HTTPStatus.BAD_REQUEST,
                {
                    "ok": False,
                    "error": "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận: .pdf, .docx, .pptx, .ppt, .txt, .md.",
                },
            )
            return

        raw_b64 = body.get("fileBase64")
        if not isinstance(raw_b64, str) or not raw_b64.strip():
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Thiếu dữ liệu base64 của tệp bài giảng."})
            return

        b64_payload = raw_b64.strip()
        if b64_payload.lower().startswith("data:"):
            if "," not in b64_payload:
                self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Chuỗi data URL base64 không hợp lệ."})
                return
            header_part, b64_payload = b64_payload.split(",", 1)
            if ";base64" not in header_part.lower():
                self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Tệp tải lên phải được mã hóa base64."})
                return

        try:
            raw_bytes = base64.b64decode(b64_payload.strip(), validate=True)
        except (binascii.Error, ValueError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Dữ liệu base64 không hợp lệ."})
            return

        if len(raw_bytes) == 0:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Tệp bài giảng bị rỗng."})
            return

        if len(raw_bytes) > MAX_UPLOAD_DECODED_BYTES:
            self.send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": "Dung lượng tệp vượt quá giới hạn tối đa 20 MB."},
            )
            return

        raw_ai_cfg = body.get("aiConfig")
        if raw_ai_cfg is not None and not isinstance(raw_ai_cfg, dict):
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Cấu hình aiConfig không hợp lệ."})
            return

        try:
            runtime_ai = flashcard_generator.resolve_ai_runtime_config(raw_ai_cfg)
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return

        try:
            extracted_text, _file_type = flashcard_generator.extract_text_from_bytes(filename, raw_bytes)
        except ValueError as exc:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:
            self.send_json(
                HTTPStatus.BAD_REQUEST,
                {"ok": False, "error": f"Không thể trích xuất nội dung tệp: {exc}"},
            )
            return

        deck_title = str(body.get("deckTitle", "")).strip() or Path(filename).stem
        subject_name = str(body.get("subjectName", "")).strip()
        try:
            max_cards_req = int(body.get("maxCards", 20))
        except (TypeError, ValueError):
            max_cards_req = 20
        max_cards = max(4, min(40, max_cards_req))

        warning = ""
        generator_mode = "basic"
        if runtime_ai is not None:
            try:
                cards = flashcard_generator.generate_flashcards_ai(
                    extracted_text,
                    subject_name,
                    deck_title,
                    raw_ai_cfg,
                    max_cards=max_cards,
                )
                generator_mode = runtime_ai["provider"]
            except Exception as exc:
                cards = flashcard_generator.generate_flashcards_basic(
                    extracted_text,
                    deck_title,
                    max_cards=max_cards,
                )
                generator_mode = "basic-fallback"
                safe_err = flashcard_generator.sanitize_error_message(
                    str(exc),
                    [
                        runtime_ai.get("api_key", ""),
                        str(raw_ai_cfg.get("apiKey", "")) if isinstance(raw_ai_cfg, dict) else "",
                    ],
                )
                warning = f"Không gọi được AI ({safe_err}). Đã tự động dùng bộ trích xuất cơ bản."
        else:
            cards = flashcard_generator.generate_flashcards_basic(
                extracted_text,
                deck_title,
                max_cards=max_cards,
            )
            generator_mode = "basic"

        self.send_json(
            HTTPStatus.OK,
            {
                "ok": True,
                "generatorMode": generator_mode,
                "warning": warning,
                "extractedChars": len(extracted_text),
                "deck": {
                    "title": deck_title,
                    "filename": Path(filename).name,
                    "cards": cards,
                },
            },
        )

    def log_message(self, format: str, *args: Any) -> None:
        # Suppress noisy static asset logs while keeping error logs readable
        if args and len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)


def main() -> int:
    parser = argparse.ArgumentParser(description="May chu web cuc bo co ho tro luu truc tiep cho Admin.")
    parser.add_argument("--port", type=int, default=4173, help="Cong HTTP cuc bo (mac dinh 4173)")
    args = parser.parse_args()

    handler_cls = partial(AdminRequestHandler, directory=str(ROOT_DIR))
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler_cls)
    print(f"May chu hoc tap & Admin dang chay tai: http://127.0.0.1:{args.port}/#admin")
    print("Nhan Ctrl+C hoac dong cua so nay de tat may chu.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nDa tat may chu.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
