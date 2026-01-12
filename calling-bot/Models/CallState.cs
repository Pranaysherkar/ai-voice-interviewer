using TeamsCallingBot.Media;

namespace TeamsCallingBot.Models;

/// <summary>
/// Call state tracking model
/// </summary>
public class CallState
{
    public string CallId { get; set; } = string.Empty;
    public string? MeetingId { get; set; }
    public CallStatus Status { get; set; } = CallStatus.Initializing;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ConnectedAt { get; set; }
    public DateTime? TerminatedAt { get; set; }
    public AudioSocketHandler? AudioHandler { get; set; }
    public bool IsActive => Status == CallStatus.Connected || Status == CallStatus.InConversation;
}

public enum CallStatus
{
    Initializing,
    Connecting,
    Connected,
    InConversation,
    Terminating,
    Terminated,
    Error
}

