const logger = require('../utils/logger');

/**
 * Teams Media Service - Handles audio streaming between Teams and OpenAI
 * Works with Teams Media Platform (built into Bot Framework)
 */
class TeamsMediaService {
  constructor(callId) {
    this.callId = callId;
    this.audioSink = null;
    this.audioSource = null;
    this.realtimeService = null;
    this.audioBridge = null;
    this.isActive = false;
  }

  /**
   * Initialize with RealtimeService and AudioBridge
   * @param {RealtimeService} realtimeService - OpenAI Realtime API service
   * @param {AudioBridge} audioBridge - Audio format converter (optional)
   */
  initialize(realtimeService, audioBridge = null) {
    this.realtimeService = realtimeService;
    this.audioBridge = audioBridge;
    this.isActive = true;
    
    // Set up OpenAI → Teams audio stream
    if (this.realtimeService) {
      this.realtimeService.onAudioResponseCallback(async (audioBuffer) => {
        await this.sendAudioToTeams(audioBuffer);
      });
    }
    
    logger.info('TeamsMediaService initialized', { callId: this.callId });
  }

  /**
   * Handle incoming audio from Teams
   * @param {Buffer} audioBuffer - Audio from Teams
   */
  async processIncomingAudio(audioBuffer) {
    if (!this.isActive || !this.realtimeService || !this.realtimeService.isConnected) {
      logger.warn('RealtimeService not available for audio processing', { callId: this.callId });
      return;
    }

    try {
      let pcm16Audio = audioBuffer;
      
      // Convert Teams audio format to PCM16 if AudioBridge is available
      if (this.audioBridge) {
        pcm16Audio = await this.audioBridge.streamToOpenAI(audioBuffer);
        if (!pcm16Audio) {
          return; // Not enough data buffered yet
        }
      }
      
      // Send to OpenAI Realtime API
      this.realtimeService.sendAudio(pcm16Audio);
      
      logger.debug('Audio sent to OpenAI', { 
        callId: this.callId,
        size: pcm16Audio.length 
      });
    } catch (error) {
      logger.error('Error processing incoming audio:', {
        callId: this.callId,
        error: error.message,
        stack: error.stack,
      });
    }
  }

  /**
   * Commit audio buffer (signal end of user speech)
   */
  commitAudio() {
    if (this.realtimeService && this.realtimeService.isConnected) {
      this.realtimeService.commitAudio();
      logger.debug('Audio committed to OpenAI', { callId: this.callId });
    }
  }

  /**
   * Send audio to Teams
   * @param {Buffer} audioBuffer - PCM16 audio from OpenAI
   */
  async sendAudioToTeams(audioBuffer) {
    if (!this.isActive || !this.audioSink) {
      logger.debug('Audio sink not available', { callId: this.callId });
      return;
    }

    try {
      let teamsAudio = audioBuffer;
      
      // Convert PCM16 to Teams format if AudioBridge is available
      if (this.audioBridge) {
        teamsAudio = await this.audioBridge.streamToTeams(audioBuffer);
        if (!teamsAudio) {
          return; // Not enough data buffered yet
        }
      }
      
      // Send to Teams via audio sink
      await this.audioSink.write(teamsAudio);
      
      logger.debug('Audio sent to Teams', { 
        callId: this.callId,
        size: teamsAudio.length 
      });
    } catch (error) {
      logger.error('Error sending audio to Teams:', {
        callId: this.callId,
        error: error.message,
        stack: error.stack,
      });
    }
  }

  /**
   * Set audio sink (where to send audio to Teams)
   * @param {Object} sink - Teams audio sink
   */
  setAudioSink(sink) {
    this.audioSink = sink;
    logger.debug('Audio sink configured', { callId: this.callId });
  }

  /**
   * Set audio source (where to receive audio from Teams)
   * @param {Object} source - Teams audio source
   */
  setAudioSource(source) {
    this.audioSource = source;
    
    // Listen for incoming audio
    if (source && typeof source.on === 'function') {
      source.on('audio', async (audioBuffer) => {
        await this.processIncomingAudio(audioBuffer);
      });
      
      source.on('audioEnd', () => {
        // User finished speaking, commit audio
        this.commitAudio();
      });
      
      logger.debug('Audio source configured with listeners', { callId: this.callId });
    } else {
      logger.warn('Audio source does not support event listeners', { callId: this.callId });
    }
  }

  /**
   * Stop the media service
   */
  stop() {
    this.isActive = false;
    this.audioSink = null;
    this.audioSource = null;
    logger.info('TeamsMediaService stopped', { callId: this.callId });
  }

  /**
   * Get service status
   * @returns {Object} Status information
   */
  getStatus() {
    return {
      callId: this.callId,
      isActive: this.isActive,
      hasAudioSink: !!this.audioSink,
      hasAudioSource: !!this.audioSource,
      hasRealtimeService: !!this.realtimeService,
      realtimeConnected: this.realtimeService?.isConnected || false,
    };
  }
}

module.exports = TeamsMediaService;

