# ATC Simulator – Gemini Live Voice

Modern web client with a Node.js WebSocket bridge for Gemini Live. Speak into your mic, hear ATC, and practice phraseology with instant feedback.

## Prerequisites
- Node.js 18+
- Gemini API key

## Install
```bash
npm install
```

## Configure
Create a `.env` in project root:
```ini
HOST=0.0.0.0
PORT=3000
GEMINI_API_KEY=YOUR_KEY
GEMINI_LIVE_MODEL=gemini-2.0-flash-live-001
```

## Run
```bash
npm start
```
Open `http://localhost:3000`. Click the mic and grant permission.

## What you’ll see
- Next‑gen UI with glass header, animated background, and left‑side hero image.
- Status pill updates as the backend connects and streams.
- Transcript area shows recognized text when ASR is enabled.

## How it works
- Frontend (`public/app.js`):
  - Captures microphone audio, resamples to 16 kHz PCM16, sends to `/ws`.
  - Plays Gemini Live streamed audio at 24 kHz, with smooth scheduling.
  - Optional browser ASR using Hugging Face Transformers Whisper (`whisper-tiny.en`).
- Backend (`server.js`):
  - Accepts client WebSocket at `/ws`.
  - Bridges audio to Gemini Live via `@google/genai` `ai.live.connect`.
  - Forwards streamed audio back to the client as raw PCM16 (24 kHz).

## Customization
- Hero image: change `public/styles.css` `.bg-image` URL (currently `/atc_tower.jpg`).
- Overlay strength: tweak `.bg-image::after` gradient alphas.
- Image motion: adjust `animation: bgPan ...` and `@keyframes bgPan`.
- ASR model: change `Xenova/whisper-tiny.en` in `public/app.js`.

## Notes
- Input to Gemini Live is 16 kHz PCM16; output stream is 24 kHz PCM16.
- Ensure your API key has access to the chosen Live model.

References:
- https://ai.google.dev/gemini-api/docs/live#audio-to-audio
