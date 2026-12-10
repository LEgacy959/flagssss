let ctx: AudioContext | null = null;

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 0.12) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, ctx.currentTime + start);
  g.gain.linearRampToValueAtTime(vol, ctx.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start);
  o.stop(ctx.currentTime + start + dur + 0.02);
}

export type SoundName = 'correct' | 'wrong' | 'combo' | 'click' | 'levelup' | 'tick' | 'gameover';

export function play(name: SoundName, enabled: boolean, combo = 0) {
  if (!enabled) return;
  try {
    ctx = ctx ?? new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    switch (name) {
      case 'correct': {
        const base = 520 + Math.min(combo, 8) * 40;
        tone(base, 0, 0.14, 'triangle');
        tone(base * 1.5, 0.08, 0.2, 'triangle');
        break;
      }
      case 'combo':
        [660, 830, 990, 1320].forEach((f, i) => tone(f, i * 0.06, 0.18, 'triangle', 0.1));
        break;
      case 'wrong':
        tone(220, 0, 0.18, 'sawtooth', 0.09);
        tone(150, 0.12, 0.3, 'sawtooth', 0.09);
        break;
      case 'click':
        tone(700, 0, 0.05, 'sine', 0.06);
        break;
      case 'tick':
        tone(900, 0, 0.04, 'square', 0.04);
        break;
      case 'levelup':
        [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.25, 'triangle'));
        break;
      case 'gameover':
        [440, 370, 311, 262].forEach((f, i) => tone(f, i * 0.14, 0.3, 'sine', 0.1));
        break;
    }
  } catch {
    /* Audio nicht verfügbar */
  }
}
