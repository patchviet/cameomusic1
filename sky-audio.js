/* sky-audio.js — Bản Piano cơ bản, chắc chắn 100% có tiếng */
let skyPlayback = null;

export function stopSkyAudio() {
  if (skyPlayback) {
    try { skyPlayback.close(); } catch {}
    skyPlayback = null;
  }
}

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

  try {
    const parsed = JSON.parse(text);
    const song = Array.isArray(parsed) ? parsed[0] : parsed;
    if (song && Array.isArray(song.songNotes)) {
      if (song.pitchLevel) pitchLevel = Number(song.pitchLevel);
      notes = song.songNotes.map(n => ({ time: Number(n.time) || 0, key: n.key }));
    }
  } catch (e) {
    const pitchMatch = text.match(/"pitchLevel"\s*:\s*(\d+)/);
    pitchLevel = pitchMatch ? parseInt(pitchMatch[1], 10) : 5;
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

// Tạo âm thanh Piano cơ bản: Sóng Triangle (ấm) + Sine (tiếng gõ)
function schedulePianoTone(ctx, freq, startAt, dur) {
  const ringDur = Math.max(dur * 1.5, 1.2); // Thời gian ngân của nốt

  // Sóng 1: Triangle (âm ấm)
  const osc1 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.value = freq;

  // Sóng 2: Sine (tạo tiếng lách cách gõ phím)
  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = freq * 2;

  const gain1 = ctx.createGain();
  const gain2 = ctx.createGain();
  const masterGain = ctx.createGain();

  gain1.gain.value = 0.8;
  gain2.gain.value = 0.2; // Âm gõ nhỏ hơn

  osc1.connect(gain1);
  osc2.connect(gain2);
  gain1.connect(masterGain);
  gain2.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Envelope: Lên nhanh (gõ phím) -> Tắt dần (ngân)
  masterGain.gain.setValueAtTime(0, startAt);
  masterGain.gain.linearRampToValueAtTime(0.2, startAt + 0.01); // 10ms lên tiếng
  masterGain.gain.exponentialRampToValueAtTime(0.001, startAt + ringDur); // Tắt dần

  osc1.start(startAt);
  osc1.stop(startAt + ringDur + 0.05);
  osc2.start(startAt);
  osc2.stop(startAt + ringDur + 0.05);

  return ringDur;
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
    let durSec = Math.min(1.5, Math.max(0.1, ((nextMs - startMs) / 1000) * 0.9));
    if (!isFinite(durSec) || durSec <= 0) durSec = 0.35;

    const ringDur = schedulePianoTone(ctx, freq, t0 + startMs / 1000, durSec);
    const endAt = startMs / 1000 + ringDur;
    if (endAt > maxEnd) maxEnd = endAt;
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
  let played = 0, maxEnd = 0;
  
  tokens.forEach((tok, i) => {
    const f = parseTextNote(tok);
    if (!f) return;
    played++;
    const ringDur = schedulePianoTone(ctx, f, t0 + i * gap, dur);
    const endAt = (i * gap) + ringDur;
    if (endAt > maxEnd) maxEnd = endAt;
  });
  return { played, duration: maxEnd };
}