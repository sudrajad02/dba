import { describe, expect, it } from "vitest";
import { buildExecuteRoutineSql, buildNewObjectTemplateSql } from "../objectTemplates";

describe("objectTemplates", () => {
  it("generates dialect-specific templates for views and routines", () => {
    expect(buildNewObjectTemplateSql("postgres", "view", "analytics")).toContain(
      'CREATE OR REPLACE VIEW "analytics"."new_view"'
    );
    expect(buildNewObjectTemplateSql("mysql", "procedure", "shop")).toContain(
      "CREATE PROCEDURE `new_procedure`"
    );
    expect(buildNewObjectTemplateSql("mssql", "function", "dbo")).toContain(
      "CREATE OR ALTER FUNCTION [dbo].[new_function]"
    );
  });

  it("generates routine execution SQL per engine", () => {
    expect(buildExecuteRoutineSql("postgres", "calc_total", "function", "public")).toBe(
      'SELECT "public"."calc_total"();'
    );
    expect(buildExecuteRoutineSql("mysql", "sync_users", "procedure", "app")).toBe(
      "CALL `app`.`sync_users`();"
    );
    expect(buildExecuteRoutineSql("mssql", "sp_rebuild", "procedure", "dbo")).toBe(
      "EXEC [dbo].[sp_rebuild];"
    );
  });
});
