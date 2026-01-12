using Microsoft.Graph.Communications.Calls.Media;
using Microsoft.Graph.Communications.Common;
using Microsoft.Skype.Bots.Media;
using Microsoft.Extensions.Logging;
using System.Runtime.InteropServices;
using TeamsCallingBot.Utilities;

namespace TeamsCallingBot.Media;

/// <summary>
/// Handles AudioSocket callbacks from Microsoft Teams Media Platform
/// Receives RTP audio packets and sends audio back to Teams
/// Reference: https://learn.microsoft.com/microsoftteams/platform/bots/calls-and-meetings/real-time-media-concepts#audio-socket
/// </summary>
public class AudioSocketHandler
{
    private readonly string _callId;
    private readonly ILogger _logger;
    private IAudioSocket? _audioSocket;
    private readonly AudioBuffer _receiveBuffer;
    private readonly Queue<byte[]> _sendQueue;
    private readonly object _sendLock = new object();
    private bool _isDisposed;

    public AudioSocketHandler(string callId, ILogger logger)
    {
        _callId = callId;
        _logger = logger;
        _receiveBuffer = new AudioBuffer();
        _sendQueue = new Queue<byte[]>();
    }

    /// <summary>
    /// Event fired when audio is received from Teams
    /// </summary>
    public event Func<byte[], Task>? OnAudioReceived;

    /// <summary>
    /// Event fired when audio send status changes
    /// </summary>
    public event Action<MediaSendStatus>? OnAudioSendStatusChanged;

    /// <summary>
    /// Set AudioSocket from the call's MediaSession
    /// Based on sample code pattern: call.GetLocalMediaSession().AudioSocket
    /// The AudioSocket is created by the SDK when using ServiceHostedMediaConfig
    /// Note: GetLocalMediaSession().AudioSocket returns IAudioSocket interface
    /// </summary>
    public void SetAudioSocket(IAudioSocket audioSocket)
    {
        if (_audioSocket != null)
        {
            throw new InvalidOperationException("AudioSocket already set");
        }

        if (audioSocket == null)
        {
            throw new ArgumentNullException(nameof(audioSocket));
        }

        try
        {
            _logger.LogInformation("Setting AudioSocket from MediaSession for call: {CallId}", _callId);
            
            _audioSocket = audioSocket;

            // Register callbacks - IAudioSocket has the same events
            _audioSocket.AudioMediaReceived += OnAudioMediaReceived;
            _audioSocket.AudioSendStatusChanged += OnAudioSendStatusChangedInternal;

            _logger.LogInformation("AudioSocket set and configured successfully");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to set AudioSocket");
            throw;
        }
    }

    /// <summary>
    /// Initialize AudioSocket for this call (legacy method - not used for incoming calls)
    /// Creates audio socket with PCM16 16kHz mono configuration
    /// </summary>
    [Obsolete("Use SetAudioSocket instead - AudioSocket comes from call.GetLocalMediaSession()")]
    public IAudioSocket InitializeAudioSocket()
    {
        if (_audioSocket != null)
        {
            throw new InvalidOperationException("AudioSocket already initialized");
        }

        try
        {
            _logger.LogInformation("Initializing AudioSocket for call: {CallId}", _callId);

            // Create AudioSocket with Teams Media Platform requirements:
            // PCM16, 16kHz, mono, 20ms frames
            var settings = new AudioSocketSettings
            {
                SupportedAudioFormat = Microsoft.Skype.Bots.Media.AudioFormat.Pcm16K
                // StreamDirections may not be available in this SDK version or may be set automatically
            };
            
            var audioSocket = new AudioSocket(settings);
            _audioSocket = audioSocket;

            // Register callbacks
            _audioSocket.AudioMediaReceived += OnAudioMediaReceived;
            _audioSocket.AudioSendStatusChanged += OnAudioSendStatusChangedInternal;

            _logger.LogInformation("AudioSocket initialized successfully");
            return _audioSocket;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to initialize AudioSocket");
            throw;
        }
    }

    /// <summary>
    /// Callback when audio is received from Teams Media Platform
    /// Audio arrives as RTP packets, converted to PCM16 by SDK
    /// </summary>
    private async void OnAudioMediaReceived(object? sender, AudioMediaReceivedEventArgs e)
    {
        try
        {
            var audioBuffer = e.Buffer;

            // Get PCM16 audio data
            // The SDK converts RTP to PCM16 format automatically
            if (audioBuffer.Data != IntPtr.Zero && audioBuffer.Length > 0)
            {
                // Copy unmanaged memory to managed byte array
                // Marshal.Copy(source: IntPtr/nint, destination: byte[], startIndex: int, length: int)
                var audioData = new byte[(int)audioBuffer.Length];
                Marshal.Copy(audioBuffer.Data, audioData, 0, (int)audioBuffer.Length);
                _receiveBuffer.Append(audioData);

                // Check if we have enough audio to process
                if (_receiveBuffer.IsReady)
                {
                    var bufferedAudio = _receiveBuffer.GetAndClear();
                    if (bufferedAudio != null && OnAudioReceived != null)
                    {
                        await OnAudioReceived(bufferedAudio);
                    }
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error processing received audio");
        }
    }

    /// <summary>
    /// Internal callback for audio send status changes
    /// </summary>
    private void OnAudioSendStatusChangedInternal(object? sender, AudioSendStatusChangedEventArgs e)
    {
        try
        {
            _logger.LogDebug("Audio send status changed: {Status}", e.MediaSendStatus);
            OnAudioSendStatusChanged?.Invoke(e.MediaSendStatus);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error handling audio send status change");
        }
    }

    /// <summary>
    /// Send audio to Teams meeting
    /// Audio must be PCM16, 16kHz, mono, 20ms frames (640 bytes)
    /// </summary>
    public async Task SendAudioAsync(byte[] audioData)
    {
        if (_audioSocket == null || _isDisposed)
        {
            _logger.LogWarning("Cannot send audio: AudioSocket not initialized or disposed");
            return;
        }

        if (audioData == null || audioData.Length == 0)
        {
            return;
        }

        try
        {
            // Validate frame size
            if (audioData.Length % TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes != 0)
            {
                _logger.LogWarning("Invalid audio frame size: {Size} (expected multiple of {FrameSize})", 
                    audioData.Length, TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes);
                return;
            }

            // Send audio in 20ms frames
            var frameCount = audioData.Length / TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes;
            
            for (int i = 0; i < frameCount; i++)
            {
                var frameOffset = i * TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes;
                var frame = new byte[TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes];
                Array.Copy(audioData, frameOffset, frame, 0, TeamsCallingBot.Utilities.AudioFormat.FrameSizeBytes);

                // Create audio media buffer
                // TODO: Verify the correct UnmixedAudioBuffer constructor and Send API
                // Temporarily commented out until we verify the SDK API
                _logger.LogWarning("Audio sending temporarily disabled - need to verify AudioSocket.Send API");
                
                // The AudioMediaBuffer creation and Send method need to be verified
                // against the actual SDK documentation or sample code
                // var timestamp = (ulong)DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                // var audioMediaBuffer = new UnmixedAudioBuffer(...);
                // _audioSocket.Send(audioMediaBuffer);

                // Small delay between frames for smooth playback
                await Task.Delay(TeamsCallingBot.Utilities.AudioFormat.FrameDurationMs);
            }

            _logger.LogDebug("Sent {FrameCount} audio frames ({Bytes} bytes)", frameCount, audioData.Length);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error sending audio to Teams");
        }
    }

    /// <summary>
    /// Dispose resources
    /// </summary>
    public void Dispose()
    {
        if (_isDisposed)
            return;

        _logger.LogInformation("Disposing AudioSocketHandler for call: {CallId}", _callId);

        if (_audioSocket != null)
        {
            _audioSocket.AudioMediaReceived -= OnAudioMediaReceived;
            _audioSocket.AudioSendStatusChanged -= OnAudioSendStatusChangedInternal;
            _audioSocket.Dispose();
            _audioSocket = null;
        }

        _receiveBuffer.Clear();
        lock (_sendLock)
        {
            _sendQueue.Clear();
        }

        _isDisposed = true;
    }
}

