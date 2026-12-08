import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ghStatus, ghToken, type GhState } from "../github/token";
import { ASK_RULES_DEFAULT, classify, type Classified } from "../classify";
import { lastBudget, missingScopes, pointsSpent, RateLimitError, tokenScopes, type Budget, type Scope } from "../github/client";
import { addRequested, canDelta, covers, decodeScope, DELTA_OVERLAP_MS, encodeScope, findTransfers, livePending, mergeDelta, mergeReloaded, trackPending, transferCandidates, withPending, unseenReviews, widensClosed, withdrawReviews, withinClosedWindow, type Coverage, type PendingChange } from "../github/delta";
import { fetchBoards } from "../github/boards";
import { embedAvatar, fetchItem, fetchItems, fetchItemsById, fetchReviewIds, fetchViewer, SEARCH_STOP } from "../github/fetch";
import { repoVisible } from "../repoFilter";
import { recentInput } from "./inputTrail";
import { snapshotOf } from "../handoff";
import { sameLogin } from "../timeline";
import type { Handoff, Item, LogAs, LogEvent, Org, Status, StatusChange, StoredStatus, StatusExtra, WriteFailure } from "../model";
import { ruleSwitches } from "../rules";
import { directOnly } from "../rules/directOnly";
import { log, logContext, setLogLevel } from "../log";
import { openStorage } from "../storage";
import { movedKeys, movedLists, movedSettings } from "../transfer";
import { lockedDone } from "./statusPlan";
import { todayOf, unplan } from "./plan";
import { DEFAULT_SETTINGS, type CachedFetch, type Persistence, type Settings } from "../store";


export interface Inbox {
  ready: boolean;
  loading: boolean;
  error: string | null;
  me: string | null;
  /** The viewer's display name from their GitHub profile, if set. */
  myName: string | null;
  /** The viewer's avatar as a data URL, kept with the cache; null until one was downloaded. */
  myAvatar: string | null;
  /** GitHub's GraphQL budget after the last refresh and what that refresh cost, in points. */
  usage: { budget: Budget | null; lastCost: number | null };
  /** Set while GitHub's hourly budget is nearly used up: automatic refreshes wait until then. */
  pausedUntil: Date | null;
  /** Required token scopes the current token lacks; empty when complete or unknown. */
  missingScopes: Scope[];
  /** Reads where `gh` stands, the token's scopes and the viewer's organizations again, e.g. after a sign-in. */
  checkToken: () => Promise<void>;
  /** Whether `gh` is installed and logged in, as of the last `checkToken`; null before it. */
  ghState: GhState | null;
  /** Organizations the viewer belongs to, for the settings; empty until the first fetch. */
  memberOrgs: Org[];
  fetchedAt: Date | null;
  /** When the last full fetch ran; team mentions are searched only then. */
  fullAt: Date | null;
  /** Whether a search found more than GitHub returns (`SEARCH_STOP`), so the oldest items are missing; known after a full fetch. */
  cut: boolean;
  settings: Settings;
  classified: Classified[];
  /**
   * Loads what changed (a delta within 15 minutes of the last full fetch), or with `full` everything,
   * which also catches what a delta misses. Resolves to true once the items are shown; false when
   * stopped, failed or not run.
   */
  refresh: (full?: boolean) => Promise<boolean>;
  /** Stops a running refresh; what was shown before stays. */
  stopRefresh: () => void;
  /** Reloads one item after the viewer changed it (comment, close, reopen), not the whole inbox; one GitHub no longer resolves leaves the cache (see `dropGone`). */
  reloadItem: (id: string) => Promise<void>;
  /** Reloads many items in few requests; resolves to how many came back. Those GitHub no longer resolves leave the cache, like in `reloadItem`. */
  reloadItems: (ids: string[]) => Promise<number>;
  /**
   * Changes one item locally and in the cache, e.g. right after a write to GitHub. With `until`
   * (the queued write, rejecting when it fails), a fetch or reload that started before GitHub
   * confirmed it keeps the change; a failed one is dropped for the caller's rollback. Without
   * `until` the change is GitHub's answer or a rollback, and writes still on their way stay on top.
   */
  updateItem: (id: string, change: (item: Item) => Item, until?: Promise<unknown>) => void;
  /** Item id → its status history, oldest first. */
  statusLog: Map<string, StatusChange[]>;
  /** Item id → its log besides the status (plans, filing, returns to the inbox), oldest first. */
  itemLog: Map<string, LogEvent[]>;
  /** Adds an entry to an item's log, or with `undo` drops it again. */
  logEvent: (nodeId: string, event: LogEvent, undo?: boolean) => Promise<void>;
  /** Item id → when the viewer last opened it. */
  seen: Map<string, string>;
  /**
   * Records the item as opened now; it also takes back a mark as unread. With `openedAt`, an item
   * marked unread after that time stays unread, so a pending "seen" timer cannot undo the mark.
   */
  markSeen: (nodeId: string, openedAt?: string) => Promise<void>;
  /** Item id → the time up to which the viewer handled the item's asks (D, P, T, F set it). */
  handledUntil: ReadonlyMap<string, string>;
  /** The time the classification is as of, in milliseconds; it ticks every minute. */
  now: number;
  /** Sets an item's handled-until, or removes it with null; for an undo that restores none. */
  setHandledUntil: (nodeId: string, at: string | null) => Promise<void>;
  /** Items the viewer marked unread by hand, with when, until they open them again. */
  unreadMarks: ReadonlyMap<string, string>;
  markUnread: (nodeId: string) => Promise<void>;
  /** Puts an item's read state back as it was (when it was last seen, when marked unread), for undoing U. */
  restoreRead: (nodeId: string, previous: { seen?: string; mark?: string }) => Promise<void>;
  /** Item id → the viewer's private note. */
  notes: Map<string, string>;
  saveNote: (nodeId: string, note: string) => Promise<void>;
  /** `extra.until` snoozes until a time; `logAs` names the change in the timeline (see `LogAs`). */
  setStatus: (nodeId: string, status: Status, extra?: StatusExtra, logAs?: LogAs) => Promise<void>;
  /** Drops an item's stored status, as if never set; it does not count as reopening. */
  clearStatus: (nodeId: string, auto?: string, logAs?: LogAs) => Promise<void>;
  /** Drops every stored status, so all items sort as if never filed; resolves to how many there were. */
  resetStatuses: () => Promise<number>;
  /** Puts back a stored status exactly as it was, or none; for undoing a change with extras. */
  restoreStatus: (nodeId: string, previous: StoredStatus | undefined) => Promise<void>;
  /** Takes the follow-up off an item; a finished part stays done (see `Store.endFollowUp`). "hidden" when a plan replaces it. */
  endFollowUp: (nodeId: string, logAs?: LogAs) => Promise<void>;
  /** Replaces the hand-off snapshot of a stored "my part done", keeping its time and log. */
  setHandoff: (nodeId: string, handoff: Handoff) => Promise<void>;
  /** The classification as of now, for code that runs later (an undo) and must not see the render that scheduled it. */
  classifiedNow: () => Classified[];
  /** The stored statuses per item id. */
  statuses: Map<string, StoredStatus>;
  /** Failed writes to GitHub per item id, oldest first, for the timeline. */
  writeFailures: Map<string, WriteFailure[]>;
  logWriteFailure: (nodeId: string, kind: WriteFailure["kind"], error: string) => Promise<void>;
  /** Saves the settings; saves run one after another, and the state takes only the newest. */
  saveSettings: (settings: Settings) => Promise<void>;
  /** Saves a change built on the settings at the moment it runs; for callbacks that run later. */
  updateSettings: (change: (current: Settings) => Settings) => Promise<void>;
}

/** Reloads the boards of all items alone (6 points per 50 items), e.g. after board fields were added to the cache. */
async function withBoards(token: string, items: Item[], signal: AbortSignal): Promise<Item[]> {
  const boards = await fetchBoards(token, items.map((i) => i.id), signal);
  return items.map((item) => ({ ...item, boards: boards.get(item.id) ?? [] }));
}

/** GraphQL points below which automatic refreshes wait for the hourly reset; one refresh costs about 100–300. */
const LOW_BUDGET = 400;

/** Page size for delta refreshes, which usually find only a handful of items. */
const DELTA_PAGE_SIZE = 20;

/** What a status change the viewer makes logs as its source: their latest input, or "unknown". */
const manualSource = () => recentInput() ?? "unknown";

/** `repo#number` for a log line; titles stay out of it. */
const ref = (item: Item) => `${item.repo}#${item.number}`;

/** Debug: a status change as `from → to`, whether a snooze date or handoff snapshot existed before and after, and its source. */
function logStatusChange(item: string, before: StoredStatus | undefined, after: StoredStatus | undefined, source: string | null): void {
  const state = (s: StoredStatus | undefined) => (s ? `${s.status}${s.until ? "+until" : ""}${s.handoff ? "+handoff" : ""}` : "none");
  log.debug("status change", { item, change: `${state(before)} → ${state(after)}`, source: source ?? "unknown", ...logContext(), build: __APP_COMMIT__ });
}

/** Verbose: which cached items a delta replaced, added or dropped. */
function logMerge(before: Item[], fetched: Item[], after: Item[]): void {
  const had = new Set(before.map((i) => i.id));
  const has = new Set(after.map((i) => i.id));
  log.verbose("delta merge", {
    replaced: fetched.filter((i) => had.has(i.id)).map(ref).join(","),
    added: fetched.filter((i) => !had.has(i.id)).map(ref).join(","),
    dropped: before.filter((i) => !has.has(i.id)).map(ref).join(","),
  });
}

/** Debug: which cached issues turned out to be transferred, as `old → new`. */
function logTransfers(before: Item[], fetched: Item[], moves: Map<string, string>): void {
  const refOf = (items: Item[], id: string) => {
    const found = items.find((i) => i.id === id);
    return found ? ref(found) : id;
  };
  log.debug("transferred", { items: [...moves].map(([from, to]) => `${refOf(before, from)} → ${refOf(fetched, to)}`).join(",") });
}

/** A "done" the viewer set on an open assignment before "my part done" existed, without a handoff. */
function legacyDone(c: Classified, viewer: string): boolean {
  const ownPr = c.item.kind === "pr" && sameLogin(c.item.author, viewer);
  return c.status === "done" && c.answered === null && !c.updates && !c.item.closed && !ownPr && c.item.reasons.includes("assigned");
}

/**
 * Owns the app state: opens the local store, reads the token from the `gh` CLI, fetches the
 * items for the configured organizations and classifies them with the enabled rules.
 *
 * Nothing a rule finds is written back to bring an item back; only repairs are (a "done" D may
 * no longer finish, a "done" from before "my part done"). At start the last successful fetch comes from the store, so the list shows at once and also
 * without a connection; a failed fetch keeps it and sets `error`. Fetching starts once the store
 * is open and restarts whenever the organization list changes; it
 * repeats every `settings.refreshMinutes` minutes, or never when that is 0. Within
 * `FULL_EVERY_MS` (15 minutes) of a full fetch for the same organizations, refreshes only load what changed (see `canDelta`). Narrowing
 * the closed window or switching boards off filters the cached items instead of refetching. A
 * longer closed window loads only the added days, switching boards on only the boards. Every
 * search reads all GitHub returns (`SEARCH_STOP`); a cache from a lower item limit fetches in full once. When GitHub's hourly
 * GraphQL budget runs low, automatic refreshes wait for its reset (`pausedUntil`); ⌘R still works.
 *
 * @returns The current state and the actions the UI may call.
 */
export function useInbox(): Inbox {
  const [store, setStore] = useState<Persistence | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [statuses, setStatuses] = useState<Map<string, StoredStatus>>(new Map());
  const [writeFailures, setWriteFailures] = useState<Map<string, WriteFailure[]>>(new Map());
  const [statusLog, setStatusLog] = useState<Map<string, StatusChange[]>>(new Map());
  const [itemLog, setItemLog] = useState<Map<string, LogEvent[]>>(new Map());
  const [seen, setSeen] = useState<Map<string, string>>(new Map());
  const [unreadMarks, setUnreadMarks] = useState<Map<string, string>>(new Map());
  const [handledUntil, setHandledUntilMap] = useState<Map<string, string>>(new Map());
  const [notes, setNotes] = useState<Map<string, string>>(new Map());
  const [items, setItems] = useState<Item[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [myName, setMyName] = useState<string | null>(null);
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  const [missing, setMissing] = useState<Scope[]>([]);
  /** The scopes the token lacks; null while unknown (also for fine-grained tokens), which keeps plans in `dropGone`. */
  const lacking = useRef<Scope[] | null>(null);
  const [paused, setPaused] = useState<Date | null>(null);
  const [usage, setUsage] = useState<Inbox["usage"]>({ budget: null, lastCost: null });
  const pausedRef = useRef<Date | null>(null);
  const pause = useCallback((until: Date | null) => {
    if (until && !pausedRef.current) log.debug("refreshes paused", { until: until.toISOString() });
    else if (!until && pausedRef.current) log.debug("refreshes resumed");
    pausedRef.current = until;
    setPaused(until);
  }, []);
  const noteBudget = useCallback(
    (budget: Budget | null) => pause(budget && budget.remaining < LOW_BUDGET && budget.resetAt.getTime() > Date.now() ? budget.resetAt : null),
    [pause],
  );
  // Read by `refresh` as a fallback without making it a dependency, which would refetch.
  const lastAvatar = useRef<string | null>(null);
  const [memberOrgs, setMemberOrgs] = useState<Org[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<Date | null>(null);
  const [fullAt, setFullAt] = useState<Date | null>(null);
  const [cut, setCut] = useState(false);
  const lastFetch = useRef<CachedFetch | null>(null);
  const pending = useRef<PendingChange[]>([]);
  const storedStatuses = useRef(statuses);
  useEffect(() => {
    storedStatuses.current = statuses;
  }, [statuses]);
  useEffect(() => setLogLevel(settings.logging), [settings.logging]);
  /** Debug: one line per status change, with the state before and after (see `logStatusChange`). */
  const logChange = useCallback((nodeId: string, after: StoredStatus | undefined, source: string | null) => {
    const item = lastFetch.current?.items.find((i) => i.id === nodeId);
    logStatusChange(item ? ref(item) : nodeId, storedStatuses.current.get(nodeId), after, source);
  }, []);
  const running = useRef<AbortController | null>(null);
  // Read by `refresh` without being dependencies: narrowing them filters locally instead of refetching.
  const wanted = useRef<Coverage>({ closedDays: settings.closedDays, boards: settings.loadBoards, maxItems: SEARCH_STOP });
  useEffect(() => {
    wanted.current = { closedDays: settings.closedDays, boards: settings.loadBoards, maxItems: SEARCH_STOP };
  }, [settings.closedDays, settings.loadBoards]);

  const latestSettings = useRef(settings);
  useEffect(() => {
    latestSettings.current = settings;
  }, [settings]);

  // The SQL plugin's pool runs writes on several connections, so two saves at once could land out of order.
  const settingsWrites = useRef<Promise<void>>(Promise.resolve());
  const saveSettings = useCallback(
    async (next: Settings) => {
      if (!store) return;
      latestSettings.current = next;
      const write = settingsWrites.current.then(() => store.saveSettings(next));
      settingsWrites.current = write.catch(() => undefined);
      await write;
      if (latestSettings.current === next) setSettings(next);
    },
    [store],
  );

  const updateSettings = useCallback(
    (change: (current: Settings) => Settings) => {
      // Set at once, so a second update in the same tick builds on this one instead of the last render.
      latestSettings.current = change(latestSettings.current);
      return saveSettings(latestSettings.current);
    },
    [saveSettings],
  );

  /**
   * Carries the local state of transferred issues to their new ids, in the store; the returned
   * function moves the state, built on what it holds then, for the caller to run with the items.
   */
  const carryOver = useCallback(
    async (moves: ReadonlyMap<string, string>, items: Item[]) => {
      if (!store) return () => undefined;
      await store.moveItems(moves);
      const moved = movedSettings(latestSettings.current, moves, items);
      if (moved !== latestSettings.current) {
        latestSettings.current = moved;
        await store.saveSettings(moved);
      }
      return () => {
        setSettings((current) => movedSettings(current, moves, items));
        setStatuses((current) => movedKeys(current, moves));
        setStatusLog((current) => movedLists(current, moves));
        setItemLog((current) => movedLists(current, moves));
        setSeen((current) => movedKeys(current, moves));
        setUnreadMarks((current) => movedKeys(current, moves));
        setHandledUntilMap((current) => movedKeys(current, moves));
        setNotes((current) => movedKeys(current, moves));
        setWriteFailures((current) => movedLists(current, moves));
      };
    },
    [store],
  );

  const apply = (fetch: CachedFetch) => {
    const { viewer, items, fetchedAt, fullAt } = fetch;
    lastFetch.current = fetch;
    setMe(viewer.login);
    setMyName(viewer.name);
    if (viewer.avatar) {
      lastAvatar.current = viewer.avatar;
      setMyAvatar(viewer.avatar);
    }
    setMemberOrgs(viewer.orgs);
    setItems(items);
    setFetchedAt(fetchedAt);
    setFullAt(fullAt ?? null);
  };

  useEffect(() => {
    (async () => {
      const opened = await openStorage();
      const stored = await opened.settings();
      setLogLevel(stored.logging);
      log.debug("app started", { build: __APP_COMMIT__ });
      log.debug("store opened");
      setSettings(stored);
      const repaired = await opened.repairStatusLog();
      if (repaired > 0) log.debug("stale status log entries dropped", { count: repaired });
      setStatuses(await opened.statuses());
      setWriteFailures(await opened.writeFailures());
      setStatusLog(await opened.statusLog());
      setItemLog(await opened.itemLog());
      setSeen(await opened.seen());
      setUnreadMarks(await opened.unreadMarks());
      setHandledUntilMap(await opened.handledUntil());
      setNotes(await opened.notes());
      const cached = await opened.cachedFetch();
      log.debug("cache loaded", { items: cached?.items.length ?? 0, fetchedAt: cached?.fetchedAt.toISOString(), fullAt: cached?.fullAt?.toISOString(), scope: cached?.scope });
      if (cached) apply(cached);
      setStore(opened);
    })().catch((e) => setError(String(e)));
  }, []);

  const checkScopes = useCallback(
    (token: string, current: () => boolean = () => true) =>
      tokenScopes(token).then(
        (scopes) => {
          if (!current()) return;
          const absent = missingScopes(scopes);
          lacking.current = scopes === null ? null : absent;
          log.debug("token scopes", { known: scopes !== null, missing: absent.join(",") || "none" });
          setMissing(absent);
        },
        () => undefined,
      ),
    [],
  );

  const [gh, setGh] = useState<GhState | null>(null);
  /** Counts `checkToken` calls, so an older one that ends late does not undo a newer answer. */
  const checks = useRef(0);
  const readToken = useCallback(
    async (state: GhState, check: number) => {
      let token: string | null = null;
      try {
        if (state === "ready") {
          token = await ghToken();
          await checkScopes(token, () => check === checks.current);
        }
      } catch (e) {
        log.debug("token check failed", { error: String(e) });
      }
      if (check !== checks.current) return;
      // Only now, so the first start does not show the organizations before the scopes are known.
      setGh(state);
      if (!token) return;
      try {
        const viewer = await fetchViewer(token);
        if (check !== checks.current) return;
        setMe(viewer.login);
        setMyName(viewer.name);
        setMemberOrgs(viewer.orgs);
      } catch (e) {
        log.debug("viewer check failed", { error: String(e) });
      }
    },
    [checkScopes],
  );
  const checkToken = useCallback(() => {
    const check = ++checks.current;
    return ghStatus().then(
      (state) => readToken(state, check),
      (e: unknown) => {
        log.debug("gh status failed", { error: String(e) });
        if (check === checks.current) setGh("missing");
      },
    );
  }, [readToken]);

  // Before any organization is picked `refresh` does not run, so the picker learns here what the token can see.
  const unpicked = store !== null && settings.orgs.length === 0;
  useEffect(() => {
    if (unpicked) void checkToken();
  }, [unpicked, checkToken]);

  const refresh = useCallback(async (full = false): Promise<boolean> => {
    if (!store || settings.orgs.length === 0) return false;
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError(null);
    const mark = pointsSpent();
    const startedAt = Date.now();
    try {
      const token = await ghToken();
      void checkScopes(token);
      const viewer = await fetchViewer(token, signal);
      const want = wanted.current;
      const key = JSON.stringify([settings.orgs, viewer.login]);
      const last = lastFetch.current;
      const had = decodeScope(last?.scope);
      const same = !full && !!last && had?.key === key && canDelta({ fullAt: last.fullAt, scope: had.key, items: last.items }, key);
      const widen = same && widensClosed(had.coverage, want);
      const delta = (same && covers(had.coverage, want)) || widen;
      // A delta keeps what the cache covers, so a narrower setting does not shrink it; the view filters.
      const coverage: Coverage = delta ? { ...had.coverage, closedDays: Math.max(had.coverage.closedDays, want.closedDays), boards: want.boards } : want;
      // Boards switched on come for every item at once through `withBoards` below, not twice.
      const cutSearches = new Set<string>();
      const options = { limit: coverage.maxItems, closedDays: coverage.closedDays, me: viewer.login, boards: want.boards && (!delta || had.coverage.boards), signal, onCut: (q: string) => cutSearches.add(q) };
      // The added days first, so the delta's newer copy of an item in both wins the merge.
      const [fetched, requested] = delta
        ? await Promise.all([
            Promise.all([
              widen ? fetchItems(token, settings.orgs, { ...options, closedBefore: new Date(Date.now() - had.coverage.closedDays * 86_400_000) }) : [],
              fetchItems(token, settings.orgs, { ...options, since: new Date(last.fetchedAt.getTime() - DELTA_OVERLAP_MS), pageSize: DELTA_PAGE_SIZE }),
            ]).then((parts) => parts.flat()),
            fetchReviewIds(token, settings.orgs, viewer.login, signal),
          ])
        : [await fetchItems(token, settings.orgs, options), null];
      signal.throwIfAborted();
      const avatar = (await embedAvatar(viewer.avatarUrl, 40)) ?? lastAvatar.current ?? undefined;
      // Onto the items as they are now, so a change made while the refresh ran (e.g. assigning) stays.
      const before = lastFetch.current?.items ?? [];
      const moves = findTransfers(before, fetched);
      let items = (delta ? mergeDelta(before, fetched, coverage.closedDays) : fetched).filter((item) => !moves.has(item.id));
      if (requested) {
        items = withdrawReviews(items, requested);
        const unseen = unseenReviews(items, requested);
        if (unseen.length > 0) {
          items = addRequested(items, await fetchItemsById(token, unseen, { me: viewer.login, boards: want.boards, signal }));
          log.debug("new review requests", { loaded: unseen.length });
        }
      }
      if (delta) logMerge(before, fetched, items);
      if (moves.size > 0) logTransfers(before, fetched, moves);
      if (delta && want.boards && !had.coverage.boards) items = await withBoards(token, items, signal);
      const fetchedAt = new Date();
      const result: CachedFetch = {
        viewer: { ...viewer, avatar },
        items: withPending(items, pending.current, startedAt),
        fetchedAt,
        fullAt: delta ? last.fullAt : fetchedAt,
        scope: encodeScope(key, coverage),
      };
      const showMoved = moves.size > 0 ? await carryOver(moves, items) : null;
      showMoved?.();
      apply(result);
      pending.current = livePending(pending.current, startedAt);
      setCut((was) => (delta && was) || cutSearches.size > 0);
      await store.saveFetch(result);
      noteBudget(lastBudget());
      setUsage({ budget: lastBudget(), lastCost: pointsSpent() - mark });
      log.debug("refresh", { kind: widen ? "widen" : delta ? "delta" : "full", fetched: fetched.length, items: items.length, ms: Date.now() - startedAt, cost: pointsSpent() - mark, remaining: lastBudget()?.remaining, cut: cutSearches.size });
      log.debug("cache saved", { items: items.length });
      return true;
    } catch (e) {
      if (signal.aborted) return false;
      // Stops the searches still running beside the one that failed.
      controller.abort();
      log.debug("refresh failed", { error: String(e), ms: Date.now() - startedAt });
      if (e instanceof RateLimitError) pause(e.until);
      setError(String(e));
      return false;
    } finally {
      if (running.current === controller) {
        running.current = null;
        setLoading(false);
      }
    }
  }, [store, settings.orgs, noteBudget, pause, carryOver, checkScopes]);

  const latestMarks = useRef(unreadMarks);
  useEffect(() => {
    latestMarks.current = unreadMarks;
  }, [unreadMarks]);
  const markSeen = useCallback(
    async (nodeId: string, openedAt?: string) => {
      if (!store) return;
      const marked = latestMarks.current.get(nodeId);
      if (openedAt && marked && marked > openedAt) return;
      const seenAt = await store.markSeen(nodeId);
      setSeen((current) => new Map(current).set(nodeId, seenAt));
      setUnreadMarks((current) => {
        if (!current.has(nodeId)) return current;
        const next = new Map(current);
        next.delete(nodeId);
        return next;
      });
    },
    [store],
  );

  const restoreRead = useCallback(
    async (nodeId: string, previous: { seen?: string; mark?: string }) => {
      if (!store) return;
      await store.restoreRead(nodeId, previous.seen, previous.mark);
      const put = (map: Map<string, string>, value: string | undefined) => {
        const next = new Map(map);
        if (value) next.set(nodeId, value);
        else next.delete(nodeId);
        return next;
      };
      setSeen((current) => put(current, previous.seen));
      setUnreadMarks((current) => put(current, previous.mark));
    },
    [store],
  );

  const markUnread = useCallback(
    async (nodeId: string) => {
      if (!store) return;
      const markedAt = await store.markUnread(nodeId);
      setUnreadMarks((current) => new Map(current).set(nodeId, markedAt));
    },
    [store],
  );

  const saveNote = useCallback(
    async (nodeId: string, note: string) => {
      if (!store) return;
      await store.saveNote(nodeId, note);
      setNotes((current) => {
        const next = new Map(current);
        if (note.trim()) next.set(nodeId, note);
        else next.delete(nodeId);
        return next;
      });
    },
    [store],
  );

  const stopRefresh = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setLoading(false);
  }, []);

  /** See `InboxState.updateItem`. */
  const updateItem = useCallback(
    (id: string, change: (item: Item) => Item, until?: Promise<unknown>) => {
      const last = lastFetch.current;
      if (!store || !last) return;
      if (until) void trackPending(pending, { id, change }, until);
      const update = (item: Item) => (until ? change(item) : withPending([change(item)], pending.current)[0]);
      const next = { ...last, items: last.items.map((item) => (item.id === id ? update(item) : item)) };
      lastFetch.current = next;
      setItems(next.items);
      void store.saveFetch(next);
    },
    [store],
  );

  /**
   * Handles items GitHub no longer resolves and no cached item turned out to be their transferred
   * copy: a refresh first, which finds an issue transferred to a place not cached yet and carries
   * its state over, then what is still cached under these ids goes, and so do their pins and
   * plans (a calendar link follows as an orphan, see `orphanLinks`). Plans stay while the token's
   * scopes are unknown or lacking, since GitHub then answers `NOT_FOUND` for private items too.
   * A refresh that fails or is stopped keeps them, so a later one can still pair them.
   */
  const dropGone = useCallback(
    async (ids: string[]) => {
      log.debug("items gone", { ids: ids.join(",") });
      if (!(await refresh())) return;
      if (lacking.current?.length === 0) await updateSettings((s) => ({ ...s, ...unplan(todayOf(s), ids) }));
      const last = lastFetch.current;
      const gone = new Set(ids);
      if (!store || !last?.items.some((item) => gone.has(item.id))) return;
      const next = { ...last, items: last.items.filter((item) => !gone.has(item.id)) };
      lastFetch.current = next;
      setItems(next.items);
      await store.saveFetch(next);
    },
    [store, refresh, updateSettings],
  );

  /**
   * Puts items loaded by id into the cache, with everything GitHub's answer shows: an item that
   * names `transferredFrom` replaces its cached old copy and takes its state over. For ids GitHub
   * no longer resolves, cached issues that may be their transferred copy are loaded too (see
   * `transferCandidates`); what still has no new place goes through `dropGone`.
   */
  const takeReloaded = useCallback(
    async (token: string, ids: string[], loaded: Item[], startedAt: number) => {
      const last = lastFetch.current;
      if (!store || !last) return;
      let fresh = loaded;
      const missing = ids.filter((id) => !fresh.some((item) => item.id === id));
      const candidates = transferCandidates(last.items, missing).filter((id) => !ids.includes(id));
      if (candidates.length > 0) fresh = [...fresh, ...(await fetchItemsById(token, candidates, { me: last.viewer.login, boards: settings.loadBoards }))];
      const moves = findTransfers(last.items, fresh);
      if (moves.size > 0) logTransfers(last.items, fresh, moves);
      const showMoved = moves.size > 0 ? await carryOver(moves, fresh) : null;
      const current = lastFetch.current ?? last;
      const next = { ...current, items: withPending(mergeReloaded(current.items, fresh, moves), pending.current, startedAt) };
      lastFetch.current = next;
      pending.current = livePending(pending.current, startedAt);
      showMoved?.();
      setItems(next.items);
      await store.saveFetch(next);
      const gone = missing.filter((id) => !moves.has(id));
      if (gone.length > 0) await dropGone(gone);
    },
    [store, settings.loadBoards, carryOver, dropGone],
  );

  const reloadItem = useCallback(
    async (id: string) => {
      const last = lastFetch.current;
      if (!store || !last) return;
      const startedAt = Date.now();
      try {
        const token = await ghToken();
        const fresh = await fetchItem(token, id, { me: last.viewer.login, boards: settings.loadBoards });
        await takeReloaded(token, [id], fresh ? [fresh] : [], startedAt);
      } catch (e) {
        if (e instanceof RateLimitError) pause(e.until);
        setError(String(e));
      }
    },
    [store, settings.loadBoards, pause, takeReloaded],
  );

  const reloadItems = useCallback(
    async (ids: string[]) => {
      const last = lastFetch.current;
      if (!store || !last || ids.length === 0) return 0;
      const startedAt = Date.now();
      try {
        const token = await ghToken();
        const fresh = await fetchItemsById(token, ids, { me: last.viewer.login, boards: settings.loadBoards });
        await takeReloaded(token, ids, fresh, startedAt);
        return fresh.length;
      } catch (e) {
        if (e instanceof RateLimitError) pause(e.until);
        setError(String(e));
        return 0;
      }
    },
    [store, settings.loadBoards, pause, takeReloaded],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetching on mount and on org changes is the point; the loading flag must flip at once
    void refresh();
  }, [refresh]);

  // Widening a setting past what the cache covers fetches; narrowing it only filters (`shown`).
  useEffect(() => {
    const had = decodeScope(lastFetch.current?.scope);
    const want = { closedDays: settings.closedDays, boards: settings.loadBoards, maxItems: SEARCH_STOP };
    if (!had || (covers(had.coverage, want) && (!want.boards || had.coverage.boards))) return;
     
    void refresh();
  }, [settings.closedDays, settings.loadBoards, refresh]);

  useEffect(() => {
    if (settings.refreshMinutes <= 0) return;
    const tick = () => {
      const until = pausedRef.current;
      if (!until || until.getTime() <= Date.now()) void refresh();
    };
    const timer = window.setInterval(tick, settings.refreshMinutes * 60_000);
    return () => window.clearInterval(timer);
  }, [refresh, settings.refreshMinutes]);

  // Snooze dates pass without any fetch; a minute's tick lets them bring items back on time.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const classified = useMemo(() => {
    if (!me) return [];
    const switches = ruleSwitches();
    const untracked = new Set(settings.untracked.map((u) => u.id));
    const dated = new Set([...settings.focus, ...settings.planned.map((p) => p.id)]);
    // The cache may hold more than the settings ask for (see `Coverage`); show only that.
    return withinClosedWindow(items, settings.closedDays)
      .filter((item) => repoVisible(item.repo, settings.repoFilters) && !untracked.has(item.id))
      .map((item) => directOnly(item, me, settings.directOnly))
      .map((item) => (settings.loadBoards ? item : { ...item, boards: [] }))
      .map((item) => classify(item, me, statuses.get(item.id), switches, settings.reopenOn, now, settings.reviewOnCommits, handledUntil.get(item.id), ASK_RULES_DEFAULT, dated.has(item.id)));
  }, [items, me, statuses, settings.reopenOn, settings.reviewOnCommits, handledUntil, settings.repoFilters, settings.directOnly, settings.untracked, settings.closedDays, settings.loadBoards, settings.focus, settings.planned, now]);

  const writeStatus = useCallback(
    async (nodeId: string, status: Status, automatic: boolean, extra: StatusExtra = {}, source = manualSource(), logAs: LogAs | null = null) => {
      if (!store) return;
      const { stored, change } = await store.setStatus(nodeId, status, automatic, undefined, extra, source, logAs);
      logChange(nodeId, stored, source);
      setStatuses((current) => new Map(current).set(nodeId, stored));
      setStatusLog((current) => new Map(current).set(nodeId, [...(current.get(nodeId) ?? []), change]));
    },
    [store, logChange],
  );
  const setStatus = useCallback((nodeId: string, status: Status, extra: StatusExtra = {}, logAs?: LogAs) => writeStatus(nodeId, status, false, extra, manualSource(), logAs), [writeStatus]);

  const logEvent = useCallback(
    async (nodeId: string, event: LogEvent, undo = false) => {
      if (!store) return;
      await (undo ? store.removeLogEvent(nodeId, event) : store.addLogEvent(nodeId, event));
      const without = (list: LogEvent[]) => list.filter((e) => e.kind !== event.kind || e.at !== event.at);
      setItemLog((current) => new Map(current).set(nodeId, undo ? without(current.get(nodeId) ?? []) : [...(current.get(nodeId) ?? []), event]));
    },
    [store],
  );

  /** Records a failed write to GitHub, which then shows in the item's timeline. */
  const logWriteFailure = useCallback(
    async (nodeId: string, kind: WriteFailure["kind"], error: string) => {
      if (!store) return;
      const failure = await store.addWriteFailure(nodeId, kind, error);
      setWriteFailures((current) => new Map(current).set(nodeId, [...(current.get(nodeId) ?? []), failure]));
    },
    [store],
  );

  /** Drops the stored status at the viewer's request, as if never set (see `Store.clearStatus`). */
  const clearStatus = useCallback(
    async (nodeId: string, auto?: string, logAs?: LogAs) => {
      if (!store) return;
      const source = auto ?? manualSource();
      const change = await store.clearStatus(nodeId, undefined, source, logAs);
      logChange(nodeId, undefined, `clearStatus:${source}`);
      setStatuses((current) => {
        const next = new Map(current);
        next.delete(nodeId);
        return next;
      });
      setStatusLog((current) => new Map(current).set(nodeId, [...(current.get(nodeId) ?? []), change]));
    },
    [store, logChange],
  );

  /** Drops all stored statuses at the viewer's request (see `Store.resetStatuses`). */
  const resetStatuses = useCallback(async () => {
    if (!store) return 0;
    const cleared = await store.resetStatuses(undefined, "settings:reset");
    log.debug("statuses reset", { count: cleared.size, source: "settings:reset" });
    setStatuses(new Map());
    setHandledUntilMap(new Map());
    setStatusLog((current) => {
      const next = new Map(current);
      for (const [id, change] of cleared) next.set(id, [...(next.get(id) ?? []), change]);
      return next;
    });
    return cleared.size;
  }, [store]);

  const setHandledUntil = useCallback(
    async (nodeId: string, at: string | null) => {
      if (!store) return;
      await store.setHandledUntil(nodeId, at);
      setHandledUntilMap((current) => {
        const next = new Map(current);
        if (at === null) next.delete(nodeId);
        else next.set(nodeId, at);
        return next;
      });
    },
    [store],
  );

  /** Takes the follow-up off an item at the viewer's request; a finished part stays done (see `Store.endFollowUp`). */
  const endFollowUp = useCallback(
    async (nodeId: string, logAs?: LogAs) => {
      if (!store) return;
      const source = manualSource();
      const { stored, change } = await store.endFollowUp(nodeId, undefined, source, logAs);
      logChange(nodeId, stored, `endFollowUp:${source}`);
      setStatuses((current) => {
        const next = new Map(current);
        if (stored) next.set(nodeId, stored);
        else next.delete(nodeId);
        return next;
      });
      setStatusLog((current) => new Map(current).set(nodeId, [...(current.get(nodeId) ?? []), change]));
    },
    [store, logChange],
  );

  /** Swaps the hand-off snapshot of a stored "my part done", keeping its time (see `Store.setHandoff`). */
  const setHandoff = useCallback(
    async (nodeId: string, handoff: Handoff) => {
      if (!store) return;
      await store.setHandoff(nodeId, handoff);
      setStatuses((current) => {
        const stored = current.get(nodeId);
        return stored ? new Map(current).set(nodeId, { ...stored, handoff }) : current;
      });
    },
    [store],
  );

  /** Takes back the last status change exactly, extras and time included (see `Store.restoreStatus`). */
  const restoreStatus = useCallback(
    async (nodeId: string, previous: StoredStatus | undefined) => {
      if (!store) return;
      await store.restoreStatus(nodeId, previous);
      logChange(nodeId, previous, `restore:${manualSource()}`);
      setStatuses((current) => {
        const next = new Map(current);
        if (previous) next.set(nodeId, previous);
        else next.delete(nodeId);
        return next;
      });
      setStatusLog((current) => new Map(current).set(nodeId, (current.get(nodeId) ?? []).slice(0, -1)));
    },
    [store, logChange],
  );

  const converting = useRef(new Set<string>());

  useEffect(() => {
    for (const c of classified) {
      if (me && lockedDone(c, statuses.get(c.item.id), me) && !converting.current.has(c.item.id)) {
        converting.current.add(c.item.id);
        void clearStatus(c.item.id, "auto:locked");
      } else if (me && legacyDone(c, me) && !converting.current.has(c.item.id)) {
        // A "done" on an assignment from before "my part done" becomes one, from now on.
        converting.current.add(c.item.id);
        void writeStatus(c.item.id, "done", true, { handoff: snapshotOf(c.item) }, "auto:legacy-done");
      }
    }
  }, [classified, writeStatus, clearStatus, me, statuses]);

  // Each return to the inbox keeps one line in the log: the first since the item was last handled.
  const returns = useRef(new Set<string>());
  useEffect(() => {
    if (!store) return;
    for (const c of classified) {
      if (!c.back) continue;
      const since = handledUntil.get(c.item.id) ?? "";
      const key = `${c.item.id}@${since}`;
      if (returns.current.has(key) || (itemLog.get(c.item.id) ?? []).some((e) => e.kind === "back" && e.at > since)) continue;
      returns.current.add(key);
      void logEvent(c.item.id, { kind: "back", at: c.back.at, value: c.back.ask });
    }
  }, [store, classified, handledUntil, itemLog, logEvent]);

  const latestClassified = useRef(classified);
  useEffect(() => {
    latestClassified.current = classified;
  });
  const classifiedNow = useCallback(() => latestClassified.current, []);

  const logged = useRef(new Map<string, string>());
  useEffect(() => {
    for (const c of classified) {
      const why = `${c.bucket} asks=${c.asks.join("+") || "none"} status=${c.status} answered=${c.answered ?? "no"}`;
      if (logged.current.get(c.item.id) === why) continue;
      logged.current.set(c.item.id, why);
      log.verbose("classify", { item: ref(c.item), why, reasons: c.item.reasons.join("+"), title: c.item.title });
    }
  }, [classified]);

  return {
    ready: store !== null,
    loading,
    error,
    me,
    myName,
    myAvatar,
    missingScopes: missing,
    checkToken,
    ghState: gh,
    pausedUntil: paused,
    usage,
    memberOrgs,
    fetchedAt,
    fullAt,
    cut,
    settings,
    classified,
    refresh,
    stopRefresh,
    reloadItem,
    reloadItems,
    updateItem,
    statusLog,
    itemLog,
    logEvent,
    seen,
    markSeen,
    unreadMarks,
    markUnread,
    restoreRead,
    classifiedNow,
    notes,
    saveNote,
    setStatus,
    clearStatus,
    resetStatuses,
    handledUntil,
    now,
    setHandledUntil,
    restoreStatus,
    endFollowUp,
    setHandoff,
    statuses,
    writeFailures,
    logWriteFailure,
    saveSettings,
    updateSettings,
  };
}
