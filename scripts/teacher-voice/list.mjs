// Everything the Teacher still needs to say on its own: course word forms, numbers 0-1000, clock times.
import fs from 'node:fs';
const [R, OUT] = process.argv.slice(2);
const { UNITS } = await import(`${R}/data/units.js`);
const { STORIES } = await import(`${R}/data/stories.js`);
const { VOICEOVERS } = await import(`${R}/data/voiceovers.js`);
const { recordingEntries } = await import(`${R}/data/recordings.js`);
const { words, normalize } = await import(`${R}/js/core/text.js`);
const { exampleFor } = await import(`${R}/js/core/course.js`);
const src = fs.readFileSync(`${R}/js/views/practice.js`, 'utf8');
const code = src.slice(src.indexOf('const ONES'), src.indexOf('export function practiceView')).replace(/export /g, '');
const { numToNo, timeToNo } = new Function(code + '; return { numToNo, timeToNo };')();

const texts = [];
for (const u of UNITS) {
  for (const l of u.dialogue) texts.push(l[1]);
  for (const w of u.words) { texts.push(w.no); const ex = exampleFor(u, w); if (ex) texts.push(ex.no); }
  for (const l of u.roleplay.lines) texts.push(l.no ?? l.model ?? '');
  for (const [no] of u.grammar.examples ?? []) texts.push(no);
}
for (const st of STORIES) for (const s of st.sentences) texts.push(s[0]);
const teacher = new Set(VOICEOVERS.filter(([, u]) => u.includes('/teacher-')).map(([t]) => normalize(t)));
// Surface form per word: lowercase if it ever appears lowercase, else as written (names, places).
const forms = new Map();
for (const t of texts) {
  if (!t || t.includes('{')) continue;
  for (const m of String(t).match(/[\p{L}\p{M}'’-]+/gu) ?? []) {
    const k = normalize(m); if (!k || /^[-']|[-']$/.test(m)) continue;
    const cur = forms.get(k);
    if (!cur || m === m.toLowerCase()) forms.set(k, m === m.toLowerCase() ? m : cur ?? m);
  }
}
const list = [], seen = new Set(teacher);
const push = (group, text) => { const k = normalize(text); if (!k || seen.has(k)) return; seen.add(k); list.push({ group, text }); };
for (const [k, f] of forms) push('words', f);
for (let n = 0; n <= 100; n++) push('numbers', numToNo(n));
const times = [];
for (let h = 0; h < 24; h++) for (const m of [0, 15, 30, 45, 5, 10, 20, 25, 35, 40, 50, 55]) times.push(timeToNo(h, m));
for (const t of times) push('clock', t);
for (let n = 101; n <= 1000; n++) push('numbers-big', numToNo(n));
fs.writeFileSync(OUT, JSON.stringify(list, null, 0));
const by = {}; for (const x of list) { by[x.group] ??= [0, 0]; by[x.group][0]++; by[x.group][1] += x.text.length + 1; }
console.log(by, 'total chars', Object.values(by).reduce((a, [, c]) => a + c, 0));
console.log(list.filter((x) => x.group === 'words').slice(0, 60).map((x) => x.text).join(', '));
console.log('capitalised:', list.filter((x) => x.group === 'words' && x.text !== x.text.toLowerCase()).map((x) => x.text).join(', '));
