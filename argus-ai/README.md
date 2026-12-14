# Argus AI

Our own voice-to-text and form filling. It runs on your own computer with open models. No key from another company, no cost per use.

## Start on Windows

1. Double-click `start-argus-ai.bat`. The first start downloads about 2 GB.
2. The window shows an **Address** and a **Key**. Keep the window open while you use it.
3. In Argus: **Link AI APIs** > provider **Argus AI (own)** > paste the key > **Link API**.
4. If Chrome asks to let the site reach this device or your local network, choose **Allow**.

## What is where

| Folder | What | Back up? |
|---|---|---|
| `data/` | Your key and everything you taught, one folder for each company | Yes |
| `models/` | The downloaded models | No, they can be downloaded again |

## Move to a server

1. Install Python 3.11 or newer. Copy this folder without `.venv`.
2. `python -m venv .venv`, `.venv/bin/pip install -r requirements.txt`, then download bigger models:
   - Voice: `ARGUS_VOICE_REPO=Systran/faster-whisper-large-v3` (better Tamil)
   - Text: `ARGUS_TEXT_REPO` and `ARGUS_TEXT_FILE`, any instruct model in GGUF form. Check its licence.
   - `.venv/bin/python download_models.py`
3. Keep `ARGUS_HOST=127.0.0.1` and put nginx or Caddy with **https** in front of it.
4. In Link AI APIs use `https://your-address/v1` as the address.

One key opens the data of every company on this service. Give it only to people you trust, or run one service for each company.

## Settings (`.env`, all optional)

| Name | Default | Meaning |
|---|---|---|
| `ARGUS_KEY` | made on the first start | The key |
| `ARGUS_HOST`, `ARGUS_PORT` | `127.0.0.1`, `8765` | Where it listens |
| `ARGUS_ORIGINS` | the Argus site and apps | Websites that may use it, with commas between |
| `ARGUS_THREADS` | half of the processor | More is faster, but slows other programs |
| `ARGUS_CONTEXT` | `4096` | How much the text model reads at once. More needs more memory |
| `ARGUS_IDLE_MINUTES` | `10` | An unused model leaves the memory after this time |
| `ARGUS_GPU` | `0` | `1` with an NVIDIA card. Needs the CUDA build of llama-cpp-python |
| `ARGUS_VOICE_MODEL`, `ARGUS_TEXT_MODEL` | `models/` | Use a model from another place |
