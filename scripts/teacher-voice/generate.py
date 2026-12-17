"""Generate Teacher (Martin, eleven_v4) recordings for list.json items of the given groups.
usage: python3 generate.py list.json rawdir group [group …]
Raw files: rawdir/<group>/<index>.mp3 (index = position within its group, from 1). Existing files are skipped."""
import json, os, sys, time, threading, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
VOICE, MODEL = '9pRpxWU0T7UFt2oEMH6n', 'eleven_v4'
URL = f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128'
lst, raw, groups = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3:]
stop = threading.Event()
def job(group, idx, text):
    path = f'{raw}/{group}/{idx:04d}.mp3'
    if os.path.exists(path) or stop.is_set(): return 'skip'
    body = json.dumps({'text': text + '.', 'model_id': MODEL, 'apply_text_normalization': 'off', 'voice_settings': {'stability': 0.5, 'similarity_boost': 0.75}}).encode()
    for attempt in range(6):
        req = urllib.request.Request(URL, data=body, headers={'xi-api-key': 'proxy-injected', 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            open(path + '.part', 'wb').write(data); os.replace(path + '.part', path); return 'ok'
        except urllib.error.HTTPError as e:
            msg = e.read()[:300].decode('utf8', 'replace')
            if 'quota' in msg or 'credits' in msg.lower():
                stop.set(); print(f'STOP: out of credits at {group} #{idx} {text!r}: {msg}', flush=True); return 'quota'
            if e.code in (429, 500, 502, 503, 504): time.sleep(2 * (attempt + 1)); continue
            print(f'ERR {e.code} {group} #{idx} {text!r}: {msg}', flush=True); return 'err'
        except Exception as e:
            time.sleep(2 * (attempt + 1))
    print(f'GAVE UP {group} #{idx} {text!r}', flush=True); return 'err'
for g in groups:
    items = [x['text'] for x in lst if x['group'] == g]
    os.makedirs(f'{raw}/{g}', exist_ok=True)
    with ThreadPoolExecutor(3) as ex:
        res = list(ex.map(lambda a: job(g, *a), [(i + 1, t) for i, t in enumerate(items)]))
    print(g, {k: res.count(k) for k in set(res)}, flush=True)
    if stop.is_set(): break
