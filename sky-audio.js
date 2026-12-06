/* sky-audio.js — Bản Piano tối ưu, chống lag tuyệt đối bằng Look-ahead Scheduler */
let skyPlayback = null;

export function stopSkyAudio() {
  if (skyPlayback) {
    if (skyPlayback.timer) clearInterval(skyPlayback.timer);
    try { skyPlayback.ctx.close(); } catch {}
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

// Tạo âm thanh Piano: 1 sóng Triangle (ấm) + 1 sóng Sine (tiếng gõ)
function schedulePianoTone(ctx, freq, startAt, dur) {
  const ringDur = Math.max(dur * 1.5, 1.2); 

  const osc1 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.value = freq;
  osc1.detune.value = (Math.random() - 0.5) * 5; // Tạo độ rung tự nhiên

  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = freq * 2;

  const gain1 = ctx.createGain();
  const gain2 = ctx.createGain();
  const masterGain = ctx.createGain();

  gain1.gain.value = 0.8;
  gain2.gain.value = 0.15; 

  osc1.connect(gain1);
  osc2.connect(gain2);
  gain1.connect(masterGain);
  gain2.connect(masterGain);
  masterGain.connect(ctx.destination);

  masterGain.gain.setValueAtTime(0, startAt);
  masterGain.gain.linearRampToValueAtTime(0.25, startAt + 0.01); 
  masterGain.gain.exponentialRampToValueAtTime(0.001, startAt + ringDur); 

  osc1.start(startAt);
  osc1.stop(startAt + ringDur + 0.05);
  osc2.start(startAt);
  osc2.stop(startAt + ringDur + 0.05);
}

export function playSkySheet(text, opts = {}) {
  stopSkyAudio();
  
  const maxNotes = Math.min(Number(opts.maxNotes) || 5000, 5000);
  const maxTimeMs = isFinite(opts.maxTimeMs) ? opts.maxTimeMs : Infinity;

  const json = detectSkyJson(text);
  let notes = [];
  let pitchLevel = 5;

  if (json) {
    if (json.encrypted) return { played: 0, duration: 0, encrypted: true };
    notes = json.notes;
    pitchLevel = json.pitchLevel;
  } else {
    // Parse plain text
    const tokens = (String(text).match(/[A-Ca-c][1-7]|\b(?:[1-9]|1[0-9]|2[01])\b/g) || []).slice(0, maxNotes);
    notes = tokens.map((tok, i) => ({ time: i * 500, key: tok })); // Giả lập time cho text thuần
  }

  if (!notes.length) return { played: 0, duration: 0 };

  // Cắt khoảng lặng đầu (nếu có)
  const startOffset = notes[0].time || 0;
  if (isFinite(maxTimeMs)) notes = notes.filter(n => (n.time - startOffset) <= maxTimeMs);
  if (isFinite(maxNotes)) notes = notes.slice(0, maxNotes);
  
  if (!notes.length) return { played: 0, duration: 0 };

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();

  // Thiết lập bộ đếm thời gian
  const startTime = ctx.currentTime + 0.1; 
  let nextNoteIndex = 0;
  let maxEnd = 0;

  // Hàm cập nhật âm thanh mỗi 25ms
  const timer = setInterval(() => {
    const time = ctx.currentTime;
    const lookahead = 0.15; // Lên lịch trước 150ms

    while (nextNoteIndex < notes.length) {
      const n = notes[nextNoteIndex];
      const noteTime = (n.time - startOffset) / 1000;
      const scheduledTime = startTime + noteTime;

      if (scheduledTime < time + lookahead) {
        let freq = null;
        if (json) freq = skyKeyFreq(n.key, pitchLevel);
        else freq = parseTextNote(n.key);

        if (freq) {
          const nextMs = nextNoteIndex < notes.length - 1 ? (notes[nextNoteIndex + 1].time - startOffset) : (n.time - startOffset) + 400;
          let durSec = Math.min(1.5, Math.max(0.1, ((nextMs - (n.time - startOffset)) / 1000) * 0.9));
          if (!isFinite(durSec) || durSec <= 0) durSec = 0.35;
          
          schedulePianoTone(ctx, freq, scheduledTime, durSec);
          const endAt = noteTime + Math.max(durSec * 1.5, 1.2);
          if (endAt > maxEnd) maxEnd = endAt;
        }
        nextNoteIndex++;
      } else {
        break; // Chưa tới thời gian, chờ vòng lặp sau
      }
    }

    // Nếu đã phát hết và đợi âm thanh cuối ngân xong thì dọn dẹp
    if (nextNoteIndex >= notes.length && time > startTime + maxEnd + 1.0) {
      clearInterval(timer);
      try { ctx.close(); } catch {}
      if (skyPlayback && skyPlayback.ctx === ctx) skyPlayback = null;
    }
  }, 25);

  skyPlayback = { ctx, timer };

  return { played: notes.length, duration: maxEnd };
}
