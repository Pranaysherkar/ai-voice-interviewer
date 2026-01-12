using TeamsCallingBot.Utilities;

namespace TeamsCallingBot.Media;

/// <summary>
/// Buffer for audio frames (20ms chunks)
/// Used to accumulate audio before sending to Speech-to-Text service
/// </summary>
public class AudioBuffer
{
    private readonly List<byte> _buffer;
    private readonly object _lock = new object();
    
    /// <summary>
    /// Target buffer size: ~1 second of audio (50 frames at 20ms each)
    /// 50 frames * 640 bytes = 32,000 bytes
    /// </summary>
    private const int TargetBufferSize = 50 * AudioFormat.FrameSizeBytes;

    public AudioBuffer()
    {
        _buffer = new List<byte>(TargetBufferSize);
    }

    /// <summary>
    /// Current buffer size in bytes
    /// </summary>
    public int Length
    {
        get
        {
            lock (_lock)
            {
                return _buffer.Count;
            }
        }
    }

    /// <summary>
    /// Check if buffer has enough data to process
    /// </summary>
    public bool IsReady => Length >= TargetBufferSize;

    /// <summary>
    /// Append audio data to buffer
    /// </summary>
    public void Append(byte[] data)
    {
        if (data == null || data.Length == 0)
            return;

        lock (_lock)
        {
            _buffer.AddRange(data);

            // Prevent buffer from growing too large
            if (_buffer.Count > TargetBufferSize * 2)
            {
                // Keep only the most recent data
                var excess = _buffer.Count - TargetBufferSize;
                _buffer.RemoveRange(0, excess);
            }
        }
    }

    /// <summary>
    /// Get buffered audio and clear buffer
    /// Returns null if not enough data
    /// </summary>
    public byte[]? GetAndClear()
    {
        lock (_lock)
        {
            if (_buffer.Count < TargetBufferSize)
            {
                return null;
            }

            var result = _buffer.ToArray();
            _buffer.Clear();
            return result;
        }
    }

    /// <summary>
    /// Get buffered audio without clearing
    /// </summary>
    public byte[]? Peek()
    {
        lock (_lock)
        {
            if (_buffer.Count < TargetBufferSize)
            {
                return null;
            }

            return _buffer.ToArray();
        }
    }

    /// <summary>
    /// Clear buffer
    /// </summary>
    public void Clear()
    {
        lock (_lock)
        {
            _buffer.Clear();
        }
    }
}

