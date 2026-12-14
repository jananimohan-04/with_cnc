"""Argus AI: our own voice-to-text and form filling, on our own computer. No outside company, no internet needed after the setup.

  GET  /health                       is it running (no key needed, says nothing else)
  GET  /v1/models                    checks the key
  POST /v1/audio/transcriptions      a sound file -> { text }                 (same shape as OpenAI / Groq)
  POST /v1/chat/completions          a question -> an answer, also streamed   (same shape as OpenAI / Groq)
  POST /v1/extract                   a spoken sentence -> the fields of a form
  /v1/training ...                   the words, corrections and examples people taught

Settings are in .env (see README.md). Everything except /health needs the key."""
import gc
import io
import json
import os
import re
import secrets
import threading
import time
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read_env() -> None:
    try:
        for line in (HERE / ".env").read_text(encoding="utf-8").splitlines():
            k, sep, v = line.partition("=")
            if sep and not k.strip().startswith("#"):
                os.environ.setdefault(k.strip(), v.strip().strip('"'))
    except FileNotFoundError:
        pass


read_env()

from fastapi import Body, Depends, FastAPI, File, Form, Header, HTTPException, UploadFile   # noqa: E402
from fastapi.middleware.cors import CORSMiddleware                                                    # noqa: E402
from fastapi.responses import JSONResponse, StreamingResponse                                         # noqa: E402
from pydantic import BaseModel, Field                                                                 # noqa: E402

import training                                                                                       # noqa: E402
from language import by_part, day, digits_for_words, in_sentence, nearest, number, only_said, was_said, without_filler                                 # noqa: E402

HOST = os.environ.get("ARGUS_HOST", "127.0.0.1")
PORT = int(os.environ.get("ARGUS_PORT", "8765"))
THREADS = int(os.environ.get("ARGUS_THREADS", str(max(2, min(6, (os.cpu_count() or 4) // 2)))))
IDLE = float(os.environ.get("ARGUS_IDLE_MINUTES", "10")) * 60       # an unused model leaves the memory
CONTEXT = int(os.environ.get("ARGUS_CONTEXT", "4096"))              # tokens the text model can read at once
GPU = os.environ.get("ARGUS_GPU", "0") == "1"
VOICE_DIR = os.environ.get("ARGUS_VOICE_MODEL", str(HERE / "models" / "voice"))
MAX_SOUND = 20 * 1024 * 1024
ORIGINS = [o.strip() for o in os.environ.get("ARGUS_ORIGINS", ",".join([
    "https://with-cnc.vercel.app", "http://localhost:5173", "http://127.0.0.1:5173", "http://tauri.localhost", "https://tauri.localhost",
    "tauri://localhost", "https://localhost", "capacitor://localhost"])).split(",") if o.strip()]


def the_key() -> str:
    if os.environ.get("ARGUS_KEY"):
        return os.environ["ARGUS_KEY"]
    f = training.DATA / "key.txt"
    if not f.exists():
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("argus-" + secrets.token_urlsafe(24), encoding="utf-8")
    return f.read_text(encoding="utf-8").strip()


KEY = the_key()


def text_model_path() -> str:
    if os.environ.get("ARGUS_TEXT_MODEL"):
        return os.environ["ARGUS_TEXT_MODEL"]
    return str(HERE / "models" / "text" / (HERE / "models" / "text" / "name.txt").read_text(encoding="utf-8").strip())


class Model:
    """Loaded when first needed, one request at a time, and put away when nobody used it for a while."""

    def __init__(self, load):
        self.load, self.it, self.used, self.lock = load, None, 0.0, threading.Lock()

    def __enter__(self):
        self.lock.acquire()
        try:
            if self.it is None:
                self.it = self.load()
            return self.it
        except BaseException:
            self.lock.release()
            raise

    def __exit__(self, *_):
        self.used = time.monotonic()
        self.lock.release()

    def rest(self):
        if self.it is not None and time.monotonic() - self.used > IDLE and self.lock.acquire(blocking=False):
            try:
                self.it = None
                gc.collect()
            finally:
                self.lock.release()


def load_voice():
    from faster_whisper import WhisperModel
    return WhisperModel(VOICE_DIR, device="cuda" if GPU else "cpu", compute_type="float16" if GPU else "int8", cpu_threads=THREADS)


def load_text():
    from llama_cpp import Llama
    return Llama(model_path=text_model_path(), n_ctx=CONTEXT, n_threads=THREADS, n_gpu_layers=-1 if GPU else 0, verbose=False)


VOICE, TEXT = Model(load_voice), Model(load_text)


def caretaker():
    while True:
        time.sleep(30)
        VOICE.rest()
        TEXT.rest()


threading.Thread(target=caretaker, daemon=True).start()

app = FastAPI(title="Argus AI", docs_url=None, redoc_url=None, openapi_url=None)


# allow_private_network: Chrome asks this before a website may talk to a program on the same computer; only the listed sites get a yes
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
                   allow_headers=["authorization", "content-type", "x-company"], max_age=600, allow_private_network=True)


@app.exception_handler(HTTPException)
async def readable(_req, e: HTTPException):
    return JSONResponse({"error": {"message": str(e.detail)}}, status_code=e.status_code)


def signed(authorization: str = Header("")) -> None:
    if not secrets.compare_digest(authorization.removeprefix("Bearer ").strip().encode(), KEY.encode()):
        raise HTTPException(401, "The Argus AI key is wrong.")


def company(x_company: str = Header("")) -> str:
    return training.company_id(x_company)


SAFE = [Depends(signed)]


@app.get("/health")
def health():
    return {"ok": True, "name": "Argus AI"}


@app.get("/v1/models", dependencies=SAFE)
def models():
    return {"data": [{"id": "argus-voice", "ready": Path(VOICE_DIR, "model.bin").exists()}, {"id": "argus-text", "ready": text_ready()}]}


def text_ready() -> bool:
    try:
        return Path(text_model_path()).exists()
    except OSError:
        return False


# ---------- voice -> text ----------

@app.post("/v1/audio/transcriptions", dependencies=SAFE)
def transcribe(file: UploadFile = File(...), language: str = Form("en"), prompt: str = Form(""), co: str = Depends(company)):
    data = file.file.read(MAX_SOUND + 1)
    if not data or len(data) > MAX_SOUND:
        raise HTTPException(400, "The recording is empty or too long.")
    lang = "ta" if language == "ta" else "en"
    words = training.load(co)["words"]
    start = time.monotonic()
    try:
        with VOICE as m:
            from faster_whisper.audio import decode_audio
            wave = decode_audio(io.BytesIO(data))
            long = len(wave) / 16000
            if lang == "ta" and dict(m.detect_language(wave)[2]).get("en", 0) > 0.8:
                lang = "en"                       # clearly English although Tamil is chosen: forced Tamil would be nonsense
            # `hotwords` makes the taught names more likely; the newest ones first, the model reads only a few
            parts, _info = m.transcribe(wave, language=lang, beam_size=3, temperature=[0, 0.4], condition_on_previous_text=False,
                                        hotwords=", ".join(x for x in (", ".join(reversed(words[-60:]))[:300], training.squash(prompt)[:300]) if x) or None, vad_filter=False,
                                        no_repeat_ngram_size=6, max_new_tokens=int(min(220, 30 + long * 30)))
            # leave out noise, and text that goes round in circles
            parts = [p for p in parts if not (p.no_speech_prob > 0.6 and p.avg_logprob < -0.6) and p.compression_ratio < 2.8]
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"The voice model failed: {type(e).__name__}") from e
    text = training.correct(co, re.sub(r"\s+", " ", "".join(p.text for p in parts)).strip())
    return {"text": text, "seconds": round(time.monotonic() - start, 2)}


@app.post("/v1/warm", dependencies=SAFE)
def warm():
    """Loads both models in the background, so that the first sentence does not have to wait for them."""
    def go():
        for model in (VOICE, TEXT):
            try:
                with model:
                    pass
            except Exception as e:      # the real request reports it
                print("Argus AI: a model could not be loaded:", type(e).__name__, flush=True)
    threading.Thread(target=go, daemon=True).start()
    return {"ok": True}


# ---------- questions ----------

@app.post("/v1/chat/completions", dependencies=SAFE)
def chat(b: dict = Body(...)):
    msgs = [{"role": m["role"], "content": str(m.get("content") or "")} for m in b.get("messages", [])
            if isinstance(m, dict) and m.get("role") in ("system", "user", "assistant")]
    if not msgs:
        raise HTTPException(400, "Nothing to answer.")
    want = max(16, min(int(b.get("max_tokens") or 500), CONTEXT // 3))
    room = CONTEXT - want - 64
    if sum(len(m["content"]) for m in msgs) > room * 40:          # far too long: do not even count
        raise HTTPException(413, f"Request too large: limit {CONTEXT} tokens.")
    opts = {"max_tokens": want, "temperature": float(b.get("temperature") if b.get("temperature") is not None else 0.3)}
    if (b.get("response_format") or {}).get("type") == "json_object":
        opts["response_format"] = {"type": "json_object"}
    with TEXT as m:
        used = sum(len(m.tokenize(x["content"].encode(), add_bos=False)) + 8 for x in msgs)
        if used > room:
            raise HTTPException(413, f"Request too large: limit {CONTEXT} tokens, requested {used + want}.")
        if not b.get("stream"):
            return m.create_chat_completion(msgs, **opts)

    def pieces():
        with TEXT as m2:
            for c in m2.create_chat_completion(msgs, stream=True, **opts):
                yield f"data: {json.dumps(c, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"
    return StreamingResponse(pieces(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


# ---------- a sentence -> the fields of a form ----------

class FieldSpec(BaseModel):
    key: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,39}$")
    label: str = Field(max_length=80)
    type: str = Field("text", pattern="^(text|number|date|list)$")
    options: list[str] = Field(default_factory=list, max_length=10000)
    known_only: bool = False                    # only a value from `options` is allowed
    fields: list["FieldSpec"] = Field(default_factory=list, max_length=15)


class ExtractIn(BaseModel):
    form: str = Field(min_length=1, max_length=60)
    text: str = Field(min_length=1, max_length=1500)
    today: str = ""
    fields: list[FieldSpec] = Field(min_length=1, max_length=25)


def schema(fields: list[FieldSpec], depth: int = 0) -> dict:
    props = {}
    for f in fields:
        if f.type == "list" and depth == 0:
            props[f.key] = {"type": "array", "items": schema(f.fields, 1), "minItems": 0, "maxItems": 12}
        else:
            props[f.key] = {"type": "string", "maxLength": 120}
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


def describe(fields: list[FieldSpec]) -> str:
    out = []
    for f in fields:
        what = {"number": "a number", "date": "the day, in the same words as said", "text": "text"}.get(f.type, "")
        if f.type == "list":
            what = "a list, one entry for each, with: " + "; ".join(f"{x.key} = {x.label}" for x in f.fields)
        out.append(f"- {f.key}: {f.label} ({what})")
    return "\n".join(out)


def shape(values: dict, fields: list[FieldSpec]) -> dict:
    """An example in the exact shape of the form, also when the form changed since it was taught."""
    out = {}
    for f in fields:
        v = values.get(f.key)
        if f.type == "list":
            out[f.key] = [shape(x, f.fields) for x in v if isinstance(x, dict)] if isinstance(v, list) else []
        else:
            out[f.key] = "" if v is None else str(v)
    return out


def tidy(raw: dict, fields: list[FieldSpec], text: str, taught: str, today: date, unsure: list[str], at: str = "") -> dict:
    out = {}
    for f in fields:
        v, name = raw.get(f.key), f"{at}{f.key}"
        if f.type == "list":
            rows = []
            for x in v if isinstance(v, list) else []:
                look: list[str] = []
                r = tidy(x, f.fields, text, taught, today, look, f"{name}.{len(rows)}.") if isinstance(x, dict) else {}
                if any(y not in ("", None) for y in r.values()):
                    rows.append(r)
                    unsure += look
            out[f.key] = rows
            continue
        v = training.squash("" if v is None else str(v))
        if v.lower() in ("", "none", "null", "n/a", "-", "unknown", "not mentioned", "not specified"):
            out[f.key] = ""
            continue
        if f.type == "number":
            n = number(v)
            out[f.key] = "" if n is None else n
            if n is not None and not re.search(rf"(?<!\d){re.escape(str(n))}(?!\d)", digits_for_words(text).replace(",", "")) and number(text) != n:
                out[f.key] = ""                             # a number nobody said
                unsure.append(name)
        elif f.type == "date":
            out[f.key] = day(v, today)
            if not out[f.key]:
                unsure.append(name)
        else:
            # the model must not make things up or copy from an example: the value has to be in what was said, or be what was
            # taught for this very sentence
            said = v if taught and was_said(v, taught) else without_filler(only_said(v, text))
            best, sure = nearest(said, f.options) if said else ("", 0)
            if sure < 76:
                best, sure = by_part(said, f.options), 80 if said else 0
            if not best and not at and f.options:            # e.g. the customer, in other letters than in the list
                best, sure = in_sentence(text, f.options), 80
            if best:
                out[f.key] = best
                if sure < 92:
                    unsure.append(name)
            else:
                out[f.key] = "" if f.known_only and f.options else said
                if f.options:
                    unsure.append(name)                      # a new name, or none found: the person should look at it
    if at:
        # "100 flange" as the product and no quantity: the number belongs to the quantity
        nums = [f.key for f in fields if f.type == "number"]
        first = next((f for f in fields if f.type == "text"), None)
        m = re.match(r"(\d+(?:\.\d+)?)\s+(.+)", str(out.get(first.key, ""))) if first and len(nums) == 1 and out.get(nums[0]) == "" else None
        if m:
            out[nums[0]] = number(m[1])
            best, sure = nearest(m[2], first.options)
            out[first.key] = best if sure >= 76 else m[2]
        # small talk is not a line of the form
        if first and not out.get(first.key) and not any(out.get(k) not in ("", None) for k in nums):
            return {}
    return out


def exists(values, path: str) -> bool:
    for k in path.split("."):
        if isinstance(values, list):
            if int(k) >= len(values):
                return False
            values = values[int(k)]
        elif isinstance(values, dict) and k in values:
            values = values[k]
        else:
            return False
    return True


@app.post("/v1/extract", dependencies=SAFE)
def extract(b: ExtractIn, co: str = Depends(company)):
    text = digits_for_words(training.correct(co, training.squash(b.text)))
    try:
        today = date.fromisoformat(b.today[:10])
    except ValueError:
        today = date.today()
    examples = training.similar_examples(co, b.form, text)
    system = (f"You fill in the form \"{b.form}\" of a factory's software from one spoken sentence (English, Tamil or a mix).\n"
              f"Fields:\n{describe(b.fields)}\n"
              "Copy names and products as they were said. Leave a field \"\" when it was not said. Never invent anything. Reply with JSON only.")
    msgs = [{"role": "system", "content": system}]
    for e in examples:
        msgs += [{"role": "user", "content": e["text"]}, {"role": "assistant", "content": json.dumps(shape(e["values"], b.fields), ensure_ascii=False)}]
    msgs.append({"role": "user", "content": text})
    start = time.monotonic()
    try:
        with TEXT as m:
            r = m.create_chat_completion(msgs, temperature=0, max_tokens=500, response_format={"type": "json_object", "schema": schema(b.fields)})
        raw = json.loads(r["choices"][0]["message"]["content"])
    except json.JSONDecodeError as e:
        raise HTTPException(422, "The sentence was too long. Please say it in shorter parts.") from e
    except Exception as e:
        raise HTTPException(500, f"The text model failed: {type(e).__name__}") from e
    unsure: list[str] = []
    values = tidy(raw if isinstance(raw, dict) else {}, b.fields, text, " ".join(json.dumps(e["values"], ensure_ascii=False) for e in examples if e["text"].lower() == text.lower()), today, unsure)
    unsure = [u for u in unsure if exists(values, u)]
    return {"text": text, "values": values, "unsure": unsure, "seconds": round(time.monotonic() - start, 2)}


# ---------- training ----------

def shown(d: dict, co: str) -> dict:
    return {**d, "recordings": len(training.recordings(co))}


@app.get("/v1/training", dependencies=SAFE)
def get_training(co: str = Depends(company)):
    return shown(training.load(co), co)


@app.post("/v1/training/words", dependencies=SAFE)
def post_words(words: list[str] = Body(..., embed=True, max_length=2000), co: str = Depends(company)):
    return shown(training.add_words(co, words), co)


@app.post("/v1/training/corrections", dependencies=SAFE)
def post_correction(heard: str = Body(..., max_length=200), right: str = Body(..., max_length=200), co: str = Depends(company)):
    return shown(training.add_correction(co, heard, right), co)


@app.post("/v1/training/sentence", dependencies=SAFE)
def post_sentence(heard: str = Form(..., max_length=1500), right: str = Form(..., max_length=1500), language: str = Form("en"),
                  file: UploadFile | None = File(None), co: str = Depends(company)):
    """A sentence that was heard, and what was really said: the wrong parts become corrections."""
    learned = training.differences(heard, right)
    for wrong, good in learned:
        training.add_correction(co, wrong, good)
    kept = False
    if file is not None:
        data = file.file.read(MAX_SOUND + 1)
        kept = len(data) <= MAX_SOUND and training.add_recording(co, data, right, "ta" if language == "ta" else "en")
    return {**shown(training.load(co), co), "learned": [{"heard": a, "right": b} for a, b in learned], "kept": kept}


@app.post("/v1/training/examples", dependencies=SAFE)
def post_example(form: str = Body(..., max_length=60), text: str = Body(..., max_length=1500), values: dict = Body(...), co: str = Depends(company)):
    if len(json.dumps(values)) > 6000:
        raise HTTPException(400, "This example is too long.")
    return shown(training.add_example(co, form, text, values), co)


@app.post("/v1/training/keep-recordings", dependencies=SAFE)
def post_keep(on: bool = Body(..., embed=True), co: str = Depends(company)):
    return shown(training.keep_recordings(co, on), co)


@app.delete("/v1/training/recordings", dependencies=SAFE)
def delete_recordings(co: str = Depends(company)):
    training.delete_recordings(co)
    return shown(training.load(co), co)


@app.delete("/v1/training/{kind}", dependencies=SAFE)
def delete_item(kind: str, item: str, co: str = Depends(company)):
    return shown(training.remove(co, kind, item), co)


if __name__ == "__main__":
    import uvicorn
    print(f"\n  Argus AI is running on http://{HOST}:{PORT}\n  Address for Link AI APIs: http://{HOST}:{PORT}/v1\n  Key: {KEY}\n\n  Keep this window open. Close it to stop.\n", flush=True)
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
