import { describe, expect, it } from "vitest";
import type { Item } from "../model";
import { matchCandidates, mentionCandidates, mentionParts, mentionQuery } from "./mentionPicker";

const comment = (author: string, body: string, createdAt: string) => ({ author, body, createdAt }) as Item["comments"][number];

const item = {
  id: "I_1",
  repo: "octo-org/website",
  author: "marta",
  body: "Can @octo-org/design look at the header?",
  createdAt: "2026-12-01T09:00:00Z",
  assignees: ["octocat"],
  reviewRequests: [
    { reviewer: "mateo", at: "2026-12-01T10:00:00Z" },
    { reviewer: "team:platform", at: "2026-12-01T10:00:00Z" },
  ],
  comments: [
    comment("Mateo", "On it.", "2026-12-02T09:00:00Z"),
    comment("renovate[bot]", "Bump.", "2026-12-02T10:00:00Z"),
    comment("lin", "`@octo-org/quoted` is code, @octo-org/Design again", "2026-12-03T09:00:00Z"),
  ],
} as unknown as Item;

describe("mentionCandidates", () => {
  it("lists the people and teams of the item once each, without bots and the viewer", () => {
    expect(mentionCandidates(item, "octocat")).toEqual([
      { handle: "marta", team: false },
      { handle: "mateo", team: false },
      { handle: "lin", team: false },
      { handle: "octo-org/platform", team: true },
      { handle: "octo-org/design", team: true },
    ]);
  });
});

describe("mentionQuery", () => {
  it("finds the @word ending at the caret", () => {
    expect(mentionQuery("thanks @ma", 10)).toEqual({ start: 7, query: "ma" });
    expect(mentionQuery("@octo-org/des", 13)).toEqual({ start: 0, query: "octo-org/des" });
  });

  it("opens on a bare @, but not after a word", () => {
    expect(mentionQuery("thanks @", 8)).toEqual({ start: 7, query: "" });
    expect(mentionQuery("mail@ma", 7)).toBeNull();
    expect(mentionQuery("@ma done", 8)).toBeNull();
    expect(mentionQuery("@marta", 3)).toBeNull();
  });
});

describe("matchCandidates", () => {
  const all = mentionCandidates(item, "octocat");

  it("matches the start of a login or a team's slug, ignoring case", () => {
    expect(matchCandidates(all, "MA").map((c) => c.handle)).toEqual(["marta", "mateo"]);
    expect(matchCandidates(all, "des").map((c) => c.handle)).toEqual(["octo-org/design"]);
    expect(matchCandidates(all, "")).toHaveLength(5);
    expect(matchCandidates(all, "octo-org/p").map((c) => c.handle)).toEqual(["octo-org/platform"]);
  });
});

describe("mentionParts", () => {
  it("marks logins and teams, not e-mail addresses, and keeps the text whole", () => {
    const text = "hi @mona, ask @octo-org/design or mail@octo.org\n";
    const parts = mentionParts(text);
    expect(parts.filter((p) => p.mention).map((p) => p.text)).toEqual(["@mona", "@octo-org/design"]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
  });
});
