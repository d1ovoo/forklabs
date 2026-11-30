/**
 * README cleaning for embeddings (SPEC §5 step 3): strip badges, images, HTML and link
 * targets, keep only the first couple of code blocks, collapse whitespace.
 */

const KEEP_CODE_BLOCKS = 2;
const CODE_BLOCK_CHARS = 300;
const MAX_CHARS = 8_000;

export function cleanReadme(input: string): string {
  let s = input.replace(/\r\n?/g, "\n");

  // Fenced code: keep a short excerpt of the first few, drop the rest.
  let kept = 0;
  s = s.replace(/^(```|~~~)[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm, (_m, _fence, body: string) =>
    kept++ < KEEP_CODE_BLOCKS ? `\n${body.slice(0, CODE_BLOCK_CHARS)}\n` : "\n",
  );

  s = s
    .replace(/<!--[\s\S]*?-->/g, " ") // HTML comments
    .replace(/<(script|style|svg|picture|table)[\s\S]*?<\/\1>/gi, " ") // whole blocks that are never prose
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, " ") // linked badges [![alt](img)](link)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // images
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, " ") // reference images
    .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, " ") // reference link definitions
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → text
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1") // reference links → text
    .replace(/<img[^>]*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, " ") // remaining tags, keep inner text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/https?:\/\/\S+/g, " ") // bare URLs
    .replace(/^#{1,6}\s*/gm, "") // heading markers
    .replace(/^\s*[-*_]{3,}\s*$/gm, " ") // horizontal rules
    .replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, " ") // table separator rows
    .replace(/\|/g, " ")
    .replace(/[*_`]{1,3}([^*_`\n]+)[*_`]{1,3}/g, "$1") // emphasis / inline code
    .replace(/^[=\-~^"]{3,}$/gm, " "); // rST underlines

  return s
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .slice(0, MAX_CHARS);
}

/** Text that gets embedded: what the repo is called and says about itself, then the README. */
export function embeddingInput(r: { fullName: string; description: string | null; topics: readonly string[]; readme: string }, maxChars: number) {
  const name = r.fullName.split("/")[1] ?? r.fullName;
  const head = [name.replace(/[-_]/g, " "), r.description ?? "", r.topics.length ? `Topics: ${r.topics.join(", ")}` : ""]
    .filter(Boolean)
    .join("\n");
  return `${head}\n\n${r.readme}`.slice(0, maxChars);
}
