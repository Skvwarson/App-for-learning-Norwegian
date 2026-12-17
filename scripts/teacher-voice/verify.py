"""Transcribe raw/<group>/NNNN.mp3 and score against the expected text. usage: verify.py list.json raw out.json group…"""
import json, re, sys, difflib, subprocess
import numpy as np
from faster_whisper import WhisperModel
lst, raw, out, groups = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3], sys.argv[4:]
nums = json.load(open(sys.argv[1].replace('list.json', 'nums.json')))  # numbers 0-1000 as Norwegian words (Whisper writes digits)
model = WhisperModel('small', device='cpu', compute_type='int8')
def words_of(t):
    t = t.lower().replace('-', ' ')
    t = re.sub(r'\d+', lambda m: nums[int(m.group())] if int(m.group()) <= 1000 else m.group(), t)
    t = re.sub(r'(\d+)[:.](\d+)', r'\1 \2', t)
    return re.sub(r"[^\wæøåäöü ]", ' ', t).split()
def load(p):
    pcm = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', p, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768.0
    return np.concatenate([np.zeros(8000, np.float32), a, np.zeros(8000, np.float32)])  # a little silence around short words
res = []
for g in groups:
    items = [x['text'] for x in lst if x['group'] == g]
    for i, text in enumerate(items, 1):
        segs, _ = model.transcribe(load(f'{raw}/{g}/{i:04d}.mp3'), language='no', beam_size=5, vad_filter=False, condition_on_previous_text=False)
        heard = ' '.join(s.text for s in segs).strip()
        a, b = ' '.join(words_of(text)), ' '.join(words_of(heard))
        score = difflib.SequenceMatcher(None, a.replace(' ', ''), b.replace(' ', '')).ratio()
        res.append([g, i, text, heard, round(score, 2)])
json.dump(res, open(out, 'w'), ensure_ascii=False)
bad = [r for r in res if r[4] < 0.8]
print(len(res), 'checked,', len(bad), 'below 0.8')
for r in sorted(bad, key=lambda r: r[4]): print(r)
