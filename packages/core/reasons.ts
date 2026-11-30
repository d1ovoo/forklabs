/** The one-line "why this repo" on every card (SPEC §1, §6.5). Plain facts, strongest first. */

export type WhyInput = {
  /** Label of the user's chip closest to this repo, when it's a real match. */
  topic: string | null;
  /** The user picked swipes/free text but no chip matched: say it matches their taste. */
  tasteMatch: boolean;
  language: string | null;
  writesLanguage: boolean;
  pushedAt: Date | null;
  velocity30d: number | null;
  now: Date;
};

export function ago(date: Date, now: Date): string {
  const days = Math.floor((now.getTime() - date.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "a month ago" : `${months} months ago`;
}

export function whyLine(w: WhyInput): string {
  const parts: string[] = [];
  if (w.topic) parts.push(`Matches your interest in ${w.topic}`);
  else if (w.tasteMatch) parts.push("Close to repos you liked");
  if (w.language) parts.push(w.writesLanguage ? `${w.language}, which you write` : w.language);
  if (w.velocity30d !== null && w.velocity30d >= 20) parts.push(`+${Math.round(w.velocity30d).toLocaleString("en")} stars this month`);
  if (w.pushedAt) parts.push(`active ${ago(w.pushedAt, w.now)}`);
  return parts.join(" · ");
}
