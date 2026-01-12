using TeamsCallingBot.Models;

namespace TeamsCallingBot.Services;

/// <summary>
/// Manages active call state
/// Thread-safe collection of active calls
/// </summary>
public class CallStateManager
{
    private readonly Dictionary<string, CallState> _activeCalls = new();
    private readonly object _lock = new object();

    /// <summary>
    /// Add a new call to tracking
    /// </summary>
    public void AddCall(string callId, CallState callState)
    {
        lock (_lock)
        {
            _activeCalls[callId] = callState;
        }
    }

    /// <summary>
    /// Get call state by call ID
    /// </summary>
    public CallState? GetCall(string callId)
    {
        lock (_lock)
        {
            return _activeCalls.TryGetValue(callId, out var callState) ? callState : null;
        }
    }

    /// <summary>
    /// Remove call from tracking
    /// </summary>
    public void RemoveCall(string callId)
    {
        lock (_lock)
        {
            _activeCalls.Remove(callId);
        }
    }

    /// <summary>
    /// Update call status
    /// </summary>
    public void UpdateCallStatus(string callId, CallStatus status)
    {
        lock (_lock)
        {
            if (_activeCalls.TryGetValue(callId, out var callState))
            {
                callState.Status = status;
                
                if (status == CallStatus.Connected && callState.ConnectedAt == null)
                {
                    callState.ConnectedAt = DateTime.UtcNow;
                }
                else if (status == CallStatus.Terminated && callState.TerminatedAt == null)
                {
                    callState.TerminatedAt = DateTime.UtcNow;
                }
            }
        }
    }

    /// <summary>
    /// Get all active calls
    /// </summary>
    public List<CallState> GetActiveCalls()
    {
        lock (_lock)
        {
            return _activeCalls.Values.Where(c => c.IsActive).ToList();
        }
    }

    /// <summary>
    /// Get all calls (including terminated)
    /// </summary>
    public List<CallState> GetAllCalls()
    {
        lock (_lock)
        {
            return _activeCalls.Values.ToList();
        }
    }
}

