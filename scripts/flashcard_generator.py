#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Lecture document text extraction & flashcard generation (AI + deterministic fallback)
for QuizApp local server.
Uses stdlib (zipfile, xml, struct, re, json) + pymupdf + requests.
"""

from __future__ import annotations

import io
import json
import os
import re
import struct
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

try:
    import pymupdf  # PyMuPDF
except ImportError:
    pymupdf = None


ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / ".env"
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".pptx", ".ppt", ".txt", ".md"}
MIN_NON_WS_CHARS = 40
MAX_AI_TEXT_CHARS = 24000


def load_dotenv_vars() -> Dict[str, str]:
    env_map: Dict[str, str] = {}
    if ENV_PATH.exists():
        try:
            for raw_line in ENV_PATH.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, val = line.split("=", 1)
                key = key.strip()
                val = val.strip().strip('"').strip("'")
                if key and val:
                    env_map[key] = val
        except Exception:
            pass
    return env_map


def get_env_value(key: str, dotenv_map: Optional[Dict[str, str]] = None) -> str:
    val = os.environ.get(key, "").strip()
    if val:
        return val
    if dotenv_map and key in dotenv_map:
        return dotenv_map[key].strip()
    return ""


def sanitize_error_message(message: Any, extra_secrets: Optional[List[str]] = None) -> str:
    text = str(message or "")
    if not text:
        return ""

    secrets_to_mask: List[str] = []
    if extra_secrets:
        for s in extra_secrets:
            if isinstance(s, str) and len(s.strip()) >= 4:
                secrets_to_mask.append(s.strip())

    dotenv = load_dotenv_vars()
    for env_k in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "OPENAI_API_KEY"):
        val = get_env_value(env_k, dotenv)
        if len(val) >= 4:
            secrets_to_mask.append(val)

    for secret in secrets_to_mask:
        text = text.replace(secret, "[REDACTED]")
        quoted = urllib.parse.quote(secret, safe="")
        if quoted and quoted != secret:
            text = text.replace(quoted, "[REDACTED]")

    # Redact query string secrets, Bearer tokens, and API key headers/prefixes
    text = re.sub(
        r"([?&](?:key|api_key|apikey|token|access_token)=)[^&\s\"'<>]+",
        r"\1[REDACTED]",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"\b(Bearer\s+)[^\s\"'<>]+",
        r"\1[REDACTED]",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"(x-goog-api-key\s*[:=]\s*)[^\s\"'<>]+",
        r"\1[REDACTED]",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(r"\bAIza[0-9A-Za-z\-_]{10,}\b", "[REDACTED]", text)
    text = re.sub(r"\bsk-[0-9A-Za-z\-_]{10,}\b", "[REDACTED]", text)
    return text


def validate_http_url(raw_url: str, field_name: str = "baseUrl") -> str:
    cleaned = (raw_url or "").strip()
    if not cleaned:
        return ""
    parsed = urllib.parse.urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError(
            f"{field_name} không hợp lệ. Chỉ chấp nhận URL bắt đầu bằng http:// hoặc https://."
        )
    return cleaned.rstrip("/")


def clean_extracted_text(text: str) -> str:
    text = unicodedata.normalize("NFC", text or "")
    text = text.replace("\u00a0", " ").replace("\r\n", "\n").replace("\r", "\n").replace("\x0b", "\n")
    text = (
        text.replace("\uf0e0", " -> ")
        .replace("\uf0ae", " -> ")
        .replace("\uf0a7", "- ")
        .replace("\uf0d8", "- ")
    )
    text = re.sub(r"[\x00-\x08\x0c\x0e-\x1f\ue000-\uf8ff]", "", text)
    lines: List[str] = []
    for raw_ln in text.splitlines():
        ln = re.sub(r"[ \t]+", " ", raw_ln).strip()
        if ln:
            lines.append(ln)
    return "\n".join(lines).strip()


def _ensure_min_content(text: str, source_label: str) -> str:
    cleaned = clean_extracted_text(text)
    non_ws = re.sub(r"\s+", "", cleaned)
    if len(non_ws) < MIN_NON_WS_CHARS:
        raise ValueError(
            f"Nội dung trích xuất từ {source_label} quá ít hoặc tệp bị trống/chỉ chứa ảnh quét "
            f"(cần tối thiểu {MIN_NON_WS_CHARS} ký tự chữ)."
        )
    return cleaned


def _extract_txt(raw_bytes: bytes) -> str:
    if not raw_bytes:
        return ""
    for enc in ("utf-8-sig", "utf-8", "cp1258", "utf-16", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_docx(raw_bytes: bytes) -> str:
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            names = set(zf.namelist())
            if "word/document.xml" not in names:
                raise ValueError("Tệp DOCX không hợp lệ hoặc bị mã hóa (thiếu word/document.xml).")
            xml_bytes = zf.read("word/document.xml")
    except zipfile.BadZipFile as exc:
        raise ValueError("Tệp DOCX bị hỏng hoặc đang đặt mật khẩu bảo vệ.") from exc
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Không thể đọc tệp DOCX: {exc}") from exc

    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise ValueError("Cấu trúc XML bên trong tệp DOCX bị lỗi.") from exc

    paragraphs: List[str] = []
    for p in root.findall(".//w:p", ns):
        txt = "".join(t.text or "" for t in p.findall(".//w:t", ns)).strip()
        if txt:
            paragraphs.append(txt)
    return "\n".join(paragraphs)


def _extract_pptx(raw_bytes: bytes) -> str:
    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            slide_entries: List[Tuple[int, str]] = []
            for name in zf.namelist():
                m = re.match(r"^ppt/slides/slide(\d+)\.xml$", name, re.IGNORECASE)
                if m:
                    slide_entries.append((int(m.group(1)), name))
            if not slide_entries:
                raise ValueError("Tệp PPTX không hợp lệ hoặc không chứa slide văn bản (có thể đã mã hóa).")
            slide_entries.sort(key=lambda item: item[0])

            slides_out: List[str] = []
            for slide_num, entry_name in slide_entries:
                try:
                    xml_bytes = zf.read(entry_name)
                    root = ET.fromstring(xml_bytes)
                except ET.ParseError as exc:
                    raise ValueError(f"Dữ liệu XML tại slide {slide_num} của PPTX bị lỗi.") from exc

                lines: List[str] = []
                for p in root.findall(".//a:p", ns):
                    txt = "".join(t.text or "" for t in p.findall(".//a:t", ns)).strip()
                    if txt:
                        lines.append(txt)
                if lines:
                    slides_out.append(f"Slide {slide_num}:\n" + "\n".join(lines))
            return "\n\n".join(slides_out)
    except zipfile.BadZipFile as exc:
        raise ValueError("Tệp PPTX bị hỏng hoặc đang đặt mật khẩu bảo vệ.") from exc
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Không thể đọc tệp PPTX: {exc}") from exc


def _extract_ppt(raw_bytes: bytes) -> str:
    if not raw_bytes or len(raw_bytes) < 64:
        raise ValueError("Tệp PPT không hợp lệ hoặc quá nhỏ.")
    # Check OLE2 magic signature (\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1)
    if not raw_bytes.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        raise ValueError("Tệp PPT không đúng định dạng PowerPoint nhị phân (.ppt) hoặc bị hỏng.")

    atoms: List[Tuple[int, str]] = []
    # 0x0FA0 = TextCharsAtom (UTF-16LE), 0x0FA8 = TextBytesAtom (Latin-1)
    for rec_type, marker, is_utf16 in [(0x0FA0, b"\xa0\x0f", True), (0x0FA8, b"\xa8\x0f", False)]:
        pos = 0
        while True:
            idx = raw_bytes.find(marker, pos)
            if idx == -1:
                break
            if idx >= 2 and idx + 6 <= len(raw_bytes):
                ver_inst, rtype, rlen = struct.unpack_from("<HHI", raw_bytes, idx - 2)
                if ver_inst == 0 and rtype == rec_type and 4 <= rlen <= 200000 and idx + 6 + rlen <= len(raw_bytes):
                    chunk = raw_bytes[idx + 6 : idx + 6 + rlen]
                    try:
                        decoded = chunk.decode("utf-16le" if is_utf16 else "latin-1")
                        decoded = decoded.replace("\r", "\n").replace("\x0b", "\n").strip()
                        if decoded and any(ch.isalpha() for ch in decoded):
                            atoms.append((idx, decoded))
                    except Exception:
                        pass
            pos = idx + 2

    atoms.sort(key=lambda item: item[0])
    seen = set()
    lines: List[str] = []
    for _, text_block in atoms:
        for ln in text_block.splitlines():
            clean_ln = re.sub(r"\s+", " ", ln).strip()
            if len(clean_ln) < 3:
                continue
            low = clean_ln.lower()
            if low not in seen:
                seen.add(low)
                lines.append(clean_ln)
    return "\n".join(lines)


def _extract_pdf(raw_bytes: bytes) -> str:
    if pymupdf is None:
        raise ValueError("Máy chủ chưa cài đặt thư viện PyMuPDF (pymupdf) để đọc PDF.")
    doc = None
    try:
        doc = pymupdf.open(stream=raw_bytes, filetype="pdf")
        if getattr(doc, "needs_pass", False):
            raise ValueError("Tệp PDF đang được bảo vệ bằng mật khẩu, không thể trích xuất nội dung.")
        pages_text: List[str] = []
        for idx in range(len(doc)):
            page_txt = doc[idx].get_text("text") or ""
            if page_txt.strip():
                pages_text.append(page_txt)
        return "\n\n".join(pages_text)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"Tệp PDF bị hỏng hoặc không thể giải mã: {exc}") from exc
    finally:
        if doc is not None:
            try:
                doc.close()
            except Exception:
                pass


def extract_text_from_bytes(filename: str, raw_bytes: bytes) -> Tuple[str, str]:
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận: .pdf, .docx, .pptx, .ppt, .txt, .md."
        )
    if not raw_bytes:
        raise ValueError("Tệp tải lên bị rỗng.")

    if ext in (".txt", ".md"):
        raw_text = _extract_txt(raw_bytes)
        file_type = "text"
    elif ext == ".docx":
        raw_text = _extract_docx(raw_bytes)
        file_type = "docx"
    elif ext == ".pptx":
        raw_text = _extract_pptx(raw_bytes)
        file_type = "pptx"
    elif ext == ".ppt":
        raw_text = _extract_ppt(raw_bytes)
        file_type = "ppt"
    else:
        raw_text = _extract_pdf(raw_bytes)
        file_type = "pdf"

    cleaned = _ensure_min_content(raw_text, ext.upper())
    return cleaned, file_type


# ---------------------------------------------------------------------------
# Deterministic Heuristic Flashcard Generator (Basic / Fallback)
# ---------------------------------------------------------------------------

NOISE_LINE_RE = re.compile(
    r"^(?:slide\s+\d+:?|trang\s+\d+(?:/\d+)?|\d{1,3}|thank you|cảm ơn.*theo dõi|click to add.*)$",
    re.IGNORECASE,
)
HEADING_RE = re.compile(
    r"^(?:#{1,4}\s+.+|(?:chương|bài|phần|mục|chủ đề)\s*(?:\d+|[ivx]+).*|[IVX]+\.\s+.+|\d+(?:\.\d+)?\.\s+.+)$",
    re.IGNORECASE,
)
DEF_COLON_RE = re.compile(r"^([^:]{3,90}):\s+(.{18,})$")
DEF_IS_RE = re.compile(
    r"^([A-ZÀ-Ỹa-zà-ỹ0-9\"'“”\(\)\s,\-\/]{3,85}?)\s+(?:là|được hiểu là|gồm|bao gồm|có nghĩa là)\s+(.{18,})$"
)


def _normalize_card_list(raw_cards: List[Dict[str, Any]], max_cards: int, prefix: str = "fc") -> List[Dict[str, str]]:
    out: List[Dict[str, str]] = []
    seen_fronts = set()
    for item in raw_cards:
        if not isinstance(item, dict):
            continue
        front = re.sub(r"\s+", " ", str(item.get("front", "")).strip())
        back = re.sub(r"[ \t]+", " ", str(item.get("back", "")).strip())
        back = re.sub(r"\n{3,}", "\n\n", back).strip()
        tag = re.sub(r"\s+", " ", str(item.get("tag", "")).strip())
        if len(front) < 5 or len(back) < 5:
            continue
        norm_f = front.lower()
        if norm_f in seen_fronts:
            continue
        seen_fronts.add(norm_f)
        out.append(
            {
                "id": f"{prefix}_{len(out) + 1}",
                "front": front[:280],
                "back": back[:900],
                "tag": tag[:60] if tag else "Trọng tâm",
            }
        )
        if len(out) >= max_cards:
            break
    return out


def generate_flashcards_basic(text: str, title: str, max_cards: int = 20) -> List[Dict[str, str]]:
    cleaned = clean_extracted_text(text)
    if not cleaned:
        return []

    raw_lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
    lines = [ln for ln in raw_lines if not NOISE_LINE_RE.match(ln)]

    candidates: List[Dict[str, str]] = []
    current_heading = title.strip() if title and title.strip() else "Nội dung bài giảng"
    heading_bullets: Dict[str, List[str]] = {}
    heading_order: List[str] = []

    for ln in lines:
        clean_ln = re.sub(r"^[\-\*\•\+\►\▪\–\—]+\s*", "", ln).strip()
        if not clean_ln:
            continue

        if HEADING_RE.match(clean_ln) and len(clean_ln) <= 120:
            current_heading = re.sub(r"^#{1,4}\s*", "", clean_ln).strip()
            if current_heading not in heading_bullets:
                heading_bullets[current_heading] = []
                heading_order.append(current_heading)
            continue

        m_colon = DEF_COLON_RE.match(clean_ln)
        if m_colon:
            term = m_colon.group(1).strip(" -•*")
            desc = m_colon.group(2).strip()
            if not term.lower().startswith(("slide ", "hình ", "bảng ", "nguồn ")):
                candidates.append(
                    {
                        "front": f"{term} là gì / có nội dung như thế nào?",
                        "back": desc,
                        "tag": current_heading[:48],
                    }
                )
                continue

        m_is = DEF_IS_RE.match(clean_ln)
        if m_is and len(clean_ln) <= 360:
            subj = m_is.group(1).strip(" -•*")
            if len(subj.split()) <= 12 and not subj.lower().startswith(("đây ", "nó ", "điều này ", "như vậy ")):
                candidates.append(
                    {
                        "front": f"Hãy trình bày khái niệm / nội dung về \"{subj}\"?",
                        "back": clean_ln,
                        "tag": current_heading[:48],
                    }
                )
                continue

        if len(clean_ln) >= 22:
            if current_heading not in heading_bullets:
                heading_bullets[current_heading] = []
                heading_order.append(current_heading)
            if clean_ln not in heading_bullets[current_heading] and len(heading_bullets[current_heading]) < 6:
                heading_bullets[current_heading].append(clean_ln)

    # Turn heading + bullets into structured summary cards
    for hd in heading_order:
        pts = heading_bullets.get(hd) or []
        if not pts:
            continue
        if len(pts) >= 2:
            summary_back = "\n".join(f"• {p}" for p in pts[:4])
            candidates.append(
                {
                    "front": f"Những ý trọng tâm của mục \"{hd}\" là gì?",
                    "back": summary_back,
                    "tag": hd[:48],
                }
            )
        for pt in pts[:3]:
            if len(pt) >= 35:
                snippet = pt[:65].rstrip(" ,.;:")
                candidates.append(
                    {
                        "front": f"Kiến thức cần nhớ trong \"{hd}\" về: {snippet}…",
                        "back": pt,
                        "tag": hd[:48],
                    }
                )

    # Sentence-level fallback if still low on cards
    if len(candidates) < min(6, max_cards):
        flat = " ".join(lines)
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", flat) if len(s.strip()) >= 25]
        for idx, sent in enumerate(sentences):
            if len(candidates) >= max_cards * 2:
                break
            candidates.append(
                {
                    "front": f"Ý trọng tâm #{idx + 1} ({title or 'Bài giảng'}): {sent[:60].rstrip(' ,.;:')}…",
                    "back": sent,
                    "tag": title[:48] if title else "Bài giảng",
                }
            )

    cards = _normalize_card_list(candidates, max_cards=max_cards, prefix="basic")
    if not cards and cleaned:
        cards = [
            {
                "id": "basic_1",
                "front": f"Nội dung chính của tài liệu \"{title or 'Bài giảng'}\" là gì?",
                "back": cleaned[:700],
                "tag": "Tóm tắt",
            }
        ]
    return cards


# ---------------------------------------------------------------------------
# AI Flashcard Generator (Gemini / OpenAI-compatible / Ollama)
# ---------------------------------------------------------------------------

def has_server_ai_configured() -> bool:
    dotenv = load_dotenv_vars()
    return bool(
        get_env_value("GEMINI_API_KEY", dotenv)
        or get_env_value("GOOGLE_API_KEY", dotenv)
        or get_env_value("OPENAI_API_KEY", dotenv)
        or get_env_value("OLLAMA_MODEL", dotenv)
    )


def _extract_json_cards_payload(raw_text: str) -> List[Dict[str, Any]]:
    txt = (raw_text or "").strip()
    if not txt:
        raise ValueError("AI trả về nội dung rỗng.")

    # Strip markdown code fences if present
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", txt, flags=re.IGNORECASE)
    if fence_match:
        txt = fence_match.group(1).strip()

    parsed: Any = None
    try:
        parsed = json.loads(txt)
    except json.JSONDecodeError:
        # Try locating outermost [...] or {...}
        arr_start, arr_end = txt.find("["), txt.rfind("]")
        obj_start, obj_end = txt.find("{"), txt.rfind("}")
        candidates_str: List[str] = []
        if obj_start != -1 and obj_end > obj_start:
            candidates_str.append(txt[obj_start : obj_end + 1])
        if arr_start != -1 and arr_end > arr_start:
            candidates_str.append(txt[arr_start : arr_end + 1])
        for cand in candidates_str:
            try:
                parsed = json.loads(cand)
                break
            except json.JSONDecodeError:
                continue

    if isinstance(parsed, list):
        return [item for item in parsed if isinstance(item, dict)]
    if isinstance(parsed, dict):
        for key in ("cards", "flashcards", "items", "data"):
            val = parsed.get(key)
            if isinstance(val, list):
                return [item for item in val if isinstance(item, dict)]
    raise ValueError("Không trích xuất được danh sách JSON flashcard hợp lệ từ phản hồi AI.")


def _build_ai_prompt(text: str, subject_name: str, title: str, max_cards: int) -> str:
    clipped = text[:MAX_AI_TEXT_CHARS]
    subj_label = subject_name.strip() if subject_name and subject_name.strip() else "học phần đại học"
    deck_label = title.strip() if title and title.strip() else "Bài giảng tải lên"
    return (
        f"Bạn là trợ giảng môn {subj_label}. Từ nội dung bài giảng \"{deck_label}\" dưới đây, "
        f"hãy tạo tối đa {max_cards} thẻ flashcard tự ôn tập chất lượng cao bằng tiếng Việt.\n"
        "Mỗi thẻ phải ngắn gọn, rõ ràng, giúp sinh viên ghi nhớ khái niệm, công thức, mốc sự kiện, "
        "nguyên lý hoặc so sánh quan trọng.\n"
        "Trả về DUY NHẤT JSON hợp lệ có cấu trúc:\n"
        '{"cards": [{"front": "Câu hỏi ngắn gọn...", "back": "Đáp án / giải thích súc tích...", "tag": "Chủ đề ngắn"}]}\n'
        "Không thêm giải thích hay chữ thừa ngoài JSON.\n\n"
        "--- NỘI DUNG BÀI GIẢNG ---\n"
        + clipped
    )


def resolve_ai_runtime_config(ai_cfg: Optional[Dict[str, Any]]) -> Optional[Dict[str, str]]:
    cfg = ai_cfg if isinstance(ai_cfg, dict) else {}
    dotenv = load_dotenv_vars()

    req_provider = str(cfg.get("provider", "")).strip().lower()
    req_api_key = str(cfg.get("apiKey", "")).strip()
    req_model = str(cfg.get("model", "")).strip()
    raw_base_url = str(cfg.get("baseUrl", "")).strip()

    # Validate baseUrl strictly if user supplied one, regardless of provider
    clean_base_url = validate_http_url(raw_base_url, "baseUrl") if raw_base_url else ""

    if req_provider == "basic":
        return None

    if req_provider == "gemini":
        api_key = req_api_key or get_env_value("GEMINI_API_KEY", dotenv) or get_env_value("GOOGLE_API_KEY", dotenv)
        if not api_key:
            return None
        return {
            "provider": "gemini",
            "api_key": api_key,
            "model": req_model or get_env_value("GEMINI_MODEL", dotenv) or "gemini-2.5-flash",
            "base_url": clean_base_url or "https://generativelanguage.googleapis.com",
        }

    if req_provider == "openai":
        api_key = req_api_key or get_env_value("OPENAI_API_KEY", dotenv)
        if not api_key:
            return None
        env_base = get_env_value("OPENAI_BASE_URL", dotenv)
        base_url = clean_base_url or (validate_http_url(env_base, "OPENAI_BASE_URL") if env_base else "") or "https://api.openai.com/v1"
        return {
            "provider": "openai",
            "api_key": api_key,
            "model": req_model or get_env_value("OPENAI_MODEL", dotenv) or "gpt-4o-mini",
            "base_url": base_url,
        }

    if req_provider == "ollama":
        model = req_model or get_env_value("OLLAMA_MODEL", dotenv)
        if not model:
            return None
        env_base = get_env_value("OLLAMA_URL", dotenv)
        base_url = clean_base_url or (validate_http_url(env_base, "OLLAMA_URL") if env_base else "") or "http://127.0.0.1:11434"
        return {
            "provider": "ollama",
            "api_key": "",
            "model": model,
            "base_url": base_url,
        }

    # No explicit provider chosen: try user key or server env fallback
    if req_api_key:
        return {
            "provider": "gemini" if req_api_key.startswith("AIza") else "openai",
            "api_key": req_api_key,
            "model": req_model or ("gemini-2.5-flash" if req_api_key.startswith("AIza") else "gpt-4o-mini"),
            "base_url": clean_base_url or (
                "https://generativelanguage.googleapis.com"
                if req_api_key.startswith("AIza")
                else "https://api.openai.com/v1"
            ),
        }

    gem_env = get_env_value("GEMINI_API_KEY", dotenv) or get_env_value("GOOGLE_API_KEY", dotenv)
    if gem_env:
        return {
            "provider": "gemini",
            "api_key": gem_env,
            "model": req_model or get_env_value("GEMINI_MODEL", dotenv) or "gemini-2.5-flash",
            "base_url": "https://generativelanguage.googleapis.com",
        }

    oai_env = get_env_value("OPENAI_API_KEY", dotenv)
    if oai_env:
        env_base = get_env_value("OPENAI_BASE_URL", dotenv)
        return {
            "provider": "openai",
            "api_key": oai_env,
            "model": req_model or get_env_value("OPENAI_MODEL", dotenv) or "gpt-4o-mini",
            "base_url": (validate_http_url(env_base, "OPENAI_BASE_URL") if env_base else "") or "https://api.openai.com/v1",
        }

    oll_model = get_env_value("OLLAMA_MODEL", dotenv)
    if oll_model:
        env_base = get_env_value("OLLAMA_URL", dotenv)
        return {
            "provider": "ollama",
            "api_key": "",
            "model": req_model or oll_model,
            "base_url": (validate_http_url(env_base, "OLLAMA_URL") if env_base else "") or "http://127.0.0.1:11434",
        }

    return None


def generate_flashcards_ai(
    text: str,
    subject_name: str,
    title: str,
    ai_cfg: Optional[Dict[str, Any]],
    max_cards: int = 20,
) -> List[Dict[str, str]]:
    runtime = resolve_ai_runtime_config(ai_cfg)
    if not runtime:
        raise ValueError("Chưa cấu hình API key hoặc mô hình AI.")

    provider = runtime["provider"]
    prompt = _build_ai_prompt(text, subject_name, title, max_cards)
    raw_reply = ""
    extra_secrets = [runtime.get("api_key", "")]

    try:
        if provider == "gemini":
            model_seg = urllib.parse.quote(runtime["model"], safe="-_.")
            url = f"{runtime['base_url']}/v1beta/models/{model_seg}:generateContent"
            headers = {
                "Content-Type": "application/json",
                "x-goog-api-key": runtime["api_key"],
            }
            payload = {
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": 0.25,
                    "responseMimeType": "application/json",
                },
            }
            resp = requests.post(url, headers=headers, json=payload, timeout=(10, 60))
            resp.raise_for_status()
            data = resp.json()
            candidates = data.get("candidates") or []
            parts = (((candidates[0] or {}).get("content") or {}).get("parts") or []) if candidates else []
            raw_reply = str((parts[0] or {}).get("text", "")) if parts else ""

        elif provider == "openai":
            base = runtime["base_url"]
            url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
            headers = {
                "Authorization": f"Bearer {runtime['api_key']}",
                "Content-Type": "application/json",
            }
            payload = {
                "model": runtime["model"],
                "temperature": 0.25,
                "messages": [{"role": "user", "content": prompt}],
            }
            resp = requests.post(url, headers=headers, json=payload, timeout=(10, 60))
            resp.raise_for_status()
            data = resp.json()
            choices = data.get("choices") or []
            raw_reply = str(((choices[0] or {}).get("message") or {}).get("content", "")) if choices else ""

        elif provider == "ollama":
            url = f"{runtime['base_url']}/api/generate"
            payload = {
                "model": runtime["model"],
                "prompt": prompt,
                "format": "json",
                "stream": False,
            }
            resp = requests.post(url, json=payload, timeout=(10, 60))
            resp.raise_for_status()
            raw_reply = str(resp.json().get("response", ""))

        else:
            raise ValueError(f"Nhà cung cấp AI không được hỗ trợ: {provider}")
    except ValueError:
        raise
    except Exception as exc:
        raise RuntimeError(sanitize_error_message(str(exc), extra_secrets)) from exc

    raw_cards = _extract_json_cards_payload(raw_reply)
    cards = _normalize_card_list(raw_cards, max_cards=max_cards, prefix=provider)
    if not cards:
        raise ValueError("AI không tạo được thẻ flashcard hợp lệ nào.")
    return cards
