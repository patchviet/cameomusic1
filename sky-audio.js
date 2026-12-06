/* sky-audio.js — Nghe thử sheet Sky từ text (không cần upload MP3) */
let skyPlayback = null;

export function stopSkyAudio() {
  if (skyPlayback) {
    try { skyPlayback.close(); } catch {}
    skyPlayback = null;
  }
}

function skyNoteFreq(tok) {
  let row = 'A', idx = 0;
  const m = String(tok).match(/^([A-Ca-c])([1-7])$/);
  if (m) {
    row = m[1].toUpperCase();
    idx = +m[2] - 1;
  } else {
    const num = parseInt(tok, 10) - 1;
    if (isNaN(num) || num < 0 || num > 20) return null;
    row = ['A','B','C'][Math.floor(num / 7)];
    idx = num % 7;
  }
  const semitone = 60 + { A: 0, B: 12, C: 24 }[row] + [0,2,4,5,7,9,11][idx];
  return 440 * Math.pow(2, (semitone - 69) / 12);
}

/**
 * @param {string} text  nội dung sheet (A1 B2 C3... hoặc 1 2 3...)
 * @param {number} maxNotes  số nốt tối đa phát
 * @returns {number} số nốt đã phát
 */
export function playSkySheet(text, maxNotes = 500) {
  stopSkyAudio();
  const tokens = (String(text).match(/[A-Ca-c][1-7]|\b(?:[1-9]|1[0-9]|2[01])\b/g) || [])
    .slice(0, maxNotes);
  if (!tokens.length) return 0;

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  skyPlayback = ctx;
  if (ctx.state === 'suspended') ctx.resume();

  const gap = 0.5, dur = 0.42, t0 = ctx.currentTime + 0.08;
  let played = 0;

  tokens.forEach((tok, i) => {
    const f = skyNoteFreq(tok);
    if (!f) return;
    played++;
    const t = t0 + i * gap;

    // Tone chính
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = f;
    osc.connect(gain).connect(ctx.destination);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.16, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.start(t); osc.stop(t + dur);

    // Hài bậc 2 (tạo tiếng "chuông" giống đàn Sky)
    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.value = f * 2;
    osc2.connect(g2).connect(ctx.destination);
    g2.gain.setValueAtTime(0, t);
    g2.gain.linearRampToValueAtTime(0.05, t + 0.02);
    g2.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.6);
    osc2.start(t); osc2.stop(t + dur);
  });

  return played;
}