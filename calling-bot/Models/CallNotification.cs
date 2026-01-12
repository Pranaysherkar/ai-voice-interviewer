using Newtonsoft.Json;

namespace TeamsCallingBot.Models;

/// <summary>
/// Incoming call notification from Microsoft Graph Communications API
/// Reference: https://learn.microsoft.com/graph/api/resources/communications-api-overview
/// </summary>
public class CallNotification
{
    [JsonProperty("@odata.context")]
    public string? ODataContext { get; set; }

    [JsonProperty("value")]
    public List<NotificationValue>? Value { get; set; }
}

public class NotificationValue
{
    [JsonProperty("changeType")]
    public string? ChangeType { get; set; }

    [JsonProperty("clientState")]
    public string? ClientState { get; set; }

    [JsonProperty("resource")]
    public string? Resource { get; set; }

    [JsonProperty("resourceData")]
    public CallResourceData? ResourceData { get; set; }
}

public class CallResourceData
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("@odata.id")]
    public string? ODataId { get; set; }

    [JsonProperty("id")]
    public string? Id { get; set; }

    [JsonProperty("state")]
    public string? State { get; set; }

    [JsonProperty("direction")]
    public string? Direction { get; set; }

    [JsonProperty("source")]
    public ParticipantInfo? Source { get; set; }

    [JsonProperty("targets")]
    public List<ParticipantInfo>? Targets { get; set; }

    [JsonProperty("chatInfo")]
    public ChatInfo? ChatInfo { get; set; }

    [JsonProperty("meetingInfo")]
    public MeetingInfo? MeetingInfo { get; set; }

    [JsonProperty("tenantId")]
    public string? TenantId { get; set; }
}

public class ParticipantInfo
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("identity")]
    public IdentityInfo? Identity { get; set; }
}

public class IdentityInfo
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("applicationInstance")]
    public ApplicationInstance? ApplicationInstance { get; set; }

    [JsonProperty("user")]
    public UserInfo? User { get; set; }
}

public class ApplicationInstance
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("displayName")]
    public string? DisplayName { get; set; }

    [JsonProperty("id")]
    public string? Id { get; set; }
}

public class UserInfo
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("displayName")]
    public string? DisplayName { get; set; }

    [JsonProperty("id")]
    public string? Id { get; set; }
}

public class ChatInfo
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("threadId")]
    public string? ThreadId { get; set; }

    [JsonProperty("messageId")]
    public string? MessageId { get; set; }
}

public class MeetingInfo
{
    [JsonProperty("@odata.type")]
    public string? ODataType { get; set; }

    [JsonProperty("joinUrl")]
    public string? JoinUrl { get; set; }

    [JsonProperty("joinMeetingId")]
    public string? JoinMeetingId { get; set; }
}

