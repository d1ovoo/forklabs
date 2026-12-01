/**
 * Share preview (Open Graph / X card): the hero's ASCII valley with the headline over it.
 * Rendered once at build time. Fonts come from Google Fonts during the build; if that fetch
 * fails, the image falls back to the headline on plain ink so the build never breaks.
 */
import { ImageResponse } from "next/og";
import { MARK_PATH, MARK_VIEWBOX } from "@/components/logo";
import { CELL_ASPECT, COLS, LANDSCAPE, ROWS, TONE_COLOR } from "@/lib/ascii-landscape";

export const alt = "forklabs: GitHub projects worth your time. An ASCII mountain valley under a moon.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#0c0c0d";
const ART_FONT = 8; // px per row; the scene is wider than the card, so it's cropped at the sides

async function googleFont(family: string, weight: number, text?: string): Promise<ArrayBuffer | null> {
  try {
    const q = `family=${family.replace(/ /g, "+")}:wght@${weight}${text ? `&text=${encodeURIComponent(text)}` : ""}`;
    const css = await (await fetch(`https://fonts.googleapis.com/css2?${q}`)).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

const artChars = [...new Set(LANDSCAPE.flat().map((r) => r.text).join(""))].join("");

/** Rendered once and cached, so fonts aren't re-fetched for every crawler. */
export default async function Image() {
  return new Response(Buffer.from(await renderPng()), { headers: { "content-type": contentType } });
}

async function renderPng(): Promise<Uint8Array> {
  "use cache";
  const [mono, sans, sansBold, brand] = await Promise.all([
    googleFont("Geist Mono", 400, artChars),
    googleFont("Geist", 400),
    googleFont("Geist", 600),
    googleFont("Martian Mono", 500, "forklabs"),
  ]);
  const fonts = [
    mono && { name: "Geist Mono", data: mono, weight: 400 as const },
    sans && { name: "Geist", data: sans, weight: 400 as const },
    sansBold && { name: "Geist", data: sansBold, weight: 600 as const },
    brand && { name: "Martian Mono", data: brand, weight: 500 as const },
  ].filter((f) => !!f);

  // Show the bottom of the scene (mountains and grid); the top is mostly empty sky.
  const shownRows = Math.floor(size.height / ART_FONT);
  const rows = LANDSCAPE.slice(ROWS - shownRows);

  const res = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative", background: INK }}>
        {mono && (
          <div
            style={{
              position: "absolute",
              left: size.width - COLS * CELL_ASPECT * ART_FONT, // right-aligned: moon and dome in view
              bottom: 0,
              display: "flex",
              flexDirection: "column",
              fontFamily: "Geist Mono",
              fontSize: ART_FONT,
              lineHeight: 1,
            }}
          >
            {rows.map((row, i) => (
              <div key={i} style={{ display: "flex", whiteSpace: "pre", height: ART_FONT }}>
                {row.map((r, j) => (
                  <span key={j} style={{ color: TONE_COLOR[r.tone] }}>
                    {r.text}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
        {/* Ink fades in from the left so the text sits on a clean field. */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: "flex",
            background: `linear-gradient(90deg, ${INK} 0%, ${INK} 34%, rgba(12,12,13,0.6) 52%, rgba(12,12,13,0) 70%)`,
          }}
        />
        <div style={{ position: "absolute", left: 72, top: 64, bottom: 64, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <svg viewBox={MARK_VIEWBOX} width={40} height={40}>
              <path d={MARK_PATH} fill="#6aa0ff" stroke="#6aa0ff" strokeWidth="2.4" strokeLinejoin="round" />
            </svg>
            <span style={{ fontFamily: "Martian Mono", fontSize: 32, color: "#ededed", letterSpacing: "-0.05em" }}>forklabs</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontFamily: "Geist", fontWeight: 600, fontSize: 76, lineHeight: 0.98, letterSpacing: "-0.03em", color: "#ededed", display: "flex", flexDirection: "column" }}>
              <span>Find projects</span>
              <span>worth your time.</span>
            </div>
            <div style={{ marginTop: 28, fontFamily: "Geist", fontSize: 28, lineHeight: 1.35, color: "#8f8f95", maxWidth: 560 }}>
              GitHub repos you&apos;d use, and issues you could get merged.
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts: fonts.length ? fonts : undefined },
  );
  return new Uint8Array(await res.arrayBuffer());
}
