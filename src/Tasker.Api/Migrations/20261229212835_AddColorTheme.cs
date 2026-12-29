using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Tasker.Api.Migrations;

/// <inheritdoc />
public partial class _20261229212835_AddColorTheme : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<string>(
            name: "ColorTheme",
            table: "users",
            type: "character varying(30)",
            maxLength: 30,
            nullable: false,
            defaultValue: "default");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "ColorTheme",
            table: "users");
    }
}
