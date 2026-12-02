/** Tone palette for the ASCII art. Its own module so client code can use it without building the scene. */
export type Tone = "t0" | "t1" | "t2" | "t3" | "t4" | "g0" | "g1" | "g2";

/** Colours per tone. The page turns these into CSS classes; the share image uses them inline. */
export const TONE_COLOR: Record<Tone, string> = {
  t0: "#2a2a30",
  t1: "#42424a",
  t2: "#63636c",
  t3: "#8c8c95",
  t4: "#b8b8c0",
  g0: "#1f3f80",
  g1: "#2c5cc8",
  g2: "#4a86ff",
};

/** One-character tone codes, as used in SceneCrop.tones. */
export const CODE_TONE: Record<string, Tone> = { "0": "t0", "1": "t1", "2": "t2", "3": "t3", "4": "t4", a: "g0", b: "g1", c: "g2" };
