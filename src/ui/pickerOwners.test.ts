import { describe, expect, it } from "vitest";
import { pickerOwners } from "./pickerOwners";

const org = { login: "lumen-labs", name: "Lumen Labs", avatarUrl: "" };

describe("pickerOwners", () => {
  it("offers nothing while the viewer is unknown", () => {
    expect(pickerOwners(null, [])).toEqual([]);
  });

  it("offers the own repositories to a viewer without organizations", () => {
    expect(pickerOwners("juniper", []).map((o) => o.login)).toEqual(["juniper"]);
  });

  it("puts the own repositories before the organizations", () => {
    expect(pickerOwners("juniper", [org]).map((o) => o.login)).toEqual(["juniper", "lumen-labs"]);
  });
});
