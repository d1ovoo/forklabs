import { describe, expect, it } from "vitest";
import { githubRepoFromUrl, repoOfPost } from "./showhn";

describe("githubRepoFromUrl", () => {
  it("reads owner/repo from plain and deep links", () => {
    expect(githubRepoFromUrl("https://github.com/tide/quill")).toBe("tide/quill");
    expect(githubRepoFromUrl("https://www.github.com/tide/quill.git")).toBe("tide/quill");
    expect(githubRepoFromUrl("https://github.com/tide/quill/tree/main/docs#readme")).toBe("tide/quill");
    expect(githubRepoFromUrl("https://github.com/tide/quill?tab=readme")).toBe("tide/quill");
  });
  it("ignores non-repo pages and other sites", () => {
    expect(githubRepoFromUrl("https://github.com/sponsors/tide")).toBeNull();
    expect(githubRepoFromUrl("https://github.com/tide")).toBeNull();
    expect(githubRepoFromUrl("https://gitlab.com/tide/quill")).toBeNull();
    expect(githubRepoFromUrl("https://tide.github.io/quill")).toBeNull();
    expect(githubRepoFromUrl(null)).toBeNull();
  });
});

describe("repoOfPost", () => {
  it("prefers the post URL", () => {
    expect(repoOfPost({ url: "https://github.com/a/b", story_text: "see https://github.com/c/d" })).toBe("a/b");
  });
  it("falls back to an escaped link in the text", () => {
    expect(repoOfPost({ url: "https://quill.dev", story_text: 'Code: <a href="https:&#x2F;&#x2F;github.com&#x2F;tide&#x2F;quill">here</a>' })).toBe("tide/quill");
  });
  it("returns null when there is no repo", () => {
    expect(repoOfPost({ url: "https://quill.dev", story_text: "closed source for now" })).toBeNull();
  });
});
