/**
 * Content heuristics for feed filtering: which human language a repo is written in, and whether
 * it's tied to one desktop platform. Cheap, deterministic, no network.
 */

export type ContentLang = "en" | "zh" | "ja" | "ko" | "ru" | "other";
export const CONTENT_LANGS: { id: ContentLang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "zh", label: "Chinese" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
  { id: "ru", label: "Russian" },
  { id: "other", label: "Other languages" },
];

const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
const EN_WORDS = /\b(the|and|for|with|that|this|you|your|is|are|to|of|in|on|it|a|an|from|by|can|use|using|be|or)\b/gi;

/**
 * Main language of a repo's text (description + README). Script decides first: any real share of
 * CJK, Hangul or Cyrillic wins, because a README with an English title and a Chinese body reads as
 * Chinese to a visitor. Latin text counts as English only with enough English stopwords.
 */
export function contentLanguage(text: string): ContentLang | null {
  const sample = text.slice(0, 4000);
  const letters = count(sample, /\p{L}/gu);
  if (letters < 20) return null;
  const kana = count(sample, /[぀-ヿ]/g);
  const hangul = count(sample, /[가-힯]/g);
  const han = count(sample, /[一-鿿]/g);
  const cyr = count(sample, /[Ѐ-ӿ]/g);
  // A CJK character carries roughly 2–3 Latin letters' worth of meaning.
  const share = (n: number) => (n * 2.5) / letters;
  if (share(kana) > 0.08) return "ja";
  if (share(hangul) > 0.15) return "ko";
  if (share(han) > 0.15) return "zh";
  if (cyr / letters > 0.3) return "ru";
  const latinWords = count(sample, /\b\p{Script=Latin}{2,}\b/gu);
  if (latinWords === 0) return "other";
  return count(sample, EN_WORDS) / latinWords >= 0.12 ? "en" : "other";
}

export type Platform = "windows" | "mac" | "linux";
export const PLATFORMS: { id: Platform; label: string }[] = [
  { id: "windows", label: "Windows" },
  { id: "mac", label: "macOS" },
  { id: "linux", label: "Linux" },
];

const MAC = /\b(macos|mac os|os x|osx|mac app|for mac|menu ?bar app|apple silicon|appkit|swiftui|homebrew cask)\b/i;
const WIN = /\b(windows only|for windows|windows app|win32|winui|wpf|directx|powershell module)\b/i;
const LINUX = /\b(linux only|for linux|wayland|hyprland|gnome extension|kde plasma|systemd)\b/i;
const CROSS = /\b(cross[- ]platform|windows,? (and )?(mac|macos|linux)|(mac|macos|linux),? (and )?windows|all platforms|electron|tauri)\b/i;

/** The single desktop platform a repo is tied to, or null if it isn't clearly tied to one. */
export function platformHint(r: { description: string | null; topics: readonly string[] }): Platform | null {
  const text = `${r.description ?? ""} ${r.topics.join(" ")}`;
  if (CROSS.test(text)) return null;
  const hits: Platform[] = [];
  if (MAC.test(text)) hits.push("mac");
  if (WIN.test(text)) hits.push("windows");
  if (LINUX.test(text)) hits.push("linux");
  return hits.length === 1 ? hits[0]! : null;
}

/** Best guess at the viewer's OS from a User-Agent header. */
export function platformFromUserAgent(ua: string | null): Platform | null {
  if (!ua) return null;
  if (/Windows/i.test(ua)) return "windows";
  if (/iPhone|iPad|Android/i.test(ua)) return null;
  if (/Mac OS X|Macintosh/i.test(ua)) return "mac";
  if (/Linux|X11/i.test(ua)) return "linux";
  return null;
}
