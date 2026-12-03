# forklabs: design spec

## 1. Problem and goal
GitHub's feed ranks mostly by popularity and social signals (what people you follow starred, what's trending). That's bad for two jobs:
1. **Use:** finding tools or projects *I* would actually use.
2. **Contribute:** finding projects where *I* could realistically get a PR merged, in a language I can write myself.

Most existing discovery tools only try job 1. forklabs does both, and job 2 is what sets it apart.

Each recommendation is a card that shows **why** it was picked, e.g. "matches your interest in CLI tools · Python · maintainer replies in ~2 days · 3 approachable issues".

## 2. Feed views
Two separate views, switched with tabs on the feed (changed from the original Use / Contribute / Both modes after user feedback: a mixed feed was less useful than seeing each on its own):
- **Contribute (default, the main focus):** recommends repos *together with* specific issues.
- **Use:** recommends repos.
- **Saved:** a grid of everything the user saved.

**Swipe deck (Dec 2026, user feedback: more options per day, less clicking):** Contribute and Use show one card at a time. Right = save, left = not for me (then an optional "why not" bar), up = next card, down = previous card. Desktop: drag, buttons, arrow keys (← → save/pass, ↓/↑ next/previous) or the scroll wheel. The feed is **endless**: each day the best 200 candidates are ranked once and the deck loads them 8 at a time until they run out. Language and topic chips above the deck filter the day's ranking.

Onboarding's last step only picks which view opens first (Contribute preselected); Settings can change it. Issues are scored for every onboarded user, since anyone can open Contribute.

## 3. Onboarding (target: under 60 seconds, every step skippable except sign-in)

### Step 0: Sign in with GitHub
- Supabase Auth, GitHub provider, minimal scopes (public data only).
- **Gotcha:** Supabase does not keep the GitHub `provider_token` after sign-in. Read everything needed (public repos, languages, starred repos) **right after sign-in** in a server action, store the derived profile, and throw the token away. Don't depend on it later.

### Step 1: Interests (what you like)
Three inputs, combined into one **interest vector**:
1. **Topic chips** (multi-select): dev tools, CLI, web frameworks, ML/AI, data, games, graphics/creative coding, self-hosting, security, education, finance, music/audio, mobile, systems/OS, databases, productivity, science. Each chip has a hand-written description that gets embedded, so it lives in the same space as READMEs.
2. **Swipe round:** about 10 real repos from the candidate pool, sampled from the chosen topics and kept diverse (MMR, see §6.5). Yes/no on each. This is the most valuable signal, because it catches tastes people wouldn't think to type.
3. **Free text (optional):** "Describe what you're into". This gets embedded at query time by a Supabase Edge Function using gte-small.

Starred repos (if the user has any) are an extra signal with a lower weight.

Interest vector:
`v_interest = normalize( w_chip·mean(chips) + w_swipe·(mean(yes) − 0.5·mean(no)) + w_text·text + w_star·mean(starred) )`
Start with `w_swipe=0.45, w_chip=0.2, w_text=0.25, w_star=0.1`. Rescale over whichever inputs the user actually gave.

### Step 2: Skills (what you can write yourself)
Many people ship code that an AI wrote, so **repo languages ≠ skills.** Keep two separate things:
- `detected_stack`: languages and major dependencies found in the user's repos (weighted by bytes and how recent). Used in **Use** mode.
- `confirmed_skills`: what the user can code themselves. Used in **Contribute** mode.

UI:
- Detected languages appear as chips that are **already selected**, with one big **"Looks right"** button. Users who don't want to edit click once and move on. In that case `confirmed_skills = detected_stack`.
- Users who want to edit can tap a chip to remove it, or add skills that aren't detected.
- Optional **"Want to learn"** row. These produce *stretch* recommendations (labelled as such).
- **No** attempt to detect AI-written code.

#### Skill level (required, but fast)
The level matters: it decides which issues someone can actually finish. After the chips are confirmed, show **one row per confirmed skill** (at most 6, ordered by detected usage) with three big segmented buttons. **No default is selected.** The user has to tap one per row before "Continue" is enabled, so the "Looks right" path is still about 4–6 taps.

Each level is described as *what you can do*, not as a self-rating, so people answer honestly:
| Level | Label | Shown text |
|---|---|---|
| 1 | **Learning** | "I can fix a small bug if I follow the existing code." |
| 2 | **Comfortable** | "I can add a small feature on my own." |
| 3 | **Strong** | "I can design or refactor whole parts of a project." |

Mapping to issues: the max `codebase_knowledge_needed` shown is 2 for Learning, 3 for Comfortable, 5 for Strong. A "want to learn" skill counts as Learning.
The level is a starting point. Feedback adjusts it later (§6.6). If someone keeps saving issues above their level, show a one-line prompt: "Bump Python to Comfortable?". **Never change the level silently.**
Levels can be edited any time in Settings.

### Step 3: Starting view
Contribute (preselected) or Use: which tab opens first.

## 4. Data sources
- **GitHub REST/GraphQL API** with a personal access token stored as a GitHub Actions secret (5,000 req/h REST, 5,000 points/h GraphQL, 30 searches/min). This is now the **only** activity source.
  - **Search API** finds repos pushed since the last run (`stars:>=5 fork:false archived:false mirror:false template:false pushed:A..B`), split into time slices because a query returns at most 1,000 results. ~34k repos are pushed per day, ~370 searches.
  - **GraphQL** (batched by node id) for README detection, flags, star counts, and commit history.
- ~~GH Archive~~ **Dropped (Nov 2026).** GitHub trimmed public event payloads in Oct 2025 (PR events lost author and merged status) and stopped publishing `PushEvent`/`CreateEvent` to the public timeline between June and September 2026. An hourly archive file went from ~116 MB (Nov 2024) to ~5 MB (Nov 2026), ~1–4k events an hour, with no push data. It can't support "pushes on ≥ 3 days" or star velocity any more.
- **Show HN (Dec 2026):** the free HN Algolia API (no key) lists Show HN posts. Posts from the last 90 days that link to a GitHub repo (in the URL or the text) are kept in `show_hn`. Unknown repos are looked up once on GitHub (REST, ≤ 600 a night) and join that night's discovery, so they pass the same junk, README, activity and pool rules as everything else; they jump the commit-history queue and get a pool-priority bonus (`SHOW_HN_POOL_BONUS`). In the feed they carry a "Show HN · N pts" badge linking to the discussion and a small boost (`withShowHn`: +0.05 in Use, ×1.15 in Contribute). ~150 Show HN posts a day, about a third with a GitHub repo.
- GitHub also no longer lists stargazers or when each star happened (REST and GraphQL both return nothing), so **star velocity comes from our own nightly star-count snapshots**.

## 5. Nightly pipeline (GitHub Actions, Node 22 + TypeScript)
Runs daily. Steps:
1. **Discover** repos pushed since the last successful run with the Search API (§4), and drop junk by name/topic/description patterns: forks, mirrors, templates, homework, dotfiles, awesome-lists, profile/pages repos, and cheat/crack spam (fake game trainers with bought stars are common). Unclear cases (demo/practice/personal) are kept but flagged; an LLM check for those lands with the Groq client in step 6 of §9.
2. **Build the candidate pool** (cap ~30k repos; see §8). A repo gets in if *either*:
   - **Popular:** star velocity ≥ 50 stars per 30 days (from nightly snapshots once they span 7 days; before that, stars ÷ age for repos under 90 days old; otherwise unknown), *or*
   - **Small and alive** (this is how early projects and new startups get in): non-bot commits on ≥ 3 distinct days in the last 30 days, ≥ 5 stars, has a README (≥ 200 chars after cleaning, and not one that says the project is unmaintained), and isn't junk.
   How the checks are paid for, because GitHub's costs differ ~20×:
   - **Screen** (cheap, ~0.5 s per 30 repos): flags, stars, top-level file list to find the README. Repos without one stop here.
   - **Commit history** (expensive, ~0.2 s of GitHub server time *per repo*, and GraphQL server time is itself rate-limited): the latest 30 commits, bots excluded. Run once on entry and monthly after, under a nightly time budget (~13k repos). New finds are checked in order of `historyPriority`: the parts of the pool priority that search already gives exactly (stars, and star velocity for repos under 90 days old), small nudges for description/topics/license, Show HN finds first. The unchecked rest (often 50k+ on a catch-up night) are not queued: discovery follows pushes, so a repo comes back only when it is pushed again, and the inactive tail ages out by itself. The run log records `checkedFresh` against `pool.added` to watch the hit rate. Turned-away repos are skipped for 14 days.
   - **Upkeep** (free): pool members the nightly search sees pushed get that day added to their push days; every other member gets a cheap star snapshot. Push days older than 30 days age out, and members that no longer qualify are dropped.
   When more repos qualify than the cap, a pool priority (push days, stars, velocity, README size; small bonus for incumbents) decides. It never reaches the feed.
3. **Enrich** new or changed repos (README blob hash changed): fetch README + language shares → clean it (strip badges, HTML, code blocks beyond the first few) → embed name + description + topics + README with gte-small → store.
4. **Health metrics** (§6.3).
5. **Issue scoring** with the LLM (§6.4), only for open issues in repos that are in at least one active user's top ~200 candidates in Contribute mode. Skip anything already scored where `updated_at` hasn't changed.
6. **Learn and refresh feeds:** fold each user's new feedback into their interest vector (§6.6). At the very end of the run, every cached ranking is marked stale (its `shown_ids` kept), so the next visit re-ranks with everything the run added. *Implementation note:* instead of precomputing every user's feed in the pipeline, the web app builds a feed on the first visit of the day (one vector query plus a few SELECTs, well within Vercel Hobby limits) and caches it in `feed_cache`; later visits that day are plain SELECTs. Same effect, and no feed logic duplicated in the pipeline.

This keeps the Supabase project active, which also stops the free tier from pausing it for inactivity.

## 6. Scoring

### 6.1 Interest match
`interest = cosine(v_interest, repo.embedding)`, rescaled to 0–1.

### 6.2 Skill match (Contribute mode)
`skill = Σ_lang share(lang in repo) · s(lang)`, where `s = 1` if in confirmed_skills, `0.5` if in want_to_learn (card gets a **Stretch** label), otherwise `0`.
A repo that matches interests strongly but has `skill < 0.3` is still shown occasionally as a stretch card, never hidden completely.

### 6.3 Project health and newcomer-friendliness
**Rule: missing evidence is not negative evidence.** A young project with no outside contributors yet scores *unknown*, not *bad*.

Signals (from the GitHub API for pool repos only; GH Archive no longer carries them, see §4):
- `activity`: push days and merged PRs in the last 30 days.
- `maintainer_response`: median time from an *outside* user's issue or PR to the first response from someone with write access (OWNER/MEMBER/COLLABORATOR): a comment, a review, or the item being merged or closed. Bots are neither outsiders nor maintainers. Unanswered items older than 14 days count as 14 days. Measured on the latest 30 PRs and 30 issues, last 180 days; refreshed every 14 days, best-ranked repos first, 20-minute nightly budget (~1,000 repos).
- `outside_pr_review_rate`: share of outside PRs that got a review or comment (merged *or* closed with feedback counts as engaged; ignored PRs count against).
- `outside_pr_merge_rate`.
- `approachability`: codebase size (smaller is easier) and how complete the README is.
- `tone`: an LLM looks at the last ~5 maintainer replies to outside users (friendly / neutral / dismissive). Done during the issue-scoring pass, no extra calls.
- Small **bonus only**: has CONTRIBUTING.md, has good-first-issue / help-wanted labels. **Never a penalty when missing.**

Shrink toward a prior so that small samples don't produce extreme scores:
`metric_shrunk = (k·prior + n·observed) / (k + n)` with `prior = 0.5`, `k = 5`, where `n` = number of outside interactions.

**Early project** = fewer than 150 stars *and* either younger than 30 days *or* < 5 outside interactions. (Tightened from user feedback: a 46k-star repo got it, then "< 1,000 stars, < 120 days" covered half the pool, which leans young because discovery follows recent pushes; now about 15%.) These get an **"Early project"** badge, and their health score uses only `activity`, `maintainer_response` on whatever exists, `tone` and `approachability`. Contributor stats are ignored. Some users will specifically prefer these: in a small project a contribution is more visible and gets reviewed faster.

### 6.4 Issue scoring (LLM, Contribute mode)
**Don't depend on labels.** Many good issues in young repos have none. For each candidate issue, the LLM returns JSON:
```json
{"scope": 1-5, "clarity": 1-5, "codebase_knowledge_needed": 1-5,
 "skills": ["python", "react", ...], "summary": "one line", "is_actionable": true}
```
- Model: Groq free tier; the pipeline picks the Qwen model the key can use (Qwen 3.8 27B as of Dec 2026) unless `LLM_MODEL` is set. Budget 190K tokens/day (Groq allows ~200K), paced at 5K tokens/minute; when it runs out the rest is scored the next night. Candidate repos: for each onboarded user, the 100 nearest pool repos they haven't already seen or acted on, taken from the nearest 300 with **repos in languages the user writes first** (interleaved across users). Up to 8 eligible open issues each, **newcomer-labelled ones first** (good first issue, beginner, easy, help wanted, docs; fetched with a separate label query so they aren't missed among the 20 most recent).
- Put **5–10 issues in one call** (title + first ~800 chars of body + label names + comment count). Validate the JSON, retry once, and skip on failure.
- Skip issues that are assigned, have an open linked PR, are older than 1 year with no activity, or are discussions/questions (`is_actionable=false`).
- `issue_score = mean(scope_small, clarity, 6 − codebase_knowledge_needed) / 5`.
- **Level filter:** for each issue, take the user's level for the issue's main skill (§3, Step 2). Hide issues above that level's max `codebase_knowledge_needed`. Rank issues **at** the level slightly above easier ones, so Strong users don't get only trivial fixes.

### 6.5 Final ranking
- **Use mode:** `score = 0.6·interest + 0.25·quality + 0.15·freshness`, where `quality` = normalized log star velocity plus README completeness.
- **Contribute mode:** `score = interest^0.7 · max(skill, stretch_floor) · health · best_issue_score`. `stretch_floor` = 0.15; at most 3 Stretch cards in any run of 20; issues within one knowledge point of the user's max get a +0.08 rank bonus. Users who skipped the skills step are treated as Learning in their detected languages.
- Exclude repos already seen, dismissed, or owned by the user. Diversify the top 20 with **MMR** (λ = 0.7) so the feed isn't 20 near-identical repos.
- **Feed preferences** (Settings, added after first user feedback):
  - **Project language:** each repo's README language is detected (script + English-stopword heuristic). Feeds and the swipe round are **English-only by default**; users can add Chinese, Japanese, Korean, Russian or other.
  - **Platform:** repos clearly tied to one desktop OS (e.g. "menu bar app for macOS") are hidden unless it's the user's OS. Defaults to the browser's OS; libraries and cross-platform tools always show.
  - **Discovery:** Popular / **Balanced (default)** / Hidden gems subtracts `w · min(log10(1+stars)/5, 1)` from the Use score (w = 0, 0.12, 0.3), so famous repos don't crowd out smaller ones.
- **README preview:** clicking a card opens the repo's README in a side panel (raw CDN, cached, sanitised), with links to GitHub and the project's site.
- Every card has a one-line reason built from the strongest factors. The day's ranking (up to 200 repos) is cached as ids only; cards are filled in a page at a time, and only delivered cards count as "already seen" for later days. At most 3 Stretch cards in any run of 20.

### 6.6 Feedback
Buttons: **Save**, **Not interested**, **Contributed / opened PR** (strong positive), and an optional "why not" (topic / language / too hard / inactive).
Update the interest vector (Rocchio): `v ← normalize(v + 0.1·saved − 0.05·dismissed)`, one feedback at a time, nightly; "opened a PR" counts +0.2. *Why not* effects: **topic** also subtracts 0.05·(the user's chip nearest that repo); **language** multiplies that language's scores by 0.85 per answer; **inactive** (2+ answers) hides repos without a push in 30 days; **too hard** feeds the level suggestion. The "why not" reasons adjust topic and skill weights directly. If "too hard" comes up ≥ 3 times for one skill, or ≥ 3 saves are above that skill's level, suggest a level change (never apply it automatically).

## 7. Data model (Supabase, pgvector, RLS on everything)
- `profiles` (id = auth uid, github_login, mode, created_at)
- `user_interests` (user_id, chips[], free_text, interest_vec vector(384), updated_at)
- `user_skills` (user_id, detected_stack jsonb, confirmed boolean)
- `user_skill_levels` (user_id, skill text, level smallint 1–3, kind 'confirmed' | 'learning', updated_at). Primary key (user_id, skill).
- `repos` (id, full_name, description, primary_lang, langs jsonb, stars, star_velocity_30d, created_at, pushed_at, is_early boolean, embedding vector(384), readme_hash, topics text[]), plus pipeline bookkeeping: node_id, star snapshots (`star_days`/`star_counts`), `push_dates`, `pool_door`, `pool_priority`, `review_flag`, `verified_at`. See `supabase/migrations/`.
- `repo_checks` (id, checked_at, outcome): repos turned away recently, pipeline-only.
- `pipeline_runs` (window covered, status, stats): pipeline-only run log.
- `repo_health` (repo_id, activity, maintainer_response_h, outside_review_rate, outside_merge_rate, approachability, tone, n_outside, health_score, computed_at)
- `issues` (id, repo_id, number, title, url, updated_at, scope, clarity, knowledge_needed, skills text[], summary, issue_score, scored_at)
- `feedback` (user_id, repo_id, issue_id nullable, action, reason, created_at)
- `feed_cache` (user_id, mode, items jsonb, shown_ids, generated_at): `items` is the day's ranking as `{id, l: language, t: topics, s?: stretch, i?: issue ids}`, kept small on purpose (500 MB free tier).
- `show_hn` (hn_id, full_name, repo_id, title, points, comments, posted_at): Show HN posts with a GitHub repo; `repo_id` 0 = not found on GitHub.
- `topic_chips` (id, label, description, sort, embedding): onboarding chips, synced and embedded by the pipeline from `packages/core/chips.ts`.
- Onboarding storage details: `user_interests` also keeps `swipes` and `starred_repo_ids` (GitHub ids read once at sign-in); `user_skills` keeps `want_to_learn` and `imported_at`. Free text is embedded by the `embed` Edge Function (gte-small, max 4 texts per call because of the free tier's CPU limit).
- Indexes: HNSW on `repos.embedding`; btree on everything that gets filtered.

## 8. Free-tier budget
| Resource | Limit (check current values) | Plan |
|---|---|---|
| Supabase DB | 500 MB | ~30k repos × (1.5 KB vector + ~1 KB metadata) ≈ 75 MB; issues capped at ~50k rows; no raw events. Raise the pool cap only after measuring. |
| Supabase inactivity pause | Free projects pause after ~1 week idle | The nightly pipeline writes daily, which keeps it active. |
| Vercel Hobby | Short functions, cron at most once a day | No heavy work in the web app. The Vercel cron is not used (Actions handles scheduling). |
| GitHub Actions | Free for public repos; 6 h per job | Nightly job ≈ 15 min search + screen, ≤ 60 min commit-history budget, a few minutes of embedding. Under ~1.5 h. |
| GitHub API | 5,000 req/h REST, 5,000 points/h GraphQL, 30 searches/min, plus a cap on GraphQL server time | Measured: screening 30 repos ≈ 1 point; history for 10 repos ≈ 1 point but ~2 s of server time, so history is time-budgeted, not point-budgeted. Only fetch new or changed data. |
| Groq (Qwen) | ~1,000 req/day, ~200K tokens/day, ~8K tokens/min | Tokens per day is the real limit: ~100 batched calls ≈ 1,000 issues/day. Cache forever until the issue changes. Throttle to stay under TPM. |
| Gemini Flash-Lite (fallback) | ~500 req/day free | Only used when Groq returns 429 or errors. |

## 9. Build order (MVP first)
1. Repo skeleton (`web/`, `supabase/`, `pipeline/`), Supabase project, GitHub sign-in working, deployed to Vercel.
2. Pipeline v0: discover via GitHub search → candidate pool → READMEs → embeddings. Run manually (`nightly` workflow, manual trigger).
3. Onboarding: chips + swipe + free text → interest vector. Skills screen.
4. Use-mode feed (interest + quality + MMR), cards with reasons, Save / Not interested.
5. Health metrics + Early project badge.
6. LLM issue scoring + Contribute-mode feed.
7. Feedback learning (Rocchio, difficulty tracking), precomputed `feed_cache`, nightly schedule.
8. Polish: empty states, re-run onboarding, settings to edit skills and interests.

**Not in MVP:** email digests, social features, private repos, an in-app issue client, mobile app.

## 10. Open questions (ask me before deciding)
- ~~Final project name~~ Decided: **forklabs**, served at https://forklabs.vercel.app (no custom domain yet).
- Whether non-logged-in visitors get a generic demo feed.
- Topic chip list (above is a first draft).

## 11. UI and visual direction
Reference screenshots are in `docs/design-refs/`. They show a **shared style**, not a single page to copy. Take the patterns below, mix them, and make something of our own.

### Overall look
- **Dark by default.** Near-black background (#0B0B0C–#141416), surfaces one step lighter (#18181B), text off-white (#EDEDED), secondary text grey (#8A8A8F).
- **One accent colour** used sparingly, for glows, active states and the "why this repo" highlight. **Decided: forklabs blue (#337AFF)** (replaced terminal green #3DDC97, Nov 2026). Purple/blue gradient glows are fine for hero art only.
- **Lots of empty space.** Few elements per screen, centred hero layouts.
- **Optional light theme** later, in the softer and more playful style of the language-app reference (pastel gradient background, floating 3D tiles). Not in the MVP.

### Brand
- **Mark:** three faceted blades around a hollow hub, each blade's tip split in two (abstract, rotational, the fork in every blade). Blue `#337AFF` mark on dark; cream `#FBF2EC` mark on a blue tile for the app icon/favicon; near-black on light. Corners softened. Assets in `docs/brand/`.
- **Wordmark:** lowercase `forklabs` in **Martian Mono** 500, tracking −5%. Martian Mono is for the wordmark only; UI text stays Geist / Geist Mono.

### Typography
- Large, tight, bold sans for headlines (Geist or Inter, 600–700, letter-spacing −2%). Short, punchy two-line headlines ("Find projects worth your time.").
- **Small uppercase monospace labels** (Geist Mono / JetBrains Mono, 11–12 px, letter-spacing +8%) for section kickers, card titles, metadata and buttons like `TRY IT →`. This is the "dev tool" signature of the references.
- Body text 14–16 px, grey, short lines.

### Components
- **Nav:** minimal, centred links, logo on the left, one pill button on the right ("Sign in with GitHub").
- **Buttons:** pill-shaped. Primary is white with black text; secondary is outlined with a 1 px border. Monospace ghost buttons with a thin border for small actions.
- **Grid sections:** feature cards separated by **1 px hairline borders** (not shadows) inside one big outlined frame, each with a small abstract line or grid illustration in the accent colour. Use this on the landing page to explain Use vs Contribute, health scores, early projects.
- **Repo cards (main feed):** dark surface, hairline border, small **clipped corner** detail, monospace uppercase repo name, one-line description, a "why" line in the accent colour, metadata chips (language · last active · maintainer response). The **Early project** and **Stretch** badges are small mono pills. Shown one at a time in the swipe deck (§2) with Previous / Not for me / Save / Next buttons under it; a "Save" or "Not for me" stamp appears while dragging. The Saved tab is a grid of 2–3 columns on desktop, 1 on mobile.
- **Issue rows (Contribute mode):** inside the repo card, a compact list styled like a terminal or code block (monospace, line-separated), showing difficulty as 1–5 small squares under a "Difficulty" column heading (hover explains it).
- **Auth / onboarding:** **split screen.** Left: a compact dark form card. Right: a big headline plus an illustration. Onboarding steps live in the left card with a mono step counter (`02 / 04`).
- **Swipe step:** cards stacked in the centre, keyboard shortcuts (← / →) shown as small mono keycaps.
- **Skill level step:** each skill is a row with a 3-way segmented control (Learning / Comfortable / Strong), with the "what you can do" text under the selected option.

### Hero and illustrations
- **Landing hero:** headline + one CTA, with a **3D-looking cluster of floating abstract objects** under it (glowing glassy shapes, isometric blocks, code brackets `{ }`, git-branch shapes, terminal windows) with a soft coloured glow behind them. Done in SVG/CSS or a simple Three.js scene, not stock images.
- **Isometric line or block illustrations** (thin strokes, a couple of accent-coloured dots and connecting lines) for the auth screen and empty states, e.g. repos as blocks connected by contributor lines.
- **Don't use real company or brand logos** (including programming-language logos) as decoration. Use abstract shapes, or plain text labels for languages.
- Subtle motion only: slow float on hero objects, a soft glow on hover, cards fading in. Respect `prefers-reduced-motion`.

### Quality bar
- Must look good at 375 px wide (mobile) and on desktop.
- WCAG AA contrast for all text (the grey secondary text must still pass on the dark background).
- Every screen has designed empty, loading (skeleton cards) and error states.
