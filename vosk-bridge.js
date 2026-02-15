const koffi = require('koffi');
const path = require('path');
const fs = require('fs');

/**
 * Custom Vosk bridge using Koffi for modern Node.js support.
 * Re-refined to be extremely careful with native pointers and types.
 */

// Path to the prebuilt DLL
const libPath = path.join(__dirname, 'node_modules', 'vosk', 'lib', 'win-x86_64', 'libvosk.dll');

if (!fs.existsSync(libPath)) {
    throw new Error(`Vosk library not found at: ${libPath}`);
}

const lib = koffi.load(libPath);

// Define types and functions
// Using 'pointer' type for handles
const VoskModelPtr = 'void *';
const VoskRecognizerPtr = 'void *';

const vosk_model_new = lib.func('vosk_model_new', VoskModelPtr, ['string']);
const vosk_model_free = lib.func('vosk_model_free', 'void', [VoskModelPtr]);
const vosk_recognizer_new = lib.func('vosk_recognizer_new', VoskRecognizerPtr, [VoskModelPtr, 'float']);
const vosk_recognizer_free = lib.func('vosk_recognizer_free', 'void', [VoskRecognizerPtr]);
const vosk_recognizer_accept_waveform = lib.func('vosk_recognizer_accept_waveform', 'int', [VoskRecognizerPtr, 'const uint8_t *', 'int']);
const vosk_recognizer_result = lib.func('vosk_recognizer_result', 'string', [VoskRecognizerPtr]);
const vosk_recognizer_partial_result = lib.func('vosk_recognizer_partial_result', 'string', [VoskRecognizerPtr]);
const vosk_recognizer_final_result = lib.func('vosk_recognizer_final_result', 'string', [VoskRecognizerPtr]);
const vosk_set_log_level = lib.func('vosk_set_log_level', 'void', ['int']);

class Model {
    constructor(modelPath) {
        this.handle = vosk_model_new(modelPath);
        if (!this.handle) throw new Error('Failed to load Vosk model');
    }
    free() {
        if (this.handle) {
            vosk_model_free(this.handle);
            this.handle = null;
        }
    }
}

class Recognizer {
    constructor(model, sampleRate) {
        if (!model || !model.handle) throw new Error('Valid model is required');
        this.handle = vosk_recognizer_new(model.handle, sampleRate);
        if (!this.handle) throw new Error('Failed to create Vosk recognizer');
    }
    acceptWaveform(buffer) {
        if (!this.handle) return false;
        // buffer must be a Node.js Buffer
        return vosk_recognizer_accept_waveform(this.handle, buffer, buffer.length) !== 0;
    }
    result() {
        if (!this.handle) return '{}';
        return vosk_recognizer_result(this.handle) || '{}';
    }
    partialResult() {
        if (!this.handle) return '{}';
        return vosk_recognizer_partial_result(this.handle) || '{}';
    }
    finalResult() {
        if (!this.handle) return '{}';
        return vosk_recognizer_final_result(this.handle) || '{}';
    }
    free() {
        if (this.handle) {
            vosk_recognizer_free(this.handle);
            this.handle = null;
        }
    }
}

module.exports = {
    Model,
    Recognizer,
    setLogLevel: (level) => vosk_set_log_level(level)
};
