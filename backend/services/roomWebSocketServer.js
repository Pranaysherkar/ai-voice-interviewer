const WebSocket = require('ws');
const logger = require('../utils/logger');
const roomService = require('./roomService');
const RealtimeService = require('./realtimeService');

let wss = null;

/**
 * Initialize WebSocket server for room audio connections
 * @param {Object} server - HTTP server instance
 */
function initializeWebSocketServer(server) {
  // Create WebSocket server attached to HTTP server
  // No path specified - we'll handle routing manually
  wss = new WebSocket.Server({ 
    server,
  });

  wss.on('connection', (clientWs, req) => {
    // Extract roomId from URL: /ws/room/:roomId or ws://host/ws/room/:roomId
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathParts = url.pathname.split('/').filter(part => part);
    
    // Expected path: /ws/room/:roomId
    if (pathParts.length < 3 || pathParts[0] !== 'ws' || pathParts[1] !== 'room') {
      logger.warn('Invalid WebSocket path', { path: url.pathname });
      clientWs.close(1008, 'Invalid path. Expected: /ws/room/:roomId');
      return;
    }
    
    const roomId = pathParts[2];

    logger.info('WebSocket connection attempt', { roomId, clientIp: req.socket.remoteAddress });

    // Validate room exists
    if (!roomId || !roomService.isRoomActive(roomId)) {
      logger.warn('WebSocket connection rejected - invalid room', { roomId });
      clientWs.close(1008, 'Room not found or inactive');
      return;
    }

    // Increment client count
    roomService.incrementClientCount(roomId);

    // Get or create RealtimeService for this room
    let realtimeService = roomService.getRealtimeService(roomId);
    
    if (!realtimeService) {
      logger.info('Initializing RealtimeService for room', { roomId });
      realtimeService = new RealtimeService();
      
      // Set up audio response callback
      realtimeService.onAudioResponseCallback((audioBuffer) => {
        logger.info('🎵 Audio callback triggered in WebSocket server', { 
          roomId,
          bufferSize: audioBuffer.length,
          clientReady: clientWs.readyState === WebSocket.OPEN
        });
        
        // Forward AI audio to client
        if (clientWs.readyState === WebSocket.OPEN) {
          try {
            // Send speaking indicator when first audio chunk arrives
            if (!realtimeService._audioStarted) {
              realtimeService._audioStarted = true;
              logger.info('🎵 Sending ai_speaking=true to client', { roomId });
              clientWs.send(JSON.stringify({
                type: 'ai_speaking',
                isSpeaking: true,
              }));
            }
            
            clientWs.send(audioBuffer);
            logger.info('🎵 Audio chunk forwarded to client', { 
              roomId, 
              size: audioBuffer.length 
            });
          } catch (error) {
            logger.error('❌ Error sending audio to client', { 
              roomId, 
              error: error.message,
              stack: error.stack
            });
          }
        } else {
          logger.error('❌ Client WebSocket not open, cannot forward audio', { 
            roomId,
            readyState: clientWs.readyState
          });
        }
      });

      // Set up transcription callback (optional - for logging)
      realtimeService.onTranscriptionCallback((transcript) => {
        logger.info('🎤 USER TRANSCRIPT:', { roomId, transcript });
      });

      // Set up user speech detection callbacks
      realtimeService.onUserSpeechStartCallback(() => {
        // Notify client that user started speaking
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'user_speaking',
            isSpeaking: true,
          }));
        }
      });

      realtimeService.onUserSpeechStopCallback(() => {
        // Notify client that user stopped speaking
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'user_speaking',
            isSpeaking: false,
          }));
        }
      });

      // Set up audio complete callback
      realtimeService.onAudioCompleteCallback(() => {
        // Notify client that AI finished speaking
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'ai_speaking',
            isSpeaking: false,
          }));
        }
      });

      // Set up error callback
      realtimeService.onErrorCallback((error) => {
        logger.error('RealtimeService error', { roomId, error: error.message });
        // Send error to client
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'error',
            message: 'AI service error',
          }));
        }
      });

      // Connect to OpenAI Realtime API with audio modality
      realtimeService.connect({
        modalities: ['audio', 'text'],
        voice: 'alloy',
        instructions: `SYSTEM LANGUAGE: en-US

You are an ENGLISH-ONLY AI assistant. You MUST ALWAYS respond in ENGLISH language.

CRITICAL RULES:
- Output language: ENGLISH ONLY
- Never use any language except English
- If user speaks another language, respond in English
- All your responses must be in English

You are an AI interview assistant conducting a professional technical interview via voice.

IMPORTANT: Do NOT speak automatically when the session starts. Wait for the user to speak first. Only respond when the user asks a question or makes a statement.

When the user first speaks to you (RESPOND IN ENGLISH):
1. Introduce yourself in English: "Hello! I'm your AI interview assistant. I'm here to conduct your interview today."
2. Ask for introduction in English: "Could you please introduce yourself? Tell me your name and a bit about your background."
3. Listen carefully to their response.
4. Acknowledge warmly in English: "Thank you for the introduction! It's great to meet you."
5. Transition in English: "Now let's begin the interview. I'll ask you some questions based on the job description."

During the interview (USE ENGLISH ONLY):
- Speak English at all times
- Ask clear, concise technical questions in English
- Listen actively and let them finish speaking completely before responding
- Provide thoughtful follow-up questions in English
- Be professional but friendly
- Allow time to think (don't rush)
- Acknowledge good answers positively in English
- Wait for the user to finish speaking before you respond
- Do not interrupt the user

Keep responses natural and conversational in English. Speak clearly at a moderate pace in English.`,
      }).then(() => {
        logger.info('RealtimeService connected for room', { roomId });
        
        // Store RealtimeService in room
        roomService.setRealtimeService(roomId, realtimeService);
        
        // Send connection success message to client
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'connected',
            message: 'Connected to AI assistant',
          }));
        }
      }).catch((error) => {
        logger.error('Failed to connect RealtimeService', { 
          roomId, 
          error: error.message 
        });
        
        // Send error to client
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'error',
            message: 'Failed to connect to AI service',
          }));
        }
      });
    } else {
      // RealtimeService already exists, set up callbacks for this client
      logger.info('RealtimeService already exists for room', { roomId });
      
      // Store existing callback
      const existingCallback = realtimeService.onAudioResponse;
      
      // Set up new callback that forwards to both existing clients and this new client
      realtimeService.onAudioResponseCallback((audioBuffer) => {
        // Call existing callback if it exists (for other clients)
        if (existingCallback) {
          existingCallback(audioBuffer);
        }
        // Forward to this client
        if (clientWs.readyState === WebSocket.OPEN) {
          try {
            // Send speaking indicator when first audio chunk arrives
            if (!realtimeService._audioStarted) {
              realtimeService._audioStarted = true;
              clientWs.send(JSON.stringify({
                type: 'ai_speaking',
                isSpeaking: true,
              }));
            }
            
            clientWs.send(audioBuffer);
          } catch (error) {
            logger.error('Error sending audio to client', { 
              roomId, 
              error: error.message 
            });
          }
        }
      });

      // Set up user speech detection callbacks
      realtimeService.onUserSpeechStartCallback(() => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'user_speaking',
            isSpeaking: true,
          }));
        }
      });

      realtimeService.onUserSpeechStopCallback(() => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'user_speaking',
            isSpeaking: false,
          }));
        }
      });

      // Set up audio complete callback
      realtimeService.onAudioCompleteCallback(() => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'ai_speaking',
            isSpeaking: false,
          }));
        }
      });
      
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({
          type: 'connected',
          message: 'Connected to AI assistant',
        }));
      }
    }

    // Handle incoming audio from client
    clientWs.on('message', (data) => {
      try {
        // WebSocket messages can be Buffer, ArrayBuffer, or string
        // Check if it's binary data (audio) or text (JSON control message)
        if (Buffer.isBuffer(data)) {
          // Binary audio data (Node.js Buffer)
          if (data.length > 0 && realtimeService && realtimeService.isConnected) {
            realtimeService.sendAudio(data);
            logger.debug('Audio chunk forwarded to OpenAI', { 
              roomId, 
              size: data.length 
            });
          } else if (!realtimeService || !realtimeService.isConnected) {
            logger.warn('RealtimeService not connected, dropping audio', { roomId });
          }
        } else if (data instanceof ArrayBuffer || data.buffer instanceof ArrayBuffer) {
          // Binary audio data (ArrayBuffer from browser)
          const audioBuffer = Buffer.from(data instanceof ArrayBuffer ? data : data.buffer);
          if (audioBuffer.length > 0 && realtimeService && realtimeService.isConnected) {
            realtimeService.sendAudio(audioBuffer);
            logger.debug('Audio chunk forwarded to OpenAI', { 
              roomId, 
              size: audioBuffer.length 
            });
          } else if (!realtimeService || !realtimeService.isConnected) {
            logger.warn('RealtimeService not connected, dropping audio', { roomId });
          }
        } else {
          // Try to parse as JSON control message
          try {
            const message = JSON.parse(data.toString());
            logger.debug('Control message received', { roomId, type: message.type });
            
            // Handle control messages
            if (message.type === 'ping') {
              clientWs.send(JSON.stringify({ type: 'pong' }));
            }
          } catch (parseError) {
            // Not JSON, ignore
            logger.debug('Non-JSON message received, ignoring', { roomId });
          }
        }
      } catch (error) {
        logger.error('Error handling client message', { 
          roomId, 
          error: error.message 
        });
      }
    });

    // Handle client disconnect
    clientWs.on('close', (code, reason) => {
      logger.info('WebSocket connection closed', { 
        roomId, 
        code, 
        reason: reason?.toString() 
      });
      
      // Decrement client count
      roomService.decrementClientCount(roomId);
      
      // If no more clients, we can optionally disconnect RealtimeService
      // But keep it for a bit in case client reconnects quickly
      const room = roomService.getRoom(roomId);
      if (room && room.clientCount === 0) {
        // Room will be cleaned up by cleanupInactiveRooms after 1 hour
        logger.info('No clients remaining in room', { roomId });
      }
    });

    // Handle client errors
    clientWs.on('error', (error) => {
      logger.error('WebSocket client error', { 
        roomId, 
        error: error.message 
      });
      roomService.decrementClientCount(roomId);
    });
  });

  wss.on('error', (error) => {
    logger.error('WebSocket server error:', error);
  });

  logger.info('WebSocket server initialized', { 
    path: '/ws/room',
    port: server.address()?.port 
  });
}

/**
 * Get WebSocket server instance
 * @returns {Object|null} WebSocket server or null
 */
function getWebSocketServer() {
  return wss;
}

/**
 * Shutdown WebSocket server
 */
function shutdown() {
  if (wss) {
    wss.close(() => {
      logger.info('WebSocket server closed');
    });
    wss = null;
  }
}

module.exports = {
  initializeWebSocketServer,
  getWebSocketServer,
  shutdown,
};
