# VOXEL — The Learning Voice AI

VOXEL is a voice-first AI prototype. It begins with a vowel-learning concept, listens to spoken examples, chats through Groq, keeps long-term notes, and can save audio recordings when the user explicitly enables recording storage.

## Features in this first version

- Text chat powered by one Groq API key.
- Browser microphone recording and Groq speech-to-text transcription.
- Optional original-audio recording storage with a visible consent checkbox.
- Persistent JSON memory, conversation history, and recording metadata.
- Browser speech playback.
- A starter vowel lab (A, E, I, O, U) with practice examples.
- Memory and recording management, including deletion.

## Run locally

1. Install Node.js 20 or newer.
2. Set `GROQ_API_KEY` in your environment.
3. Optionally set `GROQ_MODEL` (default: `openai/gpt-oss-120b`).
4. Run `npm start`.
5. Open `http://localhost:3000`.

No extra npm packages are required.

## Deploy on Render

Create a **Web Service** from this repository:
- Build command: leave empty (or use `npm install`).
- Start command: `npm start`.
- Add environment variable `GROQ_API_KEY`.
- Optional: set `GROQ_MODEL`.

For data to survive Render restarts/redeploys, attach a **Persistent Disk** mounted at `/var/data`, then set `VOXEL_DATA_DIR=/var/data`. Without a persistent disk, files stored by the app may be lost when the service is replaced.

## Important learning note

This is an honest first prototype, not a model training itself from zero. It transcribes speech, stores optional audio examples, tracks beginner vowel practice, and uses the configured language model for conversation. Real phoneme-level learning and custom voice generation require dedicated audio-model training/inference. Voice imitation is not enabled in this version.

## Privacy

Audio storage is OFF by default. Turn on “Save my original audio recordings” only when you want recordings kept. Use the Recordings tab to replay or delete saved audio. Keep the API key private and never put it in browser code.
