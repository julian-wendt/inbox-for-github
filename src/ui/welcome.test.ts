import { describe, expect, it } from "vitest";
import { welcomeStep } from "./welcome";

describe("welcomeStep", () => {
  it("signs in first, while gh is unknown, missing or logged out", () => {
    expect(welcomeStep(null, [], false)).toBe("signin");
    expect(welcomeStep("missing", [], false)).toBe("signin");
    expect(welcomeStep("signed-out", ["read:org"], true)).toBe("signin");
  });

  it("asks for missing scopes until they are added or skipped, then for the organizations", () => {
    expect(welcomeStep("ready", ["read:org"], false)).toBe("scopes");
    expect(welcomeStep("ready", ["read:org"], true)).toBe("orgs");
    expect(welcomeStep("ready", [], false)).toBe("orgs");
  });
});
