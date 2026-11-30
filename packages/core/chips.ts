/**
 * Topic chips (SPEC §3, Step 1). Descriptions are embedded with gte-small, so they're written
 * the way a README would describe such a project, not as marketing copy.
 * Keep `public.topic_chips` in sync (supabase/migrations/*_topic_chips_seed.sql).
 */
export type TopicChip = { id: string; label: string; description: string };

export const TOPIC_CHIPS: readonly TopicChip[] = [
  { id: "dev-tools", label: "Dev tools", description: "Developer tools: linters, formatters, build tools, debuggers, code generators and editor plugins that make writing software faster." },
  { id: "cli", label: "CLI", description: "Command-line tools and terminal apps: fast utilities you run in a shell, TUIs, and scripts with flags and subcommands." },
  { id: "web-frameworks", label: "Web frameworks", description: "Web frameworks and libraries for building websites and web apps: routing, rendering, components, servers and APIs." },
  { id: "ml-ai", label: "ML / AI", description: "Machine learning and AI: training and running models, LLM apps and agents, inference engines, embeddings and datasets." },
  { id: "data", label: "Data", description: "Data engineering and analysis: ETL pipelines, dataframes, notebooks, visualization, scraping and data processing at scale." },
  { id: "games", label: "Games", description: "Games and game development: game engines, emulators, mods, game ports and tools for making games." },
  { id: "graphics", label: "Graphics / creative coding", description: "Graphics and creative coding: rendering, shaders, 3D, generative art, image and video editing tools." },
  { id: "self-hosting", label: "Self-hosting", description: "Self-hosted apps you run on your own server or homelab: Docker-ready services, dashboards, media servers and alternatives to cloud SaaS." },
  { id: "security", label: "Security", description: "Security tools: scanners, authentication, encryption, secrets management, pentesting and vulnerability research." },
  { id: "education", label: "Education", description: "Learning resources and educational software: interactive tutorials, courses, explainers and tools for teaching programming or science." },
  { id: "finance", label: "Finance", description: "Finance and money software: personal budgeting, accounting, trading tools, payments and financial data." },
  { id: "music-audio", label: "Music / audio", description: "Music and audio software: synthesizers, DAWs, audio plugins, music players, speech and sound processing." },
  { id: "mobile", label: "Mobile", description: "Mobile apps and frameworks for iOS and Android: cross-platform UI, native apps and mobile developer tooling." },
  { id: "systems", label: "Systems / OS", description: "Systems programming: operating systems, kernels, compilers, runtimes, drivers, embedded and low-level performance work." },
  { id: "databases", label: "Databases", description: "Databases and storage: SQL and NoSQL engines, ORMs, query builders, caches, search indexes and vector stores." },
  { id: "productivity", label: "Productivity", description: "Productivity apps: notes, task managers, calendars, knowledge bases, automation and desktop utilities." },
  { id: "science", label: "Science", description: "Scientific computing and research software: simulation, bioinformatics, physics, chemistry, astronomy and math libraries." },
];
