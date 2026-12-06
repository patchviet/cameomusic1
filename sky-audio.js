/* sky-audio.js — Bản Piano THẬT (đã sửa chuẩn Mapping 15 phím Sky) */
let ctx = null;
let buffers = {};
let isLoaded = false;
let loadPromise = null;
let playTimer = null;

const SAMPLE_URLS = {
  A0: 'A0.mp3', C1: 'C1.mp3', 'D#1': 'Ds1.mp3', 'F#1': 'Fs1.mp3',
  A1: 'A1.mp3', C2: 'C2.mp3', 'D#2': 'Ds2.mp3', 'F#2': 'Fs2.mp3',
  A2: 'A2.mp3', C3: 'C3.mp3', 'D#3': 'Ds3.mp3', 'F#3': 'Fs3.mp3',
  A3: 'A3.mp3', C4: 'C4.mp3', 'D#4': 'Ds4.mp3', 'F#4': 'Fs4.mp3',
  A4: 'A4.mp3', C5: 'C5.mp3', 'D#5': 'Ds5.mp3', 'F#5': 'Fs5.mp3',
  A5: 'A5.mp3', C6: 'C6.mp3', 'D#6': 'Ds6.mp3', 'F#6': 'Fs6.mp3',
  A6: 'A6.mp3', C7: 'C7.mp3', 'D#7': 'Ds7.mp3', 'F#7': 'Fs7.mp3',
  A7: 'A7.mp3', C8: 'C8.mp3'
};

const NOTE_MIDI = {
  A0: 21, C1: 24, 'D#1': 27, 'F#1': 30,
  A1: 33, C2: 36, 'D#2': 39, 'F#2': 42,
  A2: 45, C3: 48, 'D#3': 51, 'F#3': 54,
  A3: 57, C4: 60, 'D#4': 63, 'F#4': 66,
  A4: 69, C5: 72, 'D#5': 75, 'F#5': 78,
  A5: 81, C6: 84, 'D#6': 87, 'F#6': 90,
  A6: 93, C7: 96, 'D#7': 99, 'F#7': 102,
  A7: 105, C8: 108
};

// ĐÃ SỬA: Bản đồ 15 phím chuẩn của đàn Sky (0: C4, 1: C5, 2: D5...)
const SKY_KEY_MIDI = [
  60, // 0: C4
  72, // 1: C5
  74, // 2: D5
  76, // 3: E5
  77, // 4: F5
  79, // 5: G5
  69, // 6: A4
  71, // 7: B4
  72, // 8: C5
  74, // 9: D5
  76, // 10: E5
  65, // 11: F4
  67, // 12: G4
  69, // 13: A4
  71  // 14: B4
];

export function initPiano() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  ctx.suspend(); 
  
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -20;
  compressor.ratio.value = 12;
  compressor.connect(ctx.destination);

  const baseURL = 'https://tonejs.github.io/audio/salamander/';
  loadPromise = Promise.all(
    Object.keys(SAMPLE_URLS).map(async (name) => {
      try {
        const res = await fetch(baseURL + SAMPLE_URLS[name]);
        const arrayBuffer = await res.arrayBuffer();
        const buffer = await ctx.decodeAudioData(arrayBuffer);
        buffers[NOTE_MIDI[name]] = buffer;
      } catch (e) {
        console.warn('Lỗi tải mẫu piano:', name, e);
      }
    })
  ).then(() => { isLoaded = true; });
}
initPiano();

export function stopSkyAudio() {
  if (playTimer) clearInterval(playTimer);
  if (ctx && ctx.state === 'running') ctx.suspend();
}

function skyKeyMidi(keyStr, pitchLevel = 5) {
  const m = String(keyStr).trim().match(/Key(\d+)$/i);
  if (!m) return null;
  const idx = parseInt(m[1], 10);
  if (idx < 0 || idx > 14) return null;
  let midi = SKY_KEY_MIDI[idx];
  const octaveShift = (Number(pitchLevel) || 5) - 5;
  midi += octaveShift * 12;
  return midi;
}

function getSample(midi) {
  let bestMidi = null;
  let minDiff = Infinity;
  for (let m in buffers) {
    let diff = Math.abs(midi - Number(m));
    if (diff < minDiff) { minDiff = diff; bestMidi = Number(m); }
  }
  return { buffer: buffers[bestMidi], baseMidi: bestMidi };
}

function playMidiNote(midi, startAt, dur) {
  const { buffer, baseMidi } = getSample(midi);
  if (!buffer) return;

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = Math.pow(2, (midi - baseMidi) / 12);

  const gain = ctx.createGain();
  // ĐÃ SỬA: Cho ngân dài tự nhiên (giữ âm lượng, sau đó tắt từ từ)
  gain.gain.setValueAtTime(1, startAt);
  gain.gain.setValueAtTime(1, startAt + dur);
  gain.gain.linearRampToValueAtTime(0.001, startAt + dur + 1.2); 

  source.connect(gain);
  gain.connect(ctx.destination);
  
  source.start(startAt);
  source.stop(startAt + dur + 1.3);
}

export async function playSkySheet(text, opts = {}) {
  stopSkyAudio();
  if (!isLoaded) await loadPromise;
  if (ctx.state === 'suspended') await ctx.resume();

  let notes = [];
  let pitchLevel = 5;
  
  const isJson = text.includes('"songNotes"');
  if (isJson) {
    try {
      const parsed = JSON.parse(text);
      const song = Array.isArray(parsed) ? parsed[0] : parsed;
      if (song && Array.isArray(song.songNotes)) {
        if (song.pitchLevel) pitchLevel = Number(song.pitchLevel);
        notes = song.songNotes.map(n => ({ time: Number(n.time) || 0, key: n.key }));
      }
    } catch (e) {
      const re = /"time"\s*:\s*(\d+)\s*,\s*"key"\s*:\s*"([^"]+)"/g;
      let m; while ((m = re.exec(text)) !== null) notes.push({ time: parseInt(m[1], 10), key: m[2] });
    }
  } else {
    const tokens = (String(text).match(/[A-Ca-c][1-7]|\b(?:[1-9]|1[0-9]|2[01])\b/g) || []);
    notes = tokens.map((tok, i) => ({ time: i * 500, key: tok }));
  }

  if (!notes.length) return { played: 0, duration: 0 };
  notes.sort((a, b) => a.time - b.time);

  const startOffset = notes[0].time || 0;
  const maxNotes = isFinite(opts.maxNotes) ? opts.maxNotes : 20000;
  const maxTimeMs = isFinite(opts.maxTimeMs) ? opts.maxTimeMs : Infinity;
  
  if (isFinite(maxTimeMs)) notes = notes.filter(n => (n.time - startOffset) <= maxTimeMs);
  notes = notes.slice(0, maxNotes);
  if (!notes.length) return { played: 0, duration: 0 };

  const startTime = ctx.currentTime + 0.1;
  let nextNoteIndex = 0;
  let maxEnd = 0;

  playTimer = setInterval(() => {
    const time = ctx.currentTime;
    const lookahead = 0.15;

    while (nextNoteIndex < notes.length) {
      const n = notes[nextNoteIndex];
      const noteTime = (n.time - startOffset) / 1000;
      const scheduledTime = startTime + noteTime;

      if (scheduledTime < time + lookahead) {
        let midi = null;
        if (isJson) midi = skyKeyMidi(n.key, pitchLevel);
        else {
          const m = String(n.key).match(/^([A-Ca-c])([1-7])$/);
          if (m) midi = 60 + { A: 0, B: 12, C: 24 }[m[1].toUpperCase()] + [0,2,4,5,7,9,11][+m[2]-1];
        }

        if (midi !== null) {
          // ĐÃ SỬA: Tìm nốt tiếp theo CÓ THỜI GIAN LỚN HƠN để tính độ ngân (tránh tắt tiếng khi bấm hợp âm)
          let nextMs = (n.time - startOffset) + 400; 
          for (let j = nextNoteIndex + 1; j < notes.length; j++) {
            if (notes[j].time > n.time) {
              nextMs = notes[j].time - startOffset;
              break;
            }
          }
          
          let durSec = Math.min(2.5, Math.max(0.3, ((nextMs - (n.time - startOffset)) / 1000) * 0.9));
          if (!isFinite(durSec) || durSec <= 0) durSec = 0.4;
          
          playMidiNote(midi, scheduledTime, durSec);
          if (noteTime + durSec > maxEnd) maxEnd = noteTime + durSec;
        }
        nextNoteIndex++;
      } else {
        break;
      }
    }

    if (nextNoteIndex >= notes.length && time > startTime + maxEnd + 2.0) {
      clearInterval(playTimer);
      ctx.suspend();
    }
  }, 25);

  return { played: notes.length, duration: maxEnd };
}