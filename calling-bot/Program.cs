using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Configuration;
using Serilog;
using TeamsCallingBot.Services;
using TeamsCallingBot.Utilities;

var builder = WebApplication.CreateBuilder(args);

// Configure Serilog
Log.Logger = new LoggerConfiguration()
    .ReadFrom.Configuration(builder.Configuration)
    .Enrich.FromLogContext()
    .WriteTo.Console()
    .WriteTo.File("logs/calling-bot-.txt", rollingInterval: RollingInterval.Day)
    .CreateLogger();

builder.Host.UseSerilog();

// Add services
builder.Services.AddControllers()
    .AddNewtonsoftJson(); // Required for Graph SDK serialization

builder.Services.AddHttpClient();

// Register custom services
builder.Services.AddSingleton<CommunicationsClientService>();
builder.Services.AddSingleton<NodeBridgeService>();
builder.Services.AddSingleton<SpeechService>();
builder.Services.AddSingleton<CallStateManager>();
builder.Services.AddSingleton<CallHandlerService>();

// Configure CORS if needed
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
    {
        policy.AllowAnyOrigin()
              .AllowAnyMethod()
              .AllowAnyHeader();
    });
});

var app = builder.Build();

// Ensure logs directory exists
Directory.CreateDirectory("logs");

// Configure middleware
if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
}

app.UseHttpsRedirection();
app.UseRouting();
app.UseCors();
app.UseAuthorization();

app.MapControllers();

// Health check endpoint
app.MapGet("/health", () => Results.Ok(new { status = "healthy", timestamp = DateTime.UtcNow }));

// Initialize certificate if needed
var certificateThumbprint = builder.Configuration["Media:CertificateThumbprint"];
if (string.IsNullOrEmpty(certificateThumbprint))
{
    Log.Information("No certificate thumbprint configured. Generating self-signed certificate for development...");
    try
    {
        var generatedThumbprint = CertificateHelper.EnsureSelfSignedCertificate("TeamsCallingBot");
        Log.Information("Generated certificate thumbprint: {Thumbprint}", generatedThumbprint);
        Log.Warning("For production, use a valid SSL certificate from a trusted CA");
    }
    catch (Exception ex)
    {
        Log.Warning(ex, "Failed to generate self-signed certificate. Media may not work.");
    }
}

Log.Information("C# Teams Calling Bot starting...");
app.Run();

Log.CloseAndFlush();

