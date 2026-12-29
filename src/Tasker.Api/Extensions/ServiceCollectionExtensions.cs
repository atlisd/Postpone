using System.Text;
using System.Threading.RateLimiting;
using FluentValidation;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Tasker.Api.Data;
using Tasker.Api.Filters;
using Tasker.Api.Services;
using Tasker.Api.Validators;

namespace Tasker.Api.Extensions;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddTaskerServices(this IServiceCollection services, IConfiguration configuration)
    {
        // Database
        services.AddDbContext<TaskerDbContext>(options =>
            options.UseNpgsql(configuration.GetConnectionString("Default")));

        // JWT Authentication
        var jwtSecret = configuration["Jwt:Secret"]
            ?? throw new InvalidOperationException("Jwt:Secret is required");

        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options =>
            {
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidateAudience = true,
                    ValidateLifetime = true,
                    ValidateIssuerSigningKey = true,
                    ValidIssuer = configuration["Jwt:Issuer"] ?? "tasker-api",
                    ValidAudience = configuration["Jwt:Audience"] ?? "tasker-client",
                    IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret)),
                    ClockSkew = TimeSpan.FromSeconds(30)
                };

                // Allow SignalR to receive the JWT via query string
                options.Events = new JwtBearerEvents
                {
                    OnMessageReceived = context =>
                    {
                        var accessToken = context.Request.Query["access_token"];
                        var path = context.HttpContext.Request.Path;
                        if (!string.IsNullOrEmpty(accessToken) && path.StartsWithSegments("/hubs"))
                        {
                            context.Token = accessToken;
                        }
                        return Task.CompletedTask;
                    }
                };
            });

        services.AddAuthorization();

        // FluentValidation — validators run via FluentValidationActionFilter before
        // [ApiController]'s automatic 400 response.
        services.AddValidatorsFromAssemblyContaining<LoginRequestValidator>();
        services.Configure<MvcOptions>(options =>
            options.Filters.Add<FluentValidationActionFilter>(FluentValidationActionFilter.FilterOrder));

        // Rate limiting — both policies partition by client IP so limits are per-user, not global.
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

            // Per-IP limit for low-frequency auth endpoints (setup, reset-password, etc.)
            // Login uses ILoginRateLimiter (failed-attempts only) instead of this policy.
            options.AddPolicy("auth", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
                    {
                        PermitLimit = 20,
                        Window = TimeSpan.FromMinutes(1),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0
                    }));

            // Per-IP general API limit
            options.AddPolicy("api", httpContext =>
                RateLimitPartition.GetFixedWindowLimiter(
                    httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
                    _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
                    {
                        PermitLimit = 300,
                        Window = TimeSpan.FromMinutes(1),
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit = 0
                    }));
        });

        // Health checks
        services.AddHealthChecks()
            .AddNpgSql(configuration.GetConnectionString("Default")
                ?? throw new InvalidOperationException("Connection string required"));

        // SignalR
        services.AddSignalR();
        services.AddSingleton<SyncConnectionTracker>();

        // Services
        services.AddScoped<ITokenService, TokenService>();
        services.AddScoped<IAuthService, AuthService>();
        services.AddScoped<IProjectAccessService, ProjectAccessService>();
        services.AddScoped<IRecurrenceService, RecurrenceService>();
        services.AddScoped<ISyncService, SyncService>();
        services.AddSingleton<IPushoverClient, PushoverClient>();
        services.AddSingleton<ILoginRateLimiter, LoginRateLimiter>();
        services.AddHttpClient();
        services.AddSingleton(TimeProvider.System);

        // Background jobs
        services.AddHostedService<BackgroundJobs.NotificationSchedulerJob>();

        return services;
    }
}
