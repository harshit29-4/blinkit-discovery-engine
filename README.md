# Blinkit Discovery Engine

An AI-powered research engine that analyses public user feedback about Blinkit at scale (Play Store, App Store, Reddit, YouTube, forums). It explains why quick-commerce shoppers keep buying from the same categories, and what would get them to try new ones.

**Status:** all parts built. The engine is live at https://blinkit-discovery-engine-six.vercel.app and the MVP, "Will it suit you?", at https://will-it-suit-me.vercel.app.

- Deck, interviews, architecture and the MVP now live in [harshit29-4/will-it-suit-me](https://github.com/harshit29-4/will-it-suit-me) (moved 1 Dec 2026):
  - Deck (10 slides): [NL Blinkit.pdf](https://github.com/harshit29-4/will-it-suit-me/blob/main/deck/NL%20Blinkit.pdf)
  - Interviews (6) and their verdicts: [v9-summary.md](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/interviews/v9-summary.md)
  - Architecture: [part1-architecture.md](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/part1-architecture.md)
- Interviews (6) and verdicts, as pages on the engine site: https://blinkit-discovery-engine-six.vercel.app/interviews (Markdown in `web/content/interviews/`, copied from the will-it-suit-me repo's `docs/`)
- Walkthrough: [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md)
- MVP code: [harshit29-4/will-it-suit-me](https://github.com/harshit29-4/will-it-suit-me) (moved out of this repo's `mvp/` folder on 1 Dec 2026)

Stack: Python · GitHub Actions · Groq · Supabase (Postgres + pgvector) · Next.js on Vercel. Free tiers only.
