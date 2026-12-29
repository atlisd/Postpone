using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Tasker.Api.Data;
using Tasker.Api.Models.Entities;
using Tasker.Api.Services;
using Xunit;

namespace Tasker.Api.Tests;

public class RecurrenceServiceTests
{
    // Regression: project/tag lists expand [today-1y, today+90d] and show the next open occurrence
    // per series. For yearly (or 3+ monthly) series, completing the in-range occurrence left the
    // next one beyond the window, so the whole series disappeared from the list.
    [Theory]
    [InlineData("FREQ=YEARLY", 2027, 3, 1)]
    [InlineData("FREQ=MONTHLY;INTERVAL=3", 2026, 6, 1)]
    public async Task CompletedLongIntervalOccurrence_SurfacesNextBeyondRange(string rrule, int y, int m, int d)
    {
        var today = new DateOnly(2026, 3, 1);
        await using var db = CreateDb();
        var taskId = Seed(db, rrule, seriesStart: new DateOnly(2025, 3, 1));
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        await service.CompleteOccurrenceAsync(taskId, today);

        var rangeEnd = new DateOnly(2026, 3, 31); // shorter than the interval, like the 90-day window vs. yearly
        var result = await service.ExpandOccurrencesAsync(db.Tasks, today, rangeEnd, includeNextBeyondRange: true);

        var open = Assert.Single(result, r => r.CompletedAt == null);
        Assert.Equal(new DateOnly(y, m, d), open.DueDate);

        // Without the flag (calendar-style range queries) nothing outside the range is returned.
        var strict = await service.ExpandOccurrencesAsync(db.Tasks, today, rangeEnd);
        Assert.DoesNotContain(strict, r => r.CompletedAt == null);
    }

    // Regression: a series with no occurrence inside the range bailed out early, so it vanished
    // from lists that hide overdue tasks (range starts today).
    [Fact]
    public async Task NoOccurrenceInRange_SurfacesNextBeyondRange()
    {
        var today = new DateOnly(2026, 3, 1);
        await using var db = CreateDb();
        Seed(db, "FREQ=YEARLY", seriesStart: new DateOnly(2026, 2, 15));
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        var result = await service.ExpandOccurrencesAsync(db.Tasks, today, today.AddDays(90), includeNextBeyondRange: true);
        Assert.Equal(new DateOnly(2027, 2, 15), Assert.Single(result).DueDate);

        Assert.Empty(await service.ExpandOccurrencesAsync(db.Tasks, today, today.AddDays(90)));
    }

    // Regression: a first occurrence beyond the range was always returned as open, even once completed.
    [Fact]
    public async Task CompletedFirstOccurrenceBeyondRange_AdvancesToNext()
    {
        var today = new DateOnly(2026, 3, 1);
        var start = new DateOnly(2026, 9, 1);
        await using var db = CreateDb();
        var taskId = Seed(db, "FREQ=YEARLY", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        var before = await service.ExpandOccurrencesAsync(db.Tasks, today, today.AddDays(90), includeNextBeyondRange: true);
        Assert.Equal(start, Assert.Single(before).DueDate);

        await service.CompleteOccurrenceAsync(taskId, start);

        var after = await service.ExpandOccurrencesAsync(db.Tasks, today, today.AddDays(90), includeNextBeyondRange: true);
        Assert.Equal(start.AddYears(1), Assert.Single(after).DueDate);
    }

    // Regression: an occurrence moved into a range that has no occurrence of its own was dropped.
    [Fact]
    public async Task OccurrenceRescheduledIntoOtherwiseEmptyRange_IsReturned()
    {
        var tomorrow = new DateOnly(2026, 3, 2);
        var start = new DateOnly(2026, 2, 15);
        await using var db = CreateDb();
        var taskId = Seed(db, "FREQ=YEARLY", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);
        await service.RescheduleOccurrenceAsync(taskId, start, tomorrow);

        var result = Assert.Single(await service.ExpandOccurrencesAsync(db.Tasks, tomorrow, tomorrow));
        Assert.Equal(tomorrow, result.DueDate);
        Assert.Equal(start, result.OccurrenceDate);
    }

    // An occurrence from before the range postponed past its end is still the next one up.
    [Fact]
    public async Task OccurrencePostponedPastRange_IsNextBeyondRange()
    {
        var today = new DateOnly(2026, 3, 1);
        var start = new DateOnly(2026, 2, 15);
        var postponed = new DateOnly(2026, 8, 1);
        await using var db = CreateDb();
        var taskId = Seed(db, "FREQ=YEARLY", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);
        await service.RescheduleOccurrenceAsync(taskId, start, postponed);

        var result = Assert.Single(await service.ExpandOccurrencesAsync(
            db.Tasks, today, today.AddDays(90), includeNextBeyondRange: true));
        Assert.Equal(postponed, result.DueDate);
    }

    [Fact]
    public async Task FinishedSeries_DoesNotSurfaceAnything()
    {
        var today = new DateOnly(2026, 3, 1);
        await using var db = CreateDb();
        var taskId = Seed(db, "FREQ=YEARLY;COUNT=2", seriesStart: new DateOnly(2025, 3, 1));
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        await service.CompleteOccurrenceAsync(taskId, today);

        var result = await service.ExpandOccurrencesAsync(db.Tasks, today, today.AddDays(90), includeNextBeyondRange: true);
        Assert.DoesNotContain(result, r => r.CompletedAt == null);
    }

    // Regression: completing every occurrence of a bounded series left the master's CompletedAt null,
    // so the sidebar tag count (which counts masters) showed 1 while the tag's task list was empty.
    [Fact]
    public async Task CompletingLastOpenOccurrence_ClosesBoundedSeries_AndUncompleteReopens()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 29);
        var taskId = Seed(db, "FREQ=DAILY;UNTIL=20261231", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        await service.CompleteOccurrenceAsync(taskId, start);
        await service.SkipOccurrenceAsync(taskId, start.AddDays(1));
        Assert.Null((await db.Tasks.SingleAsync()).CompletedAt);

        await service.CompleteOccurrenceAsync(taskId, start.AddDays(2));
        Assert.NotNull((await db.Tasks.SingleAsync()).CompletedAt);

        await service.UncompleteOccurrenceAsync(taskId, start);
        Assert.Null((await db.Tasks.SingleAsync()).CompletedAt);
    }

    [Fact]
    public async Task ExtendingFinishedSeries_ReopensIt()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 30);
        var taskId = Seed(db, "FREQ=DAILY;COUNT=1", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        await service.CompleteOccurrenceAsync(taskId, start);
        Assert.NotNull((await db.Tasks.SingleAsync()).CompletedAt);

        await service.SetRecurrenceAsync(taskId, "FREQ=DAILY;COUNT=3");
        Assert.Null((await db.Tasks.SingleAsync()).CompletedAt);
    }

    [Fact]
    public async Task OpenEndedSeries_NeverCloses()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 30);
        var taskId = Seed(db, "FREQ=DAILY", seriesStart: start);
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        await service.CompleteOccurrenceAsync(taskId, start);
        Assert.Null((await db.Tasks.SingleAsync()).CompletedAt);
    }

    [Fact]
    public async Task MovingFirstOccurrenceAndFollowingIntoPast_MovesSeriesInPlace()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 29);
        var taskId = Seed(db, "FREQ=WEEKLY;COUNT=3", seriesStart: start);
        var task = await db.Tasks.SingleAsync();
        task.DueDateTime = new DateTime(2026, 12, 29, 16, 30, 0, DateTimeKind.Utc);
        task.EndDate = start.AddDays(1);
        await db.SaveChangesAsync();
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);
        await service.RescheduleOccurrenceAsync(taskId, start, start.AddDays(2));

        var newStart = new DateOnly(2026, 12, 10);
        var (original, moved) = await service.SplitSeriesFromAsync(taskId, start, newStart);

        Assert.Same(original, moved);
        Assert.Equal(new DateTime(2026, 12, 10, 16, 30, 0, DateTimeKind.Utc), moved.DueDateTime);
        Assert.Equal(newStart.AddDays(1), moved.EndDate);
        var result = await service.ExpandOccurrencesAsync(db.Tasks, newStart.AddDays(-30), start.AddDays(60));
        Assert.Equal([newStart, newStart.AddDays(7), newStart.AddDays(14)], result.Select(r => r.DueDate!.Value));
    }

    [Fact]
    public async Task MovingLaterOccurrenceAndFollowing_KeepsTagsAndRemindersAndDropsStaleOverrides()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 15);
        var taskId = Seed(db, "FREQ=WEEKLY", seriesStart: start);
        var tagId = Guid.NewGuid();
        db.TaskTags.Add(new TaskTag { TaskId = taskId, TagId = tagId });
        db.TaskReminders.Add(new TaskReminder { TaskId = taskId, OffsetMinutes = 15 });
        await db.SaveChangesAsync();
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);
        var second = start.AddDays(7);
        await service.CompleteOccurrenceAsync(taskId, start);
        await service.RescheduleOccurrenceAsync(taskId, second, second.AddDays(-1));

        var (original, moved) = await service.SplitSeriesFromAsync(taskId, second, second.AddDays(-3));

        Assert.NotEqual(original.Id, moved.Id);
        Assert.Equal(tagId, Assert.Single(moved.TaskTags).TagId);
        Assert.Equal(15, Assert.Single(moved.Reminders).OffsetMinutes);
        Assert.Equal(start, Assert.Single(await db.RecurrenceExceptions.ToListAsync()).OriginalDate);
    }

    [Fact]
    public async Task ReschedulingOccurrence_MovesItsTimeOverrideToo()
    {
        await using var db = CreateDb();
        var start = new DateOnly(2026, 12, 29);
        var taskId = Seed(db, "FREQ=WEEKLY", seriesStart: start);
        db.RecurrenceExceptions.Add(new RecurrenceException
        {
            TaskId = taskId, OriginalDate = start,
            OverriddenDueDateTime = new DateTime(2026, 12, 29, 9, 0, 0, DateTimeKind.Utc),
        });
        await db.SaveChangesAsync();
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        var ex = await service.RescheduleOccurrenceAsync(taskId, start, new DateOnly(2026, 12, 20));

        Assert.Equal(new DateTime(2026, 12, 20, 9, 0, 0, DateTimeKind.Utc), ex.OverriddenDueDateTime);
    }

    // Multi-day occurrences used to vanish from a range that starts after their first day.
    [Fact]
    public async Task MultiDayOccurrence_StartedBeforeRange_IsIncludedUntilItsLastDay()
    {
        var start = new DateOnly(2026, 3, 1);
        await using var db = CreateDb();
        var taskId = Seed(db, "FREQ=MONTHLY", seriesStart: start);
        db.Tasks.Single(t => t.Id == taskId).EndDate = start.AddDays(2);
        await db.SaveChangesAsync();
        var service = new RecurrenceService(db, NullLogger<RecurrenceService>.Instance);

        var lastDay = new DateOnly(2026, 4, 3);
        var running = Assert.Single(await service.ExpandOccurrencesAsync(db.Tasks, lastDay, lastDay));
        Assert.Equal(new DateOnly(2026, 4, 1), running.DueDate);
        Assert.False(running.IsOverdue(lastDay));
        Assert.True(running.IsOverdue(lastDay.AddDays(1)));
        Assert.Empty(await service.ExpandOccurrencesAsync(db.Tasks, lastDay.AddDays(1), lastDay.AddDays(1)));

        // Postponed so that only its new dates reach the range, or so that they no longer do
        await service.RescheduleOccurrenceAsync(taskId, new DateOnly(2026, 4, 1), new DateOnly(2026, 4, 9));
        Assert.Empty(await service.ExpandOccurrencesAsync(db.Tasks, lastDay, lastDay));
        var tenth = new DateOnly(2026, 4, 10);
        Assert.Equal(new DateOnly(2026, 4, 9), Assert.Single(await service.ExpandOccurrencesAsync(db.Tasks, tenth, tenth)).DueDate);
    }

    private static TaskerDbContext CreateDb()
    {
        var options = new DbContextOptionsBuilder<TaskerDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new TaskerDbContext(options);
    }

    private static Guid Seed(TaskerDbContext db, string rrule, DateOnly seriesStart)
    {
        var userId = Guid.NewGuid();
        var projectId = Guid.NewGuid();
        var task = new TodoTask
        {
            Id = Guid.NewGuid(),
            ProjectId = projectId,
            CreatedById = userId,
            Title = "Birthday",
            DueDate = seriesStart,
            Rrule = rrule,
        };
        db.Users.Add(new User
        {
            Id = userId, Email = "t@example.com", EmailNormalized = "t@example.com",
            DisplayName = "T", Timezone = "UTC", Locale = "en",
        });
        db.Projects.Add(new Project { Id = projectId, OwnerId = userId, Name = "Birthdays" });
        db.Tasks.Add(task);
        db.SaveChanges();
        return task.Id;
    }
}
