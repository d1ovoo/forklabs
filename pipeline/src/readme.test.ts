import { describe, expect, it } from "vitest";
import { cleanReadme, embeddingInput } from "./readme";

describe("cleanReadme", () => {
  it("drops badges, images, HTML and link targets but keeps the words", () => {
    const md = [
      '<p align="center"><img src="logo.png" width="200"></p>',
      "# quill",
      "[![CI](https://img.shields.io/ci.svg)](https://github.com/x/y/actions) ![stars](https://img.shields.io/s.svg)",
      "A **fast** Markdown linter. See the [docs](https://quill.dev/docs) for details.",
      "<!-- hidden note -->",
      "[ref]: https://example.com",
    ].join("\n");
    const out = cleanReadme(md);
    expect(out).toBe("quill\nA fast Markdown linter. See the docs for details.");
  });

  it("keeps a short excerpt of the first two code blocks only", () => {
    const block = (n: number) => "```sh\n" + `echo ${n}\n` + "```";
    const out = cleanReadme(["Intro", block(1), block(2), block(3)].join("\n"));
    expect(out).toContain("echo 1");
    expect(out).toContain("echo 2");
    expect(out).not.toContain("echo 3");
  });

  it("strips tables and rST underlines", () => {
    const out = cleanReadme("Title\n=====\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(out).toBe("Title\na b\n1 2");
  });
});

describe("embeddingInput", () => {
  it("leads with name, description and topics", () => {
    const text = embeddingInput({ fullName: "tide/quill-lint", description: "Markdown linter", topics: ["cli", "markdown"], readme: "Body" }, 1000);
    expect(text).toBe("quill lint\nMarkdown linter\nTopics: cli, markdown\n\nBody");
  });

  it("caps the length", () => {
    expect(embeddingInput({ fullName: "a/b", description: null, topics: [], readme: "x".repeat(5000) }, 100)).toHaveLength(100);
  });
});
