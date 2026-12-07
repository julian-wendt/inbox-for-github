import type { Activity, Comment, Item, Org, PullState, Reaction, ReactionContent, Reason, ReviewRequest, ReviewState, ReviewThread } from "../model";
import { fetchBoards } from "./boards";
import { graphql, RateLimitError, TimeoutError } from "./client";
import { log } from "../log";
import { mentionedTeams, mentionsOf, sameLogin } from "../timeline";

const PAGE_SIZE = 50;

/** Where GitHub's search stops: it returns no hits past the first 1000. */
export const SEARCH_STOP = 1000;

/**
 * One search per qualifier. `involves:@me` already covers assignments, mentions, authorship and
 * comments, so those reasons are read from the item itself (see `reasonsOf`); only review
 * requests need their own search, since a requested reviewer is not "involved".
 */
const QUALIFIERS: Partial<Record<Reason, string>> = {
  involved: "involves:@me",
  review: "is:pr review-requested:@me",
};

/** GitHub's eight reactions, in the order it lists them in `reactionGroups`. */
export const REACTION_ORDER: ReactionContent[] = ["THUMBS_UP", "THUMBS_DOWN", "LAUGH", "HOORAY", "CONFUSED", "HEART", "ROCKET", "EYES"];

/** Counts only: `reactors(first: n)` for names would triple a search page (see `docs/reference/github-api.md`). */
const REACTIONS = "reactionGroups { content viewerHasReacted reactors { totalCount } }";

// GraphQL fragments cannot span Issue and PullRequest, so the shared selection is inlined twice.
const ITEM_FIELDS = `
  id number title url createdAt updatedAt body closed closedAt ${REACTIONS}
  author { login __typename avatarUrl }
  repository { nameWithOwner }
  labels(first: 20) { nodes { name color } }
  assignees(first: 10) { nodes { login } }
  comments(last: 100) { nodes { id author { login __typename avatarUrl } body createdAt ${REACTIONS} } }
`;

const ASSIGNED =
  "... on AssignedEvent { createdAt actor { login __typename avatarUrl } assignee { ... on User { login } } } " +
  "... on UnassignedEvent { createdAt actor { login __typename avatarUrl } assignee { ... on User { login } } }";

const ACTOR = "createdAt actor { login __typename avatarUrl }";

/** State changes shared by issues and pull requests; `ClosedEvent.url` and `stateReason` exist, `ReopenedEvent` has neither. */
const STATE_EVENTS = `... on ClosedEvent { ${ACTOR} url stateReason } ... on ReopenedEvent { ${ACTOR} }`;

// Reviews, inline threads and review requests exist only on pull requests.
const PR_FIELDS = `
  isDraft merged baseRefName headRefName mergeable additions deletions
  timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, HEAD_REF_FORCE_PUSHED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT, REVIEW_DISMISSED_EVENT, AUTO_MERGE_ENABLED_EVENT], last: 50) {
    nodes {
      __typename
      ... on ReviewRequestedEvent { ${ACTOR} requestedReviewer { ... on User { login } ... on Team { slug } } }
      ... on ReviewRequestRemovedEvent { ${ACTOR} requestedReviewer { ... on User { login } ... on Team { slug } } }
      ${ASSIGNED}
      ... on HeadRefForcePushedEvent { ${ACTOR} }
      ... on ReadyForReviewEvent { ${ACTOR} url }
      ... on ConvertToDraftEvent { ${ACTOR} url }
      ... on MergedEvent { ${ACTOR} url }
      ${STATE_EVENTS}
      ... on ReviewDismissedEvent { ${ACTOR} url review { author { login } } }
      ... on AutoMergeEnabledEvent { ${ACTOR} }
    }
  }
  # Own window, so a long run of commits cannot push review requests and other events out.
  commitItems: timelineItems(itemTypes: [PULL_REQUEST_COMMIT], last: 20) { nodes { ... on PullRequestCommit { commit { committedDate author { user { login } } } } } }
  reviews(last: 30) { nodes { id url author { login __typename avatarUrl } body state submittedAt ${REACTIONS} } }
  reviewThreads(last: 30) {
    nodes {
      path line originalLine isResolved isOutdated resolvedBy { login }
      comments(last: 20) { nodes { id author { login __typename avatarUrl } body createdAt ${REACTIONS} url replyTo { id } pullRequestReview { id } } }
    }
  }
`;

const ISSUE_FIELDS = `
  assignments: timelineItems(itemTypes: [ASSIGNED_EVENT, UNASSIGNED_EVENT, CLOSED_EVENT, REOPENED_EVENT, CONNECTED_EVENT, MARKED_AS_DUPLICATE_EVENT, TRANSFERRED_EVENT], last: 20) {
    nodes {
      __typename ${ASSIGNED} ${STATE_EVENTS}
      ... on TransferredEvent { ${ACTOR} fromRepository { nameWithOwner } }
      ... on ConnectedEvent { ${ACTOR} subject { ... on PullRequest { number url } } source { ... on PullRequest { number url } } }
      ... on MarkedAsDuplicateEvent { ${ACTOR} canonical { ... on Issue { number url } ... on PullRequest { number url } } duplicate { ... on Issue { number url } ... on PullRequest { number url } } }
    }
  }
  closedByPullRequestsReferences(first: 5, includeClosedPrs: false) { nodes { number url isDraft author { login } } }
  issueType { name color }
`;

const QUERY = `
query ($q: String!, $first: Int!, $after: String) {
  search(type: ISSUE, query: $q, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      __typename
      ... on Issue { ${ITEM_FIELDS} ${ISSUE_FIELDS} }
      ... on PullRequest { ${ITEM_FIELDS} ${PR_FIELDS} }
    }
  }
}`;

/** Only the advanced search joins `team:` qualifiers with OR; there, space-joined `org:` would mean AND (see `docs/reference/github-api.md`). */
const TEAM_QUERY = QUERY.replace("type: ISSUE,", "type: ISSUE_ADVANCED,");

/** Team mentions are rare, so their search reads small pages. */
const TEAM_PAGE_SIZE = 20;

interface RawAuthor {
  login: string;
  __typename?: string;
  avatarUrl?: string;
}

interface RawReviewer {
  login?: string;
  slug?: string;
}

/** GitHub lists all eight emoji, also those nobody used. */
export interface RawReactionGroup {
  content: ReactionContent;
  viewerHasReacted: boolean;
  reactors: { totalCount: number };
}

interface RawComment {
  id?: string;
  author: RawAuthor | null;
  body: string;
  createdAt: string;
  reactionGroups?: RawReactionGroup[] | null;
}

interface RawThreadComment extends RawComment {
  url?: string;
  replyTo?: { id: string } | null;
  pullRequestReview?: { id: string } | null;
}

export interface RawItem {
  __typename: "Issue" | "PullRequest";
  id: string;
  number: number;
  title: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  body: string;
  reactionGroups?: RawReactionGroup[] | null;
  closed?: boolean;
  closedAt?: string | null;
  merged?: boolean;
  author: RawAuthor | null;
  repository: { nameWithOwner: string };
  labels: { nodes: { name: string; color: string }[] };
  assignees: { nodes: { login: string }[] };
  comments: { nodes: RawComment[] };
  reviews?: { nodes: { id?: string; url?: string; author: RawAuthor | null; body: string; state: ReviewState; submittedAt: string | null; reactionGroups?: RawReactionGroup[] | null }[] };
  reviewThreads?: {
    nodes: {
      path: string;
      line: number | null;
      originalLine: number | null;
      isResolved?: boolean;
      isOutdated?: boolean;
      resolvedBy?: { login: string } | null;
      comments: { nodes: RawThreadComment[] };
    }[];
  };
  isDraft?: boolean;
  baseRefName?: string;
  headRefName?: string;
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  additions?: number;
  deletions?: number;
  timelineItems?: { nodes: RawEvent[] };
  commitItems?: { nodes: RawEvent[] };
  assignments?: { nodes: RawEvent[] };
  closedByPullRequestsReferences?: { nodes: { number: number; url: string; isDraft: boolean; author: { login: string } | null }[] };
  issueType?: { name: string; color: string } | null;
}

export interface RawEvent {
  __typename?: string;
  createdAt?: string;
  actor?: RawAuthor | null;
  requestedReviewer?: RawReviewer | null;
  assignee?: { login?: string } | null;
  commit?: { committedDate: string; author?: { user: { login: string } | null } | null };
  url?: string;
  stateReason?: string | null;
  review?: { author: { login: string } | null } | null;
  subject?: { number?: number; url?: string } | null;
  source?: { number?: number; url?: string } | null;
  canonical?: { number?: number; url?: string } | null;
  duplicate?: { number?: number; url?: string } | null;
  fromRepository?: { nameWithOwner: string } | null;
}

interface SearchResult {
  search: { issueCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawItem[] };
}

export interface Viewer {
  login: string;
  name: string | null;
  avatarUrl: string;
  /** The avatar as a data URL, embedded so it shows without a connection; see `embedAvatar`. */
  avatar?: string;
  orgs: Org[];
}

/**
 * Returns the token owner's login, profile display name (null when the profile has none) and the
 * organizations they belong to, for picking which ones to watch.
 *
 * Organizations that restrict third-party access, or need an SSO session the token lacks, may be
 * missing from the list.
 *
 * @example
 *   const viewer = await fetchViewer(token);
 *   // { login: "octocat", name: "The Octocat", avatarUrl: "…", orgs: [{ login: "github", name: "GitHub", avatarUrl: "…" }] }
 */
export async function fetchViewer(token: string, signal?: AbortSignal): Promise<Viewer> {
  const data = await graphql<{ viewer: { login: string; name: string | null; avatarUrl: string; organizations: { nodes: Org[] } } }>(
    token,
    "{ viewer { login name avatarUrl organizations(first: 100) { nodes { login name avatarUrl } } } }",
    {},
    signal,
  );
  const { login, name, avatarUrl, organizations } = data.viewer;
  return { login, name: name || null, avatarUrl, orgs: organizations.nodes.filter(Boolean) };
}

/**
 * Downloads an avatar at `size` pixels and returns it as a data URL, so it can be cached with
 * the rest of the fetch. Returns null when the download fails.
 *
 * @example
 *   await embedAvatar("https://avatars.githubusercontent.com/u/583231?v=4", 40); // "data:image/png;base64,…"
 */
export async function embedAvatar(avatarUrl: string, size: number): Promise<string | null> {
  if (avatarUrl.startsWith("data:")) return avatarUrl;
  try {
    const response = await fetch(`${avatarUrl}${avatarUrl.includes("?") ? "&" : "?"}s=${size}`);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

const REPOS_QUERY = `
query ($org: String!, $after: String) {
  repositoryOwner(login: $org) {
    repositories(first: 100, after: $after, isArchived: false, ownerAffiliations: [OWNER], orderBy: { field: PUSHED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { name }
    }
  }
}`;

interface ReposResult {
  repositoryOwner: { repositories: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { name: string }[] } } | null;
}

/**
 * Lists the repositories an organization or user owns that are not archived, most recently
 * pushed first, for the repo filter in the settings. Reads at most 500.
 *
 * @param token  GitHub token with `repo` and `read:org` scope.
 * @param org    The organization or user login, e.g. "octo-org".
 * @returns Repo names without the owner; empty for an unknown login.
 *
 * @example
 *   await fetchOrgRepos(token, "octo-org"); // ["app", "docs", …]
 */
export async function fetchOrgRepos(token: string, org: string): Promise<string[]> {
  const names: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const data: ReposResult = await graphql<ReposResult>(token, REPOS_QUERY, { org, after });
    const repos = data.repositoryOwner?.repositories;
    if (!repos) break;
    names.push(...repos.nodes.map((r) => r.name));
    if (!repos.pageInfo.hasNextPage) break;
    after = repos.pageInfo.endCursor;
  }
  return names;
}

export interface FetchOptions {
  limit?: number;
  closedDays?: number;
  me?: string;
  boards?: boolean;
  now?: Date;
  /** Aborts the remaining requests. */
  signal?: AbortSignal;
  /** Only items updated since then, for a delta refresh (see `mergeDelta`). */
  since?: Date;
  /** Hits per page; GitHub prices a page by its size, so deltas ask for small pages. */
  pageSize?: number;
  /** Only items closed before then, and no open ones: widening the closed window loads just the days missing. */
  closedBefore?: Date;
  /** Called with each search string that found more hits than were read, e.g. past `SEARCH_STOP`. */
  onCut?: (query: string) => void;
}

/**
 * The state part of each search: open items, and closed ones within `closedDays`. With
 * `closedBefore`, only closed items from the window's start up to that day (both days included;
 * the overlap with the cached days is merged by node id).
 *
 * @example
 *   searchStates(new Date("2026-10-29"), 30, new Date("2026-10-22")); // ["is:closed closed:2026-09-29..2026-10-22"]
 */
export function searchStates(now: Date, closedDays: number, closedBefore?: Date): string[] {
  const day = (at: Date) => at.toISOString().slice(0, 10);
  const from = day(new Date(now.getTime() - closedDays * 86_400_000));
  if (closedBefore) return closedDays > 0 ? [`is:closed closed:${from}..${day(closedBefore)}`] : [];
  return closedDays > 0 ? ["is:open", `is:closed closed:>=${from}`] : ["is:open"];
}

/**
 * Collects every open issue and pull request in the given organizations, and in the viewer's own
 * repositories when their login is among them, that is assigned to the
 * viewer, mentions them, requests their review or otherwise involves them, plus those closed or
 * merged within the last `closedDays` days.
 *
 * Runs one search per qualifier in `QUALIFIERS` over all owners (GitHub ORs repeated `org:` and
 * `user:` qualifiers) and merges the hits by node id; "assigned" and "mentioned" come from the
 * item's assignees and posts, so an item carries all its reasons.
 * Each search reads up to `limit` hits, by default all GitHub returns, in pages of 50 (smaller
 * after GitHub timed one out, see `search`; a full fetch tries 50 again), the most
 * recently updated first, so a search cut at `SEARCH_STOP` misses only the oldest and the same
 * ones each time; `onCut` hears of every cut search. Only the last 100 comments per item are loaded. Boards come from a second, failure-tolerant query (see
 * `fetchBoards`), skipped when `boards` is false.
 *
 * @param token  GitHub token with `repo` and `read:org` scope.
 * @param orgs   Owner logins, e.g. `["octo-org"]`. An empty list returns no items.
 * @param options.limit       Hits per search (two per state); GitHub's search stops at `SEARCH_STOP`.
 * @param options.closedDays  How far back closed and merged items are loaded; 0 loads none.
 * @param options.closedBefore  Loads only the closed items from `closedDays` back up to that day
 *                            (see `searchStates`), e.g. the days a wider window adds.
 * @param options.me          The viewer's login; in `orgs` it stands for their personal
 *                            repositories, and it decides the "assigned" and "mentioned" reasons.
 * @param options.boards      Load board status and sprint; off saves a query per refresh.
 * @returns Items in no particular order.
 *
 * @example
 *   const items = await fetchItems(token, ["octo-org", "octo-labs"], { me: "octocat", closedDays: 7 });
 */
export async function fetchItems(token: string, orgs: string[], { limit = SEARCH_STOP, closedDays = 0, me = "", boards = true, now = new Date(), signal, since, pageSize = PAGE_SIZE, closedBefore, onCut }: FetchOptions = {}): Promise<Item[]> {
  if (orgs.length === 0) return [];
  const scope = scopeOf(orgs, me);
  const byId = new Map<string, Item>();
  const updated = since ? ` updated:>=${since.toISOString().slice(0, 19)}Z` : "";
  if (!since && !closedBefore) pageCap = Number.POSITIVE_INFINITY;
  const teams = since || !me ? [] : await fetchTeams(token, orgs, me, signal).catch((e: unknown) => withoutTeams(e, signal));
  const qualifiers = (Object.keys(QUALIFIERS) as Reason[]).map((reason) => ({ reason, qualifier: `${QUALIFIERS[reason]} ${scope}`, team: false }));
  if (teams.length > 0) qualifiers.push({ reason: "mentioned", qualifier: `(${teams.map((t) => `team:${t}`).join(" OR ")})`, team: true });
  const searches = searchStates(now, closedDays, closedBefore).flatMap((state) => qualifiers.map((qualifier) => ({ state, ...qualifier })));

  await Promise.all(
    searches.map(async ({ state, reason, qualifier, team }) => {
      const q = `${state} ${qualifier}${updated} sort:updated-desc`;
      const found = search(token, q, limit, team ? Math.min(pageSize, TEAM_PAGE_SIZE) : pageSize, signal, team ? TEAM_QUERY : QUERY);
      const { hits, cut } = await (team ? found.catch((e: unknown) => ({ hits: withoutTeams(e, signal), cut: false })) : found);
      if (cut) onCut?.(q);
      for (const raw of hits) {
        const item = byId.get(raw.id) ?? toItem(raw);
        if (teams.length > 0) item.teams = mentionedTeams(item, teams);
        // A team found only in code or a quote, or in a post past the loaded ones, asks nothing.
        if (team && !item.teams?.length) continue;
        for (const r of [reason, ...reasonsOf(item, me)]) if (!item.reasons.includes(r)) item.reasons.push(r);
        byId.set(raw.id, item);
      }
    }),
  );
  if (boards) {
    const found = await fetchBoards(token, [...byId.keys()], signal);
    for (const item of byId.values()) item.boards = found.get(item.id) ?? [];
  }
  return [...byId.values()];
}

const TEAM_FIELDS = "combinedSlug parentTeam { combinedSlug parentTeam { combinedSlug } }";

interface RawTeam {
  combinedSlug: string;
  parentTeam?: RawTeam | null;
}

/**
 * The teams of the viewer in the watched organizations, for the team mention search, in one
 * request with an alias per organization. GitHub lists only the teams the viewer is a member of;
 * a mention of a parent team notifies them as well, so parents count up to two levels
 * (`ancestors` would cost 100 points, measured 2026-11-24).
 *
 * @param token   GitHub token with `read:org` scope.
 * @param orgs    The watched owners; the viewer's own login has no teams.
 * @param me      The viewer's login.
 * @param signal  Stops the request.
 * @returns Team handles, `org/slug`, each once; empty when the viewer is on no team there.
 * @throws Error with GitHub's messages, e.g. for an organization whose SSO the token lacks.
 *
 * @example
 *   await fetchTeams(token, ["octo-org"], "octocat"); // ["octo-org/platform", "octo-org/engineering"]
 */
export async function fetchTeams(token: string, orgs: string[], me: string, signal?: AbortSignal): Promise<string[]> {
  const owners = orgs.filter((org) => !sameLogin(org, me));
  if (owners.length === 0) return [];
  const query = `query ($me: String!, ${owners.map((_, i) => `$o${i}: String!`).join(", ")}) { ${owners.map((_, i) => `o${i}: organization(login: $o${i}) { teams(first: 100, userLogins: [$me]) { nodes { ${TEAM_FIELDS} } } }`).join(" ")} }`;
  const data = await graphql<Record<string, { teams: { nodes: RawTeam[] } } | null>>(token, query, { me, ...Object.fromEntries(owners.map((org, i) => [`o${i}`, org])) }, signal, { allowNotFound: true });
  const handles = new Set<string>();
  for (const org of Object.values(data)) {
    for (const direct of org?.teams.nodes ?? []) for (let team: RawTeam | null | undefined = direct; team; team = team.parentTeam) handles.add(team.combinedSlug);
  }
  return [...handles];
}

/** Lets a refresh go on without team mentions when reading them failed; a stop or rate limit still ends it. */
function withoutTeams(e: unknown, signal?: AbortSignal): never[] {
  if (signal?.aborted || e instanceof RateLimitError) throw e;
  log.debug("team mentions skipped", { error: String(e) });
  return [];
}

/** The search qualifiers for the watched owners: `user:` for the viewer's own login, else `org:`. */
function scopeOf(orgs: string[], me: string): string {
  return orgs.map((login) => (sameLogin(login, me) ? `user:${login}` : `org:${login}`)).join(" ");
}

const REVIEW_IDS_QUERY = `
query ($q: String!, $after: String) {
  search(type: ISSUE, query: $q, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { id } }
  }
}`;

interface IdsResult {
  search: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ({ id?: string } | null)[] };
}

/**
 * The node ids of every open pull request that requests the viewer's review now, whether it
 * changed or not: a delta diffs them against the cache, since a withdrawn request drops an item
 * out of the review search without the delta seeing it (see `withdrawReviews`). Only ids, so a
 * page of 100 costs one point.
 *
 * @param token  GitHub token with `repo` and `read:org` scope.
 * @param orgs   Owner logins, as for `fetchItems`; an empty list returns an empty set.
 * @param me     The viewer's login, which stands for their personal repositories in `orgs`.
 * @param signal Stops between and during the requests.
 * @returns The ids, at most 1000 (where GitHub's search stops).
 *
 * @example
 *   await fetchReviewIds(token, ["octo-org"], "octocat"); // Set { "PR_kwDO…" }
 */
export async function fetchReviewIds(token: string, orgs: string[], me: string, signal?: AbortSignal): Promise<Set<string>> {
  const ids = new Set<string>();
  if (orgs.length === 0) return ids;
  let after: string | null = null;
  for (let page = 0; page < 10; page++) {
    const data: IdsResult = await graphql<IdsResult>(token, REVIEW_IDS_QUERY, { q: `is:open ${QUALIFIERS.review} ${scopeOf(orgs, me)}`, after }, signal);
    for (const node of data.search.nodes) if (node?.id) ids.add(node.id);
    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
  }
  return ids;
}

const NODE_QUERY = `
query ($id: ID!) {
  node(id: $id) {
    __typename
    ... on Issue { ${ITEM_FIELDS} ${ISSUE_FIELDS} }
    ... on PullRequest { ${ITEM_FIELDS} ${PR_FIELDS} }
  }
}`;

/**
 * Loads one issue or pull request by node id, e.g. right after commenting on it, instead of
 * running every search again; costs one or two points. `reasons` holds only what the item's
 * data shows (see `reasonsOf`); search-only reasons such as a review request are the caller's
 * to keep.
 *
 * @param token  GitHub token with the `REQUIRED_SCOPES`.
 * @param id     The item's node id.
 * @param options.me      The viewer's login, for the reasons.
 * @param options.boards  Load board status and sprint as well.
 * @returns The item, or null when it no longer exists or is out of reach, e.g. transferred to
 *          another repository under a new id.
 *
 * @example
 *   const fresh = await fetchItem(token, item.id, { me: "octocat", boards: true });
 */
export async function fetchItem(token: string, id: string, { me = "", boards = true }: Pick<FetchOptions, "me" | "boards"> = {}): Promise<Item | null> {
  const data = await graphql<{ node: RawItem | null }>(token, NODE_QUERY, { id }, undefined, { allowNotFound: true });
  if (!data.node?.id) return null;
  const item = toItem(data.node);
  item.reasons = reasonsOf(item, me);
  if (boards) item.boards = (await fetchBoards(token, [id])).get(id) ?? [];
  return item;
}

const NODES_QUERY = `
query ($ids: [ID!]!) {
  nodes(ids: $ids) {
    __typename
    ... on Issue { ${ITEM_FIELDS} ${ISSUE_FIELDS} }
    ... on PullRequest { ${ITEM_FIELDS} ${PR_FIELDS} }
  }
}`;

/** Ids per request; the cost grows with the items, 19 points for 50 (measured 2026-10-26), against one point each through `fetchItem`. */
export const REFRESH_CHUNK = 50;

/**
 * Loads many issues and pull requests by node id in few requests, e.g. to refresh everything a
 * view holds. Like `fetchItem`, `reasons` holds only what the item's data shows; the caller
 * keeps what only a search knows.
 *
 * @param token  GitHub token with the `REQUIRED_SCOPES`.
 * @param ids    The items' node ids; sent in chunks of `REFRESH_CHUNK`.
 * @param options.me      The viewer's login, for the reasons.
 * @param options.boards  Load board status and sprint as well.
 * @param options.signal  Stops between and during the requests.
 * @returns The items found; those that no longer exist or are out of reach are missing.
 *
 * @example
 *   const fresh = await fetchItemsById(token, view.map((c) => c.item.id), { me: "octocat", boards: true });
 */
export async function fetchItemsById(token: string, ids: string[], { me = "", boards = true, signal }: Pick<FetchOptions, "me" | "boards" | "signal"> = {}): Promise<Item[]> {
  const items: Item[] = [];
  for (let from = 0; from < ids.length; from += REFRESH_CHUNK) {
    const data = await graphql<{ nodes: (RawItem | null)[] }>(token, NODES_QUERY, { ids: ids.slice(from, from + REFRESH_CHUNK) }, signal, { allowNotFound: true });
    for (const node of data.nodes) {
      if (!node?.id) continue;
      const item = toItem(node);
      item.reasons = reasonsOf(item, me);
      items.push(item);
    }
  }
  if (boards && items.length > 0) {
    const found = await fetchBoards(token, items.map((i) => i.id), signal);
    for (const item of items) item.boards = found.get(item.id) ?? [];
  }
  return items;
}

/** The reasons an item's own data shows: assigned to the viewer, or mentioning them in a post. */
export function reasonsOf(item: Item, me: string): Reason[] {
  if (!me) return [];
  const reasons: Reason[] = [];
  if (item.assignees.some((a) => sameLogin(a, me))) reasons.push("assigned");
  if (mentionsOf(item, me).length > 0) reasons.push("mentioned");
  return reasons;
}

/** The smallest search page; below it a timeout is the search's failure. */
const MIN_PAGE_SIZE = 5;

/** What search pages are held to once GitHub timed one out: half the size that failed, until the next full fetch. */
let pageCap = Number.POSITIVE_INFINITY;

/**
 * Reads up to `limit` hits of one search, in pages of `pageSize`. A page GitHub drops after its
 * ten seconds (`TimeoutError`) is asked again at half the size, down to `MIN_PAGE_SIZE`; the
 * size that worked holds for every later page and search (`pageCap`) until the next full fetch,
 * so a slow organization costs the wait once per full fetch and not on every delta.
 */
async function search(token: string, q: string, limit: number, pageSize: number, signal?: AbortSignal, query = QUERY): Promise<{ hits: RawItem[]; cut: boolean }> {
  const hits: RawItem[] = [];
  let read = 0;
  let found = 0;
  let after: string | null = null;
  let size = pageSize;
  for (let asked = 0; asked < limit; asked += size) {
    let data: SearchResult | undefined;
    while (!data) {
      size = Math.min(size, pageCap);
      try {
        data = await graphql<SearchResult>(token, query, { q, first: size, after }, signal);
      } catch (e) {
        if (!(e instanceof TimeoutError) || size <= MIN_PAGE_SIZE) throw e;
        pageCap = Math.min(pageCap, Math.max(MIN_PAGE_SIZE, Math.ceil(size / 2)));
        log.debug("search page timed out", { first: size, next: pageCap });
      }
    }
    read += data.search.nodes.length;
    found = data.search.issueCount;
    hits.push(...data.search.nodes.filter((node) => node?.id));
    if (!data.search.pageInfo.hasNextPage) break;
    after = data.search.pageInfo.endCursor;
  }
  return { hits, cut: found > read };
}

/**
 * Maps one search hit to an `Item`.
 *
 * For pull requests, review summaries with text and inline review comments join the conversation
 * comments, tagged with `where` and sorted by time, so mentions in a review count like any other.
 * Pending reviews (no `submittedAt`) and empty review summaries are left out of the comments;
 * `reviews` keeps every submitted review, and `reviewRequests` every request event. Bot authors
 * carry a "[bot]" suffix; `avatars` maps every author login to its avatar URL.
 *
 * @example
 *   toItem(raw).comments.at(-1); // { author: "bob", body: "@me nit", createdAt: "…", where: "src/app.ts:42" }
 */
export function toItem(raw: RawItem): Item {
  return {
    id: raw.id,
    kind: raw.__typename === "PullRequest" ? "pr" : "issue",
    repo: raw.repository.nameWithOwner,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author: toLogin(raw.author),
    body: raw.body,
    reactions: reactionsOf(raw.reactionGroups),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    labels: raw.labels.nodes,
    reviewRequests: reviewRequests(raw),
    draft: raw.isDraft ?? false,
    reviews: (raw.reviews?.nodes ?? []).flatMap((r) => (r.submittedAt ? [{ author: toLogin(r.author), at: r.submittedAt, id: r.id, state: r.state, url: r.url }] : [])),
    threads: threadsOf(raw),
    activities: activitiesOf(raw),
    assignees: raw.assignees.nodes.map((a) => a.login),
    comments: [...raw.comments.nodes.map((c) => toComment(c)), ...reviewComments(raw)].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    ),
    avatars: avatarsOf(raw),
    pull: raw.__typename === "PullRequest" ? toPull(raw) : null,
    linkedPrs: (raw.closedByPullRequestsReferences?.nodes ?? []).map((pr) => ({ number: pr.number, url: pr.url, draft: pr.isDraft, author: pr.author?.login ?? "ghost" })),
    issueType: raw.issueType ?? null,
    ...transferOf(raw),
    closed: raw.closed && raw.closedAt ? { state: raw.merged ? "merged" : "closed", at: raw.closedAt } : null,
    boards: [],
    reasons: [],
  };
}

/** The repository the issue was last moved from, as `transferredFrom`; nothing for an issue never moved. */
function transferOf(raw: RawItem): Pick<Item, "transferredFrom"> {
  const from = (raw.assignments?.nodes ?? []).filter((e) => e.__typename === "TransferredEvent").at(-1)?.fromRepository?.nameWithOwner;
  return from ? { transferredFrom: from } : {};
}

function toComment(raw: RawComment, where?: string): Comment {
  return { ...(raw.id && { id: raw.id }), author: toLogin(raw.author), body: raw.body, createdAt: raw.createdAt, ...(where && { where }), reactions: reactionsOf(raw.reactionGroups) };
}

/**
 * The emoji someone used, in GitHub's order, as `Reaction`s; also for a mutation's answer.
 *
 * @example
 *   reactionsOf([{ content: "HEART", viewerHasReacted: true, reactors: { totalCount: 2 } }, { content: "EYES", viewerHasReacted: false, reactors: { totalCount: 0 } }]);
 *   // [{ content: "HEART", count: 2, mine: true }]
 */
export function reactionsOf(groups: RawReactionGroup[] | null | undefined): Reaction[] {
  return (groups ?? []).filter((g) => g.reactors.totalCount > 0).map((g) => ({ content: g.content, count: g.reactors.totalCount, mine: g.viewerHasReacted }));
}

function reviewComments(raw: RawItem): Comment[] {
  const summaries = (raw.reviews?.nodes ?? [])
    .filter((r) => r.submittedAt && r.body.trim())
    .map((r) => ({ ...toComment({ id: r.id, author: r.author, body: r.body, createdAt: r.submittedAt!, reactionGroups: r.reactionGroups }, "Review"), reviewState: r.state }));
  const inline = (raw.reviewThreads?.nodes ?? []).flatMap((thread) => {
    const line = thread.line ?? thread.originalLine;
    const where = line ? `${thread.path}:${line}` : thread.path;
    return thread.comments.nodes.map((c) => toComment(c, where));
  });
  return [...summaries, ...inline];
}

function threadsOf(raw: RawItem): ReviewThread[] {
  return (raw.reviewThreads?.nodes ?? []).map((thread) => ({
    resolved: thread.isResolved ?? false,
    resolvedBy: thread.resolvedBy?.login ?? null,
    outdated: thread.isOutdated ?? false,
    comments: thread.comments.nodes.map((c) => ({
      author: toLogin(c.author),
      at: c.createdAt,
      url: c.url ?? "",
      review: c.pullRequestReview?.id ?? null,
      reply: !!c.replyTo,
    })),
  }));
}

/** Bots get GitHub's "[bot]" suffix, so `isBot` can tell them apart by login alone. */
function toLogin(author: RawAuthor | null): string {
  if (!author) return "ghost";
  return author.__typename === "Bot" ? `${author.login}[bot]` : author.login;
}

function reviewRequests(raw: RawItem): ReviewRequest[] {
  return (raw.timelineItems?.nodes ?? []).flatMap((event) => {
    if (event.__typename !== "ReviewRequestedEvent") return [];
    const reviewer = reviewerName(event.requestedReviewer);
    return event.createdAt && reviewer ? [{ reviewer, at: event.createdAt }] : [];
  });
}

function reviewerName(reviewer: RawReviewer | null | undefined): string | null {
  if (reviewer?.login) return reviewer.login;
  return reviewer?.slug ? `team:${reviewer.slug}` : null;
}

function avatarsOf(raw: RawItem): Record<string, string> {
  const authors = [
    raw.author,
    ...raw.comments.nodes.map((c) => c.author),
    ...(raw.reviews?.nodes ?? []).map((r) => r.author),
    ...(raw.reviewThreads?.nodes ?? []).flatMap((t) => t.comments.nodes.map((c) => c.author)),
    ...((raw.timelineItems ?? raw.assignments)?.nodes ?? []).map((e) => e.actor ?? null),
  ];
  return Object.fromEntries(authors.flatMap((a) => (a?.avatarUrl ? [[toLogin(a), a.avatarUrl]] : [])));
}

function toPull(raw: RawItem): PullState {
  return {
    base: raw.baseRefName ?? "",
    head: raw.headRefName ?? "",
    additions: raw.additions ?? 0,
    deletions: raw.deletions ?? 0,
    conflicts: raw.mergeable === "CONFLICTING",
  };
}

function activitiesOf(raw: RawItem): Activity[] {
  const events = [...((raw.timelineItems ?? raw.assignments)?.nodes ?? []), ...(raw.commitItems?.nodes ?? [])];
  const mergedAt = events.flatMap((e) => (e.__typename === "MergedEvent" && e.createdAt ? [Date.parse(e.createdAt)] : []));
  const fromEvents = events.flatMap((e): Activity[] => {
    const actor = toLogin(e.actor ?? null);
    if (e.commit) {
      const author = e.commit.author?.user?.login;
      return [{ kind: "commit", at: e.commit.committedDate, ...(author && { author }) }];
    }
    const at = e.createdAt;
    if (!at) return [];
    const url = e.url ? { url: e.url } : {};
    const linked = e.__typename === "ConnectedEvent" ? (e.source?.url ? e.source : e.subject) : e.canonical;
    switch (e.__typename) {
      case "HeadRefForcePushedEvent":
        return [{ kind: "force-pushed", at, actor }];
      case "AutoMergeEnabledEvent":
        return [{ kind: "auto-merge", at, actor }];
      case "ReadyForReviewEvent":
        return [{ kind: "state", at, actor, change: "ready", ...url }];
      case "ConvertToDraftEvent":
        return [{ kind: "state", at, actor, change: "draft", ...url }];
      case "MergedEvent":
        return [{ kind: "state", at, actor, change: "merged", ...url }];
      case "ReopenedEvent":
        return [{ kind: "state", at, actor, change: "reopened" }];
      case "ClosedEvent":
        // Merging also closes; the merge says enough.
        if (mergedAt.some((m) => Math.abs(m - Date.parse(at)) < 60_000)) return [];
        return [{ kind: "state", at, actor, change: "closed", ...(e.stateReason && { reason: e.stateReason }), ...url }];
      case "ReviewDismissedEvent":
        return [{ kind: "dismissed", at, actor, reviewer: e.review?.author?.login ?? "ghost", ...url }];
      case "TransferredEvent":
        return e.fromRepository ? [{ kind: "transferred", at, actor, from: e.fromRepository.nameWithOwner }] : [];
      case "MarkedAsDuplicateEvent":
        // GitHub shows the event on both issues; on the canonical one, name the duplicate.
        if (e.canonical?.url === raw.url && e.duplicate?.number && e.duplicate.url) return [{ kind: "duplicated", at, actor, number: e.duplicate.number, url: e.duplicate.url }];
        return linked?.number && linked.url ? [{ kind: "duplicate", at, actor, number: linked.number, url: linked.url }] : [];
      case "ConnectedEvent":
        return linked?.number && linked.url ? [{ kind: "linked", at, actor, number: linked.number, url: linked.url }] : [];
    }
    if (e.assignee?.login) return [{ kind: e.__typename === "UnassignedEvent" ? "unassigned" : "assigned", at, actor, assignee: e.assignee.login }];
    const reviewer = reviewerName(e.requestedReviewer);
    return reviewer ? [{ kind: e.__typename === "ReviewRequestRemovedEvent" ? "review-request-removed" : "review-requested", at, actor, reviewer }] : [];
  });
  const silentReviews = (raw.reviews?.nodes ?? []).flatMap((r): Activity[] =>
    r.submittedAt && !r.body.trim() ? [{ kind: "reviewed", at: r.submittedAt, actor: toLogin(r.author), state: r.state }] : [],
  );
  return [...fromEvents, ...silentReviews].sort((a, b) => a.at.localeCompare(b.at));
}
