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

/**
 * Asks `gh` to add `scopes` to its token. GitHub wants the viewer's approval for that: they enter
 * the returned one-time code at `DEVICE_URL` and confirm; `done` then resolves, and the next
 * `ghToken()` carries the new scopes. `done` rejects with `gh`'s message when the approval failed
 * or the code expired (after 15 minutes). The demo grants the scopes in its world after a pause.
 *
 * @example
 *   const { code, done } = await addScopes(["read:org"]); // code: "ACCE-4DB5"
 *   await done;
 */
export async function addScopes(scopes: Scope[]): Promise<{ code: string; done: Promise<void> }> {
  if (isDemo()) {
    const { grantScopes } = await import("../demo");
    return { code: "DEMO-2026", done: new Promise((resolve) => setTimeout(() => resolve(grantScopes(scopes)), 3000)) };
  }
  const code = await invoke<string>("gh_refresh_start", { scopes });
  return { code, done: invoke<void>("gh_refresh_wait") };
}

/** Where GitHub takes the one-time code of `addScopes`. */
export const DEVICE_URL = "https://github.com/login/device";
