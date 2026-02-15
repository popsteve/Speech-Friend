const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('speechAPI', {
  // Check Vosk availability
  getStatus: () => ipcRenderer.invoke('vosk:status'),

  // Start a recognition session
  startSession: (sampleRate) =>
    ipcRenderer.invoke('vosk:start-session', { sampleRate }),

  // Feed audio data to recognizer
  feedAudio: (audioData) =>
    ipcRenderer.invoke('vosk:feed-audio', { audioData }),

  // Stop session and get final result
  stopSession: () => ipcRenderer.invoke('vosk:stop-session'),

  // Analyze audio file
  analyzeFile: (filePath) =>
    ipcRenderer.invoke('vosk:analyze-file', { filePath }),

  // Diagnostic logging from renderer to main process
  rendererLog: (msg) =>
    ipcRenderer.invoke('vosk:renderer-log', { msg }),
});
