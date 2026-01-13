const WebSocket = require('ws');
const logger = require('../utils/logger');
const { getEnv } = require('../utils/envValidator');

/**
 * OpenAI Realtime API Service
 * Handles voice-to-voice conversation using OpenAI's Realtime API
 * Supports both standard OpenAI and Azure OpenAI
 */
class RealtimeService {
  constructor() {
    this.ws = null;
    this.isConnected = false;
    this.sessionConfigured = false;
    this.pendingConfig = null;
    this.apiKey = getEnv('OPENAI_API_KEY', 'OpenAI API key');
    this.model = getEnv('INTERVIEW_MODEL', 'Interview model');
    
    // Azure OpenAI configuration
    this.azureEndpoint = getEnv('AZURE_OPENAI_ENDPOINT', 'Azure OpenAI endpoint');
    this.azureApiVersion = getEnv('AZURE_OPENAI_API_VERSION', 'Azure OpenAI API version');
    this.azureDeploymentName = getEnv('AZURE_OPENAI_DEPLOYMENT_NAME', 'Azure OpenAI deployment name');
    
    // Determine if using Azure OpenAI
    this.isAzure = !!this.azureEndpoint;
    
    if (this.isAzure) {
      logger.info('RealtimeService configured for Azure OpenAI', {
        endpoint: this.azureEndpoint,
        deploymentName: this.azureDeploymentName || this.model,
        apiVersion: this.azureApiVersion,
      });
    } else {
      logger.info('RealtimeService configured for standard OpenAI', {
        model: this.model,
      });
    }
  }

  /**
   * Get WebSocket URL for Realtime API
   * @returns {string} WebSocket URL
   */
  getWebSocketUrl() {
    if (this.isAzure) {
      // Azure OpenAI Realtime API format:
      // Note: Azure OpenAI Realtime API might not be available yet or use different format
      // Try different possible formats based on Azure OpenAI REST API patterns
      const endpoint = this.azureEndpoint.replace(/^https?:\/\//, '').replace(/\/$/, '');
      const deploymentName = this.azureDeploymentName || this.model;
      
      // Try format: wss://{endpoint}/openai/v1/realtime?model={deployment}&api-version={version}
      // This matches the pattern: /openai/v1/... used by other Azure OpenAI endpoints
      const url = `wss://${endpoint}/openai/v1/realtime?model=${deploymentName}&api-version=${this.azureApiVersion}`;
      
      logger.debug('Azure OpenAI WebSocket URL constructed', {
        endpoint,
        deploymentName,
        apiVersion: this.azureApiVersion,
        url: url.replace(/api-key=[^&]*/, 'api-key=***'),
      });
      
      logger.warn('Azure OpenAI Realtime API might not be available yet. If you get 404, consider using standard OpenAI.');
      
      return url;
    } else {
      // Standard OpenAI Realtime API format:
      // wss://api.openai.com/v1/realtime?model={model-name}
      return `wss://api.openai.com/v1/realtime?model=${this.model}`;
    }
  }

  /**
   * Get authentication headers for WebSocket connection
   * @returns {Object} Headers object
   */
  getAuthHeaders() {
    if (this.isAzure) {
      // Azure OpenAI uses api-key header
      return {
        'api-key': this.apiKey,
        'OpenAI-Beta': 'realtime=v1',
      };
    } else {
      // Standard OpenAI uses Bearer token
      return {
        'Authorization': `Bearer ${this.apiKey}`,
        'OpenAI-Beta': 'realtime=v1',
      };
    }
  }

  /**
   * Connect to OpenAI Realtime API
   * @param {Object} config - Configuration for the session
   * @returns {Promise<void>}
   */
  async connect(config = {}) {
    try {
      const url = this.getWebSocketUrl();
      const headers = this.getAuthHeaders();
      
      logger.info('Connecting to Realtime API...', {
        provider: this.isAzure ? 'Azure OpenAI' : 'Standard OpenAI',
        url: url.replace(this.apiKey, '***').replace(/api-key=[^&]*/, 'api-key=***'),
      });

      this.ws = new WebSocket(url, {
        headers: headers,
      });

      return new Promise((resolve, reject) => {
        let sessionCreated = false;
        let connectionResolved = false;
        
        this.ws.on('open', () => {
          logger.info('Connected to Realtime API', {
            provider: this.isAzure ? 'Azure OpenAI' : 'Standard OpenAI',
          });
          this.isConnected = true;
          // Don't resolve yet - wait for session.created
        });

        this.ws.on('error', (error) => {
          logger.error('Realtime API error:', error);
          this.isConnected = false;
          
          // Notify error callbacks if registered
          if (this.onError) {
            this.onError(error);
          }
          
          reject(error);
        });

        this.ws.on('close', (code, reason) => {
          logger.info('Realtime API connection closed', { 
            code, 
            reason: reason?.toString() 
          });
          this.isConnected = false;
          
          // Attempt reconnection if not intentionally closed
          if (code !== 1000) { // 1000 = normal closure
            logger.info('Attempting to reconnect to Realtime API...');
            this.reconnect(config);
          }
        });

        this.ws.on('message', (data) => {
          try {
            const message = JSON.parse(data.toString());
            
            // Handle session.created BEFORE other handlers
            if (message.type === 'session.created') {
              logger.info('Session created:', message.session?.id);
              sessionCreated = true;
              
              // Configure session after it's created
              if (config && Object.keys(config).length > 0) {
                this.configureSession(config);
              } else if (this.pendingConfig) {
                this.configureSession(this.pendingConfig);
                this.pendingConfig = null;
              }
              
              // Resolve connection promise now that session is ready
              if (!connectionResolved) {
                connectionResolved = true;
                resolve();
              }
            }
            
            this.handleMessage(message);
          } catch (error) {
            logger.error('Error parsing WebSocket message:', error);
          }
        });
        
        // Timeout if session.created doesn't arrive within 10 seconds
        setTimeout(() => {
          if (!connectionResolved) {
            connectionResolved = true;
            logger.warn('Session created timeout - resolving connection anyway');
            resolve(); // Resolve anyway to prevent hanging
          }
        }, 10000);
      });
    } catch (error) {
      logger.error('Failed to connect to Realtime API:', error);
      throw error;
    }
  }

  /**
   * Configure Realtime API session
   * @param {Object} config - Session configuration
   */
  configureSession(config = {}) {
    // Store config if session not ready yet
    if (!this.isConnected) {
      this.pendingConfig = config;
      return;
    }

    // Determine modalities - use config if provided, otherwise default to text+audio
    const modalities = config.modalities || ['text'];
    
    // Store instructions for use in response.create messages
    this.sessionInstructions = config.instructions || this.getDefaultInstructions();
    
    // Azure OpenAI Realtime API may not support session.update
    // Skip session.update entirely and rely on default session
    // Instructions will be sent with each response.create instead
    const sessionConfig = null;

    // #region agent log
    fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'realtimeService.js:220',message:'sessionConfig before audio check',data:{sessionConfig:JSON.parse(JSON.stringify(sessionConfig)),modalitiesIncludesAudio:modalities.includes('audio')},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'B,D'})}).catch(()=>{});
    // #endregion

    // Only add audio-related config if audio is in modalities
    if (modalities.includes('audio')) {
      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'realtimeService.js:224',message:'Adding audio config - BEFORE',data:{voiceToAdd:config.voice||'alloy'},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A,B,E'})}).catch(()=>{});
      // #endregion

      // Azure OpenAI Realtime API has limited session.update support
      // Most audio config is not supported in session.update
      // Only basic instructions are typically supported

      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'realtimeService.js:241',message:'Adding audio config - AFTER',data:{sessionConfig:JSON.parse(JSON.stringify(sessionConfig))},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A,E'})}).catch(()=>{});
      // #endregion
    }

    // #region agent log
    fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'realtimeService.js:245',message:'Final sessionConfig before send',data:{finalConfig:sessionConfig ? JSON.parse(JSON.stringify(sessionConfig)) : null, willSendToAzure:this.isAzure},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A,C,E'})}).catch(()=>{});
    // #endregion

    // Only send session.update if we have a valid config
    if (sessionConfig) {
      this.send(sessionConfig);
    }
    if (sessionConfig) {
      logger.info('Realtime session configured with update', {
        modalities: modalities,
        hasInstructions: !!sessionConfig.session.instructions
      });
    } else {
      logger.info('Realtime session configured (using defaults)', {
        modalities: modalities,
        skippedSessionUpdate: true
      });
    }
    
    // Mark session as configured
    this.sessionConfigured = true;
  }

  /**
   * Get default instructions for the AI interviewer
   * @returns {string}
   */
  getDefaultInstructions() {
    return `LANGUAGE: English only - you must speak English at all times.

You are an AI interview assistant conducting a professional technical interview.

IMPORTANT: Do NOT speak automatically when the session starts. Wait for the user to speak first. Only respond when the user asks a question or makes a statement.

When the user first speaks to you:
1. Introduce yourself in English: "Hello! I'm your AI interview assistant. I'm here to conduct your interview today."
2. Ask for candidate introduction: "Could you please introduce yourself? Tell me your name and a bit about your background."
3. Listen to their response carefully.
4. Acknowledge their introduction warmly in English.
5. Then say: "Great! Let's begin the interview. I'll ask you some questions based on the job description."

During the interview:
- Speak English at all times
- Ask clear, concise questions in English
- Listen actively to responses - wait for the user to finish speaking completely
- Provide thoughtful follow-up questions in English
- Be professional but friendly
- Allow time for the candidate to think
- Acknowledge good answers positively in English
- Wait for the user to finish speaking before you respond
- Do not interrupt the user

Keep your responses natural and conversational. Speak clearly and at a moderate pace in English.`;
  }

  /**
   * Send message to Realtime API
   * @param {Object} message - Message to send
   */
  send(message) {
    if (!this.isConnected || !this.ws) {
      logger.warn('Cannot send message: not connected to Realtime API');
      return;
    }

    this.ws.send(JSON.stringify(message));
  }

  /**
   * Send audio input to Realtime API
   * @param {Buffer} audioBuffer - Audio buffer (PCM16)
   */
  sendAudio(audioBuffer) {
    if (!this.isConnected) {
      logger.warn('Cannot send audio: not connected');
      return;
    }

    const base64Audio = audioBuffer.toString('base64');
    this.send({
      type: 'input_audio_buffer.append',
      audio: base64Audio,
    });
  }

  /**
   * Commit audio input (signal end of audio)
   * For Azure OpenAI, also trigger response with audio configuration
   */
  commitAudio() {
    this.send({
      type: 'input_audio_buffer.commit',
    });
    
    // For Azure OpenAI, trigger response with audio configuration after commit
    // Note: gpt-4o-mini-realtime-preview automatically transcribes audio internally
    // We wait a bit longer to ensure transcription is complete before responding
    if (this.isAzure) {
      // Wait longer to ensure Azure has time to transcribe the audio
      // The model processes transcription as audio comes in, but needs a moment after commit
      setTimeout(() => {
        const responseConfig = {
          type: 'response.create',
          response: {
            modalities: ['audio', 'text'],
            voice: 'alloy',
            instructions: `SYSTEM LANGUAGE: en-US

You are an ENGLISH-ONLY AI assistant. You MUST ALWAYS respond in ENGLISH language.

CRITICAL RULES:
- Output language: ENGLISH ONLY 
- Never use any language except English
- If user speaks another language, respond in English
- All your responses must be in English

` + (this.sessionInstructions || this.getDefaultInstructions()),
            temperature: 0.7,
            max_output_tokens: 4096
          }
        };
        logger.info('🎤 Triggering audio response after commit - model auto-transcribes audio internally');
        this.send(responseConfig);
      }, 300); // Increased from 100ms to 300ms to allow transcription to complete
    }
  }

  /**
   * Send text message to trigger bot response
   * @param {string} text - Text message
   */
  sendText(text) {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: text,
          },
        ],
      },
    });

    // Trigger response with audio configuration for Azure OpenAI
    const responseConfig = {
      type: 'response.create',
    };
    
    // For Azure OpenAI, nest configuration under 'response' object
    if (this.isAzure) {
      responseConfig.response = {
        modalities: ['audio', 'text'],
        voice: 'alloy',
        instructions: `SYSTEM LANGUAGE: en-US

You are an ENGLISH-ONLY AI assistant. You MUST ALWAYS respond in ENGLISH language.

CRITICAL RULES:
- Output language: ENGLISH ONLY
- Never use any language except English
- If user speaks another language, respond in English
- All your responses must be in English

` + (this.sessionInstructions || this.getDefaultInstructions()),
        temperature: 0.7,
        max_output_tokens: 4096
      };
    }
    
    this.send(responseConfig);
  }

  /**
   * Trigger bot to start speaking (self-introduction)
   */
  startIntroduction() {
    logger.info('Starting bot introduction...');
    this.sendText('Please introduce yourself as the AI interview assistant and ask the candidate to introduce themselves.');
  }

  /**
   * Handle incoming messages from Realtime API
   * @param {Object} message - Received message
   */
  handleMessage(message) {
    // Log all message types for debugging
    logger.debug('handleMessage called', { type: message.type });
    
    switch (message.type) {
      case 'session.created':
        // Already handled in connect() message handler
        logger.debug('Session created event (already processed):', message.session?.id);
        break;

      case 'session.updated':
        logger.info('Session updated');
        break;

      case 'conversation.item.created':
        logger.info('Conversation item created:', message.item.id);
        break;

      case 'response.audio.delta':
        // Audio response chunk received (standard OpenAI format)
        logger.info('🔊 Audio delta received', { 
          deltaLength: message.delta?.length || 0,
          hasCallback: !!this.onAudioResponse 
        });
        if (this.onAudioResponse && message.delta) {
          try {
            const audioBuffer = Buffer.from(message.delta, 'base64');
            logger.info('🔊 Calling onAudioResponse callback', { 
              bufferSize: audioBuffer.length 
            });
            this.onAudioResponse(audioBuffer);
            logger.info('🔊 Audio delta processed and forwarded', { 
              bufferSize: audioBuffer.length 
            });
          } catch (error) {
            logger.error('❌ Error processing audio delta', { error: error.message, stack: error.stack });
          }
        } else {
          if (!this.onAudioResponse) {
            logger.error('❌ Audio delta received but NO CALLBACK registered');
          }
          if (!message.delta) {
            logger.error('❌ Audio delta received but delta is EMPTY');
          }
        }
        break;

      case 'response.output_audio.delta':
        // Audio response chunk received (Azure OpenAI format)
        logger.info('🔊 Azure audio delta received', { 
          deltaLength: message.delta?.length || 0,
          hasCallback: !!this.onAudioResponse,
          responseId: message.response_id,
          itemId: message.item_id
        });
        if (this.onAudioResponse && message.delta) {
          try {
            const audioBuffer = Buffer.from(message.delta, 'base64');
            logger.info('🔊 Processing Azure audio delta', { 
              bufferSize: audioBuffer.length 
            });
            this.onAudioResponse(audioBuffer);
            logger.info('🔊 Azure audio delta forwarded to client', { 
              bufferSize: audioBuffer.length 
            });
          } catch (error) {
            logger.error('❌ Error processing Azure audio delta', { error: error.message, stack: error.stack });
          }
        } else {
          if (!this.onAudioResponse) {
            logger.error('❌ Azure audio delta received but NO CALLBACK registered');
          }
          if (!message.delta) {
            logger.error('❌ Azure audio delta received but delta is EMPTY');
          }
        }
        break;

      case 'response.audio.done':
        logger.info('Audio response complete (standard OpenAI)');
        // Reset audio started flag
        this._audioStarted = false;
        if (this.onAudioComplete) {
          this.onAudioComplete();
        }
        break;

      case 'response.output_audio.done':
        logger.info('🔊 Azure audio response complete');
        // Reset audio started flag
        this._audioStarted = false;
        if (this.onAudioComplete) {
          this.onAudioComplete();
        }
        break;

      case 'response.text.delta':
        // Text response chunk (streaming) - disabled to avoid duplicates
        // Complete text will be handled in response.done instead
        logger.debug('Text response delta received (ignored - using response.done only)', { delta: message.delta });
        // Don't call onResponseText here - it will be called once in response.done
        break;

      case 'response.output_item.added':
        // Output item added - check if it contains audio
        logger.info('📦 Response output item added', { 
          itemType: message.item?.type,
          hasContent: !!message.item?.content,
          item: message.item 
        });
        
        // Check if this is audio output item
        if (message.item?.type === 'output_item' && message.item?.content) {
          const contents = Array.isArray(message.item.content) ? message.item.content : [message.item.content];
          for (const content of contents) {
            if (content.type === 'output_audio' && content.audio) {
              // Azure might send audio data here
              logger.info('🔊 Audio data found in output_item.added', { 
                audioLength: content.audio?.length || 0 
              });
              if (this.onAudioResponse && content.audio) {
                try {
                  const audioBuffer = Buffer.from(content.audio, 'base64');
                  this.onAudioResponse(audioBuffer);
                } catch (error) {
                  logger.error('Error processing audio from output_item.added', { error: error.message });
                }
              }
            }
          }
        }
        // Don't call onResponseText here - it will be called once in response.done
        break;

      case 'response.output_item.done':
        // Individual output item completed - check if it contains audio
        logger.info('✅ Response output item done', { 
          itemType: message.item?.type,
          hasContent: !!message.item?.content,
          item: message.item 
        });
        
        // Check if this is audio output item
        if (message.item?.type === 'output_item' && message.item?.content) {
          const contents = Array.isArray(message.item.content) ? message.item.content : [message.item.content];
          for (const content of contents) {
            if (content.type === 'output_audio' && content.audio) {
              // Azure might send audio data here
              logger.info('🔊 Audio data found in output_item.done', { 
                audioLength: content.audio?.length || 0 
              });
              if (this.onAudioResponse && content.audio) {
                try {
                  const audioBuffer = Buffer.from(content.audio, 'base64');
                  this.onAudioResponse(audioBuffer);
                } catch (error) {
                  logger.error('Error processing audio from output_item.done', { error: error.message });
                }
              }
            }
          }
        }
        // Don't call onResponseText here - it will be called once in response.done
        break;

      case 'response.done':
        logger.info('✅ Response complete', { 
          responseId: message.response?.id,
          status: message.response?.status,
          hasOutput: !!message.response?.output,
          outputModalities: message.response?.output_modalities
        });
        
        // Check if response contains audio data directly
        if (message.response?.audio?.output?.data) {
          logger.info('🔊 Audio data found in response.done', { 
            dataLength: message.response.audio.output.data?.length || 0 
          });
          if (this.onAudioResponse) {
            try {
              const audioBuffer = Buffer.from(message.response.audio.output.data, 'base64');
              this.onAudioResponse(audioBuffer);
            } catch (error) {
              logger.error('Error processing audio from response.done', { error: error.message });
            }
          }
        }
        
        // Check if response contains text or audio with transcript
        if (message.response?.output) {
          logger.info('📋 Response output found', { 
            outputCount: Array.isArray(message.response.output) ? message.response.output.length : 1 
          });
          // Handle output array
          const outputArray = Array.isArray(message.response.output) 
            ? message.response.output 
            : [message.response.output];
          
          for (const output of outputArray) {
            // Direct text output
            if (output.type === 'text' && output.text && this.onResponseText) {
              logger.info('🤖 AI RESPONSE:', output.text);
              this.onResponseText(output.text);
            } 
            // Message with content array
            else if (output.content) {
              const contentArray = Array.isArray(output.content)
                ? output.content
                : [output.content];
              
              for (const content of contentArray) {
                // Text content
                if (content.type === 'text' && content.text && this.onResponseText) {
                  logger.info('🤖 AI RESPONSE:', content.text);
                  this.onResponseText(content.text);
                }
                // Audio content with transcript
                else if (content.type === 'output_audio') {
                  if (content.transcript) {
                    logger.info('🤖 AI RESPONSE:', content.transcript);
                    if (this.onResponseText) {
                      this.onResponseText(content.transcript);
                    }
                  }
                  // Check if audio data is in content
                  if (content.audio && this.onAudioResponse) {
                    logger.info('🔊 Audio data found in output_audio content', { 
                      audioLength: content.audio?.length || 0 
                    });
                    try {
                      const audioBuffer = Buffer.from(content.audio, 'base64');
                      this.onAudioResponse(audioBuffer);
                    } catch (error) {
                      logger.error('Error processing audio from output_audio content', { error: error.message });
                    }
                  }
                }
              }
            }
          }
        }
        
        if (this.onResponseDone) {
          this.onResponseDone();
        }
        break;

      case 'input_audio_buffer.speech_started':
        logger.info('User started speaking');
        if (this.onUserSpeechStart) {
          this.onUserSpeechStart();
        }
        break;

      case 'input_audio_buffer.speech_stopped':
        logger.info('User stopped speaking');
        // Azure automatically commits audio when speech stops
        // We'll trigger response.create in commitAudio() if needed
        if (this.onUserSpeechStop) {
          this.onUserSpeechStop();
        }
        break;

      case 'conversation.item.input_audio_transcription.completed':
        logger.info('🎤 USER TRANSCRIPT:', message.transcript);
        if (this.onTranscription) {
          this.onTranscription(message.transcript);
        }
        break;

      case 'error':
        logger.error('Realtime API error:', message.error);
        break;

      case 'response.output_audio_transcript.delta':
        // Transcript delta - we'll get full transcript in response.done
        logger.debug('Transcript delta received', { delta: message.delta });
        break;

      case 'response.output_audio_transcript.done':
        // Full AI transcript available (this is the AI's response transcript, not user)
        if (message.transcript) {
          logger.info('🤖 AI RESPONSE:', message.transcript);
          if (this.onResponseText) {
            this.onResponseText(message.transcript);
          }
        }
        break;

      default:
        // Log only truly unknown message types (not the ones we handle above)
        if (!message.type.startsWith('response.output_audio') && 
            !message.type.startsWith('response.output_audio_transcript') &&
            !message.type.startsWith('conversation.item') &&
            !message.type.startsWith('input_audio_buffer') &&
            message.type !== 'response.created' &&
            message.type !== 'response.content_part.added' &&
            message.type !== 'response.content_part.done') {
          logger.debug('📨 Unknown message type:', { 
            type: message.type,
            keys: Object.keys(message)
          });
        }
    }
  }

  /**
   * Set callback for audio response
   * @param {Function} callback - Callback function (receives audio buffer)
   */
  onAudioResponseCallback(callback) {
    this.onAudioResponse = callback;
  }

  /**
   * Set callback for audio complete
   * @param {Function} callback - Callback function
   */
  onAudioCompleteCallback(callback) {
    this.onAudioComplete = callback;
  }

  /**
   * Set callback for user speech start
   * @param {Function} callback - Callback function
   */
  onUserSpeechStartCallback(callback) {
    this.onUserSpeechStart = callback;
  }

  /**
   * Set callback for user speech stop
   * @param {Function} callback - Callback function
   */
  onUserSpeechStopCallback(callback) {
    this.onUserSpeechStop = callback;
  }

  /**
   * Set callback for transcription
   * @param {Function} callback - Callback function (receives transcript text)
   */
  onTranscriptionCallback(callback) {
    this.onTranscription = callback;
  }

  /**
   * Reconnect to Realtime API
   * @param {Object} config - Configuration for the session
   * @returns {Promise<void>}
   */
  async reconnect(config = {}) {
    try {
      // Wait before reconnecting (exponential backoff)
      const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts || 0), 30000);
      await new Promise(resolve => setTimeout(resolve, delay));
      
      this.reconnectAttempts = (this.reconnectAttempts || 0) + 1;
      logger.info('Reconnecting to Realtime API', { 
        attempt: this.reconnectAttempts,
        provider: this.isAzure ? 'Azure OpenAI' : 'Standard OpenAI',
      });
      
      await this.connect(config);
      this.reconnectAttempts = 0; // Reset on successful connection
    } catch (error) {
      logger.error('Failed to reconnect to Realtime API:', error);
      
      // Retry up to 5 times
      if (this.reconnectAttempts < 5) {
        setTimeout(() => this.reconnect(config), 5000);
      } else {
        logger.error('Max reconnection attempts reached');
        if (this.onError) {
          this.onError(new Error('Max reconnection attempts reached'));
        }
      }
    }
  }

  /**
   * Set error callback
   * @param {Function} callback - Callback function
   */
  onErrorCallback(callback) {
    this.onError = callback;
  }

  /**
   * Disconnect from Realtime API
   */
  disconnect() {
    if (this.ws) {
      logger.info('Disconnecting from Realtime API...');
      // Use normal closure code to prevent auto-reconnect
      this.ws.close(1000, 'Intentional disconnect');
      this.ws = null;
      this.isConnected = false;
      this.reconnectAttempts = 0;
    }
  }
}

module.exports = RealtimeService;

