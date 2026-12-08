import type { Item } from "../model";
import { addressedText, isBot, posts, sameLogin } from "../timeline";

/** Someone the comment box offers after `@`: a login, or a team as `org/slug`. */
export interface Candidate {
  handle: string;
  team: boolean;
}

/** The `@word` the caret sits at the end of: where its `@` stands and what follows it. */
export interface MentionQuery {
  start: number;
  query: string;
}

const MAX_SHOWN = 8;
const TEAM = /(?:^|[^\w/-])@([a-z\d][a-z\d-]*\/[a-z\d][\w.-]*)/gi;
const TYPED = /(?:^|[^\w/-])@([a-z\d][\w./-]*)?$/i;

/**
 * Everyone the item already involves, as the comment box offers them after `@`: the author, the
 * assignees, the requested reviewers and everyone who posted, then the teams asked for a review
 * or mentioned in a post. Bots and the viewer are left out, each handle comes once, first seen
 * first. Needs no request: everything comes from the item as loaded.
 *
 * @param item  The issue or pull request the comment goes to.
 * @param me    The viewer's login.
 * @returns People first, then teams.
 *
 * @example
 *   mentionCandidates(item, "octocat");
 *   // [{ handle: "mona", team: false }, …, { handle: "octo-org/design", team: true }]
 */
export function mentionCandidates(item: Item, me: string): Candidate[] {
  const all = posts(item);
  const owner = item.repo.split("/")[0];
  const people = [item.author, ...item.assignees, ...item.reviewRequests.map((r) => r.reviewer), ...all.map((p) => p.author)].filter((login) => !login.startsWith("team:") && !isBot(login) && !sameLogin(login, me) && login !== "ghost");
  const teams = [
    ...item.reviewRequests.flatMap((r) => (r.reviewer.startsWith("team:") ? [`${owner}/${r.reviewer.slice(5)}`] : [])),
    ...all.flatMap((p) => [...addressedText(p.body).matchAll(TEAM)].map((m) => m[1])),
  ];
  const seen = new Set<string>();
  return [...people.map((handle) => ({ handle, team: false })), ...teams.map((handle) => ({ handle, team: true }))].filter((c) => {
    const key = c.handle.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The mention being typed: an `@`, and what follows it so far, ending at the caret and not
 * running on after it.
 *
 * @param text   The comment box's text.
 * @param caret  The caret's offset in it.
 * @returns Where the `@` is and the typed part after it, or null when the caret is not in one.
 *
 * @example
 *   mentionQuery("thanks @ma", 10); // { start: 7, query: "ma" }
 *   mentionQuery("thanks @", 8);    // { start: 7, query: "" }
 *   mentionQuery("mail@ma", 7);     // null, an e-mail address
 *   mentionQuery("@marta", 3);      // null, inside a written handle
 */
export function mentionQuery(text: string, caret: number): MentionQuery | null {
  if (/[\w./-]/.test(text.charAt(caret))) return null;
  const match = TYPED.exec(text.slice(0, caret));
  const query = match?.[1] ?? "";
  return match ? { start: caret - query.length - 1, query } : null;
}

/**
 * The candidates whose handle, or a team's slug, starts with `query`, ignoring case; at most eight.
 * An empty query matches everyone.
 *
 * @example
 *   matchCandidates(candidates, "des"); // [{ handle: "octo-org/design", team: true }]
 */
export function matchCandidates(candidates: Candidate[], query: string): Candidate[] {
  const q = query.toLowerCase();
  return candidates.filter((c) => c.handle.toLowerCase().startsWith(q) || (c.team && c.handle.split("/")[1].toLowerCase().startsWith(q))).slice(0, MAX_SHOWN);
}

const WRITTEN = /(^|[^\w/-])(@[a-z\d][a-z\d-]*(?:\/[a-z\d][\w.-]*)?)(?![\w/-])/gi;

/**
 * Cuts a comment's text into plain parts and `@login` or `@org/team` mentions, for marking the
 * mentions in the comment box. Joined back together, the parts give the text unchanged.
 *
 * @example
 *   mentionParts("hi @mona!"); // [{ text: "hi " }, { text: "@mona", mention: true }, { text: "!" }]
 */
export function mentionParts(text: string): { text: string; mention?: boolean }[] {
  const parts: { text: string; mention?: boolean }[] = [];
  let from = 0;
  for (const m of text.matchAll(WRITTEN)) {
    const start = m.index + m[1].length;
    if (start > from) parts.push({ text: text.slice(from, start) });
    parts.push({ text: m[2], mention: true });
    from = start + m[2].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}
