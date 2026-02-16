/**
 * Speech Friend — Main Application Entry Point
 */

import { Oscilloscope } from './modules/oscilloscope.js';
import { LiveRecorder } from './modules/liveRecorder.js';
import { Dashboard } from './modules/dashboard.js';
import { AudioUploader } from './modules/audioUpload.js';
import { calculateSlidingCPM, detectPauses, calculateCPM, extractChineseChars } from './modules/cpmCalculator.js';

// ── State ─────────────────────────────────────────────────────────
const state = {
  activeTab: 'live',
  targetCPM: 250,
  isRecording: false,
};

// ── Module Instances ──────────────────────────────────────────────
let liveOscilloscope, uploadOscilloscope;
let recorder, dashboard, uploader;
let updateInterval = null;

// ── Init ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initModules();
  initTabs();
  initControls();
  initUpload();
  checkVoskStatus().catch(err => {
    console.error('[App] Failed to check Vosk status:', err);
  });
});

function initModules() {
  // Live oscilloscope
  liveOscilloscope = new Oscilloscope(
    document.getElementById('liveOscilloscope'),
    { targetCPM: state.targetCPM }
  );

  // Upload oscilloscope
  uploadOscilloscope = new Oscilloscope(
    document.getElementById('uploadOscilloscope'),
    { targetCPM: state.targetCPM }
  );

  // Dashboard
  dashboard = new Dashboard();

  // Recorder
  recorder = new LiveRecorder();

  recorder.onVolumeChange = (volume) => {
    const bar = document.getElementById('volumeMeter');
    if (bar) bar.style.width = `${volume}%`;
  };

  recorder.onPartialResult = (text) => {
    const box = document.getElementById('transcriptBox');
    box.innerHTML = `<p>${escapeHtml(text)}<span class="transcript-partial">▍</span></p>`;
    box.scrollTop = box.scrollHeight;
  };

  recorder.onFinalResult = (text, charEvents) => {
    const box = document.getElementById('transcriptBox');
    box.innerHTML = `<p>${escapeHtml(text)}</p>`;
    box.scrollTop = box.scrollHeight;
  };

  recorder.onError = (msg) => {
    console.error('[Recorder Error]', msg);
    const box = document.getElementById('transcriptBox');
    box.innerHTML = `<p style="color: var(--red);">错误: ${escapeHtml(msg)}</p>`;
  };

  // Uploader
  uploader = new AudioUploader();
}

// ── Tabs ──────────────────────────────────────────────────────────
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tab = btn.dataset.tab;
      if (tab === state.activeTab) return;

      // Stop recording if switching away from live
      if (state.isRecording && state.activeTab === 'live') {
        try {
          await stopRecording();
        } catch (err) {
          console.error('[App] Failed to stop recording on tab switch:', err);
        }
      }

      state.activeTab = tab;

      // Update tab buttons
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      // Update tab content
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.getElementById(`tab-${tab}`).classList.add('active');
    });
  });
}

// ── Controls ──────────────────────────────────────────────────────
function initControls() {
  const slider = document.getElementById('targetCPMSlider');
  const valueDisplay = document.getElementById('targetCPMValue');
  const btnStart = document.getElementById('btnStart');
  const btnStop = document.getElementById('btnStop');

  // Target CPM slider
  slider.addEventListener('input', () => {
    state.targetCPM = parseInt(slider.value);
    valueDisplay.textContent = `${state.targetCPM} 字/分`;
    liveOscilloscope.setTargetCPM(state.targetCPM);
    uploadOscilloscope.setTargetCPM(state.targetCPM);
  });

  // Start button
  btnStart.addEventListener('click', async () => {
    try {
      await startRecording();
    } catch (err) {
      console.error('[App] Failed to start recording:', err);
    }
  });

  // Stop button
  btnStop.addEventListener('click', async () => {
    try {
      await stopRecording();
    } catch (err) {
      console.error('[App] Failed to stop recording:', err);
    }
  });
}

async function startRecording() {
  if (state.isRecording) return;
  state.isRecording = true;

  const btnStart = document.getElementById('btnStart');
  const btnStop = document.getElementById('btnStop');
  const overlay = document.getElementById('liveOverlay');

  btnStart.disabled = true;
  btnStop.disabled = false;
  overlay.classList.add('hidden');

  // Update start button to show recording state
  btnStart.innerHTML = '<span class="recording-indicator"><span class="recording-dot"></span> 录音中</span>';

  // Reset
  liveOscilloscope.clear();
  dashboard.reset();

  // Start recording
  console.log('[App] Starting live recording...');
  await recorder.start();
  dashboard.startTimer();
  liveOscilloscope.start();
  
  // Add an initial 0 point so the oscilloscope line starts immediately
  liveOscilloscope.addDataPoint(0, 0);

  // Start periodic CPM updates
  updateInterval = setInterval(() => {
    if (!state.isRecording) return;
    
    const { slidingData, pauses, currentCPM } = dashboard.update(
      recorder.charEvents,
      state.targetCPM
    );

    // Feed oscilloscope
    if (slidingData.length > 0) {
      // Only add new data points
      const existingCount = liveOscilloscope.dataPoints.length;
      for (let i = existingCount; i < slidingData.length; i++) {
        liveOscilloscope.addDataPoint(slidingData[i].time, slidingData[i].cpm);
      }
      liveOscilloscope.setPauses(pauses);
    } else {
      // If no characters yet, add a "0" point every 500ms to keep the trace moving
      const elapsed = recorder.elapsedMs;
      if (elapsed > 0) {
        liveOscilloscope.addDataPoint(elapsed, 0);
      }
    }
  }, 500);

  // Reset transcript
  document.getElementById('transcriptBox').innerHTML =
    '<p class="transcript-placeholder">正在聆听...</p>';
}

async function stopRecording() {
  if (!state.isRecording) return;
  state.isRecording = false;

  const btnStart = document.getElementById('btnStart');
  const btnStop = document.getElementById('btnStop');

  btnStart.disabled = false;
  btnStop.disabled = true;
  btnStart.innerHTML = '<span class="btn-icon">▶</span> 开始';

  // Stop everything
  await recorder.stop();
  dashboard.stopTimer();
  liveOscilloscope.stop();

  if (updateInterval) {
    clearInterval(updateInterval);
    updateInterval = null;
  }

  // Final update
  dashboard.update(recorder.charEvents, state.targetCPM);
}

// ── Upload ────────────────────────────────────────────────────────
function initUpload() {
  const zone = document.getElementById('uploadZone');
  const fileInput = document.getElementById('fileInput');
  const btnPick = document.getElementById('btnPickFile');

  // Click to select
  btnPick.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  zone.addEventListener('click', () => fileInput.click());

  // File selected
  fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      handleUploadedFile(e.target.files[0]);
    }
  });

  // Drag and drop
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('drag-over');
  });

  zone.addEventListener('dragleave', () => {
    zone.classList.remove('drag-over');
  });

  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    if (e.dataTransfer.files.length > 0) {
      handleUploadedFile(e.dataTransfer.files[0]);
    }
  });
}

async function handleUploadedFile(file) {
  const allowedTypes = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/m4a', 'audio/ogg'];
  const ext = file.name.split('.').pop().toLowerCase();
  const allowedExts = ['mp3', 'wav', 'ogg', 'm4a'];

  if (!allowedExts.includes(ext)) {
    alert('不支持的文件格式。请上传 MP3、WAV、M4A 或 OGG 文件。');
    return;
  }

  // Show results area
  document.getElementById('uploadResults').style.display = 'block';
  document.getElementById('uploadFileName').textContent = file.name;

  uploader.onProgress = (percent) => {
    // Could show a progress bar later
    console.log(`[Upload] ${percent}%`);
  };

  uploader.onComplete = (result) => {
    // Update metrics
    document.getElementById('uploadAvgCPM').textContent = result.avgCPM;
    document.getElementById('uploadMaxCPM').textContent = result.maxCPM;
    document.getElementById('uploadMinCPM').textContent = result.minCPM;
    document.getElementById('uploadTotalChars').textContent = result.totalChars;
    document.getElementById('uploadPauseCount').textContent = result.pauses.length;

    // Render on oscilloscope
    uploadOscilloscope.renderStatic(result.slidingData, result.pauses);
  };

  uploader.onError = (msg) => {
    alert(`分析失败: ${msg}`);
  };

  try {
    await uploader.analyzeFile(file);
  } catch (err) {
    console.error('[App] analyzeFile unexpected error:', err);
    uploader.onError?.(err.message || '文件分析过程中发生了意外错误');
  }
}

// ── Vosk Status ───────────────────────────────────────────────────
async function checkVoskStatus() {
  const statusEl = document.getElementById('voskStatus');
  const dot = statusEl.querySelector('.status-dot');
  const text = statusEl.querySelector('.status-text');

  if (typeof window.speechAPI !== 'undefined') {
    try {
      const status = await window.speechAPI.getStatus();
      if (status.available) {
        dot.classList.add('online');
        text.textContent = 'Vosk 就绪';
      } else {
        dot.classList.add('offline');
        text.textContent = 'Vosk 模型缺失';
      }
    } catch {
      dot.classList.add('offline');
      text.textContent = 'Vosk 不可用';
    }
  } else {
    // Browser mode (no Electron)
    dot.classList.add('online');
    text.textContent = '浏览器模式';
  }
}

// ── Helpers ───────────────────────────────────────────────────────
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
