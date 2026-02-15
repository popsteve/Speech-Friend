/**
 * Audio Upload Handler — Process uploaded audio files for CPM analysis
 * In browser dev mode, uses Web Audio API to decode and simulate analysis
 */

import { extractChineseChars, calculateSlidingCPM, detectPauses, calculateCPM } from './cpmCalculator.js';

export class AudioUploader {
  constructor() {
    this.onProgress = null;   // callback(percent)
    this.onComplete = null;   // callback({avgCPM, maxCPM, minCPM, totalChars, pauses, slidingData})
    this.onError = null;      // callback(errorMsg)
  }

  /**
   * Analyze an audio file
   * For MVP: use Web Speech API to transcribe, then compute CPM
   * (Vosk file analysis will be added when model is available)
   */
  async analyzeFile(file) {
    try {
      this.onProgress?.(10);

      // Decode the audio to get duration
      const audioContext = new AudioContext();
      const arrayBuffer = await file.arrayBuffer();
      const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
      const durationMs = audioBuffer.duration * 1000;

      this.onProgress?.(30);

      // Use Web Speech API to transcribe
      const text = await this._transcribeWithWebSpeech(file);
      this.onProgress?.(80);

      const chars = extractChineseChars(text);
      if (chars.length === 0) {
        this.onError?.('未检测到中文语音内容');
        return;
      }

      // Distribute characters evenly across duration for visualization
      const charEvents = chars.map((char, i) => ({
        char,
        time: Math.round((i / chars.length) * durationMs),
      }));

      const slidingData = calculateSlidingCPM(charEvents, 5000);
      const pauses = detectPauses(charEvents, 1500);
      const avgCPM = calculateCPM(chars.length, durationMs);
      const cpmValues = slidingData.map(d => d.cpm).filter(v => v > 0);
      const maxCPM = cpmValues.length > 0 ? Math.max(...cpmValues) : avgCPM;
      const minCPM = cpmValues.length > 0 ? Math.min(...cpmValues) : avgCPM;

      this.onProgress?.(100);

      this.onComplete?.({
        avgCPM,
        maxCPM,
        minCPM,
        totalChars: chars.length,
        pauses,
        slidingData,
        durationMs,
        text,
      });

      audioContext.close();
    } catch (err) {
      this.onError?.(err.message || '文件分析失败');
    }
  }

  /**
   * Transcribe audio using Web Speech API
   * Note: This is a simplified approach for MVP
   */
  _transcribeWithWebSpeech(file) {
    return new Promise((resolve, reject) => {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

      if (!SpeechRecognition) {
        // Fallback: generate demo data for testing
        resolve(this._generateDemoText());
        return;
      }

      // For file analysis, we play the audio and capture with Web Speech API
      const audio = new Audio(URL.createObjectURL(file));
      const recognition = new SpeechRecognition();
      recognition.lang = 'zh-CN';
      recognition.continuous = true;
      recognition.interimResults = false;

      let fullText = '';

      recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            fullText += event.results[i][0].transcript;
          }
        }
      };

      recognition.onend = () => {
        audio.pause();
        URL.revokeObjectURL(audio.src);
        resolve(fullText || this._generateDemoText());
      };

      recognition.onerror = (event) => {
        if (event.error === 'no-speech') {
          resolve(fullText || this._generateDemoText());
        } else {
          // Fallback to demo
          resolve(this._generateDemoText());
        }
      };

      audio.onended = () => {
        setTimeout(() => recognition.stop(), 1000);
      };

      recognition.start();
      audio.play().catch(() => {
        recognition.stop();
        resolve(this._generateDemoText());
      });
    });
  }

  /**
   * Generate demo text for testing when STT is not available
   */
  _generateDemoText() {
    return '这是一段演示文本用于测试语速分析功能我们的目标是帮助演讲者更好地控制自己的说话节奏通过实时反馈来提升演讲效果' +
      '语速对于一场好的演讲至关重要说话太快会让听众跟不上说话太慢又会让听众失去耐心一个优秀的演讲者应该能够灵活地调整自己的语速' +
      '在重要的观点上放慢速度让听众有时间消化而在过渡段落适当加快速度保持演讲的活力和节奏感';
  }
}
