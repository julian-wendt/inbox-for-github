import { invoke } from "@tauri-apps/api/core";
import { isDemo } from "../demo/flag";
import type { Scope } from "./client";

/**
 * The GitHub token for the next request: the `gh` CLI's, read fresh each time and never stored.
 * The demo mode needs none, since nothing leaves the app, and gets a placeholder.
 *
 * @example
 *   const items = await fetchItems(await ghToken(), orgs, { me: "octocat" });
 */
export function ghToken(): Promise<string> {
  return isDemo() ? Promise.resolve("demo-token") : invoke<string>("gh_token");
}

/** Where the `gh` CLI stands: not installed, installed without a login for github.com, or logged in. */
export type GhState = "missing" | "signed-out" | "ready";

/**
 * Asks whether `gh` is installed and logged in to github.com, before the app needs its token.
 *
 * @example
 *   if ((await ghStatus()) === "signed-out") showSignIn();
 */
export async function ghStatus(): Promise<GhState> {
  if (isDemo()) return (await import("../demo")).demoGhStatus();
  return invoke<GhState>("gh_status");
}

/**
 * Has `gh` add `scopes` to its token, or with `login` sign in to github.com with them. GitHub
 * wants the viewer's approval for both: they enter the returned one-time code at `DEVICE_URL` and
 * confirm; `done` then resolves, and the next `ghToken()` carries the scopes. `done` rejects with
 * `gh`'s message when the approval failed or the code expired (after 15 minutes), and with
 * `"replaced"` when a newer call stopped this one. The demo grants the scopes after a pause.
 *
 * @example
 *   const { code, done } = await authorize(["read:org"]); // code: "ACCE-4DB5"
 *   await done;
 */
export async function authorize(scopes: readonly Scope[], login = false): Promise<{ code: string; done: Promise<void> }> {
  if (isDemo()) {
    const { grantScopes } = await import("../demo");
    return { code: "DEMO-2026", done: new Promise((resolve) => setTimeout(() => resolve(grantScopes([...scopes])), 3000)) };
  }
  const { code, id } = await invoke<{ code: string; id: number }>("gh_auth_start", { scopes, login });
  return { code, done: invoke<void>("gh_auth_wait", { id }) };
}

/** Where GitHub takes the one-time code of `authorize`. */
export const DEVICE_URL = "https://github.com/login/device";
