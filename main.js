const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// Chromium flags to prevent audio sandbox crashes on Windows
app.commandLine.appendSwitch('disable-features', 'AudioServiceSandbox');
app.commandLine.appendSwitch('disable-audio-output');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWindow;
let vosk;
let model;
let activeRecognizer = null;

const isDev = !app.isPackaged;
const logPath = path.join(app.getPath('userData'), 'app.log');

function debugLog(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  console.log(msg);
  try { fs.appendFileSync(logPath, line); } catch (e) {}
}

// Catch ALL crashes
process.on('uncaughtException', (err) => {
  debugLog(`[CRASH] uncaughtException: ${err.stack || err.message}`);
});
process.on('unhandledRejection', (reason) => {
  debugLog(`[CRASH] unhandledRejection: ${reason}`);
});

debugLog('[Main] Starting Speech Friend...');

// ── Vosk Model Setup ──────────────────────────────────────────────
function getModelPath() {
  const modelDir = path.join(__dirname, 'models');
  if (!fs.existsSync(modelDir)) return null;
  const entries = fs.readdirSync(modelDir);
  const modelFolder = entries.find(e =>
    fs.statSync(path.join(modelDir, e)).isDirectory() && e.startsWith('vosk-model')
  );
  return modelFolder ? path.join(modelDir, modelFolder) : null;
}

async function initVosk() {
  try {
    vosk = require('./vosk-bridge');
    const modelPath = getModelPath();
    if (!modelPath) {
      debugLog('[Vosk] No model folder found');
      return false;
    }
    vosk.setLogLevel(-1);
    model = new vosk.Model(modelPath);
    debugLog('[Vosk] Model loaded successfully');
    return true;
  } catch (err) {
    debugLog(`[Vosk] Load error: ${err.message}`);
    return false;
  }
}

// ── Window Creation ───────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100, height: 780,
    minWidth: 800, minHeight: 600,
    backgroundColor: '#0a0e1a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  mainWindow.webContents.on('render-process-gone', (event, details) => {
    debugLog(`[CRASH] Renderer crashed: ${details.reason} (exitCode: ${details.exitCode})`);
  });
}

// ── IPC Handlers ──────────────────────────────────────────────────

ipcMain.handle('vosk:status', () => ({ available: !!model }));

// Diagnostic channel for renderer step logging
ipcMain.handle('vosk:renderer-log', (event, { msg }) => {
  debugLog(`[Renderer] ${msg}`);
});

ipcMain.handle('vosk:start-session', (event, { sampleRate }) => {
  debugLog(`[IPC] start-session (rate: ${sampleRate})`);
  if (!model) return { error: 'Model not loaded' };
  try {
    if (activeRecognizer) activeRecognizer.free();
    activeRecognizer = new vosk.Recognizer(model, sampleRate || 16000);
    debugLog('[IPC] Recognizer created');

    // ── Immediate test: feed 0.1s of silence to verify native bridge ──
    debugLog('[IPC] Testing with synthetic silence buffer...');
    const silenceBytes = 3200; // 0.1s of 16kHz 16-bit mono = 3200 bytes
    const silenceBuffer = Buffer.alloc(silenceBytes, 0);
    const testResult = activeRecognizer.acceptWaveform(silenceBuffer);
    debugLog(`[IPC] Synthetic test PASSED (result: ${testResult})`);

    return { success: true };
  } catch (err) {
    debugLog(`[IPC] start-session error: ${err.message}\n${err.stack}`);
    return { error: err.message };
  }
});

let feedCount = 0;

ipcMain.handle('vosk:feed-audio', (event, { audioData }) => {
  if (!activeRecognizer) return { error: 'No active session' };
  try {
    const buffer = Buffer.from(audioData);
    if (!buffer.length) return { type: 'partial', partial: '' };

    feedCount++;
    const isComplete = activeRecognizer.acceptWaveform(buffer);

    if (isComplete) {
      const resText = activeRecognizer.result();
      debugLog(`[IPC] feed-audio #${feedCount}: FINAL result: ${resText}`);
      return { type: 'final', ...JSON.parse(resText) };
    } else {
      const partText = activeRecognizer.partialResult();
      const parsed = JSON.parse(partText);
      // Log only when there's actual partial text, or every 50 chunks
      if (parsed.partial || feedCount % 50 === 0) {
        debugLog(`[IPC] feed-audio #${feedCount}: partial="${parsed.partial || ''}" (${buffer.length}B)`);
      }
      return { type: 'partial', ...parsed };
    }
  } catch (err) {
    debugLog(`[IPC] feed-audio error: ${err.message}`);
    return { error: err.message };
  }
});

ipcMain.handle('vosk:stop-session', () => {
  if (!activeRecognizer) return { error: 'No active session' };
  try {
    const finalResult = JSON.parse(activeRecognizer.finalResult());
    activeRecognizer.free();
    activeRecognizer = null;
    return { type: 'final', ...finalResult };
  } catch (err) {
    debugLog(`[IPC] stop-session error: ${err.message}`);
    return { error: err.message };
  }
});

// ── App Lifecycle ─────────────────────────────────────────────────
app.whenReady().then(async () => {
  await initVosk();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  debugLog('[Main] Quitting...');
  if (activeRecognizer) activeRecognizer.free();
  if (model) model.free();
});
