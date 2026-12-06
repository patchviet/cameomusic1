/* sky-audio.js — Nghe thử sheet Sky với âm thanh mô phỏng Piano */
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

// Hàm tạo âm thanh mô phỏng Piano (dùng nhiều hài + bộ lọc + envelope)
function schedulePianoTone(ctx, freq, startAt, dur) {
  // Kéo dài thời gian ngân của nốt (giống pedal piano)
  const ringDur = Math.max(dur * 1.8, 1.5); 

  // Bộ lọc cắt tần số cao để bớt chói tai
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(freq * 5, startAt); // Cắt tần số cao hơn nốt gốc 5 lần
  filter.frequency.exponentialRampToValueAtTime(freq * 1.5, startAt + ringDur); // Âm tối dần khi tắt
  
  const masterGain = ctx.createGain();
  masterGain.connect(filter);
  filter.connect(ctx.destination);

  // Envelope: Lên tiếng siêu nhanh (gõ phím), tắt dần tự nhiên
  masterGain.gain.setValueAtTime(0, startAt);
  masterGain.gain.linearRampToValueAtTime(0.15, startAt + 0.008); // Attack (8ms)
  masterGain.gain.exponentialRampToValueAtTime(0.06, startAt + 0.1); // Decay (100ms)
  masterGain.gain.exponentialRampToValueAtTime(0.001, startAt + ringDur); // Release

  // Tạo các họa âm (Harmonics) để tạo độ ấm
  const harmonics = [
    { ratio: 1, type: 'triangle', vol: 1.0 }, // Hài cơ bản (ấm)
    { ratio: 2, type: 'sine',     vol: 0.5 }, // Hài bậc 2
    { ratio: 3, type: 'sine',     vol: 0.2 }, // Hài bậc 3
    { ratio: 4, type: 'sine',     vol: 0.1 }  // Hài bậc 4
  ];

  harmonics.forEach(h => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = h.type;
    osc.frequency.value = freq * h.ratio;
    
    // Thêm chút detune tạo hiệu ứng dàn nhạc (Unison)
    osc.detune.value = (Math.random() - 0.5) * 8; 
    
    g.gain.value = h.vol;
    osc.connect(g);
    g.connect(masterGain);

    osc.start(startAt);
    osc.stop(startAt + ringDur + 0.05); // Dừng sau khi envelope tắt hẳn
  });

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
    
    // Tính khoảng cách giữa các nốt (dùng để lấy độ dài gõ)
    let durSec = Math.min(1.5, Math.max(0.1, ((nextMs - startMs) / 1000) * 0.9));
    if (!isFinite(durSec) || durSec <= 0) durSec = 0.35;

    // Lấy thời gian ngân thực tế từ hàm piano
    const ringDur = schedulePianoTone(ctx, freq, t0 + startMs / 1000, durSec);
    
    // Tính tổng thời gian phát nhạc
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