namespace TeamsCallingBot.Utilities;

/// <summary>
/// Audio format constants and validation
/// Teams Media Platform requires PCM16, 16kHz, mono, 20ms frames
/// </summary>
public static class AudioFormat
{
    /// <summary>
    /// Sample rate: 16000 Hz (16kHz)
    /// </summary>
    public const int SampleRate = 16000;

    /// <summary>
    /// Channels: 1 (mono)
    /// </summary>
    public const int Channels = 1;

    /// <summary>
    /// Bits per sample: 16
    /// </summary>
    public const int BitsPerSample = 16;

    /// <summary>
    /// Frame duration: 20 milliseconds
    /// </summary>
    public const int FrameDurationMs = 20;

    /// <summary>
    /// Samples per frame: SampleRate * FrameDurationMs / 1000
    /// 16000 * 20 / 1000 = 320 samples
    /// </summary>
    public const int SamplesPerFrame = SampleRate * FrameDurationMs / 1000;

    /// <summary>
    /// Bytes per sample: BitsPerSample / 8
    /// 16 / 8 = 2 bytes
    /// </summary>
    public const int BytesPerSample = BitsPerSample / 8;

    /// <summary>
    /// Frame size in bytes: SamplesPerFrame * BytesPerSample * Channels
    /// 320 * 2 * 1 = 640 bytes
    /// </summary>
    public const int FrameSizeBytes = SamplesPerFrame * BytesPerSample * Channels;

    /// <summary>
    /// Validate audio buffer size matches expected frame size
    /// </summary>
    public static bool IsValidFrameSize(int bufferSize)
    {
        return bufferSize == FrameSizeBytes;
    }

    /// <summary>
    /// Calculate number of frames from buffer size
    /// </summary>
    public static int CalculateFrameCount(int bufferSize)
    {
        return bufferSize / FrameSizeBytes;
    }

    /// <summary>
    /// Calculate buffer size from number of frames
    /// </summary>
    public static int CalculateBufferSize(int frameCount)
    {
        return frameCount * FrameSizeBytes;
    }
}

