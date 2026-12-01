/** Hero background: the ASCII landscape from lib/ascii-landscape.ts as static text. */
import { CELL_ASPECT, COLS, LANDSCAPE, TONE_COLOR } from "@/lib/ascii-landscape";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const HTML = LANDSCAPE.map((row) => row.map((r) => `<span class="${r.tone}">${esc(r.text)}</span>`).join("")).join("\n");
const CSS = Object.entries(TONE_COLOR)
  .map(([t, c]) => `.ascii-art .${t}{color:${c}}`)
  .join("");
const FONT = `max(4.5px, calc(100vw / ${COLS * CELL_ASPECT}))`;

export function AsciiLandscape({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden className={`pointer-events-none select-none overflow-hidden ${className}`}>
      <style>{CSS}</style>
      <pre
        className="ascii-art mx-auto w-max font-mono"
        style={{ fontSize: FONT, lineHeight: 1 }}
        dangerouslySetInnerHTML={{ __html: HTML }}
      />
    </div>
  );
}
