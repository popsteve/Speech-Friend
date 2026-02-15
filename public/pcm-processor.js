/**
 * Audio Worklet Processor for PCM capture.
 * Runs in a separate audio thread — safe, modern replacement for ScriptProcessorNode.
 */
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._active = true;
    this.port.onmessage = (e) => {
      if (e.data === 'stop') this._active = false;
    };
  }

  process(inputs) {
    if (!this._active) return false;

    const input = inputs[0];
    if (input && input.length > 0 && input[0].length > 0) {
      // Copy the Float32 samples and send to main thread
      const samples = new Float32Array(input[0]);
      this.port.postMessage(samples.buffer, [samples.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
