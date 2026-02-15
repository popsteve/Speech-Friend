/**
 * Live Recorder — Captures microphone audio and streams to Vosk via IPC
 * Falls back to Web Speech API if running in browser (dev mode without Electron)
 * Falls back to vosk-browser (WASM) if Web Speech API is unavailable or on iOS
 */

import { extractChineseChars } from './cpmCalculator.js';

export class LiveRecorder {
  constructor() {
    this.isRecording = false;
    this.startTime = 0;
    this.charEvents = [];       // {char, time} — timestamp per character
    this.totalText = '';
    this.onPartialResult = null; // callback(text)
    this.onFinalResult = null;   // callback(text, charEvents)
    this.onVolumeChange = null;  // callback(volume 0-100)
    this.onError = null;         // callback(errorMsg)

    // Audio context for PCM conversion and volume analysis
    this.audioContext = null;
    this.mediaStream = null;
    this.analyser = null;
    this.volumeData = null;
    this.scriptProcessor = null;

    // Fallback: Web Speech API (for browser dev mode)
    this.webSpeechRecognition = null;

    // Fallback: Vosk Browser (WASM)
    this.voskBrowserRecognizer = null;
    this.voskBrowserModel = null;

    this._useVosk = typeof window.speechAPI !== 'undefined';

    // Check for iOS (including iPadOS)
    const isIOS = typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

    const hasWebSpeech = !!(window.SpeechRecognition || window.webkitSpeechRecognition);

    // Priority: Electron > Vosk Browser (iOS) > Web Speech > Vosk Browser (other)
    if (this._useVosk) {
      this.mode = 'electron';
    } else if (isIOS) {
      this.mode = 'vosk-browser';
    } else if (hasWebSpeech) {
      this.mode = 'webspeech';
    } else {
      this.mode = 'vosk-browser';
    }

    console.log('[LiveRecorder] Engine:', this.mode);
  }

  get elapsedMs() {
    if (!this.isRecording) return 0;
    return Date.now() - this.startTime;
  }

  async start() {
    console.log('[LiveRecorder] Starting...');
    this.charEvents = [];
    this.totalText = '';
    this.startTime = Date.now();
    this.isRecording = true;

    try {
      if (this.mode === 'electron') {
        await this._startVosk();
      } else if (this.mode === 'webspeech') {
        await this._startWebSpeech();
      } else {
        await this._startVoskBrowser();
      }
    } catch (e) {
      this.onError?.(e.message || '启动录音失败');
      this.stop();
    }
  }

  async stop() {
    console.log('[LiveRecorder] Stopping...');
    this.isRecording = false;

    if (this.mode === 'electron') {
      await this._stopVosk();
    } else if (this.mode === 'webspeech') {
      this._stopWebSpeech();
    } else {
      await this._stopVoskBrowser();
    }
  }

  // ── Vosk Path (Electron) ──────────────────────────────────────

  async _startVosk() {
    const log = (msg) => {
      console.log(msg);
      window.speechAPI?.rendererLog?.(msg);
    };

    try {
      log('Step 1: Calling startSession...');
      const result = await window.speechAPI.startSession(16000);
      if (result.error) {
        this.onError?.(result.error);
        return;
      }
      log('Step 2: startSession OK');

      log('Step 3: Calling getUserMedia...');
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      log('Step 4: getUserMedia OK');

      this.audioContext = new AudioContext();
      const nativeRate = this.audioContext.sampleRate;
      log(`Step 5: AudioContext OK (rate: ${nativeRate})`);

      const source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this._startVolumeAnalysis(source);
      log('Step 6: Volume analysis OK');

      // Queue for audio chunks
      this._audioQueue = [];
      this._ipcBusy = false;

      // Use AudioWorklet (modern, stable replacement for ScriptProcessor)
      log('Step 7: Loading AudioWorklet module...');
      await this.audioContext.audioWorklet.addModule('/pcm-processor.js');
      log('Step 8: AudioWorklet module loaded');

      this._workletNode = new AudioWorkletNode(this.audioContext, 'pcm-processor');

      // Receive PCM samples from the audio thread via MessagePort
      this._workletNode.port.onmessage = (e) => {
        if (!this.isRecording) return;

        const float32 = new Float32Array(e.data);
        const resampled = this._resampleTo16k(float32, nativeRate);

        // Convert Float32 → Int16
        const int16 = new Int16Array(resampled.length);
        for (let i = 0; i < resampled.length; i++) {
          const s = Math.max(-1, Math.min(1, resampled[i]));
          int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }

        this._audioQueue.push(int16.buffer);
      };

      source.connect(this._workletNode);
      this._workletNode.connect(this.audioContext.destination);
      log('Step 9: AudioWorklet connected');

      // Separate loop to drain the audio queue and send to Vosk via IPC
      this._sendInterval = setInterval(() => this._drainAudioQueue(), 100);

      log('Step 10: Vosk pipeline fully started (AudioWorklet mode)!');
    } catch (err) {
      console.error('[LiveRecorder] Vosk start error:', err);
      log(`ERROR: ${err.message}`);
      this.onError?.(err.message || '麦克风访问失败');
      throw err;
    }
  }

  async _drainAudioQueue() {
    if (!this.isRecording || this._ipcBusy || !this._audioQueue.length) return;
    this._ipcBusy = true;

    try {
      while (this._audioQueue.length > 0) {
        const chunk = this._audioQueue.shift();
        const result = await window.speechAPI.feedAudio(chunk);
        if (result.error) continue;

        if (result.type === 'partial' && result.partial) {
          this.onPartialResult?.(this.totalText + result.partial);
        } else if (result.type === 'final' && result.text) {
          this._processRecognizedText(result.text);
        }
      }
    } catch (err) {
      console.error('[LiveRecorder] IPC feed error:', err);
    }

    this._ipcBusy = false;
  }

  // Resample audio from sourceRate to 16000 Hz using linear interpolation
  _resampleTo16k(inputBuffer, sourceRate) {
    if (sourceRate === 16000) return inputBuffer;
    const ratio = sourceRate / 16000;
    const outputLength = Math.floor(inputBuffer.length / ratio);
    const output = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const srcIdx = i * ratio;
      const lo = Math.floor(srcIdx);
      const hi = Math.min(lo + 1, inputBuffer.length - 1);
      const frac = srcIdx - lo;
      output[i] = inputBuffer[lo] * (1 - frac) + inputBuffer[hi] * frac;
    }
    return output;
  }

  // Helper for volume analysis
  _startVolumeAnalysis(source) {
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    this.volumeData = new Uint8Array(this.analyser.frequencyBinCount);
    source.connect(this.analyser);

    const checkVolume = () => {
      if (!this.isRecording || !this.analyser) return;
      this.analyser.getByteFrequencyData(this.volumeData);
      let sum = 0;
      for (let i = 0; i < this.volumeData.length; i++) sum += this.volumeData[i];
      const volume = Math.round((sum / this.volumeData.length) * 100 / 128);
      this.onVolumeChange?.(Math.min(100, volume * 1.5));
      requestAnimationFrame(checkVolume);
    };
    checkVolume();
  }

  async _stopVosk() {
    // Stop the IPC send loop
    if (this._sendInterval) {
      clearInterval(this._sendInterval);
      this._sendInterval = null;
    }

    // Drain remaining audio
    if (this._audioQueue && this._audioQueue.length > 0) {
      await this._drainAudioQueue();
    }
    this._audioQueue = [];

    // Close audio worklet
    if (this._workletNode) {
      this._workletNode.port.postMessage('stop');
      this._workletNode.disconnect();
      this._workletNode = null;
    }
    if (this.scriptProcessor) {
      this.scriptProcessor.disconnect();
      this.scriptProcessor = null;
    }
    this._cleanupAudio();

    // Get final result from Vosk
    const result = await window.speechAPI.stopSession();
    if (result?.text) {
      this._processRecognizedText(result.text);
    }
  }

  _cleanupAudio() {
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(t => t.stop());
      this.mediaStream = null;
    }
    this.analyser = null;
  }

  // ── Web Speech API Fallback ───────────────────────────────────

  async _startWebSpeech() {
    console.log('[LiveRecorder] Initializing Web Speech API...');

    // Also capture mic for volume analysis in browser mode
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioContext = new AudioContext();
      const source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this._startVolumeAnalysis(source);
      console.log('[LiveRecorder] Volume analysis started');
    } catch (err) {
      console.warn('[LiveRecorder] Could not start volume analysis:', err);
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      throw new Error('浏览器不支持语音识别');
    }

    this.webSpeechRecognition = new SpeechRecognition();
    this.webSpeechRecognition.lang = 'zh-CN';
    this.webSpeechRecognition.continuous = true;
    this.webSpeechRecognition.interimResults = true;

    this.webSpeechRecognition.onstart = () => console.log('[LiveRecorder] Web Speech Recognition started');
    this.webSpeechRecognition.onsoundstart = () => console.log('[LiveRecorder] Sound started (Web Speech API)');
    this.webSpeechRecognition.onspeechstart = () => console.log('[LiveRecorder] Speech started (Web Speech API)');
    
    this.webSpeechRecognition.onresult = (event) => {
      console.log('[LiveRecorder] STT Result received:', event.results[event.results.length - 1][0].transcript);
      let interimText = '';
      let finalText = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalText += transcript;
        } else {
          interimText += transcript;
        }
      }

      if (interimText) {
        this.onPartialResult?.(this.totalText + interimText);
      }

      if (finalText) {
        console.log('[LiveRecorder] Final Text:', finalText);
        this._processRecognizedText(finalText);
      }
    };

    this.webSpeechRecognition.onerror = (event) => {
      console.error('[LiveRecorder] Web Speech Error:', event.error);
      if (event.error === 'network') {
        this.onError?.('网络连接错误：无法连接到 Google 语音服务。');
      } else if (event.error === 'not-allowed') {
        this.onError?.('权限错误：麦克风访问被拒绝。');
      } else if (event.error === 'no-speech') {
        console.warn('[LiveRecorder] No speech detected.');
      } else {
        this.onError?.(`语音识别错误: ${event.error}`);
      }
    };

    this.webSpeechRecognition.onend = () => {
      console.log('[LiveRecorder] Web Speech Recognition ended');
      // Auto-restart if still recording (Web Speech API stops after silence)
      if (this.isRecording) {
        console.log('[LiveRecorder] Restarting Web Speech Recognition...');
        try {
          this.webSpeechRecognition.start();
        } catch (e) { 
          console.error('[LiveRecorder] Restart failed:', e);
        }
      }
    };

    this.webSpeechRecognition.start();
  }

  _stopWebSpeech() {
    if (this.webSpeechRecognition) {
      this.webSpeechRecognition.stop();
      this.webSpeechRecognition = null;
    }
    this._cleanupAudio();
  }

  // ── Vosk Browser (WASM) ───────────────────────────────────────

  async _startVoskBrowser() {
    console.log('[LiveRecorder] Initializing Vosk Browser...');

    // Dynamic import to avoid bundling if not needed
    try {
      const { createModel } = await import('vosk-browser');

      const modelUrl = '/models/vosk-model-small-cn-0.22.tar.gz';
      console.log(`[LiveRecorder] Loading model from ${modelUrl}...`);

      // Load model (singleton pattern if possible, but here we create new for simplicity)
      if (!this.voskBrowserModel) {
        try {
          this.voskBrowserModel = await createModel(modelUrl);
        } catch (modelErr) {
          console.error('[LiveRecorder] Failed to load model:', modelErr);
          throw new Error('无法加载语音模型。请确保已下载 vosk-model-small-cn-0.22.tar.gz 并放置在 public/models/ 目录下。详见 README。');
        }
      }

      this.voskBrowserRecognizer = new this.voskBrowserModel.KaldiRecognizer(16000);

      this.voskBrowserRecognizer.on("result", (message) => {
        const text = message.result.text;
        if (text) {
          console.log('[LiveRecorder] Vosk Browser Final:', text);
          this._processRecognizedText(text);
        }
      });

      this.voskBrowserRecognizer.on("partialresult", (message) => {
        const partial = message.result.partial;
        if (partial) {
          this.onPartialResult?.(this.totalText + partial);
        }
      });

      // Audio setup
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000 // Request 16k if possible
        },
      });

      this.audioContext = new AudioContext({ sampleRate: 16000 }); // Try to force 16k
      const source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this._startVolumeAnalysis(source);

      await this.audioContext.audioWorklet.addModule('/pcm-processor.js');
      this._workletNode = new AudioWorkletNode(this.audioContext, 'pcm-processor');

      this._workletNode.port.onmessage = (e) => {
        if (!this.isRecording || !this.voskBrowserRecognizer) return;
        // e.data is ArrayBuffer (Float32)
        const float32 = new Float32Array(e.data);
        // vosk-browser accepts Float32Array directly and handles downsampling if needed?
        // Docs say "AudioBuffer or Float32Array".

        if (this.audioContext.sampleRate !== 16000) {
             const resampled = this._resampleTo16k(float32, this.audioContext.sampleRate);
             // acceptWaveform expects Float32Array or AudioBuffer.
             this.voskBrowserRecognizer.acceptWaveform(resampled);
        } else {
             this.voskBrowserRecognizer.acceptWaveform(float32);
        }
      };

      source.connect(this._workletNode);
      this._workletNode.connect(this.audioContext.destination); // Keep pipeline alive
      console.log('[LiveRecorder] Vosk Browser started');

    } catch (err) {
      console.error('[LiveRecorder] Vosk Browser error:', err);
      throw err;
    }
  }

  async _stopVoskBrowser() {
    if (this.voskBrowserRecognizer) {
      this.voskBrowserRecognizer.remove(); // Clean up workers
      this.voskBrowserRecognizer = null;
    }

    // Model instance might need cleanup? vosk-browser model.terminate()?
    // We keep model loaded for reuse.

    if (this._workletNode) {
      this._workletNode.port.postMessage('stop');
      this._workletNode.disconnect();
      this._workletNode = null;
    }
    this._cleanupAudio();
  }

  // ── Common ────────────────────────────────────────────────────

  _processRecognizedText(text) {
    const now = Date.now() - this.startTime;
    const chars = extractChineseChars(text);

    console.log(`[LiveRecorder] Processing ${chars.length} chars at ${now}ms`);

    // Distribute timestamps evenly across recognized characters
    if (chars.length > 0) {
      const prevTime = this.charEvents.length > 0
        ? this.charEvents[this.charEvents.length - 1].time
        : 0;
      const gap = now - prevTime;
      const step = gap / chars.length;

      chars.forEach((char, i) => {
        this.charEvents.push({
          char,
          time: Math.round(prevTime + step * (i + 1)),
        });
      });
    }

    this.totalText += text;
    this.onFinalResult?.(this.totalText, this.charEvents);
  }
}
