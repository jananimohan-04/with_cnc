"""Downloads the two open models into ./models (once). Bigger ones for a server: see README.md."""
import os
from pathlib import Path
from huggingface_hub import hf_hub_download, snapshot_download

HERE = Path(__file__).resolve().parent
VOICE = os.environ.get("ARGUS_VOICE_REPO", "Systran/faster-whisper-small")
TEXT_REPO = os.environ.get("ARGUS_TEXT_REPO", "Qwen/Qwen2.5-1.5B-Instruct-GGUF")
TEXT_FILE = os.environ.get("ARGUS_TEXT_FILE", "qwen2.5-1.5b-instruct-q4_k_m.gguf")

print("Voice model:", VOICE, flush=True)
snapshot_download(VOICE, local_dir=HERE / "models" / "voice")
print("Text model:", TEXT_FILE, flush=True)
path = hf_hub_download(TEXT_REPO, TEXT_FILE, local_dir=HERE / "models" / "text")
(HERE / "models" / "text" / "name.txt").write_text(Path(path).name, encoding="utf-8")
print("Ready.")
