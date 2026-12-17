"""Trim + level raw Teacher clips and add them to the app.
usage: install.py list.json raw repo group:folder …   e.g. words:teacher-words numbers:teacher-numbers"""
import json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
lst, raw, repo, maps = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3], [a.split(':') for a in sys.argv[4:]]
TARGET = -30.0  # integrated loudness of the existing Teacher clips (LUFS, roughly)
TRIM = ('silenceremove=start_periods=1:start_threshold=-50dB,adelay=45:all=1,'
        'areverse,silenceremove=start_periods=1:start_threshold=-50dB,apad=pad_dur=0.09,areverse')
def loud(path):
    e = subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
    i = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', e)[-1]); p = float(re.findall(r'Peak:\s+(-?[\d.]+) dBFS', e)[-1])
    return i, p
def one(src, dst):
    tmp = dst + '.wav'
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '44100', '-af', TRIM, tmp], check=True)
    i, p = loud(tmp)
    gain = min(TARGET - i, -1.0 - p)  # never clip
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', tmp, '-af', f'volume={gain:.2f}dB', '-codec:a', 'libmp3lame', '-b:a', '128k', dst], check=True)
    os.remove(tmp)
best = json.load(open(os.path.join(os.path.dirname(sys.argv[1]), 'best.json'))) if os.path.exists(os.path.join(os.path.dirname(sys.argv[1]), 'best.json')) else {}  # optional: chosen take per item
entries = []
for group, folder in maps:
    items = [x['text'] for x in lst if x['group'] == group]
    out = f'{repo}/audio/vo/{folder}'
    os.makedirs(out, exist_ok=True)
    width = 4 if len(items) > 999 else 3
    jobs = []
    for i, text in enumerate(items, 1):
        b = best.get(f'{group}/{i}')
        src = f'{b[0] if b else raw}/{group}/{i:04d}.mp3'
        if not os.path.exists(src): continue
        name = f'{i:0{width}d}.mp3'
        jobs.append((src, f'{out}/{name}')); entries.append([text, f'audio/vo/{folder}/{name}'])
    with ThreadPoolExecutor(4) as ex: list(ex.map(lambda a: one(*a), jobs))
    print(group, '->', folder, len(jobs), 'files')
# Add to data/voiceovers.js (replacing earlier entries for these folders).
js = f'{repo}/data/voiceovers.js'
text = open(js, encoding='utf8').read()
body = text[text.index('export const VOICEOVERS = [') + len('export const VOICEOVERS = ['): text.rindex(']')]
old = json.loads('[' + body + ']')
folders = tuple(f'audio/vo/{f}/' for _, f in maps)
keep = [e for e in old if not e[1].startswith(folders)]
allv = keep + entries
head = text[:text.index('export const VOICEOVERS = [')]
open(js, 'w', encoding='utf8').write(head + 'export const VOICEOVERS = [' + ',\n '.join(json.dumps(e, ensure_ascii=False) for e in allv) + '];\n')
print('voiceovers.js:', len(old), '->', len(allv))
