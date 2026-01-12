const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { adapter } = require('../config/bot');
const { CloudAdapter } = require('botbuilder');
const InterviewBot = require('../services/interviewBot');
const TeamsMediaService = require('../services/teamsMediaService');
const RealtimeService = require('../services/realtimeService');

// Create bot instance (InterviewBot with voice capabilities)
const bot = new InterviewBot();

// Store active media services by call ID
const activeMediaServices = new Map(); // callId -> TeamsMediaService

// Bot webhook endpoint - receives all bot activities
router.post('/messages', async (req, res) => {
  // Add detailed logging at the very start
  console.log('\n=== BOT WEBHOOK REQUEST RECEIVED ===');
  console.log('Timestamp:', new Date().toISOString());
  console.log('Request method:', req.method);
  console.log('Request path:', req.path);
  console.log('Request body type:', req.body?.type);
  console.log('Request channelId:', req.body?.channelId);
  console.log('Request from:', req.body?.from?.id);
  console.log('Request text:', req.body?.text);
  console.log('Request serviceUrl:', req.body?.serviceUrl);
  console.log('=====================================\n');

  try {
    logger.info('Bot webhook received', {
      type: req.body.type,
      channelId: req.body.channelId,
      from: req.body.from?.id,
      text: req.body.text,
      serviceUrl: req.body.serviceUrl,
    });

    // Log authentication details
    console.log('Authorization header present:', !!req.headers.authorization);
    console.log('Authorization header starts with Bearer:', req.headers.authorization?.startsWith('Bearer'));
    if (req.headers.authorization) {
      const token = req.headers.authorization.replace('Bearer ', '');
      // Log first and last few chars of token for debugging (not full token for security)
      console.log('Token preview:', token.substring(0, 10) + '...' + token.substring(token.length - 10));
    }
    console.log('Request serviceUrl:', req.body?.serviceUrl);
    console.log('Request channelId:', req.body?.channelId);
    console.log('Request recipient.id:', req.body?.recipient?.id);

    // CRITICAL: Set serviceUrl if missing (required for ConnectorClient creation)
    // JWT validation uses Authorization header, not body content
    // So we can safely add missing serviceUrl without breaking authentication
    if (req.body && req.body.channelId && !req.body.serviceUrl) {
      const defaultServiceUrls = {
        'webchat': 'https://india.webchat.botframework.com/',
        'msteams': 'https://smba.trafficmanager.net/',
        'directline': 'https://directline.botframework.com/',
      };
      
      if (defaultServiceUrls[req.body.channelId]) {
        req.body.serviceUrl = defaultServiceUrls[req.body.channelId];
        console.log('Set missing serviceUrl to:', req.body.serviceUrl);
      } else {
        console.warn('⚠️  WARNING: serviceUrl is missing and no default for channel:', req.body.channelId);
      }
    }

    // Process activity through Bot Framework adapter
    // CloudAdapter.process handles authentication and creates the context
    // The adapter automatically handles the HTTP response
    try {
      await adapter.process(req, res, async (context) => {
        console.log('=== ADAPTER PROCESSING ACTIVITY ===');
        console.log('Activity type:', context.activity.type);
        console.log('Channel ID:', context.activity.channelId);
        console.log('Service URL:', context.activity.serviceUrl);
        console.log('From:', context.activity.from?.name);
        console.log('Text:', context.activity.text);
        console.log('Conversation ID:', context.activity.conversation?.id);
        console.log('===================================\n');
        
        // Only process message activities (skip typing indicators, etc.)
        if (context.activity.type === 'message') {
          try {
            // Route activity to bot
            await bot.run(context);
          } catch (botError) {
            console.error('Error in bot.run():', botError);
            logger.error('Bot execution error:', botError);
            // Try to send error message to user
            try {
              await context.sendActivity('Sorry, I encountered an error processing your message.');
            } catch (sendError) {
              console.error('Could not send error message:', sendError);
            }
          }
        } else {
          console.log('Skipping non-message activity:', context.activity.type);
          // For typing indicators and other non-message activities, just acknowledge
          if (context.activity.type === 'typing') {
            // Typing indicators don't need a response
            return;
          }
        }
      });
    } catch (adapterError) {
      // This catches errors from adapter.process itself (authentication failures)
      console.error('\n=== ADAPTER PROCESS ERROR ===');
      console.error('Error type:', adapterError.constructor.name);
      console.error('Error message:', adapterError.message);
      
      // Check if it's an authentication/ConnectorClient error
      if (adapterError.message && adapterError.message.includes('ConnectorClient')) {
        console.error('\n⚠️  AUTHENTICATION ERROR: Unable to extract ConnectorClient');
        console.error('\n🔍 TROUBLESHOOTING STEPS:\n');
        console.error('1. Verify Bot Credentials in Azure Portal:');
        console.error('   - Go to Azure Portal → Your Bot → Configuration');
        console.error('   - Check "Microsoft App ID" matches MicrosoftAppId in .env');
        console.error('   - Click "Manage Password" → Verify it matches MicrosoftAppPassword\n');
        console.error('2. Verify Messaging Endpoint matches ngrok URL:');
        console.error('   - In Azure Portal → Your Bot → Configuration');
        console.error('   - "Messaging endpoint" should be: https://YOUR-NGROK-URL.ngrok-free.dev/api/messages');
        console.error('   - Current ngrok URL: Check ngrok terminal or http://localhost:4040\n');
        console.error('3. If endpoint doesn\'t match:');
        console.error('   - Update "Messaging endpoint" in Azure Portal');
        console.error('   - Wait 1-2 minutes for changes to propagate');
        console.error('   - Try sending a message again\n');
        console.error('4. If credentials don\'t match:');
        console.error('   - Update .env file with correct values');
        console.error('   - Restart backend server\n');
      }
      
      console.error('Full error stack:', adapterError.stack);
      console.error('==========================================\n');
      
      // Re-throw to be caught by outer catch block
      throw adapterError;
    }
    
    console.log('=== BOT WEBHOOK PROCESSED SUCCESSFULLY ===\n');
  } catch (error) {
    console.error('\n=== BOT WEBHOOK ERROR ===');
    console.error('Error message:', error.message);
    console.error('Error stack:', error.stack);
    console.error('Error statusCode:', error.statusCode);
    console.error('Full error:', error);
    console.error('==========================\n');
    
    logger.error('Error processing bot activity:', {
      message: error.message,
      stack: error.stack,
      statusCode: error.statusCode,
      error: error,
    });
    
    // Make sure to send response if not already sent
    if (!res.headersSent) {
      res.status(error.statusCode || 500).json({
        success: false,
        error: {
          message: error.message,
          statusCode: error.statusCode || 500,
          details: process.env.NODE_ENV === 'development' ? error.stack : undefined,
        },
      });
    }
  }
});

// Calling webhook endpoint (for voice calls)
// This uses the same CloudAdapter as messages, but for media/calling events
router.post('/calling', async (req, res) => {
  try {
    logger.info('Calling webhook received', { 
      body: req.body,
      headers: {
        contentType: req.headers['content-type'],
        authorization: !!req.headers.authorization,
      }
    });
    
    // Use CloudAdapter to process calling events
    // The adapter handles media session establishment
    await adapter.process(req, res, async (context) => {
      logger.info('Processing calling event', {
        activityType: context.activity.type,
        callId: context.activity.callId,
        channelData: context.activity.channelData,
      });
      
      // Extract call information
      const callId = context.activity.callId || context.activity.channelData?.call?.id;
      
      if (!callId) {
        logger.warn('No call ID found in calling webhook');
        return;
      }
      
      // Check if this is a call state change
      const callState = context.activity.channelData?.call?.state;
      
      if (callState === 'established' || callState === 'connected') {
        logger.info('Call established, initializing media', { callId });
        await initializeMediaForCall(context, callId);
      } else if (callState === 'terminated' || callState === 'disconnected') {
        logger.info('Call terminated, cleaning up', { callId });
        await cleanupMediaService(callId);
      }
    });
  } catch (error) {
    logger.error('Error processing calling webhook:', {
      error: error.message,
      stack: error.stack,
      body: req.body,
    });
    
    // Always return 200 to Teams to prevent retries
    if (!res.headersSent) {
      res.status(200).json({
        success: false,
        error: error.message,
      });
    }
  }
});

/**
 * Initialize media for an established call
 * This is called when CloudAdapter processes a call.established event
 */
async function initializeMediaForCall(context, callId) {
  logger.info('Initializing media for call', { callId });
  
  try {
    // Create media service
    const mediaService = new TeamsMediaService(callId);
    
    // Create RealtimeService for this call
    const realtimeService = new RealtimeService();
    
    // Connect to OpenAI Realtime API with audio modalities
    await realtimeService.connect({
      modalities: ['audio', 'text'],
      voice: 'alloy',
      instructions: getInterviewInstructions(),
    });
    
    logger.info('RealtimeService connected for call', { callId });
    
    // Initialize media service with realtime service
    mediaService.initialize(realtimeService);
    
    // Store media service
    activeMediaServices.set(callId, mediaService);
    
    // CRITICAL: Set up audio sink/source from Teams Media Platform
    // The CloudAdapter provides these through the turn context
    // Check if media streams are available in the context
    if (context.turnState && context.turnState.get('mediaStreams')) {
      const mediaStreams = context.turnState.get('mediaStreams');
      
      if (mediaStreams.audioSink) {
        mediaService.setAudioSink(mediaStreams.audioSink);
        logger.info('Audio sink configured', { callId });
      }
      
      if (mediaStreams.audioSource) {
        mediaService.setAudioSource(mediaStreams.audioSource);
        logger.info('Audio source configured', { callId });
      }
    } else {
      logger.warn('No media streams in turn context - audio may not work', { callId });
    }
    
    logger.info('Media service fully initialized', { 
      callId,
      status: mediaService.getStatus() 
    });
  } catch (error) {
    logger.error('Failed to initialize media for call', {
      callId,
      error: error.message,
      stack: error.stack,
    });
    throw error;
  }
}

/**
 * Cleanup media service for a call
 */
async function cleanupMediaService(callId) {
  logger.info('Cleaning up media service', { callId });
  
  const mediaService = activeMediaServices.get(callId);
  
  if (mediaService) {
    try {
      mediaService.stop();
      
      // Disconnect RealtimeService
      if (mediaService.realtimeService) {
        mediaService.realtimeService.disconnect();
      }
      
      activeMediaServices.delete(callId);
      
      logger.info('Media service cleaned up', { callId });
    } catch (error) {
      logger.error('Error cleaning up media service', {
        callId,
        error: error.message,
      });
    }
  }
}

/**
 * Get interview instructions for OpenAI
 */
function getInterviewInstructions() {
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

// Test endpoint (no authentication required) - for local testing
router.post('/messages/test', async (req, res) => {
  try {
    logger.info('Test bot webhook received', {
      type: req.body.type,
      channelId: req.body.channelId,
      text: req.body.text,
    });

    res.status(200).json({
      success: true,
      message: 'Test endpoint received message successfully',
      received: {
        type: req.body.type,
        text: req.body.text,
        from: req.body.from,
      },
      note: 'This is a test endpoint. Use /api/messages for actual bot integration.',
    });
  } catch (error) {
    logger.error('Error in test endpoint:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

module.exports = router;

