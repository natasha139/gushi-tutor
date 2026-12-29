// 喊麦的鼓点与音效：全部用 Web Audio 现场合成，不需要任何音频文件。

type AudioCtor = typeof AudioContext;

function getAudioCtor(): AudioCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

let ctx: AudioContext | null = null;

/** 必须在用户点击之后调用（浏览器要求手势才能出声）。 */
export function ensureAudio(): AudioContext | null {
  const Ctor = getAudioCtor();
  if (!Ctor) return null;
  try {
    if (!ctx) ctx = new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function blip(freq: number, dur: number, vol: number, type: OscillatorType = "sine", delay = 0) {
  const c = ensureAudio();
  if (!c) return;
  try {
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  } catch {
    /* 没声音也不影响游戏 */
  }
}

export type SfxKind = "hit" | "combo" | "miss" | "win" | "tick";

export function sfx(kind: SfxKind) {
  switch (kind) {
    case "hit":
      blip(880, 0.09, 0.07, "sine");
      blip(1320, 0.1, 0.055, "sine", 0.07);
      break;
    case "combo":
      blip(988, 0.07, 0.06, "triangle");
      blip(1318, 0.08, 0.06, "triangle", 0.06);
      blip(1760, 0.12, 0.055, "triangle", 0.12);
      break;
    case "miss":
      blip(220, 0.14, 0.05, "sine");
      break;
    case "tick":
      blip(660, 0.05, 0.035, "square");
      break;
    case "win":
      [523, 659, 784, 1046].forEach((f, i) => blip(f, 0.16, 0.06, "triangle", i * 0.11));
      break;
  }
}

const BASS_NOTES = [110.0, 82.41, 87.31, 98.0];

/**
 * 8 分音符为一步的循环鼓点：
 * 底鼓 —— 第 1、3 拍；军鼓 —— 第 2、4 拍；踩镲 —— 每个 8 分；低音 —— 每拍一个音。
 * 用提前 0.15 秒的调度器驱动，节拍稳定，不受界面卡顿影响。
 */
export class DrumBeat {
  on = false;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private timer: number | null = null;
  private step = 0;
  private nextTime = 0;
  private bpm = 96;
  /** 每到一个四分拍回调一次，参数从 0 开始计数 */
  onBeat: ((beat: number) => void) | null = null;

  setBpm(bpm: number) {
    this.bpm = Math.max(60, Math.min(160, bpm || 96));
  }

  start() {
    if (this.on) return;
    const c = ensureAudio();
    if (!c) return;
    if (!this.master) {
      this.master = c.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(c.destination);
    }
    this.on = true;
    this.step = 0;
    this.nextTime = c.currentTime + 0.08;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  stop() {
    this.on = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick() {
    if (!this.on) return;
    const c = ctx;
    if (!c) return;
    const eighth = 60 / this.bpm / 2;
    if (this.nextTime < c.currentTime) this.nextTime = c.currentTime + 0.04;
    while (this.nextTime < c.currentTime + 0.15) {
      this.schedule(this.step, this.nextTime);
      this.nextTime += eighth;
      this.step++;
    }
  }

  private schedule(i: number, t: number) {
    const bar = i % 8;
    if (bar % 4 === 0) this.kick(t);
    if (bar === 2 || bar === 6) this.snare(t);
    this.hat(t, bar % 2 === 0 ? 0.12 : 0.06);
    const barNo = Math.floor(i / 8) % 4;
    if (bar === 0) this.bass(t, BASS_NOTES[barNo]);
    if (bar === 4) this.bass(t, BASS_NOTES[(barNo + 1) % 4]);
    if (i % 2 === 0 && this.onBeat) {
      const beat = i / 2;
      const delay = Math.max(0, (t - (ctx ? ctx.currentTime : t)) * 1000);
      window.setTimeout(() => {
        if (this.on) this.onBeat?.(beat);
      }, delay);
    }
  }

  private noise(): AudioBuffer | null {
    const c = ctx;
    if (!c) return null;
    if (!this.noiseBuf) {
      const len = Math.floor(c.sampleRate * 0.4);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    return this.noiseBuf;
  }

  private kick(t: number) {
    const c = ctx;
    if (!c || !this.master) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.16);
    g.gain.setValueAtTime(0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + 0.24);
  }

  private snare(t: number) {
    const c = ctx;
    const buf = this.noise();
    if (!c || !buf || !this.master) return;
    const s = c.createBufferSource();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    s.buffer = buf;
    f.type = "highpass";
    f.frequency.value = 1500;
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    s.connect(f);
    f.connect(g);
    g.connect(this.master);
    s.start(t);
    s.stop(t + 0.16);
  }

  private hat(t: number, v: number) {
    const c = ctx;
    const buf = this.noise();
    if (!c || !buf || !this.master) return;
    const s = c.createBufferSource();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    s.buffer = buf;
    f.type = "highpass";
    f.frequency.value = 7200;
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    s.connect(f);
    f.connect(g);
    g.connect(this.master);
    s.start(t);
    s.stop(t + 0.06);
  }

  private bass(t: number, f0: number) {
    const c = ctx;
    if (!c || !this.master) return;
    const o = c.createOscillator();
    const g = c.createGain();
    const lp = c.createBiquadFilter();
    o.type = "sawtooth";
    o.frequency.value = f0;
    lp.type = "lowpass";
    lp.frequency.value = 420;
    g.gain.setValueAtTime(0.0008, t);
    g.gain.linearRampToValueAtTime(0.18, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
    o.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + 0.36);
  }
}