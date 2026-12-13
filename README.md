# VOXEL — The Learning Voice AI

VOXEL is being developed as a voice-first learning system. Its Live Voice mode listens continuously while enabled, analyzes sound features in the browser, and stores only numerical summaries of recurring sound patterns. It does not save microphone audio or create transcripts in Live Voice mode.

## Current prototype

- Always-on microphone session after the user explicitly starts it and grants permission.
- Stage 1 learns A, E, I, O, U from the user's own microphone.
- Stage 2 unlocks only when all five vowel models exist, then learns a starter consonant set: M, S, F, L, R.
- Unsupervised clustering of recurring acoustic patterns; only numeric feature summaries and sample counts are sent to the server and persisted.
- No raw audio recordings are uploaded or stored by the live sound learner.
- VOXEL attempts to repeat learned vowel sounds using a simple synthesized oscillator filtered by the sound pattern it learned; it does not use a built-in speaking voice for Live Voice.
- Text chat powered by one Groq API key, with saved conversation memories.
- Server-side checks prevent the consonant stage from starting before all five vowels have been learned.
- Starter vowel practice buttons and a memory manager.

## Important: what it can and cannot learn yet

This is an early sound-pattern learner, not yet a complete speech-learning brain. It learns simple acoustic patterns for the five vowel examples the user supplies. Only after all five vowel models exist does the server unlock the starter consonant stage (M, S, F, L, R). It uses those patterns to make rough synthetic sound attempts. This is not yet reliable phoneme recognition, natural speech generation, or understanding of words. The sound it makes will likely be robotic and may not clearly resemble the user's sound yet.

The live microphone learner does not use speech-to-text. The existing text chat is a separate feature and requires Groq. Live sound-pattern learning itself does not require a Groq API key.

## Run locally

1. Install Node.js 20 or newer.
2. Set `GROQ_API_KEY` only if you want the separate text-chat feature.
3. Optionally set `GROQ_MODEL` (default: `openai/gpt-oss-120b`).
4. Run `npm start`.
5. Open `http://localhost:3000` and grant microphone permission when starting Live Voice.

No extra npm packages are required.

## Deploy on Render

Create a **Web Service** from this repository:
- Build command: leave empty (or use `npm install`).
- Start command: `npm start`.
- Add `GROQ_API_KEY` only if you want text chat.
- Optional: set `GROQ_MODEL`.

For learned sound-pattern summaries and memories to survive Render restarts/redeploys, attach a **Persistent Disk** mounted at `/var/data`, then set `VOXEL_DATA_DIR=/var/data`. Without a persistent disk, server-side learning data may be lost when the service is replaced.

## Privacy

Live Voice processes microphone audio in the browser and sends only numerical sound features to the server. It does not upload or save the original audio. The microphone is used only after the user presses Start, and listening stops when the user presses Stop or closes the page. Keep the Groq API key private and never put it in browser code.
