type Cue = 'action' | 'changed' | 'solved';

type Tone = {
  wave: OscillatorType;
  frequency: number;
  finish?: number;
  delay: number;
  duration: number;
  volume: number;
};

const sounds: Record<Cue, readonly Tone[]> = {
  action: [
    { wave: 'triangle', frequency: 330, finish: 105, delay: 0, duration: .065, volume: .09 },
    { wave: 'sine', frequency: 960, finish: 380, delay: .005, duration: .027, volume: .025 },
  ],
  changed: [
    { wave: 'triangle', frequency: 360, finish: 130, delay: 0, duration: .075, volume: .08 },
    { wave: 'sine', frequency: 640, finish: 455, delay: .044, duration: .12, volume: .065 },
  ],
  solved: [
    { wave: 'sine', frequency: 440, delay: 0, duration: .24, volume: .08 },
    { wave: 'sine', frequency: 554.37, delay: .065, duration: .24, volume: .075 },
    { wave: 'triangle', frequency: 659.25, delay: .13, duration: .27, volume: .055 },
  ],
};

let context: AudioContext | undefined;

export function unlockGameAudio(): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    if (!context || context.state === 'closed') context = new AudioContext();
    if (context.state !== 'running') void context.resume().catch(() => undefined);
  } catch {
    // Browsers may block audio creation or playback. The controls still work silently.
  }
}

export function playGameSound(cue: Cue): void {
  const audio = context;
  if (audio?.state !== 'running') return;
  const now = audio.currentTime;
  for (const tone of sounds[cue]) {
    const start = now + tone.delay;
    const end = start + tone.duration;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();

    oscillator.type = tone.wave;
    oscillator.frequency.setValueAtTime(tone.frequency, start);
    if (tone.finish !== undefined) oscillator.frequency.exponentialRampToValueAtTime(tone.finish, end);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(tone.volume, start + .008);
    gain.gain.exponentialRampToValueAtTime(0.001, end);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(start);
    oscillator.stop(end);
  }
}
