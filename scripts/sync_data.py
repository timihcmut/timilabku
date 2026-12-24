#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Extensible data sync script for QuizApp.
Integrates seed JSON, DOCX, PDF, TXT, JSON question banks and PPT/PDF study materials
from subject folders (e.g. TTHCM/) into data/<subject>.json and updates data/subjects.json.
"""

from __future__ import annotations

import json
import os
import re
import struct
import sys
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import pymupdf  # PyMuPDF
except ImportError:
    pymupdf = None


ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT_DIR / "scripts" / "sources_config.json"
REPORT_PATH = ROOT_DIR / "scripts" / "import_report.txt"
AI_CACHE_PATH = ROOT_DIR / "data" / "ai_explanations_cache.json"
OPTION_KEYS = ["A", "B", "C", "D"]


def is_placeholder_explanation(exp: str) -> bool:
    s = (exp or "").strip()
    return (not s) or s.startswith("Kiến thức thuộc")


def load_ai_cache() -> Dict[str, Any]:
    if not AI_CACHE_PATH.exists():
        return {}
    try:
        data = json.loads(AI_CACHE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


# ---------------------------------------------------------------------------
# Text Normalization & Helpers
# ---------------------------------------------------------------------------

WATERMARK_PATTERNS = [
    re.compile(r"^Studocu is not sponsored or endorsed.*$", re.IGNORECASE),
    re.compile(r"^Downloaded by .*$", re.IGNORECASE),
    re.compile(r"^lOMoARcPSD\|\d+.*$", re.IGNORECASE),
    re.compile(r"^TRƯỜNG ĐẠI HỌC VĂN LANG$", re.IGNORECASE),
    re.compile(r"^KHOA KHOA HỌC CƠ BẢN$", re.IGNORECASE),
    re.compile(r"^Bộ môn Lịch sử Đảng và Tư tưởng Hồ Chí Minh$", re.IGNORECASE),
    re.compile(r"^TÀI LIỆU ÔN THI MÔN TƯ TƯỞNG HỒ CHÍ MINH$", re.IGNORECASE),
    re.compile(r"^NGÂN HÀNG\s+CÂU HỎI TRẮC NGHIỆM$", re.IGNORECASE),
    re.compile(r"^Môn:\s*TƯ TƯỞNG HỒ CHÍ MINH$", re.IGNORECASE),
    re.compile(r"^\(Dùng cho hệ Đại học và Cao đẳng\)$", re.IGNORECASE),
    re.compile(r"^\d{1,3}$"),
]

QUESTION_PREFIX_RE = re.compile(
    r"^(?:Câu(?:\s+hỏi)?\s*\d+\s*[:.)\-]?|\d+\s*[.)\-])\s*",
    re.IGNORECASE,
)

CHAPTER_NUM_RE = re.compile(
    r"(?:chương|chuong|bài|bai|phần|phan|chủ\s*đề|chu\s*de|chapter)\s*(\d{1,2}|[ivx]+)\b",
    re.IGNORECASE,
)


def roman_to_int(token: str) -> Optional[int]:
    s = (token or "").strip().upper()
    if not s or not re.fullmatch(r"[IVX]+", s):
        return None
    vals = {"I": 1, "V": 5, "X": 10}
    total = 0
    prev = 0
    for ch in reversed(s):
        v = vals[ch]
        if v < prev:
            total -= v
        else:
            total += v
        prev = v
    return total if 1 <= total <= 50 else None


def parse_chapter_number(token: str) -> Optional[int]:
    t = (token or "").strip()
    if not t:
        return None
    if t.isdigit():
        num = int(t)
        return num if 1 <= num <= 99 else None
    return roman_to_int(t)


def clean_whitespace(text: str) -> str:
    text = unicodedata.normalize("NFC", text or "")
    text = text.replace("\u00a0", " ").replace("\x0b", "\n")
    text = text.replace("\uf0e0", " -> ").replace("\uf0ae", " -> ").replace("\uf0a7", "").replace("\uf0d8", "")
    # Strip any binary/control/CJK-garbage runs from legacy PPT/PDF encodings
    text = re.sub(r"[\x00-\x08\x0c-\x1f\ue000-\uf8ff]", "", text)
    text = re.sub(r"[\u4e00-\u9fff]{3,}.*$", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s*\n\s*", " ", text)
    return text.strip()


def clean_question_stem(text: str) -> str:
    s = clean_whitespace(text)
    s = QUESTION_PREFIX_RE.sub("", s).strip()
    return s


def clean_option_text(text: str) -> str:
    s = clean_whitespace(text)
    s = re.sub(r"^[A-Ea-e]\s*[.)\-:]\s*", "", s).strip()
    return s


def normalize_for_dedup(text: str) -> str:
    s = clean_question_stem(text).lower()
    s = re.sub(r"[“”\"'‘’`]", "", s)
    s = re.sub(r"[.,;:?!…()\[\]{}\-–—/\\]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def is_noise_line(line: str) -> bool:
    s = line.strip()
    if not s:
        return True
    for pat in WATERMARK_PATTERNS:
        if pat.match(s):
            return True
    return False


def encode_web_path(rel_path: str) -> str:
    parts = [urllib.parse.quote(p) for p in rel_path.replace("\\", "/").split("/") if p]
    return "./" + "/".join(parts)


# ---------------------------------------------------------------------------
# Chapter Classification
# ---------------------------------------------------------------------------

def resolve_chapter_from_label(raw_label: str, chapters: List[Dict[str, Any]]) -> Optional[str]:
    if not raw_label or not chapters:
        return None
    low = clean_whitespace(raw_label).lower()
    for ch in chapters:
        if ch["topic"].lower() == low:
            return ch["topic"]
    m = CHAPTER_NUM_RE.search(low)
    if m:
        num = parse_chapter_number(m.group(1))
        if num is not None:
            for ch in chapters:
                if ch.get("number") == num:
                    return ch["topic"]
    if low.isdigit():
        num = int(low)
        for ch in chapters:
            if ch.get("number") == num:
                return ch["topic"]
    return None


def classify_chapter(question_text: str, options: Dict[str, str], chapters: List[Dict[str, Any]], explicit: Optional[str] = None) -> str:
    if explicit:
        resolved = resolve_chapter_from_label(explicit, chapters)
        if resolved:
            return resolved

    if not chapters:
        cleaned_explicit = clean_whitespace(explicit) if explicit else ""
        return cleaned_explicit or "Kiến thức chung"

    q_low = clean_whitespace(question_text).lower()
    all_opts = " ".join(options.get(k, "") for k in OPTION_KEYS).lower()
    combined = q_low + " " + all_opts

    best_topic = chapters[0]["topic"]
    best_score = -1.0

    for ch in chapters:
        score = 0.0
        for kw, weight in ch.get("keywords", {}).items():
            kw_low = kw.lower()
            if kw_low in q_low:
                score += float(weight) * 1.5
            elif kw_low in combined:
                score += float(weight) * 0.8
        if score > best_score:
            best_score = score
            best_topic = ch["topic"]

    if best_score <= 0:
        return chapters[0]["topic"]
    return best_topic


# ---------------------------------------------------------------------------
# Question Validation
# ---------------------------------------------------------------------------

def make_question_record(
    question_text: str,
    options: Dict[str, str],
    answer: str,
    topic: str,
    explanation: str,
    source_name: str,
    qid: Optional[str] = None,
    is_seed: bool = False,
) -> Optional[Dict[str, Any]]:
    q_clean = clean_question_stem(question_text)
    if len(q_clean) < 6:
        return None

    clean_opts: Dict[str, str] = {}
    for k in OPTION_KEYS:
        val = clean_option_text(options.get(k, ""))
        if not val:
            return None
        clean_opts[k] = val

    ans = (answer or "").strip().upper()
    if ans not in OPTION_KEYS:
        return None

    # Guard against option-prefix residue or duplicate identical options
    if len(set(v.lower() for v in clean_opts.values())) < 3:
        return None

    exp = clean_whitespace(explanation)
    has_explicit_exp = not is_placeholder_explanation(exp)
    if not exp:
        short_topic = topic.split(":")[0] if ":" in topic else topic
        exp = f"Kiến thức thuộc {short_topic} (tổng hợp từ nguồn: {source_name})."

    return {
        "id": qid or "",
        "question": q_clean,
        "options": clean_opts,
        "answer": ans,
        "explanation": exp,
        "topic": topic,
        "_source": source_name,
        "_is_seed": is_seed,
        "_has_explicit_exp": has_explicit_exp,
    }


# ---------------------------------------------------------------------------
# Parsers: Seed, JSON, TXT, DOCX, PDF
# ---------------------------------------------------------------------------

def parse_seed_or_json(file_path: Path, chapters: List[Dict[str, Any]], is_seed: bool = False) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    stats = {"file": file_path.name, "type": "seed" if is_seed else "json", "extracted": 0, "skipped": 0, "note": ""}
    try:
        raw = json.loads(file_path.read_text(encoding="utf-8"))
    except Exception as exc:
        stats["note"] = f"Lỗi đọc JSON: {exc}"
        return [], stats

    items = raw.get("questions", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
    results: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            stats["skipped"] += 1
            continue
        opts = item.get("options") or {}
        if not isinstance(opts, dict):
            stats["skipped"] += 1
            continue
        topic = classify_chapter(
            str(item.get("question", "")),
            opts,
            chapters,
            explicit=item.get("topic") or item.get("chapter"),
        )
        rec = make_question_record(
            question_text=str(item.get("question", "")),
            options={k: str(opts.get(k, "")) for k in OPTION_KEYS},
            answer=str(item.get("answer", "")),
            topic=topic,
            explanation=str(item.get("explanation", "")),
            source_name=file_path.name,
            qid=str(item.get("id", "")).strip() or None,
            is_seed=is_seed,
        )
        if rec:
            results.append(rec)
        else:
            stats["skipped"] += 1

    stats["extracted"] = len(results)
    return results, stats


def parse_txt_questions(file_path: Path, chapters: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    stats = {"file": file_path.name, "type": "txt", "extracted": 0, "skipped": 0, "note": ""}
    try:
        lines = file_path.read_text(encoding="utf-8").splitlines()
    except Exception as exc:
        stats["note"] = f"Lỗi đọc TXT: {exc}"
        return [], stats

    results: List[Dict[str, Any]] = []
    current_chapter: Optional[str] = None
    cur: Optional[Dict[str, Any]] = None

    opt_re = re.compile(r"^([A-Da-d])\s*[.)\-:]\s*(.+)$")
    ans_re = re.compile(r"^(?:Đáp\s*án|Dap\s*an|Answer)\s*[:\-]\s*([A-Da-d])\b", re.IGNORECASE)
    exp_re = re.compile(r"^(?:Giải\s*thích|Giai\s*thich|Explanation)\s*[:\-]\s*(.+)$", re.IGNORECASE)
    chap_re = re.compile(r"^(?:Chương|Chuong|Topic|Chủ\s*đề)\s*[:\-]\s*(.+)$", re.IGNORECASE)
    q_start_re = re.compile(r"^(?:Câu(?:\s+hỏi)?\s*\d+\s*[:.)\-]?|\d+\s*[.)])\s*(.+)$", re.IGNORECASE)

    def flush_cur() -> None:
        nonlocal cur
        if not cur:
            return
        if all(k in cur["options"] for k in OPTION_KEYS) and cur.get("answer"):
            topic = classify_chapter(cur["question"], cur["options"], chapters, explicit=cur.get("chapter"))
            rec = make_question_record(
                question_text=cur["question"],
                options=cur["options"],
                answer=cur["answer"],
                topic=topic,
                explanation=cur.get("explanation", ""),
                source_name=file_path.name,
            )
            if rec:
                results.append(rec)
            else:
                stats["skipped"] += 1
        elif cur.get("question"):
            stats["skipped"] += 1
        cur = None

    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        m_chap = chap_re.match(line)
        if m_chap:
            current_chapter = m_chap.group(1).strip()
            continue
        m_ans = ans_re.match(line)
        if m_ans and cur:
            cur["answer"] = m_ans.group(1).upper()
            continue
        m_exp = exp_re.match(line)
        if m_exp and cur:
            cur["explanation"] = (cur.get("explanation", "") + " " + m_exp.group(1).strip()).strip()
            continue
        m_opt = opt_re.match(line)
        if m_opt and cur:
            cur["options"][m_opt.group(1).upper()] = m_opt.group(2).strip()
            cur["last_key"] = m_opt.group(1).upper()
            continue
        m_q = q_start_re.match(line)
        if m_q:
            flush_cur()
            cur = {"question": m_q.group(1).strip(), "options": {}, "answer": "", "explanation": "", "chapter": current_chapter, "last_key": None}
            continue
        if cur:
            if cur["last_key"]:
                cur["options"][cur["last_key"]] += " " + line
            elif not cur["options"]:
                cur["question"] += " " + line

    flush_cur()
    stats["extracted"] = len(results)
    if results == [] and stats["skipped"] == 0:
        stats["note"] = "Tệp mẫu trống (chưa thêm câu hỏi)."
    return results, stats


def parse_docx_questions(file_path: Path, chapters: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    stats = {"file": file_path.name, "type": "docx", "extracted": 0, "skipped": 0, "note": ""}
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    w_val = f"{{{ns['w']}}}val"

    try:
        with zipfile.ZipFile(file_path, "r") as zf:
            xml_bytes = zf.read("word/document.xml")
    except Exception as exc:
        stats["note"] = f"Lỗi đọc DOCX: {exc}"
        return [], stats

    root = ET.fromstring(xml_bytes)
    paragraphs: List[Dict[str, Any]] = []
    for p in root.findall(".//w:p", ns):
        txt = "".join(t.text or "" for t in p.findall(".//w:t", ns)).strip()
        runs = p.findall(".//w:r", ns)
        non_empty_runs = [r for r in runs if "".join(t.text or "" for t in r.findall(".//w:t", ns)).strip()]
        def _run_is_bold(run_el: Any) -> bool:
            b_el = run_el.find("w:rPr/w:b", ns)
            if b_el is None:
                return False
            return str(b_el.attrib.get(w_val, "1")).lower() not in ("0", "false")
        bold = bool(non_empty_runs) and any(_run_is_bold(r) for r in non_empty_runs)
        clrs = [c.attrib.get(w_val, "") for c in p.findall(".//w:color", ns)]
        is_colored = any(c and c.upper() not in ("000000", "AUTO") for c in clrs)
        hl_els = p.findall(".//w:highlight", ns)
        is_hl = any(str(h.attrib.get(w_val, "")).lower() not in ("", "none") for h in hl_els)
        paragraphs.append({"text": txt, "bold": bold, "marked": is_colored or is_hl})

    # Strategy 1: Blank-line separated 5-paragraph blocks (1 question + 4 options)
    blocks: List[List[Dict[str, Any]]] = []
    cur_block: List[Dict[str, Any]] = []
    for p in paragraphs:
        if not p["text"]:
            if cur_block:
                blocks.append(cur_block)
                cur_block = []
            continue
        cur_block.append(p)
    if cur_block:
        blocks.append(cur_block)

    results: List[Dict[str, Any]] = []
    five_blocks = [b for b in blocks if len(b) == 5]

    if len(five_blocks) >= 5:
        for b in blocks:
            if len(b) != 5:
                continue
            q_txt = b[0]["text"]
            if is_noise_line(q_txt):
                continue
            opts_raw = b[1:]
            opts = {OPTION_KEYS[i]: opts_raw[i]["text"] for i in range(4)}
            marked_idx = [i for i in range(4) if opts_raw[i]["marked"] or opts_raw[i]["bold"]]
            if len(marked_idx) != 1:
                stats["skipped"] += 1
                continue
            ans = OPTION_KEYS[marked_idx[0]]
            topic = classify_chapter(q_txt, opts, chapters)
            rec = make_question_record(q_txt, opts, ans, topic, "", file_path.name)
            if rec:
                results.append(rec)
            else:
                stats["skipped"] += 1
        stats["extracted"] = len(results)
        return results, stats

    # Strategy 2: Labeled Câu X / A. B. C. D. format
    q_re = re.compile(r"^(?:Câu(?:\s+hỏi)?\s*\d+\s*[:.)\-]?|\d+\s*[.)])\s*(.+)$", re.IGNORECASE)
    opt_re = re.compile(r"^([A-Da-d])\s*[.)\-:]\s*(.+)$")
    ans_re = re.compile(r"^(?:Đáp\s*án|Dap\s*an)\s*[:\-]\s*([A-Da-d])\b", re.IGNORECASE)
    exp_re = re.compile(r"^(?:Giải\s*thích|Giai\s*thich)\s*[:\-]\s*(.+)$", re.IGNORECASE)

    cur_q: Optional[Dict[str, Any]] = None
    active_chapter: Optional[str] = None

    def flush_labeled() -> None:
        nonlocal cur_q
        if not cur_q:
            return
        if len(cur_q["options"]) == 4:
            ans = cur_q["answer"]
            if not ans and len(cur_q["marked"]) == 1:
                ans = cur_q["marked"][0]
            if ans in OPTION_KEYS:
                topic = classify_chapter(cur_q["question"], cur_q["options"], chapters, explicit=cur_q.get("chapter"))
                rec = make_question_record(
                    cur_q["question"],
                    cur_q["options"],
                    ans,
                    topic,
                    cur_q.get("explanation", ""),
                    file_path.name,
                )
                if rec:
                    results.append(rec)
                else:
                    stats["skipped"] += 1
            else:
                stats["skipped"] += 1
        elif cur_q["question"]:
            stats["skipped"] += 1
        cur_q = None

    for p in paragraphs:
        txt = p["text"]
        if not txt or is_noise_line(txt):
            continue
        if re.match(r"^(?:Chương|Bài|Phần|Chapter)\s*(?:\d{1,2}|[IVX]+)\b", txt, re.IGNORECASE):
            active_chapter = txt
            continue
        m_exp = exp_re.match(txt)
        if m_exp and cur_q:
            cur_q["explanation"] = m_exp.group(1).strip()
            continue
        m_ans = ans_re.match(txt)
        if m_ans and cur_q:
            cur_q["answer"] = m_ans.group(1).upper()
            continue
        m_opt = opt_re.match(txt)
        if m_opt and cur_q:
            key = m_opt.group(1).upper()
            cur_q["options"][key] = m_opt.group(2).strip()
            if p["marked"] or p["bold"]:
                if key not in cur_q["marked"]:
                    cur_q["marked"].append(key)
            continue
        m_q = q_re.match(txt)
        if m_q:
            flush_labeled()
            cur_q = {
                "question": m_q.group(1).strip(),
                "options": {},
                "answer": "",
                "marked": [],
                "explanation": "",
                "chapter": active_chapter,
            }
            continue
        if cur_q and not cur_q["options"]:
            cur_q["question"] += " " + txt

    flush_labeled()
    stats["extracted"] = len(results)
    return results, stats


# ---------------------------------------------------------------------------
# PDF Question Parser (PyMuPDF: highlight rects + color + bold + 2-column)
# ---------------------------------------------------------------------------

def _is_highlight_fill(fill: Any) -> bool:
    if not fill or len(fill) < 3:
        return False
    r, g, b = fill[0], fill[1], fill[2]
    # Ignore pure white, pure black, or light grey neutral boxes
    if max(abs(r - g), abs(g - b), abs(r - b)) < 0.08:
        return False
    return True


def _span_is_bold(span: Dict[str, Any]) -> bool:
    flags = span.get("flags", 0)
    font = span.get("font", "")
    return bool((flags & 16) or ("Bold" in font) or ("Black" in font))


def _span_is_colored(span: Dict[str, Any]) -> bool:
    c = span.get("color", 0)
    if c == 0:
        return False
    r = (c >> 16) & 255
    g = (c >> 8) & 255
    b = c & 255
    # Ignore dark greys (watermarks)
    if max(abs(r - g), abs(g - b), abs(r - b)) < 25:
        return False
    return True


def _bbox_overlaps_rects(bbox: Tuple[float, float, float, float], rects: List[Any]) -> bool:
    x0, y0, x1, y1 = bbox
    area = max(1.0, (x1 - x0) * (y1 - y0))
    for rect in rects:
        ix0 = max(x0, rect.x0)
        iy0 = max(y0, rect.y0)
        ix1 = min(x1, rect.x1)
        iy1 = min(y1, rect.y1)
        if ix1 > ix0 and iy1 > iy0:
            inter = (ix1 - ix0) * (iy1 - iy0)
            if inter / area >= 0.25 or inter >= 40.0:
                return True
    return False


def _split_line_segments_by_options(spans: List[Dict[str, Any]], hl_rects: List[Any]) -> List[Dict[str, Any]]:
    """
    Splits a single PDF visual line into 1 or 2 option/text segments while keeping
    accurate per-segment bold, colored, and highlight flags (handles 2-column options).
    """
    # Build ordered spans left-to-right
    ordered = sorted([s for s in spans if s.get("text")], key=lambda s: s["bbox"][0])
    if not ordered:
        return []

    full_text = "".join(s["text"] for s in ordered)
    # Check if multiple option markers appear on the same line (e.g. "a. 1917   b. 1918")
    inline_opt_matches = list(re.finditer(r"(?:^|\s{3,}|\t)([A-Ea-e]\s*[.)]\s*)", full_text))
    if len(inline_opt_matches) >= 2:
        # Map character offset -> span attributes
        segments: List[Dict[str, Any]] = []
        char_meta: List[Tuple[bool, bool, bool]] = []
        for s in ordered:
            b = _span_is_bold(s)
            c = _span_is_colored(s)
            h = _bbox_overlaps_rects(s["bbox"], hl_rects) if hl_rects else False
            for ch in s["text"]:
                char_meta.append((b, c, h))

        starts = [m.start(1) for m in inline_opt_matches]
        for idx, st in enumerate(starts):
            end = starts[idx + 1] if idx + 1 < len(starts) else len(full_text)
            seg_txt = full_text[st:end].strip()
            if not seg_txt:
                continue
            slice_meta = [char_meta[k] for k in range(st, min(end, len(char_meta))) if not full_text[k].isspace()]
            if not slice_meta:
                continue
            bold_ratio = sum(1 for m in slice_meta if m[0]) / len(slice_meta)
            clr_ratio = sum(1 for m in slice_meta if m[1]) / len(slice_meta)
            hl_ratio = sum(1 for m in slice_meta if m[2]) / len(slice_meta)
            segments.append({
                "text": seg_txt,
                "bold": bold_ratio >= 0.6,
                "colored": clr_ratio >= 0.4,
                "highlighted": hl_ratio >= 0.4,
            })
        return segments

    # Single segment line
    seg_txt = full_text.strip()
    if not seg_txt:
        return []
    total_chars = 0
    bold_chars = 0
    clr_chars = 0
    hl_chars = 0
    for s in ordered:
        t = s["text"].strip()
        if not t:
            continue
        n = len(t)
        total_chars += n
        if _span_is_bold(s):
            bold_chars += n
        if _span_is_colored(s):
            clr_chars += n
        if hl_rects and _bbox_overlaps_rects(s["bbox"], hl_rects):
            hl_chars += n

    if total_chars == 0:
        return []
    return [{
        "text": seg_txt,
        "bold": (bold_chars / total_chars) >= 0.6,
        "colored": (clr_chars / total_chars) >= 0.4,
        "highlighted": (hl_chars / total_chars) >= 0.4,
    }]


def parse_pdf_questions(file_path: Path, chapters: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    stats = {"file": file_path.name, "type": "pdf", "extracted": 0, "skipped": 0, "note": ""}
    if pymupdf is None:
        stats["note"] = "Thiếu thư viện pymupdf."
        return [], stats

    try:
        doc = pymupdf.open(str(file_path))
    except Exception as exc:
        stats["note"] = f"Lỗi mở PDF: {exc}"
        return [], stats

    total_chars = sum(len(doc[i].get_text("text")) for i in range(len(doc)))
    if total_chars < 500:
        stats["note"] = f"PDF dạng ảnh scan ({len(doc)} trang, {total_chars} ký tự text) — giữ làm tài liệu tham khảo gốc."
        return [], stats

    # Extract ordered visual segments across all pages
    visual_segments: List[Dict[str, Any]] = []
    for pno in range(len(doc)):
        page = doc[pno]
        hl_rects = [
            d["rect"]
            for d in page.get_drawings()
            if _is_highlight_fill(d.get("fill")) and d.get("rect")
        ]
        d_info = page.get_text("dict")
        lines_raw: List[Dict[str, Any]] = []
        for b in d_info.get("blocks", []):
            for l in b.get("lines", []):
                spans = l.get("spans", [])
                if not spans:
                    continue
                lines_raw.append({"bbox": l["bbox"], "spans": spans})
        # Sort lines strictly top-to-bottom (4pt row bucket), then left-to-right
        lines_raw.sort(key=lambda item: (round(item["bbox"][1] / 4.0) * 4.0, item["bbox"][0]))

        for l in lines_raw:
            segs = _split_line_segments_by_options(l["spans"], hl_rects)
            for seg in segs:
                if not is_noise_line(seg["text"]):
                    visual_segments.append(seg)

    # Parse segments into questions
    q_start_re = re.compile(r"^(?:Câu(?:\s+hỏi)?\s*\d+\s*[:.)\-]|(\d+)\s*\.)\s*(.*)$", re.IGNORECASE)
    opt_re = re.compile(r"^([A-Ea-e])\s*[.)]\s*(.+)$")
    ans_re = re.compile(r"^(?:Đáp\s*án|Dap\s*an)\s*[:\-]\s*([A-Da-d])\b", re.IGNORECASE)
    chap_re = re.compile(r"^(?:Chương|Bài|Phần|Chapter)\s*(?:\d{1,2}|[IVX]+)\b.*$", re.IGNORECASE)

    results: List[Dict[str, Any]] = []
    cur: Optional[Dict[str, Any]] = None
    active_chapter: Optional[str] = None

    def resolve_and_push(q_obj: Dict[str, Any]) -> None:
        raw_opts = q_obj["ordered_options"]
        if len(raw_opts) != 4:
            stats["skipped"] += 1
            return

        # Map option keys; handle occasional typo like a,b,d,e -> A,B,C,D
        keys = [o["key"] for o in raw_opts]
        if set(keys) == {"A", "B", "C", "D"}:
            mapped_opts = {o["key"]: o for o in raw_opts}
        else:
            mapped_opts = {OPTION_KEYS[i]: raw_opts[i] for i in range(4)}

        ans = q_obj.get("explicit_answer", "")
        if not ans:
            hl_keys = [k for k, o in mapped_opts.items() if o["highlighted"]]
            clr_keys = [k for k, o in mapped_opts.items() if o["colored"]]
            bold_keys = [k for k, o in mapped_opts.items() if o["bold"]]

            if len(hl_keys) == 1:
                ans = hl_keys[0]
            elif len(clr_keys) == 1:
                ans = clr_keys[0]
            elif len(bold_keys) == 1:
                ans = bold_keys[0]
            else:
                stats["skipped"] += 1
                return

        opt_texts = {k: mapped_opts[k]["text"] for k in OPTION_KEYS}
        topic = classify_chapter(q_obj["question"], opt_texts, chapters, explicit=q_obj.get("chapter"))
        rec = make_question_record(
            question_text=q_obj["question"],
            options=opt_texts,
            answer=ans,
            topic=topic,
            explanation="",
            source_name=file_path.name,
        )
        if rec:
            results.append(rec)
        else:
            stats["skipped"] += 1

    # Detect numbered-only starts ("1." vs "1. Thuật ngữ...")
    for idx, seg in enumerate(visual_segments):
        txt = seg["text"]
        if chap_re.match(txt):
            active_chapter = txt
            continue

        m_ans = ans_re.match(txt)
        if m_ans and cur:
            cur["explicit_answer"] = m_ans.group(1).upper()
            continue

        m_q = q_start_re.match(txt)
        # Avoid false trigger on numbers inside dates/years like "1920." or "5." inside options
        if m_q and (txt.lower().startswith("câu") or (m_q.group(1) and int(m_q.group(1)) <= 600 and (cur is None or len(cur["ordered_options"]) >= 4 or (idx > 0 and len(cur["ordered_options"]) >= 3)))):
            if cur:
                resolve_and_push(cur)
            stem_part = m_q.group(2).strip()
            cur = {
                "question": stem_part,
                "ordered_options": [],
                "last_opt": None,
                "explicit_answer": "",
                "chapter": active_chapter,
            }
            continue

        m_opt = opt_re.match(txt)
        if m_opt and cur:
            opt_entry = {
                "key": m_opt.group(1).upper(),
                "text": m_opt.group(2).strip(),
                "highlighted": seg["highlighted"],
                "colored": seg["colored"],
                "bold": seg["bold"],
            }
            cur["ordered_options"].append(opt_entry)
            cur["last_opt"] = opt_entry
            continue

        if cur:
            if cur["last_opt"] is not None:
                cur["last_opt"]["text"] += " " + txt
                cur["last_opt"]["highlighted"] = cur["last_opt"]["highlighted"] or seg["highlighted"]
                cur["last_opt"]["colored"] = cur["last_opt"]["colored"] or seg["colored"]
                cur["last_opt"]["bold"] = cur["last_opt"]["bold"] or seg["bold"]
            else:
                cur["question"] = (cur["question"] + " " + txt).strip()

    if cur:
        resolve_and_push(cur)

    stats["extracted"] = len(results)
    return results, stats


# ---------------------------------------------------------------------------
# Study Materials Extractor (.ppt + study .pdf)
# ---------------------------------------------------------------------------

def extract_ppt_texts(ppt_path: Path) -> List[str]:
    data = ppt_path.read_bytes()
    atoms: List[Tuple[int, str]] = []

    # 0x0FA0 = TextCharsAtom (UTF-16LE), 0x0FA8 = TextBytesAtom (ASCII/Latin1)
    for rec_type, marker, is_utf16 in [(0x0FA0, b"\xa0\x0f", True), (0x0FA8, b"\xa8\x0f", False)]:
        pos = 0
        while True:
            idx = data.find(marker, pos)
            if idx == -1:
                break
            if idx >= 2 and idx + 6 <= len(data):
                ver_inst, rtype, rlen = struct.unpack_from("<HHI", data, idx - 2)
                if ver_inst == 0 and rtype == rec_type and 4 <= rlen <= 100000 and idx + 6 + rlen <= len(data):
                    raw = data[idx + 6 : idx + 6 + rlen]
                    try:
                        text = raw.decode("utf-16le" if is_utf16 else "latin1")
                        text = text.replace("\r", "\n").replace("\x0b", "\n").strip()
                        if text and any(c.isalpha() for c in text):
                            atoms.append((idx, text))
                    except Exception:
                        pass
            pos = idx + 2

    atoms.sort(key=lambda x: x[0])
    seen = set()
    cleaned: List[str] = []
    for _, t in atoms:
        norm = clean_whitespace(t)
        if len(norm) < 4 or norm.lower() in seen:
            continue
        seen.add(norm.lower())
        cleaned.append(t)
    return cleaned


def extract_pptx_texts(pptx_path: Path) -> List[str]:
    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    slides_out: List[str] = []
    seen = set()
    try:
        with zipfile.ZipFile(pptx_path, "r") as zf:
            slide_entries: List[Tuple[int, str]] = []
            for name in zf.namelist():
                m = re.match(r"^ppt/slides/slide(\d+)\.xml$", name, re.IGNORECASE)
                if m:
                    slide_entries.append((int(m.group(1)), name))
            slide_entries.sort(key=lambda item: item[0])
            for _, entry_name in slide_entries:
                xml_bytes = zf.read(entry_name)
                root = ET.fromstring(xml_bytes)
                lines: List[str] = []
                for p in root.findall(".//a:p", ns):
                    txt = "".join(t.text or "" for t in p.findall(".//a:t", ns)).strip()
                    norm = clean_whitespace(txt)
                    if len(norm) >= 4:
                        lines.append(norm)
                block = "\n".join(lines).strip()
                if block and block.lower() not in seen:
                    seen.add(block.lower())
                    slides_out.append(block)
    except Exception:
        return []
    return slides_out


def extract_slide_texts(slide_path: Path) -> List[str]:
    if slide_path.suffix.lower() == ".pptx":
        return extract_pptx_texts(slide_path)
    return extract_ppt_texts(slide_path)


PPT_NOISE_RE = re.compile(
    r"(?:9slide\.vn|slideshare|logo|click to add|click to edit master|second level|third level|fourth level|fifth level|thank you|cảm ơn.*theo dõi|chương trình|kết cấu môn|chủ tịch hồ chí minh|\(1890\s*[-–]\s*1969\)|^chương\s*(?:\d{1,2}|[ivx]+)\s*[:.]?$)",
    re.IGNORECASE,
)


def build_ppt_sections(ppt_texts: List[str], chapter_num: int) -> List[Dict[str, Any]]:
    sections: List[Dict[str, Any]] = []
    current_heading = f"Nội dung trọng tâm Chương {chapter_num}"
    current_points: List[str] = []
    heading_re = re.compile(r"^(?:[IVX]+\.|[1-9]\.|[a-d]\.|[A-D]\.)\s+.+$", re.IGNORECASE)

    def flush_sec() -> None:
        nonlocal current_points
        if current_points:
            sections.append({"heading": current_heading, "points": current_points[:8]})
            current_points = []

    for block in ppt_texts:
        lines = [clean_whitespace(ln) for ln in block.splitlines() if clean_whitespace(ln)]
        for ln in lines:
            if len(ln) < 16 or PPT_NOISE_RE.search(ln):
                continue
            if ln.isupper() and len(ln) < 55 and not heading_re.match(ln):
                continue
            if heading_re.match(ln) and len(ln) <= 130:
                if current_points:
                    flush_sec()
                current_heading = ln.lstrip("-• ").strip()
            else:
                pt = ln.lstrip("-•+=> ").strip()
                if pt and len(pt) >= 18 and pt not in current_points and len(pt) <= 320:
                    current_points.append(pt)
                if len(current_points) >= 8:
                    flush_sec()
        if len(sections) >= 7:
            break

    flush_sec()
    return sections[:7]


def extract_study_pdf_snippets(pdf_path: Path, chapters: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    per_chapter: Dict[str, List[str]] = defaultdict(list)
    if pymupdf is None or not pdf_path.exists():
        return per_chapter
    try:
        doc = pymupdf.open(str(pdf_path))
    except Exception:
        return per_chapter

    total_chars = sum(len(doc[i].get_text("text")) for i in range(len(doc)))
    if total_chars < 500:
        return per_chapter

    active_topic = chapters[0]["topic"] if chapters else "Kiến thức chung"
    for pno in range(len(doc)):
        text = doc[pno].get_text("text")
        for raw_ln in text.splitlines():
            ln = clean_whitespace(raw_ln)
            if not ln or len(ln) < 12 or is_noise_line(ln):
                continue
            # Detect chapter transitions
            if re.match(r"^(?:CHƯƠNG|Chương|Bài|Phần|Chapter)\s*(?:\d{1,2}|[IVX]+)\b", ln) or re.match(r"^[IVX]+\s*[,.]\s*[A-ZÀ-Ỹ]", ln):
                matched = resolve_chapter_from_label(ln, chapters)
                if matched:
                    active_topic = matched
                else:
                    active_topic = classify_chapter(ln, {}, chapters)
            elif ln.startswith(("-", "•", "+", "=>")) or re.match(r"^[0-9]+[,.]\s+", ln):
                pt = ln.lstrip("-•+=> ").strip()
                if 18 <= len(pt) <= 260 and len(per_chapter[active_topic]) < 6:
                    if pt not in per_chapter[active_topic]:
                        per_chapter[active_topic].append(pt)
    return per_chapter


THEORY_STEM_NAMES = {"ly_thuyet", "ly-thuyet", "theory", "tom_tat_ly_thuyet", "tom-tat-ly-thuyet"}


def is_theory_file(file_path: Path, subj_cfg: Dict[str, Any]) -> bool:
    configured = subj_cfg.get("theoryFile")
    if isinstance(configured, str) and configured.strip():
        cfg_name = Path(configured.strip()).name.lower()
        if file_path.name.lower() == cfg_name:
            return True
    if file_path.suffix.lower() in (".json", ".md", ".txt") and file_path.stem.lower() in THEORY_STEM_NAMES:
        return True
    return False


def _detect_slide_chapter_number(filename: str) -> Optional[int]:
    stem = Path(filename).stem
    m = CHAPTER_NUM_RE.search(stem)
    if m:
        return parse_chapter_number(m.group(1))
    m2 = re.search(
        r"(?:^|[\s_\-])(?:chương|chuong|ch|c|bài|bai|b|phần|phan|part|p|chapter)[\s_\-]*(\d{1,2})\b",
        stem,
        re.IGNORECASE,
    )
    if m2:
        return parse_chapter_number(m2.group(1))
    return None


def _normalize_material_item(raw: Dict[str, Any], idx: int, chapters: List[Dict[str, Any]], curated_default: bool = True) -> Optional[Dict[str, Any]]:
    raw_topic = clean_whitespace(str(raw.get("topic", "")))
    raw_title = clean_whitespace(str(raw.get("title", "")))
    resolved = resolve_chapter_from_label(raw_topic or raw_title, chapters) if chapters else None
    topic = resolved or raw_topic or raw_title
    if not topic:
        return None
    title = raw_title or topic
    chap_num_val = raw.get("chapterNumber")
    if isinstance(chap_num_val, int) and chap_num_val > 0:
        chap_num = chap_num_val
    else:
        matched_ch = next((c for c in chapters if c["topic"] == topic), None)
        chap_num = matched_ch["number"] if matched_ch and matched_ch.get("number") else (idx + 1)

    sections: List[Dict[str, Any]] = []
    for sec in raw.get("sections", []) if isinstance(raw.get("sections"), list) else []:
        if not isinstance(sec, dict):
            continue
        heading = clean_whitespace(str(sec.get("heading", "")))
        intro = clean_whitespace(str(sec.get("intro", "")))
        points = [
            clean_whitespace(str(pt))
            for pt in (sec.get("points") if isinstance(sec.get("points"), list) else [])
            if clean_whitespace(str(pt))
        ]
        note = clean_whitespace(str(sec.get("note", "")))
        if heading or intro or points or note:
            sec_out: Dict[str, Any] = {"heading": heading, "points": points}
            if intro:
                sec_out["intro"] = intro
            if note:
                sec_out["note"] = note
            sections.append(sec_out)

    key_points = [
        clean_whitespace(str(kp))
        for kp in (raw.get("keyPoints") if isinstance(raw.get("keyPoints"), list) else [])
        if clean_whitespace(str(kp))
    ]
    refs = []
    for rf in raw.get("referenceFiles", []) if isinstance(raw.get("referenceFiles"), list) else []:
        if isinstance(rf, dict) and rf.get("name") and rf.get("path"):
            refs.append({
                "name": str(rf["name"]).strip(),
                "path": str(rf["path"]).strip(),
                "type": str(rf.get("type", "")).strip(),
            })

    return {
        "chapterNumber": chap_num,
        "topic": topic,
        "title": title,
        "summary": clean_whitespace(str(raw.get("summary", ""))),
        "curated": bool(raw.get("curated", curated_default)),
        "keyPoints": key_points,
        "sections": sections,
        "referenceFiles": refs,
    }


def load_custom_theory_file(file_path: Path, chapters: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not file_path.exists():
        return []
    ext = file_path.suffix.lower()
    if ext == ".json":
        try:
            raw = json.loads(file_path.read_text(encoding="utf-8"))
        except Exception:
            return []
        items = raw.get("studyMaterials", []) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        out: List[Dict[str, Any]] = []
        for idx, item in enumerate(items):
            if isinstance(item, dict):
                norm = _normalize_material_item(item, idx, chapters, curated_default=True)
                if norm:
                    out.append(norm)
        return out

    if ext in (".md", ".txt"):
        lines = file_path.read_text(encoding="utf-8").splitlines()
        chapters_out: List[Dict[str, Any]] = []
        cur_chap: Optional[Dict[str, Any]] = None
        cur_sec: Optional[Dict[str, Any]] = None
        in_keypoints = False

        def flush_sec() -> None:
            nonlocal cur_sec
            if cur_chap is not None and cur_sec is not None:
                if cur_sec["heading"] or cur_sec["intro"] or cur_sec["points"] or cur_sec["note"]:
                    cur_chap["sections"].append(cur_sec)
            cur_sec = None

        def flush_chap() -> None:
            nonlocal cur_chap
            flush_sec()
            if cur_chap is not None:
                norm = _normalize_material_item(cur_chap, len(chapters_out), chapters, curated_default=True)
                if norm:
                    chapters_out.append(norm)
            cur_chap = None

        for raw_ln in lines:
            line = raw_ln.strip()
            if not line:
                continue
            if line.startswith("# ") and not line.startswith("## "):
                flush_chap()
                heading_txt = line[2:].strip()
                resolved = resolve_chapter_from_label(heading_txt, chapters) if chapters else None
                cur_chap = {
                    "topic": resolved or heading_txt,
                    "title": heading_txt,
                    "summary": "",
                    "keyPoints": [],
                    "sections": [],
                }
                in_keypoints = False
                continue
            if cur_chap is None:
                continue
            if line.startswith("## "):
                flush_sec()
                sec_title = line[3:].strip()
                low_title = sec_title.lower()
                if any(k in low_title for k in ("ghi nhớ", "trọng tâm", "key point", "tóm tắt ý chính")):
                    in_keypoints = True
                else:
                    in_keypoints = False
                    cur_sec = {"heading": sec_title, "intro": "", "points": [], "note": ""}
                continue
            if line.startswith("> "):
                quote_txt = line[2:].strip()
                if cur_sec is not None:
                    cur_sec["note"] = (cur_sec["note"] + " " + quote_txt).strip()
                elif not in_keypoints:
                    cur_chap["summary"] = (cur_chap["summary"] + " " + quote_txt).strip()
                continue
            bullet_m = re.match(r"^[-*+]\s+(.+)$", line)
            if bullet_m:
                pt = bullet_m.group(1).strip()
                if in_keypoints:
                    cur_chap["keyPoints"].append(pt)
                elif cur_sec is not None:
                    cur_sec["points"].append(pt)
                else:
                    cur_sec = {"heading": "Nội dung trọng tâm", "intro": "", "points": [pt], "note": ""}
                continue
            if cur_sec is not None:
                if not cur_sec["points"]:
                    cur_sec["intro"] = (cur_sec["intro"] + " " + line).strip()
                else:
                    cur_sec["points"][-1] += " " + line
            elif not in_keypoints and not cur_chap["summary"]:
                cur_chap["summary"] = line

        flush_chap()
        return chapters_out

    return []


def build_study_materials(subj_cfg: Dict[str, Any], source_dir: Path, all_files: List[Path]) -> Tuple[List[Dict[str, Any]], List[str]]:
    chapters = subj_cfg.get("chapters", [])
    if not chapters:
        return [], []

    notes: List[str] = []
    study_hints = set(subj_cfg.get("studyFileHints", []))

    # Extract concise summary snippets from text-based study PDFs
    pdf_snippets_by_chap: Dict[str, List[str]] = defaultdict(list)
    general_refs: List[Dict[str, str]] = []
    explicit_slides: set = set()
    for ch in chapters:
        for s_name in ch.get("pptFiles", []) + ch.get("slideFiles", []):
            explicit_slides.add(s_name.lower())

    auto_slides_by_chap: Dict[int, List[Path]] = defaultdict(list)
    for f in sorted(all_files, key=lambda p: p.name.lower()):
        rel = os.path.relpath(f, ROOT_DIR).replace("\\", "/")
        ext = f.suffix.lower()
        if ext in (".ppt", ".pptx") and f.name.lower() not in explicit_slides:
            chap_num = _detect_slide_chapter_number(f.name)
            if chap_num is not None:
                auto_slides_by_chap[chap_num].append(f)
        if ext == ".pdf" and f.name in study_hints:
            label_type = "Giáo trình / Tóm tắt"
            if "giáo trình" in f.name.lower():
                label_type = "Giáo trình (PDF)"
            elif "tóm tắt" in f.name.lower():
                label_type = "Tóm tắt (PDF)"
            else:
                label_type = "Đề cương (PDF)"
            general_refs.append({"name": f.name, "path": encode_web_path(rel), "type": label_type})
            snips = extract_study_pdf_snippets(f, chapters)
            if snips:
                notes.append(f"Tài liệu học {f.name}: đã trích xuất tóm tắt cho {len(snips)} chương.")
                for k, v in snips.items():
                    pdf_snippets_by_chap[k].extend(v)
            else:
                notes.append(f"Tài liệu học {f.name}: PDF dạng ảnh scan — đã gắn liên kết tham khảo trực tiếp.")
        elif ext == ".pdf" and "đáp-án" in f.name.lower():
            general_refs.append({"name": f.name, "path": encode_web_path(rel), "type": "Đề mẫu LMS (PDF)"})

    materials: List[Dict[str, Any]] = []
    for ch in chapters:
        sections: List[Dict[str, Any]] = []
        refs: List[Dict[str, str]] = []
        seen_slide_names = set()

        slide_paths: List[Path] = []
        for ppt_name in ch.get("pptFiles", []) + ch.get("slideFiles", []):
            p = source_dir / ppt_name
            if p.exists() and p.name.lower() not in seen_slide_names:
                seen_slide_names.add(p.name.lower())
                slide_paths.append(p)
        for auto_p in auto_slides_by_chap.get(ch["number"], []):
            if auto_p.name.lower() not in seen_slide_names:
                seen_slide_names.add(auto_p.name.lower())
                slide_paths.append(auto_p)

        for slide_path in slide_paths:
            rel = os.path.relpath(slide_path, ROOT_DIR).replace("\\", "/")
            s_ext = slide_path.suffix.lower()
            refs.append({
                "name": slide_path.name,
                "path": encode_web_path(rel),
                "type": f"Slide bài giảng ({s_ext})",
            })
            slide_texts = extract_slide_texts(slide_path)
            slide_secs = build_ppt_sections(slide_texts, ch["number"])
            sections.extend(slide_secs)
            notes.append(f"Slide {slide_path.name}: đã trích xuất {len(slide_secs)} mục kiến thức.")

        # Add extra summary points from study PDFs if found for this chapter
        extra_pts = pdf_snippets_by_chap.get(ch["topic"], [])[:5]
        if extra_pts:
            sections.append({
                "heading": "Điểm nhấn ôn tập (từ Đề cương & Tóm tắt)",
                "points": extra_pts,
            })

        key_points: List[str] = []
        for sec in sections:
            for pt in sec.get("points", []):
                if len(pt) >= 24 and pt not in key_points:
                    key_points.append(pt)
                if len(key_points) >= 4:
                    break
            if len(key_points) >= 4:
                break

        refs.extend(general_refs)

        materials.append({
            "chapterNumber": ch["number"],
            "topic": ch["topic"],
            "title": ch.get("shortTitle", ch["topic"]),
            "summary": ch.get("summary", ""),
            "keyPoints": key_points,
            "sections": sections,
            "referenceFiles": refs,
        })

    return materials, notes


# ---------------------------------------------------------------------------
# Subject Sync Orchestrator
# ---------------------------------------------------------------------------

def sync_subject(subj_cfg: Dict[str, Any], ai_cache: Optional[Dict[str, Any]] = None) -> Tuple[Dict[str, Any], List[str]]:
    code = subj_cfg["code"]
    data_file = ROOT_DIR / subj_cfg["dataFile"]
    chapters = subj_cfg.get("chapters", [])
    report_lines: List[str] = []
    cache = ai_cache if isinstance(ai_cache, dict) else {}

    # Static subjects (like MLN111 / IT101 without sourceDir) just validate and return count
    if not subj_cfg.get("sourceDir"):
        existing = json.loads(data_file.read_text(encoding="utf-8"))
        qs = existing.get("questions", [])
        updated_static = False
        ai_applied = 0
        for q in qs:
            if is_placeholder_explanation(q.get("explanation", "")):
                norm_q = normalize_for_dedup(q.get("question", ""))
                cached_entry = cache.get(norm_q)
                cached_exp = cached_entry.get("explanation", "") if isinstance(cached_entry, dict) else (cached_entry if isinstance(cached_entry, str) else "")
                if cached_exp and not is_placeholder_explanation(cached_exp):
                    q["explanation"] = cached_exp.strip()
                    updated_static = True
                    ai_applied += 1
        if updated_static:
            data_file.write_text(json.dumps(existing, ensure_ascii=False, indent=2), encoding="utf-8")
        q_count = len(qs)
        extra = f" (đã áp dụng {ai_applied} giải thích AI)" if ai_applied else ""
        report_lines.append(f"[{code}] Môn tĩnh: {q_count} câu hỏi{extra} (giữ nguyên).")
        static_meta: Dict[str, Any] = {
            "code": code,
            "name": subj_cfg["name"],
            "description": subj_cfg["description"],
            "dataFile": subj_cfg["dataFile"],
            "questionCount": q_count,
        }
        static_materials = existing.get("studyMaterials")
        if isinstance(static_materials, list) and len(static_materials) > 0:
            static_meta["chapterCount"] = len(static_materials)
            static_meta["hasStudyMaterials"] = True
        return static_meta, report_lines

    source_dir = ROOT_DIR / subj_cfg["sourceDir"]
    study_hints = set(subj_cfg.get("studyFileHints", []))
    exam_set_files = set(subj_cfg.get("examSetSourceFiles", []))
    all_files = [p for p in source_dir.iterdir() if p.is_file()] if source_dir.exists() else []

    # Collect questions in priority order:
    # 1. Custom .json / .txt files in sourceDir
    # 2. Seed file (preserves TTHCM-001..050 IDs and rich explanations)
    # 3. .docx files
    # 4. .pdf files (not in studyFileHints)
    custom_candidates: List[Dict[str, Any]] = []
    seed_candidates: List[Dict[str, Any]] = []
    docx_candidates: List[Dict[str, Any]] = []
    pdf_candidates: List[Dict[str, Any]] = []
    file_stats: List[Dict[str, Any]] = []

    if subj_cfg.get("seedFile"):
        seed_path = ROOT_DIR / subj_cfg["seedFile"]
        if seed_path.exists():
            qs, st = parse_seed_or_json(seed_path, chapters, is_seed=True)
            seed_candidates.extend(qs)
            file_stats.append(st)

    for f in sorted(all_files, key=lambda p: p.name.lower()):
        ext = f.suffix.lower()
        if ext in (".ppt", ".pptx") or f.name in study_hints or f.name in exam_set_files or is_theory_file(f, subj_cfg):
            continue
        if ext == ".json":
            qs, st = parse_seed_or_json(f, chapters, is_seed=False)
            custom_candidates.extend(qs)
            file_stats.append(st)
        elif ext == ".txt":
            qs, st = parse_txt_questions(f, chapters)
            custom_candidates.extend(qs)
            file_stats.append(st)
        elif ext == ".docx":
            qs, st = parse_docx_questions(f, chapters)
            docx_candidates.extend(qs)
            file_stats.append(st)
        elif ext == ".pdf":
            qs, st = parse_pdf_questions(f, chapters)
            pdf_candidates.extend(qs)
            file_stats.append(st)

    # Load previously deleted question keys from Admin so sync does not resurrect them.
    existing_deleted_keys_list: List[str] = []
    existing_deleted_keys_set = set()
    if data_file.exists():
        try:
            existing_for_del = json.loads(data_file.read_text(encoding="utf-8"))
            raw_del = existing_for_del.get("deletedQuestionKeys")
            if isinstance(raw_del, list):
                for dk in raw_del:
                    norm_dk = normalize_for_dedup(dk) if isinstance(dk, str) else ""
                    if norm_dk and norm_dk not in existing_deleted_keys_set:
                        existing_deleted_keys_set.add(norm_dk)
                        existing_deleted_keys_list.append(norm_dk)
        except Exception:
            pass

    # Deduplicate:
    # First seed establishes baseline IDs (TTHCM-001..050), custom overrides matching questions,
    # then docx and pdf add only non-duplicate questions.
    merged: List[Dict[str, Any]] = []
    key_to_index: Dict[str, int] = {}
    dup_counts: Counter = Counter()
    skipped_deleted = 0

    def add_batch(items: List[Dict[str, Any]], allow_override: bool) -> None:
        nonlocal skipped_deleted
        for item in items:
            norm_q = normalize_for_dedup(item["question"])
            if not norm_q:
                continue
            if norm_q in existing_deleted_keys_set:
                skipped_deleted += 1
                continue
            if norm_q in key_to_index:
                if allow_override:
                    idx = key_to_index[norm_q]
                    old_id = merged[idx]["id"]
                    if old_id and not item["id"]:
                        item["id"] = old_id
                    merged[idx] = item
                else:
                    dup_counts[item["_source"]] += 1
                continue
            key_to_index[norm_q] = len(merged)
            merged.append(item)

    add_batch(seed_candidates, allow_override=False)
    add_batch(custom_candidates, allow_override=True)
    add_batch(docx_candidates, allow_override=False)
    add_batch(pdf_candidates, allow_override=False)

    # Assign stable sequential IDs: keep seed IDs, assign next sequential IDs to new ones
    used_ids = {q["id"] for q in merged if q["id"]}
    next_num = 1
    for q in merged:
        if not q["id"]:
            while True:
                cand_id = f"{code}-{next_num:03d}"
                next_num += 1
                if cand_id not in used_ids:
                    q["id"] = cand_id
                    used_ids.add(cand_id)
                    break

    # Apply AI-cached explanations (explicit curated/custom explanations take top priority)
    exp_counts = Counter()
    final_questions: List[Dict[str, Any]] = []
    for q in merged:
        exp_text = q["explanation"]
        if q.get("_has_explicit_exp"):
            exp_counts["curated"] += 1
        else:
            norm_q = normalize_for_dedup(q["question"])
            cached_entry = cache.get(norm_q)
            cached_exp = (
                cached_entry.get("explanation", "")
                if isinstance(cached_entry, dict)
                else (cached_entry if isinstance(cached_entry, str) else "")
            )
            if cached_exp and not is_placeholder_explanation(cached_exp):
                exp_text = clean_whitespace(cached_exp)
                exp_counts["ai_cached"] += 1
            else:
                exp_counts["placeholder"] += 1

        final_questions.append({
            "id": q["id"],
            "question": q["question"],
            "options": q["options"],
            "answer": q["answer"],
            "explanation": exp_text,
            "topic": q["topic"],
        })

    # Infer chapters automatically if config omitted them
    effective_chapters = list(chapters)
    if not effective_chapters and final_questions:
        inferred_topics: List[str] = []
        seen_t = set()
        for q in final_questions:
            t = q.get("topic") or "Kiến thức chung"
            if t not in seen_t:
                seen_t.add(t)
                inferred_topics.append(t)
        effective_chapters = [
            {"number": idx + 1, "topic": t, "shortTitle": t, "summary": ""}
            for idx, t in enumerate(inferred_topics)
        ]

    # Resolve study materials with priority:
    # 1. Explicit theoryFile or auto-detected ly_thuyet.{md,json,txt} in sourceDir
    # 2. Existing curated studyMaterials in data_file
    # 3. Auto-extracted materials from slides & study PDFs
    study_materials, material_notes = build_study_materials(
        {**subj_cfg, "chapters": effective_chapters},
        source_dir,
        all_files,
    )

    custom_theory_path: Optional[Path] = None
    if subj_cfg.get("theoryFile"):
        cand_path = ROOT_DIR / str(subj_cfg["theoryFile"])
        if not cand_path.exists():
            cand_path = source_dir / Path(str(subj_cfg["theoryFile"])).name
        if cand_path.exists():
            custom_theory_path = cand_path
    if custom_theory_path is None:
        for f in sorted(all_files, key=lambda p: p.name.lower()):
            if is_theory_file(f, subj_cfg):
                custom_theory_path = f
                break

    refs_by_topic = {m.get("topic"): m.get("referenceFiles", []) for m in study_materials if m.get("topic")}
    refs_by_num = {m.get("chapterNumber"): m.get("referenceFiles", []) for m in study_materials if m.get("chapterNumber") is not None}

    if custom_theory_path is not None:
        custom_materials = load_custom_theory_file(custom_theory_path, effective_chapters)
        if custom_materials:
            for item in custom_materials:
                fresh_refs = refs_by_topic.get(item.get("topic")) or refs_by_num.get(item.get("chapterNumber"))
                if fresh_refs and not item.get("referenceFiles"):
                    item["referenceFiles"] = fresh_refs
            study_materials = custom_materials
            material_notes = [f"Đã nạp lý thuyết chương từ tệp {custom_theory_path.name} ({len(custom_materials)} chương)."]
    elif data_file.exists():
        try:
            existing_payload = json.loads(data_file.read_text(encoding="utf-8"))
            existing_materials = existing_payload.get("studyMaterials")
            if (
                isinstance(existing_materials, list)
                and len(existing_materials) > 0
                and all(isinstance(item, dict) and item.get("curated") is True for item in existing_materials)
            ):
                for item in existing_materials:
                    fresh_refs = refs_by_topic.get(item.get("topic")) or refs_by_num.get(item.get("chapterNumber"))
                    if fresh_refs is not None:
                        item["referenceFiles"] = fresh_refs
                study_materials = existing_materials
                material_notes = ["Đã giữ nguyên nội dung lý thuyết biên soạn sẵn (curated) và cập nhật liên kết tệp tham khảo."]
        except Exception:
            pass

    existing_exam_sets: List[Dict[str, Any]] = []
    if data_file.exists():
        try:
            existing_data_for_sets = json.loads(data_file.read_text(encoding="utf-8"))
            raw_sets = existing_data_for_sets.get("examSets")
            if isinstance(raw_sets, list) and len(raw_sets) > 0:
                existing_exam_sets = raw_sets
                material_notes.append(f"Đã giữ nguyên {len(existing_exam_sets)} bộ đề thi riêng các kỳ trước (examSets).")
        except Exception:
            pass

    output_payload: Dict[str, Any] = {
        "subjectCode": code,
        "subjectName": subj_cfg["name"],
        "studyMaterials": study_materials,
        "questions": final_questions,
    }
    if existing_exam_sets:
        output_payload["examSets"] = existing_exam_sets
    if existing_deleted_keys_list:
        output_payload["deletedQuestionKeys"] = existing_deleted_keys_list
        material_notes.append(
            f"Đã giữ nguyên {len(existing_deleted_keys_list)} câu hỏi đã xóa từ trang Admin (lọc bỏ {skipped_deleted} lần khớp khi đồng bộ)."
        )
    data_file.write_text(json.dumps(output_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    # Build report lines
    report_lines.append(f"=== Môn {code} ({subj_cfg['name']}) ===")
    report_lines.append(f"Tổng câu hỏi sau gộp & lọc trùng: {len(final_questions)}")
    report_lines.append(
        f"Giải thích đáp án: {exp_counts['curated']} biên soạn sẵn, "
        f"{exp_counts['ai_cached']} từ bộ nhớ AI, "
        f"{exp_counts['placeholder']} chưa có giải thích chi tiết"
    )
    report_lines.append("Chi tiết từng nguồn câu hỏi:")
    for st in file_stats:
        dups = dup_counts.get(st["file"], 0)
        note = f" | Ghi chú: {st['note']}" if st.get("note") else ""
        report_lines.append(
            f"  - {st['file']} ({st['type']}): trích {st['extracted']}, trùng bị lọc {dups}, bỏ qua do thiếu/mơ hồ {st['skipped']}{note}"
        )

    chap_dist = Counter(q["topic"] for q in final_questions)
    report_lines.append("Phân bổ câu hỏi theo chương:")
    for ch in effective_chapters:
        report_lines.append(f"  - {ch['topic']}: {chap_dist.get(ch['topic'], 0)} câu")

    report_lines.append("Tài liệu học đã tích hợp:")
    for mn in material_notes:
        report_lines.append(f"  - {mn}")

    subject_meta: Dict[str, Any] = {
        "code": code,
        "name": subj_cfg["name"],
        "description": subj_cfg["description"],
        "dataFile": subj_cfg["dataFile"],
        "questionCount": len(final_questions),
    }
    chap_count = len(effective_chapters) or len(study_materials)
    if chap_count > 0:
        subject_meta["chapterCount"] = chap_count
    if study_materials:
        subject_meta["hasStudyMaterials"] = True

    return subject_meta, report_lines


def main() -> int:
    if not CONFIG_PATH.exists():
        print(f"Không tìm thấy tệp cấu hình: {CONFIG_PATH}", file=sys.stderr)
        return 1

    cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    ai_cache = load_ai_cache()
    subjects_out: List[Dict[str, Any]] = []
    all_report_lines: List[str] = [
        f"Báo cáo cập nhật dữ liệu ôn thi — {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "=" * 72,
    ]

    for subj_cfg in cfg.get("subjects", []):
        meta, lines = sync_subject(subj_cfg, ai_cache=ai_cache)
        subjects_out.append(meta)
        all_report_lines.extend(lines)
        all_report_lines.append("")

    index_path = ROOT_DIR / cfg.get("subjectsIndexFile", "data/subjects.json")
    existing_mock_cfg: Dict[str, Dict[str, int]] = {}
    if index_path.exists():
        try:
            old_index = json.loads(index_path.read_text(encoding="utf-8"))
            for old_s in old_index.get("subjects", []):
                if not isinstance(old_s, dict) or not old_s.get("code"):
                    continue
                kept: Dict[str, int] = {}
                for field in ("mockQuestionCount", "mockDurationMinutes"):
                    val = old_s.get(field)
                    if isinstance(val, int) and val > 0:
                        kept[field] = val
                if kept:
                    existing_mock_cfg[str(old_s["code"]).strip()] = kept
        except Exception:
            pass

    for meta in subjects_out:
        code_key = str(meta.get("code", "")).strip()
        prev = existing_mock_cfg.get(code_key, {})
        for field in ("mockQuestionCount", "mockDurationMinutes"):
            if field in prev and field not in meta:
                meta[field] = prev[field]

    index_path.write_text(
        json.dumps({"subjects": subjects_out}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    report_text = "\n".join(all_report_lines)
    REPORT_PATH.write_text(report_text, encoding="utf-8")
    print(report_text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
