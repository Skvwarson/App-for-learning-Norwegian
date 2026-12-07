"""Word timings for every recorded sentence, so a tapped word plays in the voice of the
person who said it (cut from their recording of the line).
Needs: pip install faster-whisper numpy.  usage: python3 scripts/word-times.py
Writes data/word-times.js: audio url -> [[start, end], ...], one pair per word of the text
(words as js/core/text.js tokenize() finds them)."""
import json, re, subprocess, difflib, os, sys
import numpy as np
from faster_whisper import WhisperModel

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
entries = json.loads(subprocess.run(['node', '-e', f"""
Promise.all([import('{REPO}/data/recordings.js'), import('{REPO}/data/voiceovers.js')]).then(([r, v]) => {{
  const out = [...r.recordingEntries(), ...v.VOICEOVERS.filter(([, u]) => /\\/(rp-|stories-)/.test(u))];
  console.log(JSON.stringify(out));
}});"""], capture_output=True, text=True, check=True).stdout)
WORD = re.compile(r"[\wÀ-ɏ]+(?:['’-][\wÀ-ɏ]+)*")
norm = lambda w: re.sub(r'[^\wæøåé]', '', w.lower())
model = WhisperModel('small', device='cpu', compute_type='int8')

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0

out = {}
for n, (text, url) in enumerate(entries):
    if url in out: continue
    audio = load(os.path.join(REPO, url))
    dur = len(audio) / 16000
    toks = WORD.findall(text)
    segs, _ = model.transcribe(audio, language='no', beam_size=5, word_timestamps=True, initial_prompt=text, vad_filter=False, condition_on_previous_text=False)
    heard = [(w.start, w.end, norm(w.word)) for s in segs for w in s.words]
    times = [None] * len(toks)
    sm = difflib.SequenceMatcher(a=[norm(t) for t in toks], b=[h[2] for h in heard], autojunk=False)
    for a, b, size in sm.get_matching_blocks():
        for k in range(size): times[a + k] = [heard[b + k][0], heard[b + k][1]]
    # Fill words Whisper heard differently: share the gap between known neighbours.
    i = 0
    while i < len(toks):
        if times[i] is None:
            j = i
            while j < len(toks) and times[j] is None: j += 1
            lo = times[i - 1][1] if i > 0 else 0.0
            hi = times[j][0] if j < len(toks) else dur
            step = max(hi - lo, 0.05) / (j - i)
            for k in range(i, j): times[k] = [lo + (k - i) * step, lo + (k - i + 1) * step]
            i = j
        else: i += 1
    out[url] = [[round(max(0, s - 0.04), 2), round(min(dur, e + 0.06), 2)] for s, e in times]
    if n % 25 == 0: print(n, len(entries), url, file=sys.stderr, flush=True)

with open(os.path.join(REPO, 'data/word-times.js'), 'w') as f:
    f.write('// Word timings in recorded sentences (made with scripts/word-times.py).\n')
    f.write('// audio url -> [[start, end], ...] in seconds, one pair per word of the sentence.\n')
    f.write('export const WORD_TIMES = {\n' + ',\n'.join(f' {json.dumps(u)}: {json.dumps(t)}' for u, t in out.items()) + '\n};\n')
print('done', len(out))
