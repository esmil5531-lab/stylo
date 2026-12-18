/**
 * Sounds of «تنبيهات الطلبات», drawn with Web Audio (no sound file to load).
 * Browsers only play sound after the person has clicked or pressed a key on the page: until then
 * the AudioContext stays «suspended» and every sound here is silently skipped.
 */
let audio: AudioContext | null = null;
const listeners = new Set<() => void>();

/** Allows sound from now on (call it from a click or key press). */
export function unlockAudio() {
  try {
    if (!audio) {
      audio = new AudioContext();
      audio.onstatechange = () => listeners.forEach((l) => l());
    }
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    /* no Web Audio */
  }
}

/** true once the browser lets the page play sound. */
export const audioRunning = () => audio?.state === 'running';

/** Called whenever the sound is allowed or blocked again; returns the unsubscribe function. */
export function onAudioState(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tone(ctx: AudioContext, freq: number, start: number, length: number, volume: number, type: OscillatorType) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

/** Two soft notes: a new order for Stylo staff. */
export function chime() {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  tone(audio, 880, t, 0.35, 0.25, 'sine');
  tone(audio, 1175, t + 0.18, 0.35, 0.25, 'sine');
}

/** One «رنّة» (≈ 1.4 s, like a phone ringing): played again every few seconds while a store's order rings. */
export function ring() {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  for (let burst = 0; burst < 2; burst++) {
    for (let i = 0; i < 8; i++) {
      const start = t + burst * 0.75 + i * 0.07;
      tone(audio, i % 2 ? 1318 : 1046, start, 0.06, 0.3, 'triangle');
    }
  }
}
