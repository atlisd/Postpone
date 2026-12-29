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
