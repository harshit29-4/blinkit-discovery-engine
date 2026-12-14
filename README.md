# Blinkit Discovery Engine

An AI research engine that reads public feedback about Blinkit (Play Store, App Store, Reddit, YouTube) and explains why quick-commerce shoppers keep buying from the same categories, and what stops them from trying new ones.

**Live:** https://blinkit-discovery-engine-six.vercel.app

Built for Part 1 of a NextLeap PM case study. The goal is to raise the share of monthly active customers who buy from at least one new category each month. The deck, the user interviews and the MVP are in a separate repo, [will-it-suit-me](https://github.com/harshit29-4/will-it-suit-me).

## What it answers

The brief's eight research questions are one click away on the **Ask** page. Some examples:

- Why do users keep buying from the same categories?
- What stops them from exploring new ones?
- How do they discover products today?
- What do they need to know before trying a new category?
- Which segments are more likely to experiment?

## How it works

| Step | What happens | Where |
|---|---|---|
| 1. Collect | Hourly pulls from Play Store (English and Hindi), App Store, 16 Indian subreddits and YouTube comments, all stored in one shape with anonymised authors | `pipeline/engine/collectors/`, `.github/workflows/collect.yml` |
| 2. Screen and tag | A free keyword screen, then an AI relevance check, then AI tagging against a fixed list of barriers, categories and needs. Every tag needs a supporting quote that appears word for word in the original. Hindi and Hinglish entries get a checked English translation | `pipeline/engine/ai/`, `web/lib/taxonomy.json` |
| 3. Find themes | Tagged entries are embedded, grouped (UMAP + HDBSCAN), counted in code, then named by AI from their most central quotes. Near-duplicate themes are merged | `pipeline/engine/ai/themes.py` |
| 4. Answer questions | On the **Ask** page, an AI agent looks up the evidence with read-only database tools and answers with cited entries. Code checks every citation and every number before the answer is shown | `web/lib/agent/`, `web/app/api/ask/` |

Models: Groq (gpt-oss-20b, gpt-oss-120b, qwen3.8-27b) for the pipeline; Gemini 3.5 Flash-Lite answers questions first, with Groq as a backup. Everything runs on free tiers.

## How the quality is checked

The **Validation** page shows these, computed in code from stored data:

- **Cross-model agreement:** a second model family re-tags a 10% sample (Cohen's κ per field).
- **Stars vs sentiment:** AI sentiment compared with the reviewer's own star rating.
- **Grounding:** every supporting quote must be verbatim; quotes that fail are never shown.
- **Keyword recall:** a 5% control sample estimates how much relevant feedback the keyword screen misses.
- **Stability:** a fixed panel is re-tagged weekly.
- **Translation:** a second model scores each translation.
- **Answer checks:** citations valid, numbers traced to the data, and a support score from a judge model of a different family.
- **Human check:** the engine's six hypotheses were tested in six user interviews. The engine got the scale of complaints right, but read post-purchase complaints as barriers to trying. Return fear (H1) was contradicted.

The site also shows its own blind spot. Public reviews come mostly from people who already bought, so they say little about how people discover a category, or why non-buyers stay away.

## Website

| Page | What it shows |
|---|---|
| Overview | Totals by source, rating mix, daily volume, and the "written reviews skew negative" note |
| Ask | The insight engine: questions answered with cited evidence and check results |
| Themes | The current themes with their size, share, top barriers and quotes |
| Evidence | Every entry, with search, filters and its AI tags |
| How it works | The pipeline with live counts per stage and model usage |
| Validation | The quality checks above |
| Health | Every run, with per-source results |

## Repo layout

| Folder | What's in it |
|---|---|
| `pipeline/` | Python: collectors, AI stages, themes, validation metrics, tests |
| `web/` | Next.js website and the Ask agent (deployed on Vercel, root directory `web`) |
| `supabase/migrations/` | Database schema, public views and agent tools (Postgres + pgvector) |
| `.github/workflows/` | Scheduled collection, analysis and daily themes; tests on every push |
| `docs/` | [WALKTHROUGH.md](docs/WALKTHROUGH.md) (how everything works and why), [ask-test-plan.md](docs/ask-test-plan.md), design notes |

## Run it

From `pipeline/` (one-time: `python -m venv .venv`, then `.venv\Scripts\python -m pip install -r requirements-dev.txt`):

```powershell
.venv\Scripts\python -m pytest                                                # unit tests, no network
.venv\Scripts\python -m engine collect --source all --mode backfill --max 200 # small test pull to local SQLite
.venv\Scripts\python -m engine summary                                        # counts per source
```

Website: `npm --prefix web install`, then `npm --prefix web run dev` (needs `web/.env.local` with `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`).

Keys go in `.env` at the repo root (never committed); `.env.example` lists every variable. Full setup, including Supabase and Vercel: [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md).
