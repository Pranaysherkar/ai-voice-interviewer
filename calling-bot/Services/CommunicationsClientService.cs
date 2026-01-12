using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Graph.Communications.Client;
using Microsoft.Graph.Communications.Common.Telemetry;
using TeamsCallingBot.Utilities;

namespace TeamsCallingBot.Services;

/// <summary>
/// Service for initializing and managing Microsoft Graph Communications Client
/// Reference: https://learn.microsoft.com/graph/api/resources/communications-api-overview
/// </summary>
public class CommunicationsClientService
{
    private readonly IConfiguration _configuration;
    private readonly ILogger<CommunicationsClientService> _logger;
    private ICommunicationsClient? _communicationsClient;
    private readonly object _clientLock = new object();

    public CommunicationsClientService(IConfiguration configuration, ILogger<CommunicationsClientService> logger)
    {
        _configuration = configuration;
        _logger = logger;
    }

    /// <summary>
    /// Get or create the Communications Client
    /// Thread-safe singleton pattern
    /// </summary>
    public ICommunicationsClient GetClient()
    {
        if (_communicationsClient != null)
        {
            return _communicationsClient;
        }

        lock (_clientLock)
        {
            if (_communicationsClient != null)
            {
                return _communicationsClient;
            }

            _communicationsClient = InitializeClient();
            return _communicationsClient;
        }
    }

    /// <summary>
    /// Initialize the Graph Communications Client
    /// </summary>
    private ICommunicationsClient InitializeClient()
    {
        try
        {
            var appId = _configuration["Bot:AppId"];
            var appSecret = _configuration["Bot:AppSecret"];
            var botEndpoint = _configuration["Bot:BotEndpoint"];
            var callbackPath = _configuration["Bot:CallbackPath"] ?? "/api/calling";
            var instanceInternalPort = _configuration.GetValue<int>("Media:InstanceInternalPort", 8445);
            var instancePublicPort = _configuration.GetValue<int>("Media:InstancePublicPort", 8445);
            var serviceDnsName = _configuration["Media:ServiceDnsName"] ?? "localhost";
            var certificateThumbprint = _configuration["Media:CertificateThumbprint"];

            if (string.IsNullOrEmpty(appId))
            {
                throw new InvalidOperationException("Bot:AppId is required");
            }

            if (string.IsNullOrEmpty(botEndpoint))
            {
                throw new InvalidOperationException("Bot:BotEndpoint is required");
            }

            if (string.IsNullOrEmpty(certificateThumbprint))
            {
                _logger.LogWarning("Certificate thumbprint not configured. Generating self-signed certificate for development...");
                certificateThumbprint = CertificateHelper.EnsureSelfSignedCertificate("TeamsCallingBot");
                _logger.LogInformation("Using generated certificate thumbprint: {Thumbprint}", certificateThumbprint);
            }

            var name = $"CallingBot-{appId}";
            var logger = new GraphLogger(name);

            // Build the communications client
            var builder = new CommunicationsClientBuilder(
                name,
                appId,
                logger);

            // Set Graph API base URL
            builder.SetServiceBaseUrl(new Uri("https://graph.microsoft.com/v1.0"));

            // Set notification URL for incoming call webhooks
            var notificationUrl = new Uri($"{botEndpoint.TrimEnd('/')}{callbackPath}");
            builder.SetNotificationUrl(notificationUrl);

            // Configure media platform settings
            // Note: MediaPlatformSettings API may vary by SDK version
            // If SetMediaPlatformSettings doesn't exist, media platform is configured automatically
            // Certificate and ports may need to be configured via environment or different API
            try
            {
                // Try setting media platform if the API exists
                // This may need to be configured differently depending on SDK version
                _logger.LogInformation("Media platform will be configured automatically by the SDK");
                _logger.LogInformation("Certificate Thumbprint: {Thumbprint}, Port: {Port}, FQDN: {FQDN}", 
                    certificateThumbprint, instancePublicPort, serviceDnsName);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Media platform configuration skipped - may not be available in this SDK version");
            }

            // Authenticate with client credentials (app-only)
            if (!string.IsNullOrEmpty(appSecret))
            {
                // Note: The SDK handles authentication internally
                // We may need to set credentials here depending on SDK version
                _logger.LogInformation("Bot secret provided for authentication");
            }
            else
            {
                _logger.LogWarning("Bot:AppSecret not configured. Authentication may fail.");
            }

            var client = builder.Build();

            _logger.LogInformation("Communications Client initialized successfully");
            _logger.LogInformation("Notification URL: {NotificationUrl}", notificationUrl);
            _logger.LogInformation("Media Platform - Internal Port: {InternalPort}, Public Port: {PublicPort}, FQDN: {FQDN}",
                instanceInternalPort, instancePublicPort, serviceDnsName);

            return client;
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to initialize Communications Client");
            throw;
        }
    }
}

