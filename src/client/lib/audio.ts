const STORAGE_KEY = 'ugadudl-muted';

class GameAudio {
  private context: AudioContext | null = null;
  muted = localStorage.getItem(STORAGE_KEY) === '1';

  unlock(): void {
    if (this.muted) return;
    if (!this.context) {
      const AudioContextClass = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      this.context = new AudioContextClass();
    }
    if (this.context.state === 'suspended') void this.context.resume();
  }

  setMuted(value: boolean): void {
    this.muted = value;
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    if (value) void this.context?.suspend();
    else this.unlock();
  }

  private tone(frequency: number, start: number, duration: number, type: OscillatorType = 'sine', volume = 0.08): void {
    if (this.muted || !this.context || this.context.state !== 'running') return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, this.context.currentTime + start);
    gain.gain.exponentialRampToValueAtTime(volume, this.context.currentTime + start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.context.currentTime + start + duration);
    oscillator.connect(gain).connect(this.context.destination);
    oscillator.start(this.context.currentTime + start);
    oscillator.stop(this.context.currentTime + start + duration + 0.03);
  }

  correct(): void {
    this.tone(660, 0, 0.12, 'sine', 0.07);
    this.tone(880, 0.09, 0.16, 'sine', 0.075);
  }

  tick(): void {
    this.tone(920, 0, 0.055, 'square', 0.028);
  }

  turnStart(): void {
    this.tone(440, 0, 0.1, 'triangle', 0.06);
    this.tone(660, 0.08, 0.12, 'triangle', 0.06);
  }

  win(): void {
    [523, 659, 784, 1047].forEach((frequency, index) => this.tone(frequency, index * 0.1, 0.2, 'triangle', 0.07));
  }
}

export const gameAudio = new GameAudio();
