"""Small language helpers that need no model: Tamil numbers, dates, and comparing names by how they sound.

Tamil script does not tell g from k, b from p or d from t, so a name heard in Tamil ("ஆர்கஸ்") and the name in the
ERP ("Argus") are first turned into the same simple sound form ("arkas") and then compared."""
import re
from datetime import date, timedelta

from rapidfuzz import fuzz

VOWELS = dict(zip("அஆஇஈஉஊஎஏஐஒஓஔ", ["a", "a", "i", "i", "u", "u", "e", "e", "ai", "o", "o", "au"]))
SIGNS = dict(zip("ாிீுூெேைொோௌ", ["a", "i", "i", "u", "u", "e", "e", "ai", "o", "o", "au"]))
LETTERS = dict(zip("கஙசஞடணதநபமயரலவழளறனஜஷஸஹ",
                   ["k", "n", "s", "n", "t", "n", "t", "n", "p", "m", "y", "r", "l", "v", "l", "l", "r", "n", "j", "s", "s", "h"]))
PULLI = "்"


def latin(text: str) -> str:
    out, i = [], 0
    while i < len(text):
        c = text[i]
        if c in LETTERS:
            nxt = text[i + 1] if i + 1 < len(text) else ""
            out.append(LETTERS[c])
            if nxt == PULLI:
                i += 1
            elif nxt in SIGNS:
                out.append(SIGNS[nxt])
                i += 1
            else:
                out.append("a")
        else:
            out.append(VOWELS.get(c, c))
        i += 1
    return "".join(out)


_FOLD = [("ph", "f"), ("nge", "ns"), ("sh", "s"), ("ch", "s"), ("th", "t"), ("dh", "t"), ("ck", "k"), ("ee", "i"), ("oo", "u"), ("x", "ks"),
         ("g", "k"), ("q", "k"), ("c", "k"), ("b", "p"), ("f", "p"), ("d", "t"), ("z", "s"), ("j", "s"), ("w", "v")]


def sound(text: str) -> str:
    t = latin(text.replace("ஃ", "").replace("ட்ச", "க்ச")).lower()
    for a, b in _FOLD:
        t = t.replace(a, b)
    t = re.sub(r"[^a-z0-9஀-௿ ]+", " ", t)
    t = re.sub(r"(.)\1+", lambda m: m.group(0) if m.group(1).isdigit() else m.group(1), t)
    return re.sub(r"\s+", " ", t).strip()


GENERIC = {sound(w) for w in ("private limited pvt ltd llp company co and the engineering engineers industries industry enterprises "
                              "enterprise technologies technology tech works india solutions").split()}


def _core(s: str) -> str:
    return " ".join(w for w in s.split() if w not in GENERIC) or s


def nearest(name: str, options: list[str]) -> tuple[str, float]:
    """The option that sounds most like `name`, and how sure that is (0-100)."""
    said = sound(name)
    if not said or not options:
        return "", 0
    best, top = "", 0.0
    for o in options:
        s = sound(o)
        if not s:
            continue
        score = 100.0 if s == said else max(fuzz.ratio(said, s), fuzz.ratio(_core(said), _core(s)) - 2)
        if score > top:
            best, top = o, score
    return best, top


def _same(a: str, b: str) -> bool:
    """One word against another, both in sound form; endings may differ ("shaft" / "shafts", "kampeni" / "kampenikku")."""
    if a == b:
        return True
    if min(len(a), len(b)) < 3:
        return False
    return fuzz.ratio(a, b) >= 80 or (min(len(a), len(b)) >= 4 and (a.startswith(b) or b.startswith(a)))


def only_said(value: str, text: str) -> str:
    """The value without the words that do not occur in what was said (a small model sometimes adds some)."""
    heard = sound(text).split()
    return " ".join(w for w in value.split() if (s := sound(w)) and all(any(_same(p, h) for h in heard) for p in s.split()))


def was_said(value: str, text: str) -> bool:
    return bool(only_said(value, text))


FILLER = {sound(w) for w in "venum vendum வேணும் வேண்டும் need needs want wants please enquiry from for the a of and is are".split()}


def without_filler(value: str) -> str:
    """A value that is only small talk ("venum") is nothing."""
    return value if any(w not in FILLER for w in sound(value).split()) else ""


def by_part(name: str, options: list[str]) -> str:
    """"Titan" -> "Titan Precision", but only when exactly one option has all the words that were said."""
    said = [w for w in _core(sound(name)).split() if w not in FILLER]
    if not said or not any(len(w) >= 3 for w in said):
        return ""
    hits = {o for o in options if all(any(_same(w, x) for x in sound(o).split()) for w in said)}
    return hits.pop() if len(hits) == 1 else ""


def in_sentence(text: str, options: list[str]) -> str:
    """The one option whose own name (without "Pvt Ltd", "Engineering"...) occurs in the sentence; '' when none or several."""
    heard = sound(text).split()
    best, top = [], 0.0
    for o in dict.fromkeys(options):
        own = _core(sound(o)).split()
        if not own or not any(_same(own[0], h) for h in heard) or (len(own[0]) < 3 and own[0] not in heard):
            continue
        score = sum(any(_same(w, h) for h in heard) for w in own) / len(own)
        if score > top:
            best, top = [o], score
        elif score == top:
            best.append(o)
    return best[0] if len(best) == 1 and top >= 0.5 else ""


TAMIL_NUMBERS = {
    "ஒன்று": 1, "ஒரு": 1, "இரண்டு": 2, "ரெண்டு": 2, "மூன்று": 3, "மூணு": 3, "நான்கு": 4, "நாலு": 4, "ஐந்து": 5, "அஞ்சு": 5,
    "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "ஒம்பது": 9, "பத்து": 10, "பதினைந்து": 15, "இருபது": 20, "இருபத்தைந்து": 25,
    "முப்பது": 30, "நாற்பது": 40, "ஐம்பது": 50, "அம்பது": 50, "அறுபது": 60, "எழுபது": 70, "எழுபத்தைந்து": 75, "எண்பது": 80,
    "தொண்ணூறு": 90, "நூறு": 100, "நூற்றைம்பது": 150, "இருநூறு": 200, "இருநூற்றைம்பது": 250, "முன்னூறு": 300, "நானூறு": 400,
    "ஐநூறு": 500, "ஐந்நூறு": 500, "அறுநூறு": 600, "எழுநூறு": 700, "எண்ணூறு": 800, "தொள்ளாயிரம்": 900, "ஆயிரம்": 1000,
    "இரண்டாயிரம்": 2000, "ஐயாயிரம்": 5000, "பத்தாயிரம்": 10000,
}


def digits_for_words(text: str) -> str:
    return re.sub(r"[஀-௿]+", lambda m: str(TAMIL_NUMBERS.get(m.group(0), m.group(0))), text)


ENGLISH_NUMBERS = dict(zip(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen "
    "twenty thirty forty fifty sixty seventy eighty ninety".split(), list(range(20)) + list(range(20, 100, 10))))


def number(value) -> float | int | None:
    """50, "1,200", "fifty", "two hundred and fifty", "ஐம்பது" -> a number."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return value
    t = digits_for_words(str(value)).lower().replace(",", "")
    m = re.search(r"-?\d+(?:\.\d+)?", t)
    if m:
        n = float(m.group(0))
        return int(n) if n.is_integer() else n
    total, part, found = 0, 0, False
    for w in re.findall(r"[a-z]+", t):
        if w in ENGLISH_NUMBERS:
            part += ENGLISH_NUMBERS[w]; found = True
        elif w == "hundred":
            part = max(part, 1) * 100; found = True
        elif w in ("thousand", "lakh", "lakhs"):
            total += max(part, 1) * (1000 if w == "thousand" else 100000); part = 0; found = True
    return total + part if found else None


DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
TA_DAYS = ["திங்க", "செவ்வா", "புத", "வியாழ", "வெள்ளி", "சனி", "ஞாயி"]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
TA_MONTHS = ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"]


def day(value: str, today: date) -> str:
    """"tomorrow", "next Friday", "20th December", "நாளை", "in 5 days", 2026-12-20, 20/12/2026 -> yyyy-mm-dd ('' if not clear)."""
    t = digits_for_words(str(value or "")).lower().strip()
    if not t:
        return ""
    try:
        m = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", t)
        if m:
            return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
        m = re.search(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})", t)     # day first, as in India
        if m:
            y = int(m[3])
            return date(y + 2000 if y < 100 else y, int(m[2]), int(m[1])).isoformat()
        for i in range(12):
            en = re.search(rf"\b{MONTHS[i]}[a-z]*\b", t)
            if en or TA_MONTHS[i] in t:
                d = re.search(r"\b(\d{1,2})\b", t) or re.search(r"(\d{1,2})(?=st|nd|rd|th)", t)
                y = re.search(r"\b(20\d\d)\b", t)
                if d:
                    out = date(int(y[1]) if y else today.year, i + 1, int(d[1]))
                    return (out if y or out >= today else out.replace(year=out.year + 1)).isoformat()
    except ValueError:
        return ""
    if "day after tomorrow" in t or "நாளை மறு" in t or "நாளன்னைக்கு" in t:
        return (today + timedelta(days=2)).isoformat()
    if "tomorrow" in t or "நாளை" in t or "நாளைக்கு" in t:
        return (today + timedelta(days=1)).isoformat()
    if "yesterday" in t or "நேற்று" in t:
        return (today - timedelta(days=1)).isoformat()
    if "today" in t or "இன்று" in t or "இன்னைக்கு" in t:
        return today.isoformat()
    m = re.search(r"(\d+)\s*(day|week|month|நாள்|நாட்கள்|வார|மாத)", t)
    if m:
        n = int(m[1]) * {"week": 7, "வார": 7, "month": 30, "மாத": 30}.get(m[2], 1)
        return (today + timedelta(days=n)).isoformat() if n <= 3660 else ""
    for i in range(7):
        if DAYS[i] in t or TA_DAYS[i] in t:
            return (today + timedelta(days=(i - today.weekday()) % 7 or 7)).isoformat()
    if "next week" in t or "அடுத்த வார" in t:
        return (today + timedelta(days=7)).isoformat()
    return ""
