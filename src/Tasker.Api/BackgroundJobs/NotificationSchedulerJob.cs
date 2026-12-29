using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Tasker.Api.Data;
using Tasker.Api.Models.Entities;
using Tasker.Api.Services;

namespace Tasker.Api.BackgroundJobs;

public class NotificationSchedulerJob(IServiceScopeFactory scopeFactory, ILogger<NotificationSchedulerJob> logger, IConfiguration configuration, TimeProvider timeProvider) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("NotificationSchedulerJob starting");
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
                await DoWork(stoppingToken);
        }
        catch (OperationCanceledException) { }
    }

    private async Task DoWork(CancellationToken cancellationToken)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<TaskerDbContext>();
            var pushover = scope.ServiceProvider.GetRequiredService<IPushoverClient>();
            var access = scope.ServiceProvider.GetRequiredService<IProjectAccessService>();

            var users = await db.Users
                .Where(u => u.PushoverUserKey != null && u.PushoverUserKey != "")
                .ToListAsync(cancellationToken);

            foreach (var user in users)
                await ProcessUserNotifications(db, pushover, access, user, cancellationToken);

            var logCutoff = DateTime.UtcNow.AddDays(-90);
            await db.NotificationLogs
                .Where(n => n.SentAt < logCutoff)
                .ExecuteDeleteAsync(cancellationToken);

            var tokenCutoff = DateTime.UtcNow.AddDays(-1);
            await db.RefreshTokens
                .Where(t => t.ExpiresAt < tokenCutoff || t.RevokedAt != null)
                .ExecuteDeleteAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Error in notification scheduler");
        }
    }

    internal async Task ProcessUserNotifications(TaskerDbContext db, IPushoverClient pushover, IProjectAccessService access, User user, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow().UtcDateTime;
        var projectIds = await access.GetAccessibleProjectIdsAsync(user.Id);

        var tasks = await db.Tasks
            .Include(t => t.Project)
            .Include(t => t.Reminders)
            .Where(t => projectIds.Contains(t.ProjectId)
                && !t.IsDeleted
                && t.CompletedAt == null
                && (t.DueDate.HasValue || t.DueDateTime.HasValue)
                && t.Rrule == null)
            .ToListAsync(cancellationToken);

        TimeZoneInfo tz;
        try { tz = TimeZoneInfo.FindSystemTimeZoneById(user.Timezone); }
        catch { tz = TimeZoneInfo.Utc; }

        var userNow = TimeZoneInfo.ConvertTimeFromUtc(now, tz);

        foreach (var task in tasks)
        {
            if (task.SkipNotification) continue;
            try
            {
                if (task.DueDateTime.HasValue)
                {
                    if (task.Reminders.Count > 0)
                        await ProcessReminderNotifications(db, pushover, user, task, now, tz);
                    else
                        await ProcessTimedNotification(db, pushover, user, task, now, tz);
                }
                else
                    await ProcessDateOnlyNotification(db, pushover, user, task, now, userNow);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing notification for user {User} task {Task}", user.Email, task.Id);
            }
        }

        var recurrenceService = new RecurrenceService(db, LoggerFactory.Create(b => { }).CreateLogger<RecurrenceService>());
        var today = DateOnly.FromDateTime(userNow);
        var recurringQuery = db.Tasks
            .Where(t => projectIds.Contains(t.ProjectId) && !t.IsDeleted && t.Rrule != null);

        // Reminders fire before the occurrence's due time, which can land on an earlier calendar day
        // (e.g. an 08:00 task with a 12h reminder fires at 20:00 the previous evening). Expand the
        // window forward far enough to cover the largest reminder offset so those occurrences are
        // visible while their reminders are still pending. Same-day handlers stay gated by their own
        // now-window / due-today checks, so the wider range has no side effects for them.
        var maxOffsetMinutes = await recurringQuery
            .SelectMany(t => t.Reminders)
            .Select(r => (int?)r.OffsetMinutes)
            .MaxAsync(cancellationToken) ?? 0;
        var lookaheadDays = Math.Max(1, (int)Math.Ceiling(maxOffsetMinutes / 1440.0) + 1);
        var virtualInstances = await recurrenceService.ExpandOccurrencesAsync(recurringQuery, today, today.AddDays(lookaheadDays));

        foreach (var instance in virtualInstances.Where(v => v.CompletedAt == null))
        {
            if (instance.SkipNotification) continue;
            try
            {
                if (instance.DueDateTime.HasValue)
                {
                    if (instance.Reminders.Count > 0)
                        await ProcessRecurringReminderNotifications(db, pushover, user, instance, now, tz);
                    else
                        await ProcessRecurringTimedNotification(db, pushover, user, instance, now, tz);
                }
                else
                    await ProcessRecurringDateNotification(db, pushover, user, instance, now, userNow);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing recurring notification for user {User} task {Task}", user.Email, instance.Id);
            }
        }

        if (user.TodayNotificationsEnabled && user.TodayNotificationsGrouped)
        {
            try
            {
                await ProcessTodayGroupedNotification(db, pushover, recurrenceService, user, now, userNow, today, projectIds, cancellationToken);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing grouped today notification for user {User}", user.Email);
            }
        }
    }

    private async Task ProcessTimedNotification(
        TaskerDbContext db, IPushoverClient pushover,
        User user, TodoTask task, DateTime utcNow, TimeZoneInfo tz)
    {
        var dueUtc = task.DueDateTime!.Value;
        var windowStart = utcNow.AddMinutes(-15);
        if (dueUtc < windowStart || dueUtc > utcNow) return;

        var dueDateTimeForHash = dueUtc.ToString("yyyy-MM-ddTHH:mm");
        var payloadHash = ComputeHash($"{user.Id}:{task.Id}:time:{dueDateTimeForHash}");
        if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) return;

        var dueLocal = TimeZoneInfo.ConvertTimeFromUtc(dueUtc, tz);
        CultureInfo culture;
        try { culture = new CultureInfo(user.Locale); }
        catch { culture = CultureInfo.InvariantCulture; }
        var timeStr = dueLocal.ToString("t", culture);
        var message = $"{task.Title} — {task.Project.Name} (due at {timeStr})";
        var url = BuildTaskUrl(task.ProjectId, task.Id, null);

        var sent = await pushover.SendAsync(user.PushoverUserKey!, "Task due now", message, url);
        if (sent)
        {
            db.NotificationLogs.Add(new NotificationLog
            {
                UserId = user.Id,
                TaskId = task.Id,
                Channel = "pushover",
                SentAt = utcNow,
                PayloadHash = payloadHash,
            });
            await db.SaveChangesAsync();
            logger.LogInformation("Sent timed notification to {User} for task {Task}", user.Email, task.Title);
        }
    }

    private async Task ProcessDateOnlyNotification(
        TaskerDbContext db, IPushoverClient pushover,
        User user, TodoTask task, DateTime utcNow, DateTime userNow)
    {
        var dueDate = task.DueDate!.Value;
        // A multi-day task only becomes overdue once its last day has passed
        var isOverdue = dueDate < DateOnly.FromDateTime(userNow) && !(task.EndDate >= DateOnly.FromDateTime(userNow));
        var isDueToday = dueDate == DateOnly.FromDateTime(userNow);

        if (!isDueToday && !isOverdue) return;

        if (isDueToday)
        {
            if (!user.TodayNotificationsEnabled) return;
            if (user.TodayNotificationsGrouped) return;
            var isWeekend = userNow.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
            var targetHour = isWeekend ? user.TodayNotificationWeekendHour : user.TodayNotificationHour;
            var targetMinute = isWeekend ? user.TodayNotificationWeekendMinute : user.TodayNotificationMinute;
            // Use >= so a restart past the exact minute still fires; payload-hash prevents doubles
            if (userNow.Hour < targetHour || (userNow.Hour == targetHour && userNow.Minute < targetMinute)) return;
        }

        if (isOverdue && !user.OverdueNotificationsEnabled) return;
        if (isOverdue)
        {
            if (userNow.Hour < user.OverdueNotificationHour ||
                (userNow.Hour == user.OverdueNotificationHour && userNow.Minute < user.OverdueNotificationMinute)) return;
        }

        var today = DateOnly.FromDateTime(userNow);
        var payloadHash = isOverdue
            ? ComputeHash($"{user.Id}:{task.Id}:overdue:{today}")
            : ComputeHash($"{user.Id}:{task.Id}:due-today:{dueDate}");
        if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) return;

        var title = isOverdue ? "Overdue task" : "Task due today";
        var message = $"{task.Title} — {task.Project.Name}";
        var url = BuildTaskUrl(task.ProjectId, task.Id, null);

        var sent = await pushover.SendAsync(user.PushoverUserKey!, title, message, url);
        if (sent)
        {
            db.NotificationLogs.Add(new NotificationLog
            {
                UserId = user.Id,
                TaskId = task.Id,
                Channel = "pushover",
                SentAt = utcNow,
                PayloadHash = payloadHash,
            });
            await db.SaveChangesAsync();
            logger.LogInformation("Sent notification to {User} for task {Task}", user.Email, task.Title);
        }
    }

    private async Task ProcessRecurringTimedNotification(
        TaskerDbContext db, IPushoverClient pushover,
        User user, Models.Dtos.Tasks.TaskResponse instance, DateTime utcNow, TimeZoneInfo tz)
    {
        var masterTime = instance.DueDateTime!.Value;
        var occurrenceDate = instance.OccurrenceDate ?? instance.DueDate!.Value;
        var dueUtc = new DateTime(
            occurrenceDate.Year, occurrenceDate.Month, occurrenceDate.Day,
            masterTime.Hour, masterTime.Minute, masterTime.Second, DateTimeKind.Utc);

        var windowStart = utcNow.AddMinutes(-15);
        if (dueUtc < windowStart || dueUtc > utcNow) return;

        var payloadHash = ComputeHash($"{user.Id}:{instance.Id}:recurrence-time:{dueUtc:yyyy-MM-ddTHH:mm}");
        if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) return;

        var dueLocal = TimeZoneInfo.ConvertTimeFromUtc(dueUtc, tz);
        CultureInfo culture;
        try { culture = new CultureInfo(user.Locale); }
        catch { culture = CultureInfo.InvariantCulture; }
        var timeStr = dueLocal.ToString("t", culture);
        var message = $"{instance.Title} — {instance.ProjectName} (due at {timeStr})";
        var url = BuildTaskUrl(instance.ProjectId, instance.Id, instance.OccurrenceDate);

        var sent = await pushover.SendAsync(user.PushoverUserKey!, "Task due now", message, url);
        if (sent)
        {
            db.NotificationLogs.Add(new NotificationLog
            {
                UserId = user.Id,
                TaskId = instance.Id,
                Channel = "pushover",
                SentAt = utcNow,
                PayloadHash = payloadHash,
            });
            await db.SaveChangesAsync();
            logger.LogInformation("Sent timed recurring notification to {User} for task {Task} occurrence {Date}",
                user.Email, instance.Title, instance.OccurrenceDate);
        }
    }

    private async Task ProcessRecurringDateNotification(
        TaskerDbContext db, IPushoverClient pushover,
        User user, Models.Dtos.Tasks.TaskResponse instance, DateTime utcNow, DateTime userNow)
    {
        var dueDate = instance.DueDate!.Value;
        var isOverdue = instance.IsOverdue(DateOnly.FromDateTime(userNow));
        var isDueToday = dueDate == DateOnly.FromDateTime(userNow);

        if (!isDueToday && !isOverdue) return;

        if (isDueToday)
        {
            if (!user.TodayNotificationsEnabled) return;
            if (user.TodayNotificationsGrouped) return;
            var isWeekend = userNow.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
            var targetHour = isWeekend ? user.TodayNotificationWeekendHour : user.TodayNotificationHour;
            var targetMinute = isWeekend ? user.TodayNotificationWeekendMinute : user.TodayNotificationMinute;
            if (userNow.Hour < targetHour || (userNow.Hour == targetHour && userNow.Minute < targetMinute)) return;
        }

        if (isOverdue && !user.OverdueNotificationsEnabled) return;
        if (isOverdue)
        {
            if (userNow.Hour < user.OverdueNotificationHour ||
                (userNow.Hour == user.OverdueNotificationHour && userNow.Minute < user.OverdueNotificationMinute)) return;
        }

        var today = DateOnly.FromDateTime(userNow);
        var payloadHash = isOverdue
            ? ComputeHash($"{user.Id}:{instance.Id}:recurrence-overdue:{today}")
            : ComputeHash($"{user.Id}:{instance.Id}:recurrence-today:{instance.OccurrenceDate}");
        if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) return;

        var title = isOverdue ? "Overdue task" : "Task due today";
        var message = $"{instance.Title} — {instance.ProjectName}";
        var url = BuildTaskUrl(instance.ProjectId, instance.Id, instance.OccurrenceDate);

        var sent = await pushover.SendAsync(user.PushoverUserKey!, title, message, url);
        if (sent)
        {
            db.NotificationLogs.Add(new NotificationLog
            {
                UserId = user.Id,
                TaskId = instance.Id,
                Channel = "pushover",
                SentAt = utcNow,
                PayloadHash = payloadHash,
            });
            await db.SaveChangesAsync();
            logger.LogInformation("Sent recurring notification to {User} for task {Task} occurrence {Date}",
                user.Email, instance.Title, instance.OccurrenceDate);
        }
    }

    private async Task ProcessTodayGroupedNotification(
        TaskerDbContext db, IPushoverClient pushover, RecurrenceService recurrenceService,
        User user, DateTime utcNow, DateTime userNow, DateOnly today, IEnumerable<Guid> projectIds, CancellationToken cancellationToken)
    {
        var isWeekend = userNow.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;
        var targetHour = isWeekend ? user.TodayNotificationWeekendHour : user.TodayNotificationHour;
        var targetMinute = isWeekend ? user.TodayNotificationWeekendMinute : user.TodayNotificationMinute;
        if (userNow.Hour < targetHour || (userNow.Hour == targetHour && userNow.Minute < targetMinute)) return;

        var payloadHash = ComputeHash($"{user.Id}:today-grouped:{today}");
        if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash, cancellationToken)) return;

        var nonRecurring = await db.Tasks
            .Include(t => t.Project)
            .Where(t => projectIds.Contains(t.ProjectId)
                && !t.IsDeleted
                && t.CompletedAt == null
                && !t.SkipNotification
                && t.DueDate == today
                && !t.DueDateTime.HasValue
                && t.Rrule == null)
            .ToListAsync(cancellationToken);

        var recurringQuery = db.Tasks.Where(t => projectIds.Contains(t.ProjectId) && !t.IsDeleted && t.Rrule != null);
        var virtualInstances = await recurrenceService.ExpandOccurrencesAsync(recurringQuery, today, today);
        var recurringToday = virtualInstances
            .Where(v => v.OccurrenceDate == today && v.CompletedAt == null && !v.SkipNotification && !v.DueDateTime.HasValue)
            .ToList();

        var lines = nonRecurring.Select(t => $"• {t.Title} — {t.Project.Name}")
            .Concat(recurringToday.Select(v => $"• {v.Title} — {v.ProjectName}"))
            .ToList();

        if (lines.Count == 0) return;

        var message = string.Join("\n", lines);
        var sent = await pushover.SendAsync(user.PushoverUserKey!, "Tasks for today", message, null);
        if (sent)
        {
            db.NotificationLogs.Add(new NotificationLog
            {
                UserId = user.Id,
                Channel = "pushover",
                SentAt = utcNow,
                PayloadHash = payloadHash,
            });
            await db.SaveChangesAsync(cancellationToken);
            logger.LogInformation("Sent grouped today notification to {User} ({Count} tasks)", user.Email, lines.Count);
        }
    }

    private async Task ProcessReminderNotifications(
        TaskerDbContext db, IPushoverClient pushover,
        User user, TodoTask task, DateTime utcNow, TimeZoneInfo tz)
    {
        var dueUtc = task.DueDateTime!.Value;

        foreach (var reminder in task.Reminders)
        {
            try
            {
                var fireUtc = dueUtc.AddMinutes(-reminder.OffsetMinutes);
                var windowStart = utcNow.AddMinutes(-15);
                if (fireUtc < windowStart || fireUtc > utcNow) continue;

                var payloadHash = ComputeHash($"{user.Id}:{task.Id}:reminder:{reminder.Id}:{dueUtc:yyyy-MM-ddTHH:mm}");
                if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) continue;

                var message = FormatReminderMessage(task.Title, task.Project.Name, reminder.OffsetMinutes, dueUtc, tz, user.Locale);
                var url = BuildTaskUrl(task.ProjectId, task.Id, null);
                var title = reminder.OffsetMinutes == 0 ? "Task due now" : "Task reminder";

                var sent = await pushover.SendAsync(user.PushoverUserKey!, title, message, url);
                if (sent)
                {
                    db.NotificationLogs.Add(new NotificationLog
                    {
                        UserId = user.Id,
                        TaskId = task.Id,
                        Channel = "pushover",
                        SentAt = utcNow,
                        PayloadHash = payloadHash,
                    });
                    await db.SaveChangesAsync();
                    logger.LogInformation("Sent reminder notification to {User} for task {Task} (offset {Offset} min)",
                        user.Email, task.Title, reminder.OffsetMinutes);
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing reminder {Reminder} for user {User} task {Task}", reminder.Id, user.Email, task.Id);
            }
        }
    }

    private async Task ProcessRecurringReminderNotifications(
        TaskerDbContext db, IPushoverClient pushover,
        User user, Models.Dtos.Tasks.TaskResponse instance, DateTime utcNow, TimeZoneInfo tz)
    {
        var masterTime = instance.DueDateTime!.Value;
        var occurrenceDate = instance.OccurrenceDate ?? instance.DueDate!.Value;
        var dueUtc = new DateTime(
            occurrenceDate.Year, occurrenceDate.Month, occurrenceDate.Day,
            masterTime.Hour, masterTime.Minute, masterTime.Second, DateTimeKind.Utc);

        foreach (var reminder in instance.Reminders)
        {
            try
            {
                var fireUtc = dueUtc.AddMinutes(-reminder.OffsetMinutes);
                var windowStart = utcNow.AddMinutes(-15);
                if (fireUtc < windowStart || fireUtc > utcNow) continue;

                var payloadHash = ComputeHash($"{user.Id}:{instance.Id}:reminder:{reminder.Id}:{dueUtc:yyyy-MM-ddTHH:mm}");
                if (await db.NotificationLogs.AnyAsync(n => n.PayloadHash == payloadHash)) continue;

                var message = FormatReminderMessage(instance.Title, instance.ProjectName, reminder.OffsetMinutes, dueUtc, tz, user.Locale);
                var url = BuildTaskUrl(instance.ProjectId, instance.Id, instance.OccurrenceDate);
                var title = reminder.OffsetMinutes == 0 ? "Task due now" : "Task reminder";

                var sent = await pushover.SendAsync(user.PushoverUserKey!, title, message, url);
                if (sent)
                {
                    db.NotificationLogs.Add(new NotificationLog
                    {
                        UserId = user.Id,
                        TaskId = instance.Id,
                        Channel = "pushover",
                        SentAt = utcNow,
                        PayloadHash = payloadHash,
                    });
                    await db.SaveChangesAsync();
                    logger.LogInformation("Sent recurring reminder notification to {User} for task {Task} occurrence {Date} (offset {Offset} min)",
                        user.Email, instance.Title, instance.OccurrenceDate, reminder.OffsetMinutes);
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing recurring reminder {Reminder} for user {User} task {Task}", reminder.Id, user.Email, instance.Id);
            }
        }
    }

    private static string FormatReminderMessage(
        string taskTitle, string projectName, int offsetMinutes, DateTime dueUtc, TimeZoneInfo tz, string locale)
    {
        var dueLocal = TimeZoneInfo.ConvertTimeFromUtc(dueUtc, tz);
        CultureInfo culture;
        try { culture = new CultureInfo(locale); }
        catch { culture = CultureInfo.InvariantCulture; }
        var timeStr = dueLocal.ToString("t", culture);

        string offsetLabel;
        if (offsetMinutes == 0)
        {
            offsetLabel = $"due at {timeStr}";
        }
        else if (offsetMinutes < 60)
        {
            offsetLabel = $"in {offsetMinutes} minute{(offsetMinutes == 1 ? "" : "s")} at {timeStr}";
        }
        else if (offsetMinutes < 1440)
        {
            var hours = offsetMinutes / 60;
            offsetLabel = $"in {hours} hour{(hours == 1 ? "" : "s")} at {timeStr}";
        }
        else
        {
            var days = offsetMinutes / 1440;
            offsetLabel = $"in {days} day{(days == 1 ? "" : "s")} at {timeStr}";
        }

        return $"{taskTitle} — {projectName} ({offsetLabel})";
    }

    private string BuildTaskUrl(Guid projectId, Guid taskId, DateOnly? occurrenceDate)
    {
        var baseUrl = configuration["App:Url"]?.TrimEnd('/') ?? "";
        var url = $"{baseUrl}/app/projects/{projectId}?task={taskId}";
        if (occurrenceDate.HasValue)
            url += $"&occurrence={occurrenceDate.Value:yyyy-MM-dd}";
        return url;
    }

    private static string ComputeHash(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexStringLower(bytes);
    }
}
