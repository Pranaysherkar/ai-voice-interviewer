namespace TeamsCallingBot.Models;

/// <summary>
/// Request models for Node.js backend API
/// </summary>

public class CallStartedRequest
{
    public string CallId { get; set; } = string.Empty;
    public string? MeetingId { get; set; }
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
}

public class TranscriptRequest
{
    public string CallId { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
    public bool IsFinal { get; set; }
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
}

public class BotFinishedSpeakingRequest
{
    public string CallId { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
}

public class EndInterviewRequest
{
    public string CallId { get; set; } = string.Empty;
    public string? Reason { get; set; }
    public string? FinalMessage { get; set; }
}

