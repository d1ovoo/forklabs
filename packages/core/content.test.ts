import { describe, expect, it } from "vitest";
import { contentLanguage, platformFromUserAgent, platformHint } from "./content";
import { isEarly, popularityPenalty } from "./scoring";

describe("contentLanguage", () => {
  it("reads English", () => {
    expect(contentLanguage("A fast tool for the terminal that lets you search your files with ease.")).toBe("en");
  });
  it("calls a mostly-Chinese README Chinese even with an English title", () => {
    expect(contentLanguage("FastTool\n一个用于终端的快速搜索工具，支持多种文件格式和正则表达式，让你更高效地工作。安装方法如下所示。")).toBe("zh");
  });
  it("spots Japanese by kana", () => {
    expect(contentLanguage("Tool\nこれはターミナル用の高速な検索ツールです。ファイルを簡単に探せます。")).toBe("ja");
  });
  it("spots Russian", () => {
    expect(contentLanguage("Быстрый инструмент для поиска файлов в терминале с поддержкой регулярных выражений")).toBe("ru");
  });
  it("does not call Spanish English", () => {
    expect(contentLanguage("Una herramienta rápida para buscar archivos en la terminal con soporte de expresiones regulares")).toBe("other");
  });
  it("returns null for too little text", () => {
    expect(contentLanguage("v2")).toBeNull();
  });
});

describe("platformHint", () => {
  it("flags macOS-only apps", () => {
    expect(platformHint({ description: "A menu bar app for macOS that shows your CPU", topics: [] })).toBe("mac");
  });
  it("flags by topic", () => {
    expect(platformHint({ description: "Window manager", topics: ["swiftui"] })).toBe("mac");
  });
  it("leaves cross-platform tools alone", () => {
    expect(platformHint({ description: "Cross-platform clipboard manager for macOS, Windows and Linux", topics: [] })).toBeNull();
  });
  it("leaves libraries alone", () => {
    expect(platformHint({ description: "A Rust HTTP client", topics: ["http"] })).toBeNull();
  });
});

describe("platformFromUserAgent", () => {
  it("detects the big three and skips phones", () => {
    expect(platformFromUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(platformFromUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)")).toBe("mac");
    expect(platformFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(platformFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBeNull();
  });
});

describe("feedback fixes", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  it("a young repo with 46k stars is not early", () => {
    expect(isEarly(new Date("2026-11-01"), 46_000, now)).toBe(false);
  });
  it("a young small repo is early", () => {
    expect(isEarly(new Date("2026-11-01"), 80, now)).toBe(true);
  });
  it("tightened: 45 days old or 200 stars is no longer early", () => {
    expect(isEarly(new Date("2026-10-16"), 80, now)).toBe(false);
    expect(isEarly(new Date("2026-11-01"), 200, now)).toBe(false);
    expect(isEarly(new Date("2026-09-01"), 80, now)).toBe(false);
    expect(isEarly(new Date("2026-11-01"), 500, now)).toBe(false);
  });
  it("balanced pushes famous repos down more than small ones", () => {
    expect(popularityPenalty(46_000, "balanced")).toBeGreaterThan(popularityPenalty(80, "balanced"));
    expect(popularityPenalty(46_000, "popular")).toBe(0);
  });
});
