# Teacher voice: single words, numbers and clock times

Made with the ElevenLabs API (voice "Martin – Clear and Comforting", id `9pRpxWU0T7UFt2oEMH6n`,
model `eleven_v4`, stability 0.5, similarity 0.75, text normalisation **off** so short words
like "vet." or "fem." are not read as abbreviations). Needs an ElevenLabs key saved as a network
secret for api.elevenlabs.io (header `xi-api-key`), ffmpeg, and for checking `pip install faster-whisper numpy`.

1. `node scripts/teacher-voice/list.mjs . work/list.json` – everything still without a Teacher recording
   (course word forms, numbers 0-1000, clock times). Prints the character count.
2. `python3 scripts/teacher-voice/generate.py work/list.json work/raw words numbers clock numbers-big`
3. `python3 scripts/teacher-voice/verify.py work/list.json work/raw work/check.json words` – Whisper check
   (needs work/nums.json: the numbers 0-1000 as words). Whisper often mishears single words; retake the
   lowest and keep the better take (work/best.json: {"group/index": [rawdir, score]}).
4. `python3 scripts/teacher-voice/install.py work/list.json work/raw . words:teacher-words numbers:teacher-numbers clock:teacher-clock numbers-big:teacher-numbers-101-1000`
   – trims, levels to the existing clips and updates data/voiceovers.js.
