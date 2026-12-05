// Recorded sound effects (made in ElevenLabs → Sound Effects). Files live in
// audio/sfx/<name>-<n>.mp3, e.g. audio/sfx/tap-1.mp3 … audio/sfx/tap-4.mp3.
// List a sound here with how many variants are in the folder; the app picks a
// different one each time, so it never sounds like a loop. Anything not listed
// (or a file that fails to load) uses the built-in synthesized sound.
//
//   welcome     opening the app, only if the browser allows sound by itself (never on iPhone)
//   tap         pressing any button or link
//   tile        placing a word tile in an answer
//   page-right  bottom menu turns right
//   page-left   bottom menu turns left (optional: page-right is used if missing)
//   correct     right answer (pitch rises a little with a combo)
//   almost      nearly right (small typo)
//   wrong       wrong answer
//   bonus       surprise bonus XP in review
//   step-done   finished a part: words, review session, story, drill, role-play
//   streak      daily streak popup
//   lesson-done finished a whole lesson
//   level-up    reached a new level
//   day-done    everything in today's plan is done
export const SFX_FILES = {
  'welcome': 1,
  'tap': 1,
  'page-right': 1,
};
