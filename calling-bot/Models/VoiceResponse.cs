namespace TeamsCallingBot.Models;

/// <summary>
/// Response models from Node.js backend API
/// </summary>

public class CallStartedResponse
{
    public bool Success { get; set; }
    public string? InitialGreeting { get; set; }
    public string? Error { get; set; }
}

public class TranscriptResponse
{
    public bool Success { get; set; }
    public string? AiResponse { get; set; }
    public bool ShouldContinue { get; set; } = true;
    public string? Error { get; set; }
}

public class BotFinishedSpeakingResponse
{
    public bool Success { get; set; }
    public string? Error { get; set; }
}

public class EndInterviewResponse
{
    public bool Success { get; set; }
    public string? Error { get; set; }
}

