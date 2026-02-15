/**
 * Oscilloscope — Canvas-based real-time CPM visualization
 */

const COLORS = {
  green: '#34d399',
  amber: '#fbbf24',
  red: '#f87171',
  grid: 'rgba(255,255,255,0.04)',
  gridLabel: 'rgba(255,255,255,0.25)',
  target: 'rgba(129, 140, 248, 0.6)',
  targetFill: 'rgba(129, 140, 248, 0.06)',
  background: '#0d1220',
  pauseRegion: 'rgba(129, 140, 248, 0.08)',
  greenGlow: 'rgba(52, 211, 153, 0.35)',
  amberGlow: 'rgba(251, 191, 36, 0.35)',
  redGlow: 'rgba(248, 113, 113, 0.35)',
};

export class Oscilloscope {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} options
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.targetCPM = options.targetCPM || 250;
    this.maxCPM = options.maxCPM || 500;
    this.dataPoints = []; // {time, cpm}
    this.pauses = [];     // {start, end}
    this.isRunning = false;
    this.animFrameId = null;
    this.visibleDurationMs = options.visibleDurationMs || 30000; // 30s visible window

    this._resizeObserver = null;
    this._setupResize();
    this._resizeCanvas();
  }

  _setupResize() {
    this._resizeObserver = new ResizeObserver(() => this._resizeCanvas());
    this._resizeObserver.observe(this.canvas.parentElement);
  }

  _resizeCanvas() {
    const wrapper = this.canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const rect = wrapper.getBoundingClientRect();
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
    // Redraw if we have data
    if (this.dataPoints.length > 0) this._draw();
  }

  /** Set new target CPM (also redraws) */
  setTargetCPM(value) {
    this.targetCPM = value;
    if (!this.isRunning && this.dataPoints.length > 0) this._draw();
  }

  /** Add a CPM data point */
  addDataPoint(timeMs, cpm) {
    this.dataPoints.push({ time: timeMs, cpm });
    // Auto-adjust max if needed
    if (cpm > this.maxCPM * 0.85) {
      this.maxCPM = Math.ceil(cpm / 100) * 100 + 100;
    }
  }

  /** Set pause regions */
  setPauses(pauses) {
    this.pauses = pauses;
  }

  /** Start the animation loop */
  start() {
    this.isRunning = true;
    this._animate();
  }

  /** Stop the animation loop */
  stop() {
    this.isRunning = false;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    this._draw(); // Final draw
  }

  /** Clear all data */
  clear() {
    this.dataPoints = [];
    this.pauses = [];
    this.maxCPM = 500;
    this._drawEmpty();
  }

  /** Render static data (for upload analysis) */
  renderStatic(dataPoints, pauses = []) {
    this.dataPoints = dataPoints;
    this.pauses = pauses;
    if (dataPoints.length > 0) {
      this.maxCPM = Math.max(
        500,
        Math.ceil(Math.max(...dataPoints.map(d => d.cpm)) / 100) * 100 + 100
      );
      this.visibleDurationMs = dataPoints[dataPoints.length - 1].time + 1000;
    }
    this._draw();
  }

  destroy() {
    this.stop();
    if (this._resizeObserver) this._resizeObserver.disconnect();
  }

  // ── Private Methods ─────────────────────────────────────────────

  _animate() {
    if (!this.isRunning) return;
    this._draw();
    this.animFrameId = requestAnimationFrame(() => this._animate());
  }

  _draw() {
    const { ctx, width, height, targetCPM, maxCPM, dataPoints } = this;
    const pad = { top: 20, right: 20, bottom: 30, left: 50 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    // Clear
    ctx.clearRect(0, 0, width, height);

    // Background
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);

    // Determine visible time range
    let timeStart = 0;
    let timeEnd = this.visibleDurationMs;
    if (dataPoints.length > 0 && this.isRunning) {
      const lastTime = dataPoints[dataPoints.length - 1].time;
      if (lastTime > this.visibleDurationMs) {
        timeStart = lastTime - this.visibleDurationMs;
        timeEnd = lastTime;
      }
    }

    // Helpers
    const xScale = (t) => pad.left + ((t - timeStart) / (timeEnd - timeStart)) * plotW;
    const yScale = (cpm) => pad.top + plotH - (cpm / maxCPM) * plotH;

    // ── Grid lines ──
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    const cpmSteps = [0, 100, 200, 300, 400, 500].filter(v => v <= maxCPM);
    cpmSteps.forEach(cpm => {
      const y = yScale(cpm);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();

      // Labels
      ctx.fillStyle = COLORS.gridLabel;
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(cpm, pad.left - 8, y + 3);
    });

    // Time labels
    ctx.fillStyle = COLORS.gridLabel;
    ctx.textAlign = 'center';
    ctx.font = '10px Inter, sans-serif';
    const timeDuration = timeEnd - timeStart;
    const timeStepMs = timeDuration <= 30000 ? 5000 : 10000;
    for (let t = Math.ceil(timeStart / timeStepMs) * timeStepMs; t <= timeEnd; t += timeStepMs) {
      const x = xScale(t);
      const secs = Math.round(t / 1000);
      const label = secs >= 60 ? `${Math.floor(secs/60)}:${String(secs%60).padStart(2,'0')}` : `${secs}s`;
      ctx.fillText(label, x, height - 8);
    }

    // ── Pause regions ──
    this.pauses.forEach(pause => {
      const x1 = xScale(pause.start);
      const x2 = xScale(pause.end);
      if (x2 < pad.left || x1 > width - pad.right) return;
      ctx.fillStyle = COLORS.pauseRegion;
      ctx.fillRect(
        Math.max(x1, pad.left), pad.top,
        Math.min(x2, width - pad.right) - Math.max(x1, pad.left), plotH
      );
    });

    // ── Target line ──
    const targetY = yScale(targetCPM);
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad.left, targetY);
    ctx.lineTo(width - pad.right, targetY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target label
    ctx.fillStyle = COLORS.target;
    ctx.font = '10px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`目标 ${targetCPM}`, width - pad.right + 4, targetY + 3);

    // ── Target band (±15%) ──
    const bandTop = yScale(targetCPM * 1.15);
    const bandBottom = yScale(targetCPM * 0.85);
    ctx.fillStyle = COLORS.targetFill;
    ctx.fillRect(pad.left, bandTop, plotW, bandBottom - bandTop);

    // ── Data trace ──
    if (dataPoints.length < 2) return;

    const visiblePoints = dataPoints.filter(d => d.time >= timeStart && d.time <= timeEnd);
    if (visiblePoints.length < 2) return;

    // Draw gradient line segments colored by pace status
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    for (let i = 1; i < visiblePoints.length; i++) {
      const p0 = visiblePoints[i - 1];
      const p1 = visiblePoints[i];
      const avgCPM = (p0.cpm + p1.cpm) / 2;
      const ratio = Math.abs(avgCPM - targetCPM) / targetCPM;

      let color, glowColor;
      if (ratio <= 0.15) {
        color = COLORS.green;
        glowColor = COLORS.greenGlow;
      } else if (ratio <= 0.30) {
        color = COLORS.amber;
        glowColor = COLORS.amberGlow;
      } else {
        color = COLORS.red;
        glowColor = COLORS.redGlow;
      }

      // Glow
      ctx.strokeStyle = glowColor;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(xScale(p0.time), yScale(p0.cpm));
      ctx.lineTo(xScale(p1.time), yScale(p1.cpm));
      ctx.stroke();

      // Main line
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(xScale(p0.time), yScale(p0.cpm));
      ctx.lineTo(xScale(p1.time), yScale(p1.cpm));
      ctx.stroke();
    }

    // ── Current value dot ──
    if (this.isRunning && visiblePoints.length > 0) {
      const last = visiblePoints[visiblePoints.length - 1];
      const x = xScale(last.time);
      const y = yScale(last.cpm);
      const ratio = Math.abs(last.cpm - targetCPM) / targetCPM;
      const dotColor = ratio <= 0.15 ? COLORS.green : ratio <= 0.30 ? COLORS.amber : COLORS.red;

      // Glow circle
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = dotColor.replace(')', ', 0.3)').replace('rgb', 'rgba');
      ctx.fill();

      // Solid dot
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }

    // ── Y-axis label ──
    ctx.save();
    ctx.translate(12, height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = COLORS.gridLabel;
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('字/分', 0, 0);
    ctx.restore();
  }

  _drawEmpty() {
    const { ctx, width, height } = this;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);
  }
}
