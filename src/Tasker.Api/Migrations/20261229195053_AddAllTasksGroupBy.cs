using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Tasker.Api.Migrations;

/// <inheritdoc />
public partial class _20261229195053_AddAllTasksGroupBy : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "AllTasksGroupBy",
            table: "users",
            type: "character varying(20)",
            maxLength: 20,
            nullable: false,
            defaultValue: "project");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "AllTasksGroupBy",
            table: "users");
    }
}
