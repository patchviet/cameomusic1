/* sky-audio.js — Nghe thử sheet Sky (text thuần + JSON sky-music.herokuapp.com) */
let skyPlayback = null;

export function stopSkyAudio() {
  if (skyPlayback) {
    try { skyPlayback.close(); } catch {}
    skyPlayback = null;
  }
}

/* Layout 15 phím Sky (pitchLevel 5 = mặc định, đàn harp)
   0-4   (hàng trên)  C5 D5 E5 F5 G5
   5-9   (hàng giữa)  A4 B4 C5 D5 E5
   10-14 (hàng dưới)  F4 G4 A4 B4 C5  */
const SKY_KEY_MIDI = [
  72, 74, 76, 77, 79,
  69, 71, 72, 74, 76,
  65, 67, 69, 71, 72
];
const midiToFreq = m => 440 * Math.pow(2, (m - 69) / 12);

function skyKeyFreq(keyStr, pitchLevel = 5) {
  const m = String(keyStr).trim().match(/Key(\d+)$/i);
  if (!m) return null;
  const idx = parseInt(m[1], 10);
  if (idx < 0 || idx > 14) return null;
  let midi = SKY_KEY_MIDI[idx];
  const octaveShift = (Number(pitchLevel) || 5) - 5;
  midi += octaveShift * 12;
  return midiToFreq(midi);
}

function detectSkyJson(text) {
  if (!text || typeof text !== 'string') return null;
  if (!text.includes('"songNotes"')) return null;
  if (/"isEncrypted"\s*:\s*true/.test(text)) {
    return { encrypted: true, notes: [], pitchLevel: 5 };
  }

  let pitchLevel = 5;
  let notes = [];

  // Cách 1: Thử parse chuẩn JSON (nếu file không bị cắt cụt)
  try {
    const parsed = JSON.parse(text);
    const song = Array.isArray(parsed) ? parsed[0] : parsed;
    if (song && Array.isArray(song.songNotes)) {
      if (song.pitchLevel) pitchLevel = Number(song.pitchLevel);
      notes = song.songNotes.map(n => ({ time: Number(n.time) || 0, key: n.key }));
    }
  } catch (e) {
    // Cách 2: Regex lỏng (dành cho file bị cắt ngắn hoặc có thuộc tính lạ)
    const pitchMatch = text.match(/"pitchLevel"\s*:\s*(\d+)/);
    pitchLevel = pitchMatch ? parseInt(pitchMatch[1], 10) : 5;
    
    // Regex mới: Không cần đóng ngoặc ngay lập tức, chỉ cần tìm cặp time/key
    const re = /"time"\s*:\s*(\d+)\s*,\s*"key"\s*:\s*"([^"]+)"/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      notes.push({ time: parseInt(m[1], 10), key: m[2] });
    }
  }

  if (!notes.length) return null;
  notes.sort((a, b) => a.time - b.time);
  return { notes, pitchLevel, encrypted: false };
}

function parseTextNote(tok) {
  const m = String(tok).match(/^([A-Ca-c])([1-7])$/);
  if (m) {
    const row = m[1].toUpperCase();
    const idx = +m[2] - 1;
    return midiToFreq(60 + { A: 0, B: 12, C: 24 }[row] + [0,2,4,5,7,9,11][idx]);
  }
  const num = parseInt(tok, 10) - 1;
  if (!isNaN(num) && num >= 0 && num <= 20) {
    const row = ['A','B','C'][Math.floor(num / 7)];
    const idx = num % 7;
    return midiToFreq(60 + { A: 0, B: 12, C: 24 }[row] + [0,2,4,5,7,9,11][idx]);
  }
  return null;
}

function scheduleTone(ctx, freq, startAt, dur) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  osc.connect(gain).connect(ctx.destination);
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(0.16, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);
  osc.start(startAt);
  osc.stop(startAt + dur + 0.02);

  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.value = freq * 2;
  osc2.connect(g2).connect(ctx.destination);
  g2.gain.setValueAtTime(0, startAt);
  g2.gain.linearRampToValueAtTime(0.04, startAt + 0.015);
  g2.gain.exponentialRampToValueAtTime(0.001, startAt + dur * 0.6);
  osc2.start(startAt);
  osc2.stop(startAt + dur + 0.02);
}

export function playSkySheet(text, opts = {}) {
  stopSkyAudio();
  const { maxNotes = 20000, maxTimeMs = Infinity } = opts;

  const json = detectSkyJson(text);
  if (json) {
    if (json.encrypted) return { played: 0, duration: 0, encrypted: true };
    return playJson(json, maxNotes, maxTimeMs);
  }
  return playPlainText(text, maxNotes);
}

function playJson(json, maxNotes, maxTimeMs) {
  let notes = json.notes;
  if (isFinite(maxTimeMs)) notes = notes.filter(n => n.time <= maxTimeMs);
  if (isFinite(maxNotes)) notes = notes.slice(0, maxNotes);
  if (!notes.length) return { played: 0, duration: 0 };

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  skyPlayback = ctx;
  if (ctx.state === 'suspended') ctx.resume();

  const t0 = ctx.currentTime + 0.15;
  let played = 0, maxEnd = 0;

  notes.forEach((n, i) => {
    const freq = skyKeyFreq(n.key, json.pitchLevel);
    if (!freq) return;
    played++;
    const startMs = n.time || 0;
    const nextMs = i < notes.length - 1 ? notes[i + 1].time : startMs + 400;
    let durSec = Math.min(1.2, Math.max(0.1, ((nextMs - startMs) / 1000) * 0.9));
    if (!isFinite(durSec) || durSec <= 0) durSec = 0.35;
    scheduleTone(ctx, freq, t0 + startMs / 1000, durSec);
    if (startMs / 1000 + durSec > maxEnd) maxEnd = startMs / 1000 + durSec;
  });

  return { played, duration: maxEnd };
}

function playPlainText(text, maxNotes) {
  const tokens = (String(text).match(/[A-Ca-c][1-7]|\b(?:[1-9]|1[0-9]|2[01])\b/g) || [])
    .slice(0, maxNotes);
  if (!tokens.length) return { played: 0, duration: 0 };

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  skyPlayback = ctx;
  if (ctx.state === 'suspended') ctx.resume();

  const gap = 0.5, dur = 0.42, t0 = ctx.currentTime + 0.08;
  let played = 0;
  tokens.forEach((tok, i) => {
    const f = parseTextNote(tok);
    if (!f) return;
    played++;
    scheduleTone(ctx, f, t0 + i * gap, dur);
  });
  return { played, duration: tokens.length * gap + dur };
}