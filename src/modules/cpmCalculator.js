/**
 * CPM Calculator — Characters Per Minute for Chinese speech
 * Normal Chinese speech ≈ 200–300 CPM
 */

/**
 * Calculate overall CPM given character count and duration
 * @param {number} chars - Number of characters spoken
 * @param {number} durationMs - Duration in milliseconds
 * @returns {number} CPM value
 */
export function calculateCPM(chars, durationMs) {
  if (durationMs <= 0 || chars <= 0) return 0;
  return Math.round((chars / durationMs) * 60000);
}

/**
 * Calculate sliding-window CPM over time
 * @param {Array<{char: string, time: number}>} charEvents - character events with timestamps (ms)
 * @param {number} windowSizeMs - sliding window size in ms (default 5000)
 * @returns {Array<{time: number, cpm: number}>} CPM data points
 */
export function calculateSlidingCPM(charEvents, windowSizeMs = 5000) {
  if (!charEvents || charEvents.length === 0) return [];

  const dataPoints = [];
  // Sample every 500ms
  const stepMs = 500;
  const startTime = charEvents[0].time;
  const endTime = charEvents[charEvents.length - 1].time;

  for (let t = startTime + stepMs; t <= endTime + stepMs; t += stepMs) {
    const windowStart = Math.max(startTime, t - windowSizeMs);
    const charsInWindow = charEvents.filter(
      e => e.time >= windowStart && e.time < t
    ).length;
    const windowDuration = Math.min(t - startTime, windowSizeMs);
    const cpm = windowDuration > 0
      ? Math.round((charsInWindow / windowDuration) * 60000)
      : 0;

    dataPoints.push({ time: t - startTime, cpm });
  }

  return dataPoints;
}

/**
 * Detect intentional pauses in speech
 * @param {Array<{char: string, time: number}>} charEvents
 * @param {number} thresholdMs - minimum gap to count as a pause (default 1500ms)
 * @returns {Array<{start: number, end: number, duration: number}>}
 */
export function detectPauses(charEvents, thresholdMs = 1500) {
  if (!charEvents || charEvents.length < 2) return [];

  const pauses = [];
  for (let i = 1; i < charEvents.length; i++) {
    const gap = charEvents[i].time - charEvents[i - 1].time;
    if (gap >= thresholdMs) {
      pauses.push({
        start: charEvents[i - 1].time,
        end: charEvents[i].time,
        duration: gap,
      });
    }
  }
  return pauses;
}

/**
 * Get the pace status based on current CPM vs target
 * @param {number} currentCPM
 * @param {number} targetCPM
 * @returns {'green' | 'amber' | 'red'}
 */
export function getPaceStatus(currentCPM, targetCPM) {
  if (currentCPM <= 0 || targetCPM <= 0) return 'green';
  const ratio = Math.abs(currentCPM - targetCPM) / targetCPM;
  if (ratio <= 0.15) return 'green';
  if (ratio <= 0.30) return 'amber';
  return 'red';
}

/**
 * Extract Chinese characters from recognized text (filter out punctuation/spaces)
 * @param {string} text
 * @returns {string[]}
 */
export function extractChineseChars(text) {
  if (!text) return [];
  // Match CJK unified ideographs
  return text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || [];
}
