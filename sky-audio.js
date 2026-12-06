/* sky-audio.js — Đã sửa chuẩn Mapping giống hệt tool MIDI (C4 liên tục) */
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

const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];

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

// CHUẨN HOÁ LẠI HÀM NÀY THEO ĐÚNG TOOL CỦA BẠN
function skyKeyMidi(keyStr, pitchLevel = 5) {
  const m = String(keyStr).trim().match(/Key(\d+)$/i);
  if (!m) return null;
  const keyIdx = parseInt(m[1], 10);
  if (keyIdx < 0 || keyIdx > 14) return null;

  // Map 0=C4 (60), 1=D4 (62), 2=E4 (64)... y hệt tool
  const refMidi = 60; 
  let midi = refMidi + Math.floor(keyIdx / 7) * 12 + MAJOR_STEPS[keyIdx % 7];
  
  // Dịch quãng tám nếu pitchLevel khác 5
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

function playMidiNote(midi, startAt) {
  const { buffer, baseMidi } = getSample(midi);
  if (!buffer) return;

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = Math.pow(2, (midi - baseMidi) / 12);

  const gain = ctx.createGain();
  // CHUẨN THEO TOOL: Độ dài nốt cố định 0.4s, sau đó ngân thêm 1s cho đẹp
  const noteDur = 0.4;
  
  gain.gain.setValueAtTime(1, startAt);
  gain.gain.setValueAtTime(1, startAt + noteDur);
  gain.gain.linearRampToValueAtTime(0.001, startAt + noteDur + 1.0); 

  source.connect(gain);
  gain.connect(ctx.destination);
  
  source.start(startAt);
  source.stop(startAt + noteDur + 1.1);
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

  // XÓA KHOẢNG LẶNG ĐẦU: Nốt đầu tiên luôn phát ở giây 0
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
          // Hỗ trợ text thuần A1-C7
          const m = String(n.key).match(/^([A-Ca-c])([1-7])$/);
          if (m) midi = 60 + { A: 0, B: 12, C: 24 }[m[1].toUpperCase()] + [0,2,4,5,7,9,11][+m[2]-1];
        }

        if (midi !== null) {
          playMidiNote(midi, scheduledTime);
          const endAt = noteTime + 1.4; // 0.4s phát + 1s ngân
          if (endAt > maxEnd) maxEnd = endAt;
        }
        nextNoteIndex++;
      } else {
        break;
      }
    }

    if (nextNoteIndex >= notes.length && time > startTime + maxEnd + 1.0) {
      clearInterval(playTimer);
      ctx.suspend();
    }
  }, 25);

  return { played: notes.length, duration: maxEnd };
}