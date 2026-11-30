import { describe, expect, it } from "vitest";
import { junkCheck, readmeSaysUnmaintained } from "./filters";

describe("readmeSaysUnmaintained", () => {
  it.each([
    "OpenFuse\nA personal agent.\n> [!IMPORTANT]\n> OpenFuse is no longer maintained. We've merged it into X.",
    "Deprecated: use new-thing instead",
    "This project has been archived.",
    "This repository has moved to codeberg.",
  ])("spots: %s", (text) => expect(readmeSaysUnmaintained(text)).toBe(true));

  it.each(["A maintained fork of the original", "Keeps deprecated APIs working for older apps", "Actively maintained since 2019"])(
    "leaves alone: %s",
    (text) => expect(readmeSaysUnmaintained(text)).toBe(false),
  );

  it("only reads the opening", () => {
    expect(readmeSaysUnmaintained(`${"x".repeat(700)} no longer maintained`)).toBe(false);
  });
});

const repo = (name: string, description: string | null = null, topics: string[] = [], owner = "someone") => ({
  owner,
  name,
  description,
  topics,
});

describe("junkCheck", () => {
  it.each([
    ["dotfiles", repo("dotfiles")],
    ["dotfiles", repo("my-dotfiles")],
    ["dotfiles", repo("nvim")],
    ["dotfiles", repo("setup", "My personal dotfiles for macOS")],
    ["dotfiles", repo("machine", null, ["dotfiles", "zsh"])],
    ["awesome list", repo("awesome-rust")],
    ["awesome list", repo("rust-things", "A curated list of Rust crates")],
    ["awesome list", repo("tools", null, ["awesome-list"])],
    ["homework or coursework", repo("cs161-homework")],
    ["homework or coursework", repo("leetcode-solutions")],
    ["homework or coursework", repo("100-days-of-code")],
    ["homework or coursework", repo("final", "Course project for CS 101")],
    ["profile or pages site", repo("octo", null, [], "octo")],
    ["profile or pages site", repo("octo.github.io")],
    ["mirror", repo("linux", "Mirror of the upstream kernel tree")],
    ["cheat or crack spam", repo("dave-the-diver-cheat-trainer")],
    ["cheat or crack spam", repo("sons-of-the-forest-pc-trainer", "Trainer for Sons of the Forest with unlimited health")],
    ["cheat or crack spam", repo("photoshop-cracked-2026")],
    ["cheat or crack spam", repo("tool", "Free download, undetected")],
  ])("flags %s: %o", (reason, r) => {
    expect(junkCheck(r)).toEqual({ verdict: "junk", reason });
  });

  it.each([
    repo("uv", "An extremely fast Python package manager"),
    repo("model-trainer", "Train small language models on a laptop"),
    repo("react-test-renderer"),
    repo("dependency-injector", "Dependency injection framework for Python"),
    repo("configurator", "Build config files from templates"),
    repo("awesome-sauce-engine".replace("awesome-", "sauce-"), "Game engine"),
  ])("keeps real projects: %o", (r) => {
    expect(junkCheck(r).verdict).toBe("ok");
  });

  it.each([repo("demo-app"), repo("my-website"), repo("rust-playground"), repo("app", "My personal portfolio")])(
    "marks unclear cases instead of guessing: %o",
    (r) => {
      expect(junkCheck(r).verdict).toBe("unclear");
    },
  );
});
