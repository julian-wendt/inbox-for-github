import type { Scope } from "../github/client";
import type { GhState } from "../github/token";

/** The steps of the first start, in order. */
export const WELCOME_STEPS = ["signin", "scopes", "orgs"] as const;
export type WelcomeStep = (typeof WELCOME_STEPS)[number];

/**
 * The first start's step for where `gh` stands: sign in until `gh` is installed and logged in
 * (also while that is still unknown), then add the missing scopes unless the viewer skipped
 * that, then pick the organizations.
 *
 * @example
 *   welcomeStep("ready", ["read:org"], false); // "scopes"
 */
export function welcomeStep(gh: GhState | null, missing: readonly Scope[], skippedScopes: boolean): WelcomeStep {
  if (gh !== "ready") return "signin";
  if (missing.length > 0 && !skippedScopes) return "scopes";
  return "orgs";
}
