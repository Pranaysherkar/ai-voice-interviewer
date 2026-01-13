/**
 * Audio Utilities
 * Handles audio capture, format conversion, and playback for OpenAI Realtime API
 */

/**
 * Request microphone access
 * @returns {Promise<MediaStream>} Media stream from microphone
 */
export async function requestMicrophoneAccess() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1, // Mono
        sampleRate: 24000, // 24kHz (OpenAI requirement)
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        // Request better audio quality for transcription
        sampleSize: 16, // 16-bit samples
        latency: 0.01, // Low latency (10ms)
      },
    });
    return stream;
  } catch (error) {
    throw new Error(`Microphone access denied: ${error.message}`);
  }
}

/**
 * Create AudioContext for processing
 * @returns {AudioContext} Web Audio API context
 */
export function createAudioContext() {
  return new (window.AudioContext || window.webkitAudioContext)({
    sampleRate: 24000, // 24kHz
  });
}

/**
 * Convert Float32Array (browser mic) to Int16Array PCM16 (OpenAI format)
 * @param {Float32Array} float32Array - Audio data from browser
 * @returns {ArrayBuffer} PCM16 audio buffer
 */
export function convertToPCM16(float32Array) {
  const int16Array = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    // Clamp value between -1 and 1
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    // Convert to 16-bit integer
    int16Array[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return int16Array.buffer;
}

/**
 * Convert Int16Array PCM16 (OpenAI) to Float32Array (browser speakers)
 * @param {ArrayBuffer} arrayBuffer - PCM16 audio buffer
 * @returns {Float32Array} Float32Array for audio playback
 */
export function pcm16ToFloat32(arrayBuffer) {
  const int16Array = new Int16Array(arrayBuffer);
  const float32Array = new Float32Array(int16Array.length);
  for (let i = 0; i < int16Array.length; i++) {
    // Convert 16-bit integer back to float (-1 to 1)
    float32Array[i] = int16Array[i] / (int16Array[i] < 0 ? 0x8000 : 0x7FFF);
  }
  return float32Array;
}

/**
 * Create audio capture processor
 * @param {MediaStream} stream - Microphone stream
 * @param {AudioContext} audioContext - Audio context
 * @param {Function} onAudioChunk - Callback for each audio chunk (receives ArrayBuffer)
 * @returns {Object} Processor object with stop method
 */
export function createAudioCapture(stream, audioContext, onAudioChunk) {
  const source = audioContext.createMediaStreamSource(stream);
  
  // Use ScriptProcessorNode (deprecated but widely supported)
  // For production, consider using AudioWorkletNode
  const bufferSize = 4096;
  const processor = audioContext.createScriptProcessor(bufferSize, 1, 1);

  // Target: 480 samples per chunk (20ms at 24kHz)
  const targetChunkSize = 480;
  let audioBuffer = new Float32Array(0);

  processor.onaudioprocess = (event) => {
    const inputData = event.inputBuffer.getChannelData(0); // Mono channel
    
    // Accumulate audio data
    const newBuffer = new Float32Array(audioBuffer.length + inputData.length);
    newBuffer.set(audioBuffer);
    newBuffer.set(inputData, audioBuffer.length);
    audioBuffer = newBuffer;
    
    // Process in chunks of targetChunkSize
    while (audioBuffer.length >= targetChunkSize) {
      const chunk = audioBuffer.slice(0, targetChunkSize);
      audioBuffer = audioBuffer.slice(targetChunkSize);
      
      // Convert to PCM16 and send
      const pcm16Buffer = convertToPCM16(chunk);
      onAudioChunk(pcm16Buffer);
    }
  };

  source.connect(processor);
  // Connect to destination to keep processor active (or use a dummy destination)
  const dummyDestination = audioContext.createMediaStreamDestination();
  processor.connect(dummyDestination);

  return {
    stop: () => {
      processor.disconnect();
      source.disconnect();
      dummyDestination.disconnect();
      stream.getTracks().forEach(track => track.stop());
    },
  };
}

/**
 * Create audio player for PCM16 playback
 * @param {AudioContext} audioContext - Audio context
 * @returns {Object} Player object with play method
 */
export function createAudioPlayer(audioContext) {
  const audioQueue = [];
  let isPlaying = false;
  let nextPlayTime = audioContext.currentTime;

  const playNextChunk = () => {
    if (audioQueue.length === 0) {
      isPlaying = false;
      return;
    }

    const chunk = audioQueue.shift();
    const float32Data = pcm16ToFloat32(chunk);
    
    // Create buffer and play
    const buffer = audioContext.createBuffer(1, float32Data.length, 24000);
    buffer.getChannelData(0).set(float32Data);
    
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    
    const duration = buffer.duration;
    source.start(nextPlayTime);
    nextPlayTime += duration;
    
    // Schedule next chunk
    source.onended = () => {
      if (audioQueue.length > 0) {
        playNextChunk();
      } else {
        isPlaying = false;
      }
    };
  };

  return {
    /**
     * Queue audio chunk for playback
     * @param {ArrayBuffer} audioChunk - PCM16 audio chunk
     */
    queueAudio: (audioChunk) => {
      audioQueue.push(audioChunk);
      if (!isPlaying) {
        isPlaying = true;
        playNextChunk();
      }
    },
    
    /**
     * Clear audio queue
     */
    clear: () => {
      audioQueue.length = 0;
      isPlaying = false;
    },
    
    /**
     * Get queue length
     */
    getQueueLength: () => audioQueue.length,
  };
}

/**
 * Stop all audio tracks in a stream
 * @param {MediaStream} stream - Media stream to stop
 */
export function stopMediaStream(stream) {
  if (stream) {
    stream.getTracks().forEach(track => {
      track.stop();
    });
  }
}
