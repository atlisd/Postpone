using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Tasker.Api.Data;
using Tasker.Api.Extensions;
using Tasker.Api.Models.Dtos.Tasks;
using Tasker.Api.Services;

namespace Tasker.Api.Controllers;

[ApiController]
[Route("api/smart-lists")]
[Authorize]
public class SmartListsController(IProjectAccessService access, IRecurrenceService recurrence, TaskerDbContext db) : ControllerBase
{
    private async Task<DateOnly> GetUserTodayAsync(Guid userId)
    {
        var user = await db.Users.FindAsync(userId);
        TimeZoneInfo tz = TimeZoneInfo.Utc;
        if (user?.Timezone is not null)
            try { tz = TimeZoneInfo.FindSystemTimeZoneById(user.Timezone); } catch { }
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
    }

    /// <summary>How far back recurring series are expanded to find missed occurrences.</summary>
    private static DateOnly OverdueSince(DateOnly today) => today.AddYears(-1);

    [HttpGet("today")]
    public async Task<IActionResult> Today()
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);

        // Non-recurring tasks due today or overdue
        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null && t.DueDate <= today)
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // Recurring task occurrences: expand from 1 year ago to today to catch overdue
        var recurringQuery = access.GetAccessibleTasks(userId).Where(t => t.Rrule != null);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(recurringQuery, OverdueSince(today), today);
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && v.DueDate <= today)
            .ToList();

        var all = regularTasks.Concat(filteredInstances)
            .OrderBy(t => t.IsOverdue(today) ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenBy(t => t.DueDateTime.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDateTime)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .ToList();

        return Ok(all);
    }

    [HttpGet("tomorrow")]
    public async Task<IActionResult> Tomorrow([FromQuery] bool includeOverdue = false)
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);
        var tomorrow = today.AddDays(1);

        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null
                && ((t.DueDate <= tomorrow && (t.DueDate == tomorrow || t.EndDate >= tomorrow))
                    || (includeOverdue && t.DueDate < today && (t.EndDate == null || t.EndDate < today))))
            .Select(TaskResponse.Projection)
            .ToListAsync();

        var recurringQuery = access.GetAccessibleTasks(userId).Where(t => t.Rrule != null);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(
            recurringQuery, includeOverdue ? OverdueSince(today) : tomorrow, tomorrow);
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && (v.Overlaps(tomorrow, tomorrow) || (includeOverdue && v.IsOverdue(today))))
            .ToList();

        var all = regularTasks.Concat(filteredInstances)
            .OrderBy(t => t.DueDate)
            .ThenBy(t => t.DueDateTime.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDateTime)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .ToList();

        return Ok(all);
    }

    [HttpGet("next7days")]
    public async Task<IActionResult> Next7Days([FromQuery] bool includeOverdue = false)
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);
        var endDate = today.AddDays(7);

        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null
                && (includeOverdue || t.DueDate >= today || t.EndDate >= today) && t.DueDate <= endDate)
            .Select(TaskResponse.Projection)
            .ToListAsync();

        var recurringQuery = access.GetAccessibleTasks(userId).Where(t => t.Rrule != null);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(
            recurringQuery, includeOverdue ? OverdueSince(today) : today, endDate);
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && (includeOverdue || !v.IsOverdue(today)) && v.DueDate <= endDate)
            .ToList();

        var all = regularTasks.Concat(filteredInstances)
            .OrderBy(t => t.DueDate)
            .ThenBy(t => t.DueDateTime.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDateTime)
            .ThenByDescending(t => t.Priority)
            .ThenBy(t => t.CreatedAt)
            .ToList();

        return Ok(all);
    }

    [HttpGet("all")]
    public async Task<IActionResult> All([FromQuery] bool includeOverdue = true)
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);

        // Non-recurring incomplete tasks
        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null
                && (includeOverdue || t.DueDate == null || t.DueDate >= today || t.EndDate >= today))
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // Expand recurring tasks for next 90 days (or the next occurrence, if later), plus missed
        // occurrences when showing overdue
        var recurringQuery = access.GetAccessibleTasks(userId).Where(t => t.Rrule != null);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(
            recurringQuery, includeOverdue ? OverdueSince(today) : today, today.AddDays(90), includeNextBeyondRange: true);
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && (includeOverdue || !v.IsOverdue(today)))
            .ToList();

        var all = regularTasks.Concat(filteredInstances)
            .OrderBy(t => t.ProjectName)
            .ThenBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenByDescending(t => t.Priority)
            .ToList();

        return Ok(all);
    }

    [HttpGet("priority")]
    public async Task<IActionResult> Priority([FromQuery] bool includeOverdue = true)
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);

        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null && t.Priority > 0
                && (includeOverdue || t.DueDate == null || t.DueDate >= today || t.EndDate >= today))
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // Expand from 1 year ago when showing overdue, so missed recurring occurrences are included.
        // Don't filter masters by priority: an occurrence can carry its own priority override
        // (set from the detail panel) while the series stays at None. Filter on the expanded instance.
        var recurringQuery = access.GetAccessibleTasks(userId).Where(t => t.Rrule != null);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(
            recurringQuery, includeOverdue ? OverdueSince(today) : today, today.AddDays(90), includeNextBeyondRange: true);

        // Per series: every overdue open occurrence (unless hidden), plus only the next upcoming one.
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && v.Priority > 0)
            .GroupBy(v => v.Id)
            .SelectMany(g =>
            {
                var ordered = g.OrderBy(v => v.DueDate).ToList();
                var overdue = ordered.Where(v => includeOverdue && v.IsOverdue(today));
                var next = ordered.FirstOrDefault(v => !v.IsOverdue(today));
                return next is null ? overdue : overdue.Append(next);
            })
            .ToList();

        // Within each priority, order by date first so overdue tasks lead the group.
        var all = regularTasks.Concat(filteredInstances)
            .OrderByDescending(t => t.Priority)
            .ThenBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenBy(t => t.DueDateTime.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDateTime)
            .ThenBy(t => t.ProjectName)
            .ToList();

        return Ok(all);
    }

    [HttpGet("assigned-to-me")]
    public async Task<IActionResult> AssignedToMe([FromQuery] bool includeOverdue = true)
    {
        var userId = User.GetUserId();
        var today = await GetUserTodayAsync(userId);

        var regularTasks = await access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule == null && t.CompletedAt == null && t.AssignedToId == userId
                && (includeOverdue || t.DueDate == null || t.DueDate >= today || t.EndDate >= today))
            .Select(TaskResponse.Projection)
            .ToListAsync();

        // Recurring tasks assigned to me — expand next 90 days (or the next occurrence, if later),
        // plus missed occurrences when showing overdue
        var recurringQuery = access.GetAccessibleTasks(userId)
            .Where(t => t.Rrule != null && t.AssignedToId == userId);
        var virtualInstances = await recurrence.ExpandOccurrencesAsync(
            recurringQuery, includeOverdue ? OverdueSince(today) : today, today.AddDays(90), includeNextBeyondRange: true);
        var filteredInstances = virtualInstances
            .Where(v => v.CompletedAt == null && v.AssignedToId == userId
                && (includeOverdue || !v.IsOverdue(today)))
            .ToList();

        var all = regularTasks.Concat(filteredInstances)
            .OrderBy(t => t.DueDate.HasValue ? 0 : 1)
            .ThenBy(t => t.DueDate)
            .ThenByDescending(t => t.Priority)
            .ToList();

        return Ok(all);
    }
}
