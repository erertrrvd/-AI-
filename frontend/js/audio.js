/**
 * Web Audio 程序化微音效引擎（玉石共鸣、龙脉脉冲、待审批提示）。
 * 默认关闭，仅在用户主动开启后播放。
 */

export class NexusAudio {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this._lastPlay = {};
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (this.enabled) {
      this._ensureCtx();
      this.play("wake");
    }
  }

  _ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  _tone(freq, startOffset, duration, gainPeak = 0.045, type = "sine") {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  play(kind) {
    if (!this.enabled) return;
    const nowMs = performance.now();
    if (nowMs - (this._lastPlay[kind] || 0) < 600) return;
    this._lastPlay[kind] = nowMs;

    this._ensureCtx();
    if (!this.ctx) return;

    if (kind === "wake" || kind === "awakening") {
      // 玉石三音和弦
      this._tone(293.66, 0.0, 0.7, 0.04, "sine");
      this._tone(440.0, 0.08, 0.65, 0.032, "triangle");
      this._tone(587.33, 0.16, 0.85, 0.028, "sine");
    } else if (kind === "delegation") {
      // 上行双音
      this._tone(523.25, 0.0, 0.28, 0.036, "sine");
      this._tone(783.99, 0.09, 0.36, 0.032, "triangle");
    } else if (kind === "complete") {
      // 柔和下行回传
      this._tone(659.25, 0.0, 0.28, 0.03, "sine");
      this._tone(493.88, 0.1, 0.42, 0.028, "sine");
    } else if (kind === "permission") {
      // 清晰琥珀告警
      this._tone(880.0, 0.0, 0.18, 0.055, "triangle");
      this._tone(880.0, 0.22, 0.22, 0.05, "triangle");
    } else if (kind === "token_surge") {
      this._tone(740.0, 0.0, 0.14, 0.015, "sine");
    }
  }
}
