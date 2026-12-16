// Musica del tabellone: sottofondo a ciclo e musiche di vincita, sempre con dissolvenze.
// Volume effettivo di un brano = volume di base del brano (CMS) × volume della musica (telefono) × volume del tabellone;
// il mute lo porta a zero.

const FADE_IN = 1500;
const FADE_OUT = 1200;
const FADE_VOLUME = 400;
/** Durante una musica di vincita il sottofondo scende al 25%. */
const DUCK = 0.25;

const fades = new WeakMap<HTMLAudioElement, number>();

/** Porta il volume dell'audio a `target` in `ms` millisecondi; poi chiama `done`. */
function fadeTo(a: HTMLAudioElement, target: number, ms: number, done?: () => void) {
  const prev = fades.get(a);
  if (prev) cancelAnimationFrame(prev);
  const from = a.volume;
  const to = Math.max(0, Math.min(1, target));
  const t0 = performance.now();
  const step = (t: number) => {
    // Il timestamp del fotogramma può precedere t0: senza il limite a 0 il volume esce da 0–1,
    // il browser lancia un errore e la dissolvenza si ferma (brano bloccato a volume 0).
    const k = ms <= 0 ? 1 : Math.max(0, Math.min(1, (t - t0) / ms));
    a.volume = Math.max(0, Math.min(1, from + (to - from) * k));
    if (k < 1) fades.set(a, requestAnimationFrame(step));
    else {
      fades.delete(a);
      done?.();
    }
  };
  fades.set(a, requestAnimationFrame(step));
}

export class MusicPlayer {
  private bg = new Audio();
  private jingle: HTMLAudioElement | null = null;
  private bgUrl: string | null = null;
  private state: 'playing' | 'paused' | 'stopped' = 'stopped';
  private volume = 0;
  private bgLevel = 1;
  private jingleLevel = 1;
  private ducked = false;

  constructor() {
    this.bg.loop = true;
    this.bg.preload = 'auto';
    this.bg.volume = 0;
  }

  private bgTarget() {
    return this.volume * this.bgLevel * (this.ducked ? DUCK : 1);
  }

  /** Applica lo stato deciso dal telecomando (o il nuovo volume) con le dissolvenze. */
  update(url: string | null, state: 'playing' | 'paused' | 'stopped', volume: number, bgLevel = 1) {
    this.volume = volume;
    this.bgLevel = bgLevel;
    if (url !== this.bgUrl) {
      this.bg.pause();
      this.bg.volume = 0;
      this.bgUrl = url;
      if (url) this.bg.src = url;
      else this.bg.removeAttribute('src');
      this.state = 'stopped';
    }
    const was = this.state;
    this.state = url ? state : 'stopped';
    if (this.state === 'playing') {
      if (this.bg.paused) {
        this.bg.volume = 0;
        void this.bg.play().catch(() => {});
        fadeTo(this.bg, this.bgTarget(), FADE_IN);
      } else fadeTo(this.bg, this.bgTarget(), was === 'playing' ? FADE_VOLUME : FADE_IN);
    } else if (!this.bg.paused) {
      const stop = this.state === 'stopped';
      fadeTo(this.bg, 0, FADE_OUT, () => {
        this.bg.pause();
        if (stop) this.bg.currentTime = 0;
      });
    } else if (this.state === 'stopped') {
      this.bg.currentTime = 0;
    }
    if (this.jingle) fadeTo(this.jingle, this.volume * this.jingleLevel, FADE_VOLUME);
  }

  /** Musica di vincita: abbassa il sottofondo, suona il brano una volta, poi rialza il sottofondo. */
  playJingle(url: string, level = 1) {
    this.stopJingle();
    this.jingleLevel = level;
    const j = new Audio(url);
    j.volume = 0;
    this.jingle = j;
    this.ducked = true;
    if (!this.bg.paused) fadeTo(this.bg, this.bgTarget(), 600);
    const end = () => {
      if (this.jingle !== j) return;
      this.jingle = null;
      this.ducked = false;
      if (!this.bg.paused && this.state === 'playing') fadeTo(this.bg, this.bgTarget(), FADE_IN);
    };
    j.addEventListener('ended', end);
    j.addEventListener('error', end);
    void j
      .play()
      .then(() => fadeTo(j, this.volume * this.jingleLevel, 300))
      .catch(end);
  }

  /** Ferma la musica di vincita in dissolvenza (Stop dal telecomando o mute). */
  stopJingle() {
    const j = this.jingle;
    if (!j) return;
    this.jingle = null;
    this.ducked = false;
    fadeTo(j, 0, FADE_OUT, () => j.pause());
    if (!this.bg.paused && this.state === 'playing') fadeTo(this.bg, this.bgTarget(), FADE_IN);
  }

  dispose() {
    this.bg.pause();
    this.jingle?.pause();
  }
}
