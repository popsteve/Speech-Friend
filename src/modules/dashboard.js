/**
 * Dashboard — Updates metric cards with live CPM data
 */

import { calculateCPM, calculateSlidingCPM, detectPauses, getPaceStatus } from './cpmCalculator.js';

export class Dashboard {
  constructor() {
    this.els = {
      currentCPM: document.getElementById('currentCPM'),
      averageCPM: document.getElementById('averageCPM'),
      charCount: document.getElementById('charCount'),
      elapsedTime: document.getElementById('elapsedTime'),
      pauseCount: document.getElementById('pauseCount'),
      metricCurrent: document.getElementById('metricCurrent'),
    };

    this._timerInterval = null;
    this._startTime = 0;
  }

  /** Start the elapsed-time ticker */
  startTimer() {
    this._startTime = Date.now();
    this._timerInterval = setInterval(() => {
      const elapsed = Date.now() - this._startTime;
      this.els.elapsedTime.textContent = this._formatTime(elapsed);
    }, 200);
  }

  /** Stop the timer */
  stopTimer() {
    if (this._timerInterval) {
      clearInterval(this._timerInterval);
      this._timerInterval = null;
    }
  }

  /**
   * Update all metrics from character events
   * @param {Array} charEvents
   * @param {number} targetCPM
   * @returns {{slidingData: Array, pauses: Array, currentCPM: number}}
   */
  update(charEvents, targetCPM) {
    if (!charEvents || charEvents.length === 0) return { slidingData: [], pauses: [], currentCPM: 0 };

    const elapsed = Date.now() - this._startTime;
    const totalChars = charEvents.length;

    // Overall average CPM
    const avgCPM = calculateCPM(totalChars, elapsed);
    this.els.averageCPM.textContent = avgCPM;

    // Character count
    this.els.charCount.textContent = totalChars;

    // Sliding window CPM
    const slidingData = calculateSlidingCPM(charEvents, 5000);

    // Current CPM (latest sliding value)
    const currentCPM = slidingData.length > 0
      ? slidingData[slidingData.length - 1].cpm
      : avgCPM;
    this.els.currentCPM.textContent = currentCPM;

    // Pace status color
    const status = getPaceStatus(currentCPM, targetCPM);
    this.els.metricCurrent.className = `metric-card highlight status-${status}`;

    // Pauses
    const pauses = detectPauses(charEvents, 1500);
    this.els.pauseCount.textContent = pauses.length;

    return { slidingData, pauses, currentCPM };
  }

  /** Reset all metrics to initial state */
  reset() {
    this.stopTimer();
    this.els.currentCPM.textContent = '—';
    this.els.averageCPM.textContent = '—';
    this.els.charCount.textContent = '0';
    this.els.elapsedTime.textContent = '0:00';
    this.els.pauseCount.textContent = '0';
    this.els.metricCurrent.className = 'metric-card highlight';
  }

  _formatTime(ms) {
    const totalSecs = Math.floor(ms / 1000);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
}
