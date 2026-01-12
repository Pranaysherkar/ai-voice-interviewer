using Microsoft.CognitiveServices.Speech;
using Microsoft.CognitiveServices.Speech.Audio;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using TeamsCallingBot.Utilities;

namespace TeamsCallingBot.Services;

/// <summary>
/// Azure Cognitive Services Speech integration
/// Handles Speech-to-Text (STT) and Text-to-Speech (TTS)
/// </summary>
public class SpeechService
{
    private readonly ILogger<SpeechService> _logger;
    private readonly SpeechConfig _speechConfig;
    private readonly bool _isConfigured;

    public SpeechService(IConfiguration configuration, ILogger<SpeechService> logger)
    {
        _logger = logger;

        var speechKey = configuration["Azure:CognitiveServices:SpeechKey"];
        var speechRegion = configuration["Azure:CognitiveServices:SpeechRegion"] ?? "eastus";

        if (string.IsNullOrEmpty(speechKey))
        {
            _logger.LogWarning("Azure Speech Service key not configured. STT/TTS will not work.");
            _isConfigured = false;
            _speechConfig = null!;
            return;
        }

        try
        {
            _speechConfig = SpeechConfig.FromSubscription(speechKey, speechRegion);
            _speechConfig.SpeechRecognitionLanguage = "en-US";
            _speechConfig.SpeechSynthesisLanguage = "en-US";
            _speechConfig.SpeechSynthesisVoiceName = "en-US-AriaNeural"; // Neural voice
            _isConfigured = true;
            
            _logger.LogInformation("Speech Service configured - Region: {Region}", speechRegion);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to configure Speech Service");
            _isConfigured = false;
            _speechConfig = null!;
        }
    }

    /// <summary>
    /// Perform Speech-to-Text on audio buffer
    /// Audio must be PCM16, 16kHz, mono
    /// </summary>
    public async Task<string?> RecognizeSpeechAsync(byte[] audioData)
    {
        if (!_isConfigured)
        {
            _logger.LogWarning("Speech Service not configured - cannot perform STT");
            return null;
        }

        if (audioData == null || audioData.Length == 0)
        {
            return null;
        }

        try
        {
            _logger.LogDebug("Recognizing speech from {Bytes} bytes of audio", audioData.Length);

            // Configure audio input format: PCM16, 16kHz, mono
            var audioConfig = AudioConfig.FromStreamInput(
                new BinaryAudioStreamReader(new MemoryStream(audioData)),
                AudioStreamFormat.GetWaveFormatPCM(
                    (uint)AudioFormat.SampleRate,
                    (byte)AudioFormat.BitsPerSample,
                    (byte)AudioFormat.Channels));

            // Create recognizer
            using var recognizer = new SpeechRecognizer(_speechConfig, audioConfig);

            // Recognize speech
            var result = await recognizer.RecognizeOnceAsync();

            if (result.Reason == ResultReason.RecognizedSpeech)
            {
                _logger.LogInformation("Speech recognized: {Text}", result.Text);
                return result.Text;
            }
            else if (result.Reason == ResultReason.NoMatch)
            {
                _logger.LogDebug("No speech detected");
                return null;
            }
            else if (result.Reason == ResultReason.Canceled)
            {
                var cancellation = CancellationDetails.FromResult(result);
                _logger.LogWarning("Speech recognition canceled: {Reason}, {Error}", 
                    cancellation.Reason, cancellation.ErrorDetails);
                return null;
            }

            return null;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error during speech recognition");
            return null;
        }
    }

    /// <summary>
    /// Perform Text-to-Speech
    /// Returns PCM16 audio at 16kHz, mono
    /// </summary>
    public async Task<byte[]?> SynthesizeSpeechAsync(string text)
    {
        if (!_isConfigured)
        {
            _logger.LogWarning("Speech Service not configured - cannot perform TTS");
            return null;
        }

        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        try
        {
            _logger.LogDebug("Synthesizing speech for text: {Text}", text);

            // Configure audio output format: PCM16, 16kHz, mono
            _speechConfig.SetSpeechSynthesisOutputFormat(SpeechSynthesisOutputFormat.Raw16Khz16BitMonoPcm);

            using var synthesizer = new SpeechSynthesizer(_speechConfig, null);

            // Synthesize speech
            using var result = await synthesizer.SpeakTextAsync(text);

            if (result.Reason == ResultReason.SynthesizingAudioCompleted)
            {
                var audioData = result.AudioData;
                _logger.LogInformation("Speech synthesized: {Bytes} bytes", audioData.Length);
                
                // Azure TTS may return 16kHz or 24kHz - ensure 16kHz for Teams
                // If 24kHz, we would need to resample, but for now assume 16kHz
                return audioData;
            }
            else if (result.Reason == ResultReason.Canceled)
            {
                var cancellation = SpeechSynthesisCancellationDetails.FromResult(result);
                _logger.LogWarning("Speech synthesis canceled: {Reason}, {Error}", 
                    cancellation.Reason, cancellation.ErrorDetails);
                return null;
            }

            return null;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error during speech synthesis");
            return null;
        }
    }
}

/// <summary>
/// Helper class for binary audio stream
/// </summary>
internal class BinaryAudioStreamReader : PullAudioInputStreamCallback
{
    private readonly BinaryReader _reader;

    public BinaryAudioStreamReader(Stream stream)
    {
        _reader = new BinaryReader(stream);
    }

    public override int Read(byte[] dataBuffer, uint size)
    {
        try
        {
            return _reader.Read(dataBuffer, 0, (int)size);
        }
        catch
        {
            return 0; // End of stream
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _reader?.Dispose();
        }
        base.Dispose(disposing);
    }
}

