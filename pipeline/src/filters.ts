/**
 * Junk filter (SPEC §5): forks, mirrors, homework, dotfiles, awesome-lists, plus spam.
 * Name/topic/description patterns only. Cases the patterns can't call are kept but flagged
 * 'unclear'; the LLM check for those lands with the Groq client in step 6.
 */

export type JunkVerdict = { verdict: "ok" } | { verdict: "junk"; reason: string } | { verdict: "unclear"; reason: string };

type RepoText = {
  owner: string;
  name: string;
  description: string | null;
  topics: readonly string[];
};

const RULES: { reason: string; test: (r: RepoText, name: string, desc: string, topics: Set<string>) => boolean }[] = [
  {
    reason: "profile or pages site",
    test: (r, name) => name === r.owner.toLowerCase() || /\.github\.io$/.test(name),
  },
  {
    reason: "dotfiles",
    test: (_r, name, desc, topics) =>
      /^(\.?dot-?files|\.?dots|\.?config|configs?|\.?vimrc|\.?emacs\.d|nvim(-config)?|neovim-config|nixos-config|nix-config|home-manager)$/.test(name) ||
      /(^|[-_.])dotfiles([-_.]|$)/.test(name) ||
      topics.has("dotfiles") ||
      /^(my )?(personal )?dotfiles/.test(desc),
  },
  {
    reason: "awesome list",
    test: (_r, name, desc, topics) =>
      /^awesome([-_]|$)/.test(name) || topics.has("awesome") || topics.has("awesome-list") || /^(an? )?(curated|awesome) list/.test(desc),
  },
  {
    reason: "homework or coursework",
    test: (_r, name, desc) =>
      /(homework|assignments?|coursework|course-?project|semester|^cs\d{2,4}|^lab-?\d+|exercises?$|^leetcode|leetcode-?solutions?|100-?days-?of|^hacktoberfest)/.test(
        name,
      ) || /\b(homework|assignment for|coursework|course project for)\b/.test(desc),
  },
  {
    reason: "mirror",
    test: (_r, _name, desc) => /^(a |an )?(read-only )?mirror of\b/.test(desc),
  },
  {
    // Malware lures: fake game cheats and cracked software, often with bought stars.
    reason: "cheat or crack spam",
    test: (_r, name, desc) =>
      /(cheats?|aimbot|wallhack|esp-hack|keygen|cracked|crack-?(download|free)|mod-?menu|spoofer|free-?download|activator|license-?key|unlocker|executor-?(free|download))/.test(
        name,
      ) ||
      (/-?trainer$/.test(name) && /(cheat|unlimited|godmode|infinite|money|trainer for)/.test(desc)) ||
      /\b(free download|cracked version|no survey|undetected)\b/.test(desc),
  },
];

// Only as the first or last word, so libraries like react-test-renderer aren't flagged.
const UNCLEAR_NAME =
  /^(test|tests|demo|practice|learning|learn|playground|sandbox|tutorial|notes|sample|example|my)([-_.]|$)|[-_.](test|demo|practice|learning|playground|sandbox|tutorial|notes|sample|example)$/;
const UNCLEAR_DESC = /\b(learning project|my personal|practice project|for practice|just for fun|personal website|portfolio)\b/;

const UNMAINTAINED =
  /\b(no longer (actively )?(maintained|developed|supported)|not (actively )?maintained( anymore)?|unmaintained|this (project|repo(sitory)?) (is|has been) (deprecated|archived|discontinued)|deprecated[:.!]? (please )?use|has moved to|we('ve| have) (moved|merged) (this|it) (to|into))\b/i;

/** The README's opening says the project is dead or moved. Checked after the README is fetched. */
export function readmeSaysUnmaintained(cleanReadme: string): boolean {
  return UNMAINTAINED.test(cleanReadme.slice(0, 600));
}

export function junkCheck(r: RepoText): JunkVerdict {
  const name = r.name.toLowerCase();
  const desc = (r.description ?? "").toLowerCase().trim();
  const topics = new Set(r.topics.map((t) => t.toLowerCase()));
  for (const rule of RULES) {
    if (rule.test(r, name, desc, topics)) return { verdict: "junk", reason: rule.reason };
  }
  if (UNCLEAR_NAME.test(name)) return { verdict: "unclear", reason: "name suggests a demo or practice repo" };
  if (UNCLEAR_DESC.test(desc)) return { verdict: "unclear", reason: "description suggests a personal or practice repo" };
  return { verdict: "ok" };
}
