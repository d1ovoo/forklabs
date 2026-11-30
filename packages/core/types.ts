/** Shared domain types. See docs/SPEC.md §2, §3 and §7. */

/** Feed mode, chosen in onboarding and switchable any time (SPEC §2). */
export const MODES = ["use", "contribute", "both"] as const;
export type Mode = (typeof MODES)[number];

export const MODE_COPY: Record<Mode, { label: string; blurb: string }> = {
  use: {
    label: "Use",
    blurb: "Repos you'd actually reach for, picked from what you like.",
  },
  contribute: {
    label: "Contribute",
    blurb: "Repos plus specific issues you could get merged, in languages you write yourself.",
  },
  both: {
    label: "Both",
    blurb: "One mixed feed, every card labelled.",
  },
};

/** Self-assessed skill level per language (SPEC §3, Step 2). */
export type SkillLevel = 1 | 2 | 3;

/** Level copy describes what you can do, not a self-rating, so people answer honestly. */
export const SKILL_LEVEL_COPY: Record<SkillLevel, { label: string; can: string }> = {
  1: { label: "Learning", can: "I can fix a small bug if I follow the existing code." },
  2: { label: "Comfortable", can: "I can add a small feature on my own." },
  3: { label: "Strong", can: "I can design or refactor whole parts of a project." },
};

export type SkillKind = "confirmed" | "learning";
