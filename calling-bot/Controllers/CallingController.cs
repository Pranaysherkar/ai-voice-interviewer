using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Graph.Communications.Calls;
using Newtonsoft.Json;
using TeamsCallingBot.Models;
using TeamsCallingBot.Services;

namespace TeamsCallingBot.Controllers;

/// <summary>
/// Controller for handling Microsoft Graph Communications API call notifications
/// Reference: https://learn.microsoft.com/microsoftteams/platform/bots/calls-and-meetings/registering-calling-bot
/// </summary>
[ApiController]
[Route("api/[controller]")]
public class CallingController : ControllerBase
{
    private readonly ILogger<CallingController> _logger;
    private readonly CommunicationsClientService _communicationsClientService;
    private readonly CallHandlerService _callHandlerService;
    private readonly CallStateManager _callStateManager;

    public CallingController(
        ILogger<CallingController> logger,
        CommunicationsClientService communicationsClientService,
        CallHandlerService callHandlerService,
        CallStateManager callStateManager)
    {
        _logger = logger;
        _communicationsClientService = communicationsClientService;
        _callHandlerService = callHandlerService;
        _callStateManager = callStateManager;
    }

    /// <summary>
    /// Webhook endpoint for incoming call notifications from Microsoft Graph
    /// POST /api/calling
    /// </summary>
    [HttpPost]
    public async Task<IActionResult> OnIncomingCallAsync([FromBody] CallNotification? notification)
    {
        try
        {
            _logger.LogInformation("Incoming call notification received");
            
            if (notification?.Value == null || notification.Value.Count == 0)
            {
                _logger.LogWarning("Invalid call notification - no value array");
                return BadRequest("Invalid notification format");
            }

            // Process each notification in the value array
            foreach (var notificationValue in notification.Value)
            {
                if (notificationValue.ChangeType != "created" || notificationValue.ResourceData == null)
                {
                    _logger.LogInformation("Skipping notification - ChangeType: {ChangeType}", notificationValue.ChangeType);
                    continue;
                }

                var resourceData = notificationValue.ResourceData;
                var callId = resourceData.Id;

                if (string.IsNullOrEmpty(callId))
                {
                    _logger.LogWarning("Call ID is missing in notification");
                    continue;
                }

                _logger.LogInformation("Processing call notification - CallId: {CallId}, State: {State}", 
                    callId, resourceData.State);

                // Get the communications client
                var client = _communicationsClientService.GetClient();

                // Get the call from the client
                var call = client.Calls()[callId];

                if (call == null)
                {
                    _logger.LogWarning("Call {CallId} not found in client", callId);
                    continue;
                }

                // Extract meeting ID if available
                var meetingId = resourceData.MeetingInfo?.JoinMeetingId ?? 
                               resourceData.ChatInfo?.ThreadId;

                // Handle the incoming call
                await _callHandlerService.HandleIncomingCallAsync(call, meetingId);

                _logger.LogInformation("Call {CallId} handling initiated", callId);
            }

            return Ok();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error processing incoming call notification");
            return StatusCode(500, new { error = ex.Message });
        }
    }

    /// <summary>
    /// Endpoint for call status updates from Microsoft Graph
    /// </summary>
    [HttpPost("status")]
    public async Task<IActionResult> OnCallStatusUpdateAsync([FromBody] object notification)
    {
        try
        {
            _logger.LogInformation("Call status update received");
            string notificationJson = JsonConvert.SerializeObject(notification);
            _logger.LogInformation("Notification: {Notification}", notificationJson);

            // The Graph SDK handles call status updates automatically through event handlers
            // This endpoint exists for additional processing if needed

            return Ok();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Error processing call status update");
            return StatusCode(500);
        }
    }

    /// <summary>
    /// Terminate a call programmatically
    /// Called by Node.js backend when interview is complete
    /// </summary>
    [HttpPost("{callId}/terminate")]
    public async Task<IActionResult> TerminateCallAsync(string callId)
    {
        try
        {
            _logger.LogInformation("Terminate call requested - CallId: {CallId}", callId);

            var callState = _callStateManager.GetCall(callId);
            if (callState == null)
            {
                _logger.LogWarning("Call {CallId} not found", callId);
                return NotFound(new { error = "Call not found" });
            }

            // Get the communications client
            var client = _communicationsClientService.GetClient();
            var call = client.Calls()[callId];

            if (call != null)
            {
                // Delete the call (hang up)
                await call.DeleteAsync();
            }

            // Cleanup call state
            await _callHandlerService.TerminateCallAsync(callId);

            _logger.LogInformation("Call {CallId} terminated successfully", callId);
            return Ok(new { success = true });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to terminate call {CallId}", callId);
            return StatusCode(500, new { error = ex.Message });
        }
    }

    /// <summary>
    /// Health check endpoint
    /// </summary>
    [HttpGet("health")]
    public IActionResult Health()
    {
        try
        {
            var client = _communicationsClientService.GetClient();
            var activeCalls = _callStateManager.GetActiveCalls();

            return Ok(new
            {
                status = "healthy",
                communicationsClientInitialized = client != null,
                activeCallsCount = activeCalls.Count,
                timestamp = DateTime.UtcNow
            });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Health check failed");
            return StatusCode(503, new { status = "unhealthy", error = ex.Message });
        }
    }
}

