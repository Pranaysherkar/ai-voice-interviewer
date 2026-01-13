import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Mic, MicOff, PhoneOff, Loader2 } from 'lucide-react';
import { validateRoom } from '../services/api';
import {
  requestMicrophoneAccess,
  createAudioContext,
  createAudioCapture,
  createAudioPlayer,
  stopMediaStream,
} from '../utils/audioUtils';

const Room = () => {
  const { roomId } = useParams();
  const navigate = useNavigate();
  
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(true);
  const [isMicEnabled, setIsMicEnabled] = useState(true);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isAISpeaking, setIsAISpeaking] = useState(false);
  const [error, setError] = useState(null);
  const [statusMessage, setStatusMessage] = useState('Connecting...');

  const wsRef = useRef(null);
  const audioContextRef = useRef(null);
  const audioCaptureRef = useRef(null);
  const audioPlayerRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const isMicEnabledRef = useRef(true);

  useEffect(() => {
    initializeRoom();

    return () => {
      cleanup();
    };
  }, [roomId]);

  const initializeRoom = async () => {
    try {
      // Validate room exists
      setStatusMessage('Validating room...');
      const validation = await validateRoom(roomId);
      
      if (!validation.exists) {
        setError('Room not found or inactive');
        setStatusMessage('Room not found');
        setTimeout(() => navigate('/'), 3000);
        return;
      }

      // Request microphone access
      setStatusMessage('Requesting microphone access...');
      const stream = await requestMicrophoneAccess();
      mediaStreamRef.current = stream;
      
      // Initialize mic enabled ref to match state
      isMicEnabledRef.current = true;

      // Create audio context
      const audioContext = createAudioContext();
      audioContextRef.current = audioContext;

      // Create audio player
      const player = createAudioPlayer(audioContext);
      audioPlayerRef.current = player;

      // Connect WebSocket
      setStatusMessage('Connecting to AI assistant...');
      await connectWebSocket();

    } catch (err) {
      console.error('Error initializing room:', err);
      setError(err.message || 'Failed to initialize room');
      setStatusMessage('Initialization failed');
    }
  };

  const connectWebSocket = () => {
    return new Promise((resolve, reject) => {
      const wsUrl = `ws://localhost:3000/ws/room/${roomId}`;
      const ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        console.log('WebSocket connected');
        setIsConnecting(false);
        setIsConnected(true);
        setStatusMessage('Connected');
        wsRef.current = ws;
        resolve();
      };

      ws.onmessage = (event) => {
        // Check if message is JSON (control) or binary (audio)
        if (event.data instanceof ArrayBuffer || event.data instanceof Blob) {
          // Binary audio data from AI
          handleAudioChunk(event.data);
        } else {
          // JSON control message
          try {
            const message = JSON.parse(event.data);
            handleControlMessage(message);
          } catch (e) {
            console.warn('Failed to parse control message:', e);
          }
        }
      };

      ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        setError('Connection error');
        setStatusMessage('Connection error');
        reject(error);
      };

      ws.onclose = (event) => {
        console.log('WebSocket closed:', event.code, event.reason);
        setIsConnected(false);
        setStatusMessage('Disconnected');
        
        if (event.code !== 1000) {
          // Unexpected close, try to reconnect
          setTimeout(() => {
            if (wsRef.current === null) {
              connectWebSocket();
            }
          }, 3000);
        }
      };

      wsRef.current = ws;
    });
  };

  const handleControlMessage = (message) => {
    switch (message.type) {
      case 'connected':
        console.log('AI assistant connected');
        setStatusMessage('AI assistant ready');
        startAudioCapture();
        break;
      case 'error':
        setError(message.message || 'AI service error');
        setStatusMessage('Error');
        break;
      case 'user_speaking':
        setIsUserSpeaking(message.isSpeaking);
        break;
      case 'ai_speaking':
        setIsAISpeaking(message.isSpeaking);
        break;
      default:
        console.log('Control message:', message);
    }
  };

  const handleAudioChunk = async (data) => {
    try {
      // Convert Blob to ArrayBuffer if needed
      let arrayBuffer;
      if (data instanceof Blob) {
        arrayBuffer = await data.arrayBuffer();
      } else if (data instanceof ArrayBuffer) {
        arrayBuffer = data;
      } else {
        // Try to convert if it's a typed array
        arrayBuffer = data.buffer || data;
      }

      // Queue audio for playback
      if (audioPlayerRef.current && arrayBuffer) {
        setIsAISpeaking(true);
        audioPlayerRef.current.queueAudio(arrayBuffer);
        
        // Periodically check if audio queue is empty
        const checkQueue = () => {
          if (audioPlayerRef.current?.getQueueLength() === 0) {
            setIsAISpeaking(false);
          } else {
            setTimeout(checkQueue, 200);
          }
        };
        setTimeout(checkQueue, 200);
      }
    } catch (error) {
      console.error('Error handling audio chunk:', error);
    }
  };

  const startAudioCapture = () => {
    if (!mediaStreamRef.current || !audioContextRef.current) {
      return;
    }

    const capture = createAudioCapture(
      mediaStreamRef.current,
      audioContextRef.current,
      (audioChunk) => {
        // Send audio chunk to server via WebSocket
        // Use ref to get current mute state (always up-to-date)
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && isMicEnabledRef.current) {
          wsRef.current.send(audioChunk);
        }
      }
    );

    audioCaptureRef.current = capture;
  };

  const toggleMic = () => {
    const newState = !isMicEnabled;
    setIsMicEnabled(newState);
    isMicEnabledRef.current = newState;
    
    // Enable/disable the actual microphone tracks at the browser level
    // This physically mutes/unmutes the microphone
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getAudioTracks().forEach(track => {
        track.enabled = newState;
      });
      console.log('Microphone', newState ? 'unmuted' : 'muted');
    }
  };

  const leaveRoom = () => {
    cleanup();
    navigate('/');
  };

  const cleanup = () => {
    // Close WebSocket
    if (wsRef.current) {
      wsRef.current.close(1000, 'User left room');
      wsRef.current = null;
    }

    // Stop audio capture
    if (audioCaptureRef.current) {
      audioCaptureRef.current.stop();
      audioCaptureRef.current = null;
    }

    // Stop media stream
    if (mediaStreamRef.current) {
      stopMediaStream(mediaStreamRef.current);
      mediaStreamRef.current = null;
    }

    // Clear audio player
    if (audioPlayerRef.current) {
      audioPlayerRef.current.clear();
      audioPlayerRef.current = null;
    }

    // Close audio context
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(console.error);
      audioContextRef.current = null;
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-background dark:bg-dark-background p-4">
      <div className="w-full max-w-6xl">
        {/* Header */}
        <div className="mb-6 text-center">
          <h1 className="text-3xl font-bold text-text-primary dark:text-dark-text mb-2">
            Audio Interview Room
          </h1>
          <p className="text-text-secondary dark:text-dark-text">
            Room ID: <span className="font-mono text-sm">{roomId}</span>
          </p>
        </div>

        {/* Teams-like Video Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          {/* User Card */}
          <div className={`
            bg-card dark:bg-dark-surface rounded-lg p-6 border-2 transition-all duration-300
            ${isUserSpeaking 
              ? 'border-blue-500 shadow-lg shadow-blue-500/50' 
              : 'border-border dark:border-dark-border'
            }
          `}>
            <div className="flex flex-col items-center">
              {/* Avatar/Icon */}
              <div className={`
                w-24 h-24 rounded-full flex items-center justify-center mb-4 transition-all duration-300
                ${isUserSpeaking 
                  ? 'bg-blue-500 ring-4 ring-blue-300 ring-opacity-50' 
                  : 'bg-gray-300 dark:bg-gray-700'
                }
              `}>
                <Mic className={`
                  w-12 h-12 transition-colors duration-300
                  ${isUserSpeaking ? 'text-white' : 'text-gray-500 dark:text-gray-400'}
                `} />
              </div>
              
              {/* Name */}
              <h3 className="text-xl font-semibold text-text-primary dark:text-dark-text mb-2">
                You
              </h3>
              
              {/* Speaking Indicator */}
              {isUserSpeaking && (
                <div className="flex items-center gap-2 text-blue-500 dark:text-blue-400">
                  <div className="flex gap-1">
                    <div className="w-2 h-4 bg-blue-500 rounded animate-pulse" style={{ animationDelay: '0ms' }} />
                    <div className="w-2 h-6 bg-blue-500 rounded animate-pulse" style={{ animationDelay: '150ms' }} />
                    <div className="w-2 h-4 bg-blue-500 rounded animate-pulse" style={{ animationDelay: '300ms' }} />
                  </div>
                  <span className="text-sm font-medium">Speaking...</span>
                </div>
              )}
              
              {!isUserSpeaking && !isMicEnabled && (
                <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                  <MicOff className="w-4 h-4" />
                  <span className="text-sm">Muted</span>
                </div>
              )}
            </div>
          </div>

          {/* AI Card */}
          <div className={`
            bg-card dark:bg-dark-surface rounded-lg p-6 border-2 transition-all duration-300
            ${isAISpeaking 
              ? 'border-green-500 shadow-lg shadow-green-500/50' 
              : 'border-border dark:border-dark-border'
            }
          `}>
            <div className="flex flex-col items-center">
              {/* Avatar/Icon */}
              <div className={`
                w-24 h-24 rounded-full flex items-center justify-center mb-4 transition-all duration-300
                ${isAISpeaking 
                  ? 'bg-green-500 ring-4 ring-green-300 ring-opacity-50' 
                  : 'bg-gray-300 dark:bg-gray-700'
                }
              `}>
                <div className={`
                  text-4xl font-bold transition-colors duration-300
                  ${isAISpeaking ? 'text-white' : 'text-gray-500 dark:text-gray-400'}
                `}>
                  AI
                </div>
              </div>
              
              {/* Name */}
              <h3 className="text-xl font-semibold text-text-primary dark:text-dark-text mb-2">
                AI Assistant
              </h3>
              
              {/* Speaking Indicator */}
              {isAISpeaking && (
                <div className="flex items-center gap-2 text-green-500 dark:text-green-400">
                  <div className="flex gap-1">
                    <div className="w-2 h-4 bg-green-500 rounded animate-pulse" style={{ animationDelay: '0ms' }} />
                    <div className="w-2 h-6 bg-green-500 rounded animate-pulse" style={{ animationDelay: '150ms' }} />
                    <div className="w-2 h-4 bg-green-500 rounded animate-pulse" style={{ animationDelay: '300ms' }} />
                  </div>
                  <span className="text-sm font-medium">Speaking...</span>
                </div>
              )}
              
              {!isAISpeaking && isConnected && (
                <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                  <div className="w-2 h-2 bg-gray-400 rounded-full" />
                  <span className="text-sm">Listening</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Status Card */}
        <div className="bg-card dark:bg-dark-surface rounded-lg p-4 mb-6 border border-border dark:border-dark-border">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {isConnecting ? (
                <Loader2 className="w-5 h-5 animate-spin text-primary dark:text-dark-primary" />
              ) : isConnected ? (
                <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse" />
              ) : (
                <div className="w-3 h-3 bg-red-500 rounded-full" />
              )}
              <span className="text-text-primary dark:text-dark-text font-medium text-sm">
                {statusMessage}
              </span>
            </div>
          </div>

          {error && (
            <div className="mt-4 p-3 bg-red-100 dark:bg-red-900/20 border border-red-300 dark:border-red-800 rounded text-red-700 dark:text-red-400 text-sm">
              {error}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex gap-4 justify-center">
          <button
            onClick={toggleMic}
            disabled={!isConnected}
            className={`
              flex items-center gap-2 px-6 py-3 rounded-lg font-medium transition-colors
              ${isMicEnabled
                ? 'bg-red-500 hover:bg-red-600 text-white'
                : 'bg-gray-300 dark:bg-gray-700 hover:bg-gray-400 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300'
              }
              disabled:opacity-50 disabled:cursor-not-allowed
            `}
          >
            {isMicEnabled ? (
              <>
                <Mic className="w-5 h-5" />
                <span>Mute</span>
              </>
            ) : (
              <>
                <MicOff className="w-5 h-5" />
                <span>Unmute</span>
              </>
            )}
          </button>

          <button
            onClick={leaveRoom}
            className="flex items-center gap-2 px-6 py-3 rounded-lg font-medium bg-red-500 hover:bg-red-600 text-white transition-colors"
          >
            <PhoneOff className="w-5 h-5" />
            <span>Leave Room</span>
          </button>
        </div>

        {/* Instructions */}
        <div className="mt-8 text-center text-text-secondary dark:text-dark-text text-sm">
          <p className="mb-2">Click "Mute" to disable your microphone</p>
          <p>Click "Leave Room" to exit the interview</p>
        </div>
      </div>
    </div>
  );
};

export default Room;
