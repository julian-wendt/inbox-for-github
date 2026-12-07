import type { Scope } from "../github/client";
import type { GhState } from "../github/token";

/** The steps of the first start after its greeting, in order. */
export type WelcomeStep = "signin" | "scopes" | "prefs" | "orgs";

/**
 * The first start's step for where `gh` stands: sign in until `gh` is installed and logged in
 * (also while that is still unknown), then add the missing scopes unless the viewer skipped
 * that, then set the look and notifications until the viewer went on, then pick the organizations.
 *
 * @example
 *   welcomeStep("ready", ["read:org"], false, false); // "scopes"
 */
export function welcomeStep(gh: GhState | null, missing: readonly Scope[], skippedScopes: boolean, prefsDone: boolean): WelcomeStep {
  if (gh !== "ready") return "signin";
  if (missing.length > 0 && !skippedScopes) return "scopes";
  return prefsDone ? "orgs" : "prefs";
}
