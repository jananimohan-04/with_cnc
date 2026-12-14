"""What the people taught, per company: words, corrections, examples and (only if allowed) voice recordings.
Kept as plain files in ./data/<company>/ so they are easy to back up and to move to another server."""
import difflib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

from rapidfuzz import fuzz, process

from language import sound

DATA = Path(os.environ.get("ARGUS_DATA", Path(__file__).resolve().parent / "data"))
LOCK = threading.RLock()
EMPTY = {"words": [], "corrections": [], "examples": [], "keepRecordings": False}
MAX = {"words": 2000, "corrections": 1000, "examples": 1000}


def company_id(raw: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", raw or "")[:64] or "default"


def folder(company: str) -> Path:
    return DATA / "companies" / company_id(company)


def load(company: str) -> dict:
    with LOCK:
        try:
            return {**EMPTY, **json.loads((folder(company) / "training.json").read_text(encoding="utf-8"))}
        except FileNotFoundError:
            return json.loads(json.dumps(EMPTY))


def save(company: str, data: dict) -> dict:
    with LOCK:
        where = folder(company)
        where.mkdir(parents=True, exist_ok=True)
        tmp = where / "training.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, where / "training.json")      # never leaves a half-written file
        return data


def squash(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def add_words(company: str, words: list[str]) -> dict:
    with LOCK:
        d = load(company)
        have = {w.lower() for w in d["words"]}
        for w in map(squash, words):
            if w and len(w) <= 80 and w.lower() not in have:
                d["words"].append(w)
                have.add(w.lower())
        d["words"] = d["words"][-MAX["words"]:]
        return save(company, d)


def add_correction(company: str, heard: str, right: str) -> dict:
    with LOCK:
        d = load(company)
        heard, right = squash(heard)[:120], squash(right)[:120]
        if heard and right and heard != right:
            d["corrections"] = [c for c in d["corrections"] if c["heard"].lower() != heard.lower()]
            d["corrections"].append({"id": uuid.uuid4().hex[:10], "heard": heard, "right": right})
            d["corrections"] = d["corrections"][-MAX["corrections"]:]
        return save(company, d)


def differences(heard: str, right: str) -> list[tuple[str, str]]:
    """The parts of a sentence that were heard wrongly: "fifty shops for ABC" / "fifty shafts for ABC" -> shops, shafts."""
    strip = ".,!?;:\"'"
    a = [w for w in (x.strip(strip) for x in squash(heard).split()) if w]
    b = [w for w in (x.strip(strip) for x in squash(right).split()) if w]
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, [w.lower() for w in a], [w.lower() for w in b], autojunk=False).get_opcodes():
        wrong, good = " ".join(a[i1:i2]), " ".join(b[j1:j2])
        # a very short word or a whole sentence is not a safe rule for the next time
        # (nor is a number: "100" heard for "200" must not change every 100 from now on)
        if op == "replace" and not re.search(r"\d", wrong + good) and len(wrong) > 2 and i2 - i1 <= 4 and j2 - j1 <= 5:
            out.append((wrong, good))
    return out


def correct(company: str, text: str) -> str:
    for c in sorted(load(company)["corrections"], key=lambda x: -len(x["heard"])):
        # \b does not work after Tamil vowel signs, so the neighbours are checked by hand
        rule = r"(?<![\w஀-௿])" + r"\s+".join(map(re.escape, c["heard"].split())) + r"(?![\w஀-௿])"
        text = re.sub(rule, lambda _m, good=c["right"]: good, text, flags=re.I)
    return text


def add_example(company: str, form: str, text: str, values: dict) -> dict:
    with LOCK:
        d = load(company)
        text = squash(text)[:600]
        if text and form:
            d["examples"] = [e for e in d["examples"] if not (e["form"] == form and e["text"].lower() == text.lower())]
            d["examples"].append({"id": uuid.uuid4().hex[:10], "form": form[:60], "text": text, "values": values})
            d["examples"] = d["examples"][-MAX["examples"]:]
        return save(company, d)


def similar_examples(company: str, form: str, text: str, n: int = 3) -> list[dict]:
    pool = [e for e in load(company)["examples"] if e["form"] == form]
    hits = process.extract(sound(text), {i: sound(e["text"]) for i, e in enumerate(pool)}, scorer=fuzz.token_set_ratio, limit=n)
    return [pool[i] for _s, _score, i in reversed(hits)]     # the most similar one last, next to the question


def remove(company: str, kind: str, item: str) -> dict:
    with LOCK:
        d = load(company)
        if kind == "words":
            d["words"] = [w for w in d["words"] if w != item]
        elif kind in ("corrections", "examples"):
            d[kind] = [x for x in d[kind] if x["id"] != item]
        return save(company, d)


def keep_recordings(company: str, on: bool) -> dict:
    with LOCK:
        d = load(company)
        d["keepRecordings"] = bool(on)
        return save(company, d)


def recordings(company: str) -> list[Path]:
    return sorted((folder(company) / "recordings").glob("*.wav"))


def add_recording(company: str, sound_bytes: bytes, text: str, lang: str) -> bool:
    if not load(company)["keepRecordings"] or not sound_bytes or not squash(text):
        return False
    where = folder(company) / "recordings"
    where.mkdir(parents=True, exist_ok=True)
    name = f"{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"
    (where / f"{name}.wav").write_bytes(sound_bytes)
    (where / f"{name}.json").write_text(json.dumps({"text": squash(text), "lang": lang}, ensure_ascii=False), encoding="utf-8")
    return True


def delete_recordings(company: str) -> None:
    where = folder(company) / "recordings"
    for f in where.glob("*"):
        if f.suffix in (".wav", ".json"):
            f.unlink(missing_ok=True)
