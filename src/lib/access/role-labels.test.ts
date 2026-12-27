import { describe, expect, it } from "vitest";
import {
  getAppRoleLabel,
  getInstitutionRoleLabel,
  getTeamRoleLabel,
} from "@/lib/access/role-labels";

describe("role display labels", () => {
  it("localizes known application and membership roles", () => {
    expect(getAppRoleLabel("platform_ops", "id")).toBe("Platform ops");
    expect(getInstitutionRoleLabel("institution_staff", "id")).toBe("Staf");
    expect(getTeamRoleLabel("captain", "id")).toBe("Kapten");
  });

  it.each([
    ["captain", "Captain"],
    ["member", "Member"],
    ["future_team_role", "Future team role"],
  ])("names the team role %s in English", (role, label) => {
    expect(getTeamRoleLabel(role, "en")).toBe(label);
  });

  it.each([
    ["institution_owner", "Pemilik", "Owner"],
    ["institution_staff", "Staf", "Staff"],
    ["institution_member", "Anggota", "Member"],
    ["future_institution_role", "Future institution role", "Future institution role"],
  ])("names the institution role %s in both languages", (role, indonesian, english) => {
    expect(getInstitutionRoleLabel(role, "id")).toBe(indonesian);
    expect(getInstitutionRoleLabel(role, "en")).toBe(english);
  });

  it("never exposes an unknown raw role token", () => {
    expect(getAppRoleLabel("future_ops_role", "id")).toBe("Future ops role");
  });
});
