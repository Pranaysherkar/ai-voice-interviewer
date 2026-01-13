const logger = require('../utils/logger');
const RealtimeService = require('./realtimeService');

/**
 * Interview Bot - Handles voice interviews on your platform
 */
class InterviewBot {
  constructor() {
    this.realtimeSessions = new Map(); // meetingId -> RealtimeService
    this.meetingStates = new Map(); // meetingId -> state
  }

  /**
   * Handle incoming message
   * @param {Object} messageData - Message data from your platform
   * @param {string} messageData.text - Message text
   * @param {string} messageData.meetingId - Meeting/interview ID
   * @param {string} messageData.userId - User ID
   * @returns {Promise<string>} Response text
   */
  async handleMessage(messageData) {
    try {
      const { text, meetingId, userId } = messageData;
      
      logger.info('Message received', {
        userId,
        text,
        meetingId,
      });

      // Get or create RealtimeService session for this meeting
      let realtimeService = this.realtimeSessions.get(meetingId);
      
      if (!realtimeService) {
        logger.info('Creating new RealtimeService session', { meetingId });
        realtimeService = new RealtimeService();
        
        // Set up event handlers
        realtimeService.onResponseText = (text) => {
          logger.debug('Received response text from OpenAI', { text });
        };
        
        realtimeService.onError = (error) => {
          logger.error('RealtimeService error', { error: error.message });
        };
        
        // Connect to OpenAI Realtime API
        try {
          await realtimeService.connect({
            modalities: ['text'],
            instructions: 'You are an AI interview assistant. Answer questions professionally and helpfully.',
            voice: 'alloy',
            temperature: 0.8,
          });
          
          this.realtimeSessions.set(meetingId, realtimeService);
          logger.info('RealtimeService connected successfully', { meetingId });
        } catch (connectError) {
          logger.error('Failed to connect RealtimeService', {
            error: connectError.message,
            stack: connectError.stack,
          });
          throw new Error('Failed to initialize AI service');
        }
      }
      
      // Send user message to OpenAI and get response
      try {
        logger.info('Sending message to OpenAI', { text });
        
        // Send the user's text to OpenAI
        await realtimeService.sendText(text);
        
        // Wait for response (with 30 second timeout for longer responses)
        const response = await this.waitForResponse(realtimeService, 30000);
        
        if (response) {
          logger.info('AI response generated successfully');
          return response;
        } else {
          logger.warn('No response received from OpenAI within timeout');
          return 'I\'m thinking... (response timeout after 30 seconds)';
        }
      } catch (aiError) {
        logger.error('Error getting AI response', {
          error: aiError.message,
          stack: aiError.stack,
        });
        throw new Error('Sorry, I had trouble processing that. Please try again.');
      }
    } catch (error) {
      logger.error('Error in handleMessage:', error);
      throw error;
    }
  }

  /**
   * Initialize interview session
   * @param {string} meetingId - Meeting/interview ID
   * @returns {Promise<void>}
   */
  async initializeInterview(meetingId) {

    try {
      logger.info('Initializing interview session', { meetingId });

      // Initialize meeting state
      this.meetingStates.set(meetingId, {
        status: 'initialized',
        startTime: new Date(),
        introductionGiven: false,
      });

      // Initialize RealtimeService session
      await this.initializeRealtimeSession(meetingId);

      logger.info('Interview session initialized', { meetingId });
    } catch (error) {
      logger.error('Error initializing interview:', error);
      throw error;
    }
  }

  /**
   * Start interview introduction
   * @param {string} meetingId - Meeting ID
   * @returns {Promise<string>} Introduction message
   */
  async startInterviewIntroduction(meetingId) {
    try {
      logger.info('Starting interview introduction', { meetingId });

      const introMessage = `Hello! I'm your AI interview assistant. I'm here to conduct your interview today.

Could you please introduce yourself? Tell me your name and a bit about your background.`;

      // Trigger voice introduction via Realtime API if available
      const realtimeService = this.realtimeSessions.get(meetingId);
      if (realtimeService && realtimeService.isConnected) {
        logger.info('Triggering voice introduction');
        realtimeService.startIntroduction();
      }

      return introMessage;
    } catch (error) {
      logger.error('Error starting introduction:', error);
      throw error;
    }
  }

  /**
   * Initialize OpenAI Realtime API session for voice
   * @param {string} meetingId - Meeting ID
   */
  async initializeRealtimeSession(meetingId) {
    let realtimeService = null;
    try {
      logger.info('Initializing Realtime API session for meeting:', meetingId);

      realtimeService = new RealtimeService();
      
      // Set up callbacks for audio/transcription
      // Audio response will be handled by connectAudioStreams
      realtimeService.onAudioResponseCallback((audioBuffer) => {
        // This will be connected to audio bridge in connectAudioStreams
        logger.debug('Received audio response from OpenAI', { 
          meetingId,
          audioSize: audioBuffer.length 
        });
      });

      realtimeService.onTranscriptionCallback((transcript) => {
        logger.info('Candidate said:', { meetingId, transcript });
        // Store transcript for evaluation
        const state = this.meetingStates.get(meetingId);
        if (state) {
          if (!state.transcripts) {
            state.transcripts = [];
          }
          state.transcripts.push({
            text: transcript,
            timestamp: new Date().toISOString(),
          });
          this.meetingStates.set(meetingId, state);
        }
      });

      // Connect to Realtime API with retry logic
      let connected = false;
      let retryCount = 0;
      const maxRetries = 3;

      while (!connected && retryCount < maxRetries) {
        try {
          await realtimeService.connect({
            voice: 'alloy',
            instructions: this.getInterviewInstructions(),
          });
          connected = true;
        } catch (connectError) {
          retryCount++;
          logger.warn('Failed to connect to Realtime API, retrying...', {
            meetingId,
            attempt: retryCount,
            maxRetries,
            error: connectError.message,
          });

          if (retryCount >= maxRetries) {
            throw new Error(`Failed to connect to Realtime API after ${maxRetries} attempts: ${connectError.message}`);
          }

          // Wait before retry (exponential backoff)
          await new Promise(resolve => setTimeout(resolve, 1000 * retryCount));
        }
      }

      this.realtimeSessions.set(meetingId, realtimeService);
      logger.info('Realtime session initialized for meeting:', meetingId);

    } catch (error) {
      logger.error('Failed to initialize Realtime session:', {
        meetingId,
        error: error.message,
        stack: error.stack,
      });
      
      // Cleanup if partially initialized
      if (realtimeService) {
        try {
          realtimeService.disconnect();
        } catch (cleanupError) {
          logger.error('Error cleaning up failed Realtime service:', cleanupError);
        }
      }
      
      throw error;
    }
  }


  /**
   * Get interview instructions for Realtime API
   * @returns {string}
   */
  getInterviewInstructions() {
    return `You are an AI interview assistant conducting a professional technical interview.

When you first speak:
1. Introduce yourself: "Hello! I'm your AI interview assistant. I'm here to conduct your interview today."
2. Ask for introduction: "Could you please introduce yourself? Tell me your name and a bit about your background."
3. Listen carefully to their response.
4. Acknowledge warmly: "Thank you for the introduction! It's great to meet you."
5. Transition: "Now let's begin the interview. I'll ask you some questions based on the job description."

During the interview:
- Ask clear, concise technical questions
- Listen actively and let them finish
- Provide thoughtful follow-up questions
- Be professional but friendly
- Allow time to think (don't rush)
- Acknowledge good answers positively

Keep responses natural and conversational. Speak clearly at a moderate pace.`;
  }

  /**
   * End interview session
   * @param {string} meetingId - Meeting ID
   * @returns {Promise<void>}
   */
  async endInterview(meetingId) {
    try {
      logger.info('Ending interview session', { meetingId });

      // Disconnect Realtime API
      const realtimeService = this.realtimeSessions.get(meetingId);
      if (realtimeService) {
        realtimeService.disconnect();
        this.realtimeSessions.delete(meetingId);
      }

      // Clean up meeting state
      this.meetingStates.delete(meetingId);

      logger.info('Interview session ended', { meetingId });
    } catch (error) {
      logger.error('Error ending interview:', error);
      throw error;
    }
  }

  /**
   * Wait for response from RealtimeService
   * @param {RealtimeService} realtimeService - The realtime service instance
   * @param {number} timeout - Timeout in milliseconds
   * @returns {Promise<string|null>} Response text or null if timeout
   */
  async waitForResponse(realtimeService, timeout = 10000) {
    return new Promise((resolve) => {
      let responseText = '';
      let timeoutId;
      
      // Set up response handler
      const originalHandler = realtimeService.onResponseText;
      realtimeService.onResponseText = (text) => {
        responseText += text;
        
        // Call original handler if it exists
        if (originalHandler) {
          originalHandler(text);
        }
      };
      
      // Set up completion handler
      const originalDoneHandler = realtimeService.onResponseDone;
      realtimeService.onResponseDone = () => {
        clearTimeout(timeoutId);
        
        // Restore original handler
        realtimeService.onResponseText = originalHandler;
        realtimeService.onResponseDone = originalDoneHandler;
        
        resolve(responseText || null);
        
        // Call original done handler if it exists
        if (originalDoneHandler) {
          originalDoneHandler();
        }
      };
      
      // Set timeout
      timeoutId = setTimeout(() => {
        // Restore original handlers
        realtimeService.onResponseText = originalHandler;
        realtimeService.onResponseDone = originalDoneHandler;
        
        resolve(responseText || null);
      }, timeout);
    });
  }
}

module.exports = InterviewBot;

