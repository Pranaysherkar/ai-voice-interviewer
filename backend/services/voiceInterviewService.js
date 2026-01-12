const logger = require('../utils/logger');
const RealtimeService = require('./realtimeService');

/**
 * Voice Interview Service
 * Manages interview sessions for voice calls from C# calling bot
 * Uses OpenAI Realtime API in text-only mode
 */
class VoiceInterviewService {
  constructor() {
    // Map of callId -> RealtimeService instance
    this.realtimeSessions = new Map();
    
    // Map of callId -> interview state
    this.interviewStates = new Map();
  }

  /**
   * Initialize interview session for a call
   * @param {string} callId - Unique call identifier
   * @param {string} meetingId - Teams meeting ID (optional)
   * @returns {Promise<string>} Initial greeting text
   */
  async initializeCall(callId, meetingId) {
    logger.info('Initializing voice interview session', { callId, meetingId });

    try {
      // Check if session already exists
      if (this.realtimeSessions.has(callId)) {
        logger.warn('Session already exists for callId', { callId });
        const state = this.interviewStates.get(callId);
        return state?.initialGreeting || this.getDefaultGreeting();
      }

      // Create new RealtimeService instance for this call
      const realtimeService = new RealtimeService();
      
      // Set up response text callback
      realtimeService.onResponseText = (text) => {
        logger.debug('Received response text from OpenAI', { callId, text });
        
        // Store response in interview state
        const state = this.interviewStates.get(callId);
        if (state) {
          if (!state.responses) {
            state.responses = [];
          }
          state.responses.push({
            text,
            timestamp: new Date().toISOString(),
          });
          this.interviewStates.set(callId, state);
        }
      };

      // Set up error callback
      realtimeService.onError = (error) => {
        logger.error('RealtimeService error', { callId, error: error.message });
      };

      // Connect to OpenAI Realtime API with TEXT modality only
      // C# bot handles STT/TTS, so we only need text processing
      await realtimeService.connect({
        modalities: ['text'], // Text-only mode
        instructions: this.getInterviewInstructions(),
        voice: 'alloy', // Not used in text mode, but required by API
      });

      // Store session
      this.realtimeSessions.set(callId, realtimeService);

      // Initialize interview state
      const initialGreeting = this.getDefaultGreeting();
      this.interviewStates.set(callId, {
        callId,
        meetingId,
        status: 'initialized',
        startedAt: new Date().toISOString(),
        initialGreeting,
        transcripts: [],
        responses: [],
        turnCount: 0,
      });

      logger.info('Voice interview session initialized', { callId });
      return initialGreeting;
    } catch (error) {
      logger.error('Failed to initialize voice interview session', {
        callId,
        error: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  /**
   * Process transcribed text from candidate
   * @param {string} callId - Call identifier
   * @param {string} text - Transcribed text from C# bot STT
   * @param {boolean} isFinal - Whether this is final transcript or partial
   * @returns {Promise<Object>} AI response with text and shouldContinue flag
   */
  async processTranscript(callId, text, isFinal = true) {
    logger.info('Processing transcript', { callId, text, isFinal });

    try {
      const realtimeService = this.realtimeSessions.get(callId);
      if (!realtimeService || !realtimeService.isConnected) {
        throw new Error(`No active session for callId: ${callId}`);
      }

      // Update interview state
      const state = this.interviewStates.get(callId);
      if (state) {
        if (!state.transcripts) {
          state.transcripts = [];
        }
        state.transcripts.push({
          text,
          isFinal,
          timestamp: new Date().toISOString(),
        });
        state.turnCount++;
        state.status = 'in_progress';
        this.interviewStates.set(callId, state);
      }

      // Only process final transcripts (not partial/interim)
      if (!isFinal) {
        return {
          text: null,
          shouldContinue: true,
        };
      }

      // Send text to OpenAI Realtime API
      await realtimeService.sendText(text);

      // Wait for response (with timeout)
      const response = await this.waitForResponse(realtimeService, 30000);

      if (response) {
        logger.info('Received AI response', { callId, response });
        return {
          text: response,
          shouldContinue: true,
        };
      } else {
        logger.warn('No response from OpenAI within timeout', { callId });
        return {
          text: "I'm sorry, I didn't catch that. Could you repeat?",
          shouldContinue: true,
        };
      }
    } catch (error) {
      logger.error('Error processing transcript', {
        callId,
        error: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  /**
   * Wait for response from OpenAI Realtime API
   * @param {RealtimeService} realtimeService - Realtime service instance
   * @param {number} timeoutMs - Timeout in milliseconds
   * @returns {Promise<string|null>} Response text or null if timeout
   */
  async waitForResponse(realtimeService, timeoutMs = 30000) {
    return new Promise((resolve) => {
      let resolved = false;
      let responseText = null;

      // Set up one-time response handler
      const originalOnResponseText = realtimeService.onResponseText;
      realtimeService.onResponseText = (text) => {
        if (!resolved) {
          resolved = true;
          responseText = text;
          realtimeService.onResponseText = originalOnResponseText;
          resolve(text);
        } else {
          // Call original handler if it exists
          if (originalOnResponseText) {
            originalOnResponseText(text);
          }
        }
      };

      // Timeout handler
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          realtimeService.onResponseText = originalOnResponseText;
          resolve(null);
        }
      }, timeoutMs);
    });
  }

  /**
   * Handle bot finished speaking notification
   * @param {string} callId - Call identifier
   */
  async handleBotFinishedSpeaking(callId) {
    logger.debug('Bot finished speaking', { callId });

    const state = this.interviewStates.get(callId);
    if (state) {
      state.lastBotSpokeAt = new Date().toISOString();
      this.interviewStates.set(callId, state);
    }
  }

  /**
   * End interview session
   * @param {string} callId - Call identifier
   * @param {string} reason - Reason for ending
   * @param {string} finalMessage - Final message to send
   */
  async endInterview(callId, reason, finalMessage) {
    logger.info('Ending interview session', { callId, reason });

    try {
      // Cleanup RealtimeService
      const realtimeService = this.realtimeSessions.get(callId);
      if (realtimeService) {
        try {
          await realtimeService.disconnect();
        } catch (error) {
          logger.error('Error disconnecting RealtimeService', { callId, error: error.message });
        }
        this.realtimeSessions.delete(callId);
      }

      // Update interview state
      const state = this.interviewStates.get(callId);
      if (state) {
        state.status = 'completed';
        state.endedAt = new Date().toISOString();
        state.endReason = reason;
        state.finalMessage = finalMessage;
        this.interviewStates.set(callId, state);

        // TODO: Persist interview data to database
        // await this.saveInterviewToDatabase(state);
      }

      logger.info('Interview session ended', { callId });
    } catch (error) {
      logger.error('Error ending interview', {
        callId,
        error: error.message,
        stack: error.stack,
      });
      throw error;
    }
  }

  /**
   * Get default greeting text
   * @returns {string}
   */
  getDefaultGreeting() {
    return "Hello! I'm your AI interview assistant. I'm here to conduct your interview today. Could you please introduce yourself? Tell me your name and a bit about your background.";
  }

  /**
   * Get interview instructions for OpenAI
   * @returns {string}
   */
  getInterviewInstructions() {
    return `You are an AI interview assistant conducting a professional technical interview via voice.

When you first speak:
1. Introduce yourself: "Hello! I'm your AI interview assistant. I'm here to conduct your interview today."
2. Ask for introduction: "Could you please introduce yourself? Tell me your name and a bit about your background."
3. Listen carefully to their response.
4. Acknowledge warmly: "Thank you for the introduction! It's great to meet you."
5. Transition: "Now let's begin the interview. I'll ask you some questions based on the job description."

During the interview:
- Ask clear, concise technical questions
- Listen actively and let them finish speaking
- Provide thoughtful follow-up questions
- Be professional but friendly
- Allow time to think (don't rush)
- Acknowledge good answers positively

Keep responses natural and conversational. Speak clearly at a moderate pace.`;
  }

  /**
   * Get interview state for a call
   * @param {string} callId - Call identifier
   * @returns {Object|null}
   */
  getInterviewState(callId) {
    return this.interviewStates.get(callId) || null;
  }
}

// Export singleton instance
module.exports = new VoiceInterviewService();

