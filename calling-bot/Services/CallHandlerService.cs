using Microsoft.Graph.Communications.Calls;
using Microsoft.Graph.Communications.Calls.Media;
using Microsoft.Graph.Models;
using Microsoft.Extensions.Logging;
using TeamsCallingBot.Media;
using TeamsCallingBot.Models;
using TeamsCallingBot.Services;

namespace TeamsCallingBot.Services;

/// <summary>
/// Orchestrates call lifecycle, media handling, and Node.js communication
/// Coordinates AudioSocket, SpeechService, and NodeBridgeService
/// </summary>
public class CallHandlerService
{
    private readonly ILogger<CallHandlerService> _logger;
    private readonly NodeBridgeService _nodeBridge;
    private readonly SpeechService _speechService;
    private readonly CallStateManager _callStateManager;
    private readonly MediaSessionHandler _mediaSessionHandler;

    public CallHandlerService(
        ILogger<CallHandlerService> logger,
        NodeBridgeService nodeBridge,
        SpeechService speechService,
        CallStateManager callStateManager)
    {
        _logger = logger;
        _nodeBridge = nodeBridge;
        _speechService = speechService;
        _callStateManager = callStateManager;
        _mediaSessionHandler = new MediaSessionHandler(logger);
    }

    /// <summary>
    /// Handle incoming call - answer and set up media
    /// </summary>
    public async Task<Models.CallState> HandleIncomingCallAsync(ICall call, string? meetingId = null)
    {
        var callId = call.Id;
        _logger.LogInformation("Handling incoming call: {CallId}", callId);

        try
        {
            // Create call state
            var callState = new Models.CallState
            {
                CallId = callId,
                MeetingId = meetingId,
                Status = CallStatus.Initializing
            };

            // Answer the call with media
            _logger.LogInformation("Answering call {CallId} with audio modality", callId);
            callState.Status = CallStatus.Connecting;

            // Register call event handlers BEFORE answering
            call.OnUpdated += (sender, args) =>
            {
                // ICall.Resource contains the state information
                var callStateEnum = call.Resource?.State;
                _logger.LogInformation("Call {CallId} updated - State: {State}", callId, callStateEnum);
                
                if (callStateEnum?.ToString() == "established")
                {
                    callState.Status = CallStatus.Connected;
                    callState.ConnectedAt = DateTime.UtcNow;
                    _callStateManager.UpdateCallStatus(callId, CallStatus.Connected);

                    // After call is established, get AudioSocket from MediaSession
                    // Based on sample code pattern: call.GetLocalMediaSession().AudioSocket
                    try
                    {
                        var localMediaSession = call.GetLocalMediaSession();
                        if (localMediaSession?.AudioSocket != null)
                        {
                            // Create audio handler with the SDK-managed AudioSocket
                            var audioHandler = new AudioSocketHandler(callId, _logger);
                            audioHandler.SetAudioSocket(localMediaSession.AudioSocket);
                            callState.AudioHandler = audioHandler;

                            // Register audio received callback
                            audioHandler.OnAudioReceived += async (audioData) =>
                            {
                                await ProcessReceivedAudioAsync(callId, audioData);
                            };

                            // Register audio send status callback
                            audioHandler.OnAudioSendStatusChanged += (status) =>
                            {
                                _logger.LogInformation("Audio send status changed for call {CallId}: {Status}", callId, status);
                            };

                            _logger.LogInformation("AudioSocket obtained from call MediaSession and configured");

                            // Notify Node.js that call started
                            _ = Task.Run(async () =>
                            {
                                var greetingResponse = await _nodeBridge.NotifyCallStartedAsync(callId, meetingId);
                                if (greetingResponse?.Success == true && !string.IsNullOrEmpty(greetingResponse.InitialGreeting))
                                {
                                    await SpeakTextAsync(callId, greetingResponse.InitialGreeting);
                                }
                            });
                        }
                        else
                        {
                            _logger.LogWarning("MediaSession or AudioSocket not available after call established");
                        }
                    }
                    catch (Exception ex)
                    {
                        _logger.LogError(ex, "Error setting up AudioSocket after call established");
                    }
                }
                else if (callStateEnum?.ToString() == "terminated")
                {
                    callState.Status = CallStatus.Terminated;
                    callState.TerminatedAt = DateTime.UtcNow;
                    _callStateManager.UpdateCallStatus(callId, CallStatus.Terminated);
                    callState.AudioHandler?.Dispose();
                    _callStateManager.RemoveCall(callId);
                }
            };

            // Answer call with MediaConfig
            // MediaConfig is in Microsoft.Graph.Models namespace
            // Based on sample code: CallHandler.cs shows AudioSocket comes from call.GetLocalMediaSession().AudioSocket
            // The SDK creates the AudioSocket automatically when using ServiceHostedMediaConfig
            var mediaConfig = new ServiceHostedMediaConfig();
            
            // Answer the call - AudioSocket will be available via GetLocalMediaSession() after call is established
            await call.AnswerAsync(mediaConfig: mediaConfig);
            
            // TODO: Attach AudioSocket to the call after answering
            // This may need to be done via a different API call

            // Store call state
            _callStateManager.AddCall(callId, callState);

            _logger.LogInformation("Call {CallId} answer initiated", callId);
            return callState;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error handling incoming call {CallId}", callId);
            throw;
        }
    }

    /// <summary>
    /// Process received audio from Teams
    /// Converts to text and sends to Node.js backend
    /// </summary>
    private async Task ProcessReceivedAudioAsync(string callId, byte[] audioData)
    {
        try
        {
            _logger.LogDebug("Processing received audio for call {CallId}: {Bytes} bytes", callId, audioData.Length);

            // Perform Speech-to-Text
            var transcribedText = await _speechService.RecognizeSpeechAsync(audioData);

            if (string.IsNullOrWhiteSpace(transcribedText))
            {
                _logger.LogDebug("No speech detected in audio");
                return;
            }

            _logger.LogInformation("Transcribed speech for call {CallId}: {Text}", callId, transcribedText);

            // Send transcript to Node.js backend
            var nodeResponse = await _nodeBridge.SendTranscriptAsync(callId, transcribedText, isFinal: true);

            if (nodeResponse?.Success == true && !string.IsNullOrEmpty(nodeResponse.AiResponse))
            {
                // Speak the AI response
                await SpeakTextAsync(callId, nodeResponse.AiResponse);

                // Notify Node.js that bot finished speaking
                await _nodeBridge.NotifyBotFinishedSpeakingAsync(callId);

                // Update call status
                var callState = _callStateManager.GetCall(callId);
                if (callState != null)
                {
                    callState.Status = CallStatus.InConversation;
                    _callStateManager.UpdateCallStatus(callId, CallStatus.InConversation);
                }
            }
            else if (nodeResponse?.Success == false && !nodeResponse.ShouldContinue)
            {
                _logger.LogInformation("Node.js indicated interview should end for call {CallId}", callId);
                // Could trigger call termination here if needed
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error processing received audio for call {CallId}", callId);
        }
    }

    /// <summary>
    /// Speak text using Text-to-Speech and send to Teams
    /// </summary>
    private async Task SpeakTextAsync(string callId, string text)
    {
        try
        {
            _logger.LogInformation("Speaking text for call {CallId}: {Text}", callId, text);

            // Convert text to speech
            var audioData = await _speechService.SynthesizeSpeechAsync(text);

            if (audioData == null || audioData.Length == 0)
            {
                _logger.LogWarning("Failed to synthesize speech for call {CallId}", callId);
                return;
            }

            // Get audio handler
            var callState = _callStateManager.GetCall(callId);
            if (callState?.AudioHandler == null)
            {
                _logger.LogWarning("Audio handler not found for call {CallId}", callId);
                return;
            }

            // Send audio to Teams
            await callState.AudioHandler.SendAudioAsync(audioData);

            _logger.LogInformation("Successfully sent audio to Teams for call {CallId}", callId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error speaking text for call {CallId}", callId);
        }
    }

    /// <summary>
    /// Terminate a call
    /// </summary>
    public async Task TerminateCallAsync(string callId)
    {
        try
        {
            _logger.LogInformation("Terminating call {CallId}", callId);

            var callState = _callStateManager.GetCall(callId);
            if (callState == null)
            {
                _logger.LogWarning("Call {CallId} not found", callId);
                return;
            }

            callState.Status = CallStatus.Terminating;
            _callStateManager.UpdateCallStatus(callId, CallStatus.Terminating);

            // Dispose audio handler
            callState.AudioHandler?.Dispose();

            // Remove from tracking
            _callStateManager.RemoveCall(callId);

            _logger.LogInformation("Call {CallId} terminated", callId);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error terminating call {CallId}", callId);
        }
    }
}

