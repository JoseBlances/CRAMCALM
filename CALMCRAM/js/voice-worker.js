/**
 * CramCalm — on-device speech-to-text (Whisper via Transformers.js).
 * Runs in a module Web Worker so transcription never freezes the page.
 * Used when the browser has no working built-in speech recognition (Opera, Brave, Firefox...).
 * The model downloads once (~77 MB) and is then cached by the browser.
 */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

const MODEL_ID = 'onnx-community/whisper-base.en';

env.allowLocalModels = false;

let transcriberPromise = null;

function loadTranscriber() {
    if (!transcriberPromise) {
        transcriberPromise = pipeline('automatic-speech-recognition', MODEL_ID, {
            device: 'wasm',
            dtype: 'q8',
            progress_callback: (info) => self.postMessage({ type: 'progress', data: info }),
        }).catch((err) => {
            transcriberPromise = null; // let the next request retry the download
            throw err;
        });
    }
    return transcriberPromise;
}

self.onmessage = async (event) => {
    const { id, type, audio } = event.data || {};
    try {
        if (type === 'load') {
            await loadTranscriber();
            self.postMessage({ id, type: 'ready' });
            return;
        }
        if (type === 'transcribe') {
            const transcriber = await loadTranscriber();
            // audio: Float32Array, mono, 16 kHz
            const output = await transcriber(audio, { chunk_length_s: 30, stride_length_s: 5 });
            self.postMessage({ id, type: 'result', text: output?.text || '' });
        }
    } catch (err) {
        self.postMessage({ id, type: 'error', error: String(err?.message || err) });
    }
};
