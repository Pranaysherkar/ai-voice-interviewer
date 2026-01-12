using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using TeamsCallingBot.Models;

namespace TeamsCallingBot.Services;

/// <summary>
/// HTTP client service for communicating with Node.js backend
/// Sends transcribed text and receives AI responses
/// </summary>
public class NodeBridgeService
{
    private readonly HttpClient _httpClient;
    private readonly ILogger<NodeBridgeService> _logger;
    private readonly string _baseUrl;
    private readonly string _callStartedEndpoint;
    private readonly string _transcriptEndpoint;
    private readonly string _botFinishedSpeakingEndpoint;
    private readonly int _timeoutSeconds;

    public NodeBridgeService(HttpClient httpClient, IConfiguration configuration, ILogger<NodeBridgeService> logger)
    {
        _httpClient = httpClient;
        _logger = logger;
        
        var nodeBackend = configuration.GetSection("NodeBackend");
        _baseUrl = nodeBackend["BaseUrl"] ?? throw new InvalidOperationException("NodeBackend:BaseUrl is required");
        _callStartedEndpoint = nodeBackend["CallStartedEndpoint"] ?? "/api/voice/call-started";
        _transcriptEndpoint = nodeBackend["TranscriptEndpoint"] ?? "/api/voice/transcript";
        _botFinishedSpeakingEndpoint = nodeBackend["BotFinishedSpeakingEndpoint"] ?? "/api/voice/bot-finished-speaking";
        _timeoutSeconds = nodeBackend.GetValue<int>("TimeoutSeconds", 30);

        _httpClient.Timeout = TimeSpan.FromSeconds(_timeoutSeconds);
        _httpClient.BaseAddress = new Uri(_baseUrl);
    }

    /// <summary>
    /// Notify Node.js backend that a call has started
    /// Returns initial greeting text for bot to speak
    /// </summary>
    public async Task<CallStartedResponse?> NotifyCallStartedAsync(string callId, string? meetingId = null)
    {
        try
        {
            _logger.LogInformation("Notifying Node.js: Call started - CallId: {CallId}, MeetingId: {MeetingId}", callId, meetingId);

            var request = new CallStartedRequest
            {
                CallId = callId,
                MeetingId = meetingId,
                Timestamp = DateTime.UtcNow
            };

            var response = await _httpClient.PostAsJsonAsync(_callStartedEndpoint, request);
            response.EnsureSuccessStatusCode();

            var result = await response.Content.ReadFromJsonAsync<CallStartedResponse>();
            
            if (result?.Success == true)
            {
                _logger.LogInformation("Node.js responded with greeting: {Greeting}", result.InitialGreeting);
            }
            else
            {
                _logger.LogWarning("Node.js returned error: {Error}", result?.Error);
            }

            return result;
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "HTTP error notifying Node.js of call start");
            return new CallStartedResponse { Success = false, Error = ex.Message };
        }
        catch (TaskCanceledException ex)
        {
            _logger.LogError(ex, "Timeout notifying Node.js of call start");
            return new CallStartedResponse { Success = false, Error = "Request timeout" };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error notifying Node.js of call start");
            return new CallStartedResponse { Success = false, Error = ex.Message };
        }
    }

    /// <summary>
    /// Send transcribed text to Node.js backend
    /// Returns AI-generated response text
    /// </summary>
    public async Task<TranscriptResponse?> SendTranscriptAsync(string callId, string text, bool isFinal = true)
    {
        try
        {
            _logger.LogDebug("Sending transcript to Node.js - CallId: {CallId}, Text: {Text}, IsFinal: {IsFinal}", 
                callId, text, isFinal);

            var request = new TranscriptRequest
            {
                CallId = callId,
                Text = text,
                IsFinal = isFinal,
                Timestamp = DateTime.UtcNow
            };

            var response = await _httpClient.PostAsJsonAsync(_transcriptEndpoint, request);
            response.EnsureSuccessStatusCode();

            var result = await response.Content.ReadFromJsonAsync<TranscriptResponse>();
            
            if (result?.Success == true && !string.IsNullOrEmpty(result.AiResponse))
            {
                _logger.LogInformation("Node.js returned response: {Response}", result.AiResponse);
            }
            else
            {
                _logger.LogWarning("Node.js returned error or empty response: {Error}", result?.Error);
            }

            return result;
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "HTTP error sending transcript to Node.js");
            return new TranscriptResponse { Success = false, Error = ex.Message };
        }
        catch (TaskCanceledException ex)
        {
            _logger.LogError(ex, "Timeout sending transcript to Node.js");
            return new TranscriptResponse { Success = false, Error = "Request timeout" };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error sending transcript to Node.js");
            return new TranscriptResponse { Success = false, Error = ex.Message };
        }
    }

    /// <summary>
    /// Notify Node.js that bot has finished speaking
    /// </summary>
    public async Task<BotFinishedSpeakingResponse?> NotifyBotFinishedSpeakingAsync(string callId)
    {
        try
        {
            _logger.LogDebug("Notifying Node.js: Bot finished speaking - CallId: {CallId}", callId);

            var request = new BotFinishedSpeakingRequest
            {
                CallId = callId,
                Timestamp = DateTime.UtcNow
            };

            var response = await _httpClient.PostAsJsonAsync(_botFinishedSpeakingEndpoint, request);
            response.EnsureSuccessStatusCode();

            var result = await response.Content.ReadFromJsonAsync<BotFinishedSpeakingResponse>();
            return result;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error notifying Node.js of bot finished speaking");
            return new BotFinishedSpeakingResponse { Success = false, Error = ex.Message };
        }
    }
}

