const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { asyncHandler } = require('../utils/errorHandler');
const voiceInterviewService = require('../services/voiceInterviewService');

/**
 * POST /api/voice/call-started
 * C# bot notifies that a call has started
 * Returns initial greeting text for bot to speak
 */
router.post(
  '/call-started',
  asyncHandler(async (req, res) => {
    const { callId, meetingId, timestamp } = req.body;

    if (!callId) {
      return res.status(400).json({
        success: false,
        error: 'callId is required',
      });
    }

    logger.info('Call started notification received', { callId, meetingId });

    try {
      // Initialize interview session for this call
      const greeting = await voiceInterviewService.initializeCall(callId, meetingId);

      res.json({
        success: true,
        initialGreeting: greeting,
      });
    } catch (error) {
      logger.error('Error initializing call', { callId, error: error.message });
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  })
);

/**
 * POST /api/voice/transcript
 * C# bot sends transcribed text from candidate speech
 * Returns AI-generated response text
 */
router.post(
  '/transcript',
  asyncHandler(async (req, res) => {
    const { callId, text, isFinal, timestamp } = req.body;

    if (!callId || !text) {
      return res.status(400).json({
        success: false,
        error: 'callId and text are required',
      });
    }

    logger.info('Transcript received', { callId, text, isFinal });

    try {
      // Process transcript through OpenAI and get AI response
      const response = await voiceInterviewService.processTranscript(callId, text, isFinal);

      res.json({
        success: true,
        aiResponse: response.text,
        shouldContinue: response.shouldContinue,
      });
    } catch (error) {
      logger.error('Error processing transcript', { callId, error: error.message });
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  })
);

/**
 * POST /api/voice/bot-finished-speaking
 * C# bot notifies that it has finished speaking
 */
router.post(
  '/bot-finished-speaking',
  asyncHandler(async (req, res) => {
    const { callId, timestamp } = req.body;

    if (!callId) {
      return res.status(400).json({
        success: false,
        error: 'callId is required',
      });
    }

    logger.debug('Bot finished speaking notification', { callId });

    try {
      // Update conversation state if needed
      await voiceInterviewService.handleBotFinishedSpeaking(callId);

      res.json({
        success: true,
      });
    } catch (error) {
      logger.error('Error handling bot finished speaking', { callId, error: error.message });
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  })
);

/**
 * POST /api/voice/end-interview
 * Node.js backend signals C# bot to end the interview
 * This is a callback endpoint that C# bot can call to check if interview should end
 * OR it can be called by Node.js to signal C# bot
 */
router.post(
  '/end-interview',
  asyncHandler(async (req, res) => {
    const { callId, reason, finalMessage } = req.body;

    if (!callId) {
      return res.status(400).json({
        success: false,
        error: 'callId is required',
      });
    }

    logger.info('End interview requested', { callId, reason });

    try {
      await voiceInterviewService.endInterview(callId, reason, finalMessage);

      res.json({
        success: true,
      });
    } catch (error) {
      logger.error('Error ending interview', { callId, error: error.message });
      res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  })
);

module.exports = router;

