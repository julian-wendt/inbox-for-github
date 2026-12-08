import { installSimulator } from "../github/simulate/server";
import type { GitHubSimulator } from "../github/simulate/world";
import type { GhState } from "../github/token";
import type { Persistence, Settings } from "../store";
import type { Lang } from "../ui/i18n";
import { MemoryStore } from "./memoryStore";
import { demoSeed } from "./seed";
import { buildDemoWorld } from "./world";

/**
 * Settings the address can set for a screenshot run: `?lang=de` and `?theme=light|dark|system`,
 * and `?first` for a first start, with no organization picked yet. Anything else is ignored.
 */
export function settingsFromAddress(search: string): Partial<Settings> {
  const params = new URLSearchParams(search);
  const language = params.get("lang");
  const theme = params.get("theme");
  return {
    ...(language === "en" || language === "de" ? { language: language satisfies Lang } : {}),
    ...(theme === "light" || theme === "dark" || theme === "system" ? { theme } : {}),
    ...(params.has("first") ? { orgs: [] } : {}),
  };
}

let running: GitHubSimulator | null = null;
let gh: GhState = "ready";

/** Where the demo's `gh` stands; `?gh=missing` or `?gh=signed-out` in the address plays the others. */
export function demoGhStatus(): GhState {
  return gh;
}

/** Adds `scopes` to the demo token, as an approved `gh auth refresh` or `gh auth login` would. */
export function grantScopes(scopes: string[]): void {
  gh = "ready";
  if (running?.scopes) running.scopes = [...new Set([...running.scopes, ...scopes])];
}

/**
 * Starts the demo: builds the fictional world, routes the app's GitHub requests to it, and
 * returns an in-memory storage seeded for it; `?scopes=repo,project` in the address plays a token
 * that lacks the others, `?memberless` a viewer in no organization. Posting, closing, reopening and assigning change
 * the world in memory only; nothing reaches GitHub or the real database, and a restart starts
 * over. Loaded on demand, so a normal start carries none of it.
 *
 * @param search  The window's query string, for the language and theme of a screenshot run.
 *
 * @example
 *   const store = await openDemoStorage(window.location.search);
 */
export function openDemoStorage(search = ""): Promise<Persistence> {
  const { world, refs } = buildDemoWorld();
  installSimulator(world);
  running = world;
  const state = new URLSearchParams(search).get("gh");
  gh = state === "missing" || state === "signed-out" ? state : "ready";
  const scopes = new URLSearchParams(search).get("scopes");
  if (scopes !== null) world.scopes = scopes.split(",").filter(Boolean);
  world.memberless = new URLSearchParams(search).has("memberless");
  // A handle for scripts that change what happens "on GitHub" while the demo runs (scripts/demo-driver.mjs).
  Object.assign(globalThis, { __demo: { world, refs } });
  const seed = demoSeed(refs);
  return Promise.resolve(new MemoryStore({ ...seed, settings: { ...seed.settings, ...settingsFromAddress(search) } }));
}
