import { describe, expect, it } from "vitest";
import { welcomeStep } from "./welcome";

describe("welcomeStep", () => {
  it("signs in first, while gh is unknown, missing or logged out", () => {
    expect(welcomeStep(null, [], false, true)).toBe("signin");
    expect(welcomeStep("missing", [], false, true)).toBe("signin");
    expect(welcomeStep("signed-out", ["read:org"], true, true)).toBe("signin");
  });

  it("asks for missing scopes until they are added or skipped, then for the look, then for the organizations", () => {
    expect(welcomeStep("ready", ["read:org"], false, false)).toBe("scopes");
    expect(welcomeStep("ready", ["read:org"], true, false)).toBe("prefs");
    expect(welcomeStep("ready", [], false, false)).toBe("prefs");
    expect(welcomeStep("ready", [], false, true)).toBe("orgs");
  });
});
