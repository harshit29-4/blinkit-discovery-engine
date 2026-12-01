# Walkthrough — Blinkit Discovery Engine

Your reference guide to how this project works and why it's built this way. It's updated as each piece is built, so sections marked _(not built yet)_ are placeholders.

## 0. The project in one minute

Blinkit wants more monthly active customers to buy from at least one **new category** each month. Before proposing anything, we built an engine that reads public user conversations (Play Store, App Store, Reddit). It tags them with an LLM (Groq), finds recurring themes, and has an **insight engine**: you ask a question (the 8 research questions are one click away) and an AI agent looks up the evidence and answers with checked numbers and cited quotes. It also measures how trustworthy those answers are, automatically, with no human in the loop.

- **Interview preparation (every how / why / which API, with model answers): `INTERVIEW-QA.md`, kept outside the repo in `Blinkit/02-private-research/`**
- Part 2 interview kit (hypotheses from the engine, screener, script, note template): [part2-interview-guide.md](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/part2-interview-guide.md)
- Part 2 interviews: [verdicts and findings (V9 summary)](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/interviews/v9-summary.md), with the six notes alongside
- Final 10-slide deck: [NL Blinkit.pdf](https://github.com/harshit29-4/will-it-suit-me/blob/main/deck/NL%20Blinkit.pdf)
- Architecture and decisions: [part1-architecture.md](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/part1-architecture.md)
- What we learned from other projects: [reference-review.md](reference-review.md)
- Repo: https://github.com/harshit29-4/blinkit-discovery-engine

## 1. Accounts and keys

| Service | Used for | Status |
|---|---|---|
| GitHub | Code, scheduled pipeline (Actions), secrets | ✅ repo created |
| Groq | All LLM calls | ✅ key in `.env`, tested |
| Supabase | Database, vector search, realtime | ✅ project `yauybsgfepcaakhcpugf` (Tokyo), migrations 0001–0002 applied, checks pass |
| Vercel | Hosting the website | ⏳ needed at deploy |

Keys go in `.env` at the project root (local, never committed) and later in GitHub/Vercel secrets. `.env.example` lists every variable.

### Setting up Supabase (~10 minutes, free)

1. **Create the project.** Sign in at https://supabase.com/dashboard (GitHub login is easiest) → **New project**.
   - Organization: your personal one, Free plan.
   - Name: `blinkit-discovery`.
   - Database password: click **Generate a password**, then **save it in your password manager** (you need it in step 4).
   - Region: **South Asia (Mumbai)**.
   - Leave the security options at their defaults (Data API on). → **Create new project**, then wait ~2 minutes.
2. **Project URL.** Click **Connect** at the top of the project (or **Project Settings → Data API**). Copy the URL that looks like `https://abcdefgh.supabase.co` into `.env` as `SUPABASE_URL=`.
3. **API keys.** **Project Settings → API Keys**.
   - Copy the **publishable** key (`sb_publishable_...`) into `SUPABASE_PUBLISHABLE_KEY=`. This one is safe in a browser.
   - Under **Secret keys**, reveal/copy the `default` secret key (`sb_secret_...`) into `SUPABASE_SECRET_KEY=`. It bypasses all security rules: never put it in the website or in chat.
   - If you only see "Legacy API keys" (anon / service_role), those work too: anon → publishable, service_role → secret.
4. **Database connection string** (only used to create tables from this computer). Click **Connect** → **Direct** tab → choose **Session pooler** (works on normal home internet, which is IPv4). Copy the URI. It looks like `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-1-ap-south-1.pooler.supabase.com:5432/postgres`. Replace `[YOUR-PASSWORD]` with the password from step 1 and paste it into `SUPABASE_DB_URL=`.
5. **Save `.env`** and tell Claude. It then runs (from `pipeline/`):
   ```powershell
   .venv\Scripts\python -m engine migrate           # creates the tables
   .venv\Scripts\python -m engine check-supabase    # verifies keys + security rules
   ```
   `check-supabase` confirms the secret key can write, the publishable key can read the public summary view, and the publishable key **cannot** read raw review rows. None of the checks print your keys.

If the password contains `@`, `:` or `/`, the connection string breaks. Reset it (**Project Settings → Database → Reset database password**) to one with only letters and numbers.

## 2. How data is collected

Code: `pipeline/engine/collectors/`. Every collector turns its source into the same `RawItem` shape (`pipeline/engine/models.py`): source, id, text, title, rating, date (always UTC), link, anonymised author, plus source-specific extras in `meta`.

| Source | File | How | Gotchas we hit |
|---|---|---|---|
| Play Store | `play_store.py` | `google-play-scraper`, newest first, for both the English and Hindi feeds | The library returns *local* time without a timezone, so we convert to UTC. See "Play Store: the 40-character rule" below |
| App Store | `app_store.py` | Apple's public RSS feed, 10 pages × 50 | Only the latest ~500 reviews exist, so frequent runs build up history. Times come with a US offset and are normalised to UTC |
| Reddit | `reddit.py` | Arctic Shift archive: search posts for "blinkit" in 16 Indian subreddits, then pull the comments of threads *about* Blinkit | See "Reddit: how we made it fast enough" below |
| YouTube | `youtube.py` | YouTube Data API v3 (free key `YOUTUBE_API_KEY`): 8 searches ("blinkit", "blinkit review", "… haul", "… vs zepto"…), then the comments (and replies) of videos whose **title** names Blinkit | See "YouTube: quota and what is kept" below |

### Play Store: the 40-character rule

Blinkit gets about **2,000 English Play Store reviews a day**, roughly 745,000 a year, and about 80% are one-liners like "good" or "nice". Storing all of that text would use a big share of Supabase's free 500 MB and add nothing to the analysis. So (decision 2026-11-23):

- Reviews of **40+ characters** are stored in full (`raw_items`) and analysed.
- Shorter ones become **rating-only rows** (`short_reviews`): a 63-bit hash of the review ID, the day and the star rating. No text. Rating statistics stay complete, and re-runs never double-count because the hashed ID is the primary key.
- If a review is later edited across the 40-character line, it moves tables, so it's never counted twice.

First live pull: 200 kept reviews against 1,025 short ones, and **76% of the short ones are 5★**. The written reviews we analyse lean much more negative than the overall user base. That's a bias the dashboard's bias panel must show ("reviews shout, they don't vote").

### Reddit: how we made it fast enough

The first full backfill was on track to take 3+ hours: after 32 minutes it had reached only the 3rd of 16 subreddits. The causes were measured from the run log:

| Problem (measured) | Fix |
|---|---|
| Every subreddit was searched in 13 fixed monthly windows, even small ones | **Adaptive windows**: search the whole 12 months in one request; only if the server says it's overloaded, split the window in half and try again (recursively, down to ~a week). Small subreddits now take 1 request |
| 72 overload retries, each waiting 5–75 s | A long window gets only one try before splitting (splitting is cheaper than waiting). Only short windows get the full retry-with-backoff budget |
| 60 of 162 threads only mentioned Blinkit in passing (title not about Blinkit). Fetching their comments cost 60 requests for 29 useful comments | Comments are fetched only for threads whose **title** mentions Blinkit. Passing-mention posts are still stored |
| Comment searches scanned from 2005 | They start at the thread's own creation time |
| A re-run re-fetched comments for threads it already had | Threads already stored and older than 7 days are skipped. A post is saved *after* its comments, so "post is stored" reliably means "its comments are stored" |

Every run reports `skipped_threads`, `reused_threads`, `failed_threads` and `failed_windows`. The cursor doesn't advance if anything failed, so gaps get retried.

**Second debugging round (2026-11-23): it's a per-IP rate limit.** Even with the fixes, searches started failing in under a second, even for tiny windows and even after waiting. Reading the response headers showed `x-ratelimit-reset` (seconds until the limit window resets). Cheap ID lookups still worked while searches didn't, so our IP had used up its search budget after the earlier heavy runs. You can't out-wait that inside one run, so the collector now works *across* runs:

- **Per-subreddit frontier**: each subreddit remembers how far back-to-front it has been fully searched (`reddit_sub:<name>` in `source_cursors`). The next run resumes there.
- **Saved as you go**: after each subreddit, the collector emits a `CursorAdvance` marker. The runner stores all buffered items *first*, then saves the frontier, so even a killed run keeps its progress.
- **Honours the server's reset time** (`x-ratelimit-reset`, capped at 65 s) instead of guessing with exponential backoff.
- **Stops early**: if 3 subreddits in a row make no progress, the run ends (`stopped_early`) instead of grinding for hours. The next hourly run, ideally from GitHub's IP, continues.
- A thread whose comments fail caps that subreddit's frontier before the thread, so it's found again next time.

**Two run modes** (`pipeline/engine/collect.py`):
- `backfill`: walk back to the start of the 12-month window. Done once.
- `incremental`: start from where the last run stopped (the per-source **cursor**, minus a 2-day overlap) and fetch only newer items. Runs hourly.

**Safety rules built in:**
- Re-running never duplicates anything: items are upserted on `(source, source_id)`.
- Progress is saved every 100 items, so an interrupted run keeps what it fetched.
- The cursor only moves forward after items are stored, and *not at all* if any search window failed. The next run retries that gap instead of skipping it.
- Each run is logged (`pipeline_runs`), including failed windows, which the Health page will show.
- Usernames are never stored, only a salted hash (`AUTHOR_HASH_SALT`).

**Storage** (`pipeline/engine/store/`): `local` is a SQLite file in `data/` for development, with no accounts needed. `supabase` writes the same tables to Supabase through its REST API. The schema is in `supabase/migrations/` (`0001_collection.sql`: raw items, cursors, run log; `0002_short_reviews.sql`: rating-only rows).

### YouTube: quota and what is kept (added 2026-11-24)

- **Quota:** the free key gets 10,000 units a day. A search page (50 videos) costs **100**; a page of 100 comment threads costs **1**. So searches are the expensive part: 8 queries × 2 pages = 1,600 units. Each run stops at **4,000 units** (`youtube_quota_per_run`), leaving room for button-started runs the same day. A quota error stops the source cleanly; the next run continues.
- **Which videos:** only videos whose *title* names Blinkit get their comments read. Videos that mention Blinkit only in the description (sponsor lines in recipe or haul videos) are skipped, because their comments are about the video, not Blinkit. Same idea as Reddit's "threads about Blinkit" rule.
- **First run vs later runs:** a query's first run searches by **relevance** across the 12-month window (YouTube returns only a few hundred results per search, so "newest first" would only reach back a few weeks). Later runs search **newest first** from that query's cursor (`youtube_q:<query>` in `cursors`), and re-read videos from the last 14 days because their comments keep growing.
- **What is kept:** comments and replies of 30+ characters ("nice video" and emoji-only comments are dropped), up to 200 per video (lowered from 400 after the first run: some Shorts had 400+ off-topic comments). Each item stores the video title as `post_title` (context for screening and tagging), the video id, channel and like count. Authors are stored as a salted hash of their channel id.
- **AI stages:** YouTube comments count as a discussion source with Reddit, sharing up to 40% of every relevance and tagging batch (`DISCUSSION_SOURCES` in `engine/ai/db.py`). Many are in Hinglish, which the translation check covers.
- **Cursor safety:** a query's cursor only moves past videos whose comments were all stored; if one video's comments fail, the next run reads it again. Videos with comments turned off are skipped and counted.

## 3. How the AI stages work (phase A)

Code: `pipeline/engine/ai/`. Run: `python -m engine analyse --stages screen,relevance,tag,translation --minutes 45`.
On GitHub, `.github/workflows/analyse.yml` runs this hourly at minute 40, time-boxed so runs never overlap.

| Stage | What | How | File |
|---|---|---|---|
| S1 Pre-filter | Language (en/hi/hinglish) + keyword screen; 5% control sample | Deterministic, free | `prefilter.py` |
| S2 Relevance gate | Is the entry about what/why people buy, categories, discovery, trust, habit, info needs, returns? | gpt-oss-20b, batches of 20 | `stages.py`, `prompts.py` |
| S3 Tagging + translation | Fixed-taxonomy tags, verbatim supporting quote, English translation | gpt-oss-120b, batches of 8 | `stages.py`, `prompts.py` |
| V8 Translation check | Does the English keep the meaning? | qwen3.8-27b (different family) | `stages.py` |

**Taxonomy:** `web/lib/taxonomy.json` is the single source of truth, read by both the pipeline and the website. Change a key → bump `PROMPT_VERSION`.

**Work queues:** Postgres functions (`ai_queue_*` in `supabase/migrations/0004_ai_tagging.sql`) hand out unfinished work in md5 order, which spreads it across months and sources, so a partial run is still representative. A failing item is retired after 3 attempts.

**Checks built in:**
- **V3 grounding:** the supporting quote must appear verbatim in the original (case, whitespace and curly quotes ignored). Ungrounded answers get one retry; quotes that still fail are never shown.
- **V4 schema:** values outside the taxonomy are discarded and counted (`schema_drops`).
- **V6 keyword recall:** the 5% control sample goes through the relevance gate too, so the How-it-works page can estimate how much relevant feedback the keyword screen misses.
- **V8 translation:** translations that fail the second model's check are kept for counts but never shown or quoted. In testing it correctly failed "fat bhi gaya" → "the fat is gone"; it actually means the packet tore.

**Groq free-tier lessons (all handled in `engine/ai/groq.py`):**

| Limit | How we found it | Handling |
|---|---|---|
| 8,000 tokens/minute per model | Response headers | Waits for the announced reset before a call that wouldn't fit |
| 1,000 requests/day per model | Response headers | Stops the stage cleanly near the end; next run continues |
| **qwen: 1,000 *output* tokens/minute** (not in headers) | A 429 saying "Request too large … OTPM" | Raised immediately (`RequestTooLarge`), no pointless waiting. Tagging moved to gpt-oss-120b (~1,400 entries/hour vs ~300); qwen does the low-output checks |
| Daily token cap | Shows up as a 429 "per day" | `BudgetExhausted`: the stage stops; others continue |

**Confirmed Groq free-tier limits (from the Groq console, 2026-11-24):**

| Model | Requests/min | Requests/day | Tokens/min | Tokens/day | Our use |
|---|---|---|---|---|---|
| openai/gpt-oss-120b | 30 | 1K | 8K | **200K** | tagging, theme naming, stability |
| openai/gpt-oss-20b | 30 | 1K | 8K | **200K** | relevance gate |
| qwen/qwen3.8-27b | 30 | 1K | 8K | **200K** (+ 1K *output* tokens/min, not shown in the console) | translation check, cross-check |
| openai/gpt-oss-safeguard-20b | 3 | 1K | 2K | 200K | not used (too slow) |
| allam-2-7b | 30 | 7K | 6K | 500K | not used (small, Arabic-focused; would need a quality test) |

**Daily budget at these limits** (tokens per entry measured on real runs): relevance ≈ 2,300 entries/day, tagging ≈ 500 entries/day (≈ 4.7k tokens per 12-entry call, including the model's reasoning). Tagging is the bottleneck. One daily run of ~100 minutes uses each model's full allowance (8k tokens/minute → ~25 minutes per 200k tokens, plus waits).

**Scheduling (decision 2026-11-24):** one daily pipeline run (`.github/workflows/daily.yml`, 02:23 IST): collect, then all AI stages, plus runs on request (Actions → daily → Run workflow, or `gh workflow run daily.yml`). Hourly runs were dropped. GitHub's scheduler delayed or skipped most of them, and because AI output is capped per day they added moving parts without adding output. `collect.yml` and `analyse.yml` remain for manual runs of individual parts.

**Prompt iterations (documented because they changed results):**
- `rel-v2`: v1 rejected product return/exchange complaints as "support only". Return policy is part of the risk of trying a new category, so it now counts as relevant (14 of 15 such entries flipped).
- `tag-v2`: v1 guessed a funnel stage from generic praise ("good products" → repeat). Now "none" unless the text describes the stage.
- `tag-v3` + `cross-v2`: the first cross-model scores for funnel stage and behaviour were weak (κ ≈ 0.2), partly because the cross-checker got shorter definitions than the tagger. Both prompts now share `core_field_rules()` verbatim, with explicit definitions for every behaviour and funnel-stage value. Migration 0009 makes the queues re-tag and re-check outdated entries first, and validation scores **only pairs on the current versions** (recorded in the metric's details), so the score measures the models, not the wording.

### The learned screen (added 2026-11-24)

**Problem.** The keyword pre-filter was measured (V6, control sample) to reach only **~28%** of relevant feedback: 37% of the entries it skipped were judged relevant by the AI gate, against 64% of the ones it kept. Keywords simply miss how people actually write.

**Fix.** A small classifier learns what the AI gate considers relevant, and reads everything the keywords skipped (`engine/ai/learned_screen.py`, stage `rescreen`):
1. Every run, it takes up to 4,000 entries the relevance gate has already judged (a random sample, read in pages because the database API returns at most 1,000 rows per call) and embeds them with **gte-small** (local, no API).
2. It trains a **logistic regression** on those embeddings (relevant vs not), with balanced class weights.
3. It measures itself with **5-fold cross-validation**, especially on the control sample (entries with no keyword hit), and stores the result in `ai_state.learned_screen`.
4. It scores every skipped entry not yet scored; those at **0.5 or above** move from `excluded` to a new pool, **`promoted`**, which the relevance gate already reads. The control sample is never scored or moved, so it keeps measuring recall honestly.

It uses **no AI tokens** (CPU only) and runs in its own lane, in parallel with the Groq lanes, so promoted entries can reach the gate in the same run. It stops after 40 minutes to leave CPU for embeddings and themes.

**Experiment before building** (2,619 gate decisions): AUC **0.88**. On entries with no keyword hit, a 0.5 threshold sends 34% of them on, catching **71%** of the relevant ones at **77%** precision, better than the keywords' own 64%.

**First run:** all **84,997** skipped entries scored in 19 minutes on a laptop; **20,928** promoted. Overall recall (V6b on the Validation page) rose from **28% to 78%**. Measured on the control sample: the screen catches 69% of relevant non-keyword entries at 74% precision.

**Consequence to know:** the AI relevance gate is now the bottleneck (~18,000 keyword candidates plus ~21,000 promoted entries waiting, ~900 checked per day on the free tier). Entries are checked in a fixed random order across all pools, so the tagged set stays a random sample of everything relevant; it just grows gradually.

## 4. How tagging is used on the website

- **Evidence:** filter by AI-assigned barrier, category or funnel stage, or tagged entries only. Each tagged entry shows its AI analysis: sentiment, funnel stage, behaviour, barriers, categories, information needs, unmet need, the verified supporting quote, and a verified English translation for Hindi/Hinglish entries.
- **How it works:** the pipeline with live counts per stage, quality-check results and model usage (calls, entries, tokens; no prompt or response text is stored).
- **Health:** AI runs appear as "AI analysis" with per-stage results (e.g. "stopped: daily model limit reached").

## 5. How themes are found (phase B)

Code: `pipeline/engine/ai/embed.py`, `themes.py`. Daily workflow: `.github/workflows/themes.yml` (02:35 IST).

1. **Embeddings.** Every tagged entry is turned into a 384-number vector with **gte-small**, run locally with ONNX Runtime (free, CPU, ~1 ms per entry). Hindi/Hinglish entries use their verified English translation. Stored in pgvector (`item_embeddings`). `Supabase/gte-small` is the same model Supabase's edge runtime serves, so the phase D agent can embed questions identically.
2. **Clustering.** UMAP (8 dimensions, cosine, fixed seed) then HDBSCAN (min cluster ≈1% of entries). HDBSCAN leaves entries that fit no group as *unassigned* instead of forcing them into a theme; the Themes page reports how many.
3. **Statistics in code:** size, share, average rating, % negative, top barriers and categories, sources, monthly counts.
4. **AI naming:** gpt-oss-120b gets the statistics plus the 12 most central *verified* quotes and returns a name, a description, a kind (exploration barrier, habit, discovery, information need, general friction, positive experience) and which research questions the theme informs. The output is validated (kind and question ids must be valid). If a reply is malformed (invalid JSON, or no name or description), the call is retried once with a larger token limit; before this retry, one bad reply aborted the whole run, so no themes were published from 25 to 27 Nov 2026.
5. **Consolidation:** clustering can split one problem into near-duplicates (e.g. three separate "can't return or refund" groups). One call shows gpt-oss-120b every theme's name, description and top tags and asks which describe the *same problem with the same cause and product scope*; merged groups get their statistics, quotes and name recomputed. It's told to keep themes apart when category or cause differs. On 2026-11-24 it turned 9 clusters into 6 themes: the refund and expired-food duplicates merged, while produce freshness stayed separate from dairy/meat. Centre-to-centre similarity couldn't do this: duplicates scored 0.96, but so did unrelated themes.
6. **Snapshot + publish gate:** each run writes a new snapshot and publishes it only after every theme is named and every row is written, so the site never shows a half-built set. Old snapshots are kept, with the merges recorded in `params.consolidation`.

### Scale fixes (2026-11-24)

| Symptom | Cause | Fix |
|---|---|---|
| Stats views timed out right after migration 0010 | Adding the generated `fts` column rewrote `raw_items`, which reset the visibility map, so the covering indexes could no longer answer from the index alone | `VACUUM (ANALYZE) raw_items`: back to index-only scans. Do this after any migration that rewrites a big table |
| Site build failed again after the first YouTube collection (23,000 new rows) | Postgres only auto-vacuums after inserts of 20% of a table, so the new rows weren't marked visible and the stats views' index-only scans fell back to reading the table | `VACUUM (ANALYZE)`, and migration 0015 sets `raw_items` to auto-vacuum after 2% (~2,200 rows), so daily runs keep it current |
| Site build failed on `v_ai_funnel` (7 s) | The view scanned `item_screen` six times and `item_tags` five times | Migration 0014: one pass per table with `FILTER` (0.2 s) |
| Evidence "AI-tagged only" + keyword timed out | `ai_tagged` is computed from a left join, so the planner walked every keyword match looking for the few tagged rows | `v_evidence_tagged` starts from the 344 tagged entries (0.2 s); used whenever a tag filter is set |
| Vercel build failed: "statement timeout" | Dashboard views read every full review row (109k reviews + 368k ratings); public queries are limited to 3 s | Covering indexes (migration 0007): 3.4 s → 72 ms |
| Hourly AI run did no work (HTTP 500 on queues) | Queue functions sorted the whole backlog (1.3–4.6 s idle), over the 8 s API limit under load | Migration 0008: pre-filter reads from a bookmark; relevance/tagging walk an index on a stored random key (all queues < 0.5 s) |
| Whole tagging batch lost on "Failed to generate JSON" | gpt-oss-120b occasionally can't produce valid JSON for a batch | The batch is split in half and retried; only a half that fails again is penalised |
| ~370 entries tagged per day | Groq free tier caps each model at ~200k tokens/day | Batches of 12 (tagging) / 30 (relevance) and shorter outputs; the tagged set is a random sample at every point, with its margin of error shown on How it works |

## 6. How insights are generated: the insight engine (phase C)

Decision (2026-11-24): **no pre-written answers to every question.** The site has an **Ask** page instead: a chat where an AI agent answers questions about the feedback. Plan and decisions: [phase-c-plan.md](phase-c-plan.md).

**How one answer is made** (`web/lib/agent/`, `web/app/api/ask/route.ts`):

1. The question goes to **Gemini 3.5 Flash-Lite** (Google AI Studio, free tier, key `GEMINI_API_KEY`) with five **tools** it may call (tool calling, through Gemini's OpenAI-compatible endpoint, so the agent code is the same for both providers). If Gemini is overloaded, out of quota or slow (15 s timeout), the answer moves to Groq: **gpt-oss-20b**, then **gpt-oss-120b**, then **qwen3.8-27b**. The answer says which model wrote it and why. A short per-minute limit is waited out (twice at most). After 30 s the agent stops calling tools and writes its answer, so it finishes inside Vercel's 60 s limit.
   - *Why Gemini first (decision 2026-11-24):* it has its **own free allowance**, separate from the pipeline's Groq usage, so questions keep working on days the pipeline spends Groq's. Flash-Lite, not Flash: the free tier is reported at ~500 requests/day for Flash-Lite versus ~20 for Flash, and an answer takes 5–8 requests. Google doesn't publish these limits, so they are checked in AI Studio, not relied on. The model is pinned (`gemini-3.5-flash-lite`, not `-latest`) so it can't change underneath the checks.
   - *Gemini specifics:* its endpoint rejects `reasoning_effort` and `max_completion_tokens` (uses `max_tokens`), and its tool calls carry a `thought_signature` that must be sent back unchanged, which the loop does by passing tool calls back exactly as received. On launch day its free tier often answered "high demand" (HTTP 503), sometimes after 10+ s; a fast 503 (under 5 s) is retried after 2 s, since the backup models write weaker answers; a slow 503 or a timeout skips it for 2 minutes. If a Groq model's tool call breaks the tool schema (HTTP 400), the next model takes over instead of the answer failing.
   - *Why not qwen first (the original plan)?* qwen allows **8,000 tokens per minute**, and every agent round costs about 4,000. An answer needs 3–5 rounds within seconds, so qwen is refused on its second or third round. One judge call (~3K) does fit its minute, so qwen **judges** answers: a different company's model from the answerer (Google), which is a stronger check than a second model from the same family.
2. The tools are read-only database functions (migration 0010), callable with the public key:

   | Tool | What it returns |
   |---|---|
   | `research_topic` | The usual first call (added 2026-11-26): one call returns a count with filters, quotes from tagged entries, and quotes from a wide keyword search over all entries. Counts under 20 carry a "THIN" flag, and the result says the entries are mostly complaints from people who did buy |
   | `search_feedback` | Entries matching keywords (full-text index over all 109k entries) and/or AI-tag filters; tagged ones first. Each gets an id (E1, E2…) |
   | `count_feedback` | Counts and shares of tagged entries grouped by a field (barrier, category, segment, month…), with filters. **All arithmetic happens in SQL** |
   | `get_themes` | The current themes with statistics and one quote each |
   | `get_reliability` | The validation results, so the agent can warn when a field is weak (e.g. funnel stage) |

3. At most 4 rounds of tool calls (several tools per round), then the agent writes the answer, citing entries as `[E3]`.
4. **Checks before it's shown** (`web/lib/agent/checks.ts`, unit-tested in `web/tests/`, run with `npm test` in `web/`):
   - **Citations (code):** every cited id must be an entry a tool returned in this answer, and an answer that cites nothing although the tools returned entries fails too (it gets rewritten with citations).
   - **Numbers (code):** every number must appear in the retrieved data, allowing only for rounding (57% matches 0.5727; 197 matches only 197). Small whole numbers like "the top 3" are allowed as ordinary language.
   - **Support (AI judge):** qwen3.8-27b, a different model family, scores 0–1 how far the cited quotes and counts support the claims, and lists unsupported claims.
   - **Framing (code, added 2026-11-26):** an answer that says people "avoid", "rarely buy" or "choose not to buy" something gets rewritten. Reviews come mostly from buyers complaining, so they show what goes wrong for buyers, not why others stay away (the mistake the interviews found). Prompt rules alone didn't stop it.
   - If a code check fails, the agent gets **one rewrite**; anything still failing is shown with the answer, never hidden.
   - If a model writes a tool call out as text instead of an answer (qwen did this once), it is asked once more; otherwise the page says the engine couldn't finish, rather than showing the markup.
5. Citations the model writes in another form, such as "(E1)", a bare "E1" or a range "E1–E5", are rewritten to `[E1]` before the checks, but only for ids a tool returned; a tool name written as a citation is dropped. A weaker model citing this way used to lose all its evidence.
6. Results of every answer's checks (not the question or answer text) go to `chat_log`; the Validation page shows them as **V10**.

**Protection of the free allowance:** each visitor can ask 8 questions per hour and the whole site 60 per day (`chat_guard`); identical single questions are answered from a 24-hour cache (`chat_cache`). Only fully clean answers are cached: all code checks passed **and the judge flagged no claim**. (An answer with support 0.9 but one flagged claim was cached at first; it said habit entries were mostly from Reddit, which was a misread count. The rule was tightened and that entry deleted.) Flagged claims are always shown under the answer. The guard, cache and log functions accept only the **secret key**, which lives on Vercel as a server-only variable, so nobody can fill the cache with made-up answers. Visitors are identified by a salted hash of their IP; the IP itself is never stored.

**Budget per day:** Gemini Flash-Lite answers first from its own free allowance (~500 requests/day reported, about 60–80 answers). Groq is the fallback, with the pipeline stopping each Groq model at a cap counted over the last 24 hours from `ai_calls` (which the chat also writes to): gpt-oss-120b 150K (tagging), gpt-oss-20b 90K (relevance), qwen3.8-27b 60K (checks). That leaves ~110K of gpt-oss-20b and ~50K of gpt-oss-120b for answers when Gemini is unavailable, and qwen for the judge. Per minute, the pipeline also leaves qwen **4,000 of its 8,000 tokens/minute** free (`TPM_RESERVE` in `engine/ai/groq.py`) so judging works while the daily run is busy. The first daily run with these caps is the one after 2026-11-24; the run that day started before they existed and spent gpt-oss-20b and 120b fully.

**Tested on research questions 2, 3 and 6 (2026-11-24):** answers in 6–7 s. Q6 passed all checks (7/7 citations, 9/9 numbers, 100% support). Q3 ("how do users discover products") showed why the rules matter: only 2 of 344 tagged entries name a discovery channel, and the first version of the prompt let the model say "mainly re-ordering" from those 2. The prompt now requires it to call such evidence thin and to describe searched entries as examples, not as shares. The judge's first version saw no counts (the themes output filled its input), which scored a correct answer 0; counts now go first.

**Free-form questions fixed (2026-11-26).** The eight preset questions answered well, but typed questions often didn't. Tested live and locally with questions like "do ppl find new stuff thru the banners", "what do parents say about baby products" and "why don't people buy vegetables":
- One crashed: Gemini was overloaded, the gpt-oss-20b backup asked for 10 results where the schema allowed 8, and Groq's HTTP 400 failed the whole answer. Limits are now clamped in code, not in the schema, and a 400 moves to the next model.
- The backup models ran one narrow search and stopped. They wrote "(E1)" so no citations showed, said "mainly" from 3 entries, and cited off-topic keyword matches as "the entries that mention discovery". `research_topic` now gathers the same evidence whichever model answers.
- Complaints from buyers were presented as the reason people don't buy a category, which is the H1/H3 mistake the interviews found. The prompt, the tool result and the judge now all say this.
- Remaining limit: gpt-oss-20b, the first Groq backup, still sometimes words buyer complaints as "people rarely buy… because". Gemini and gpt-oss-120b follow the rule. Cached answers are keyed by prompt version (`PROMPT_VERSION`), so old answers aren't reused.

**Testing the engine:** [ask-test-plan.md](ask-test-plan.md) lists 21 answer-quality cases, 14 UI checks, 6 API checks and 2 operations checks, with results. The answer cases run with `npm run eval:ask` in `web/` (or `npm run eval:ask -- A4 A7` for some); they call the agent directly and use real AI quota, about 100 Gemini requests for a full run.

**Discussion-source quota:** Reddit entries were stuck behind 88,000 Play Store reviews in the AI queues (none tagged). Up to 40% of every relevance and tagging batch now comes from discussion sources (migrations 0010–0011), so questions about segments and discovery get Reddit evidence.

## 7. How quality is validated (phases A + B)

Code: `pipeline/engine/ai/validation.py`. Metrics are computed **in code** from stored data and appended to `validation_metrics` (history kept); the Validation page shows the latest of each.

| Check | Method | Shown as |
|---|---|---|
| V1 Cross-model agreement | qwen3.8-27b independently re-tags a deterministic 10% sample (sentiment, behaviour, funnel stage, categories, barriers) | Cohen's κ per field with the Landis–Koch reading; κ < 0.6 flagged "lower reliability"; raw agreement / Jaccard |
| V2 Stars | AI sentiment vs the reviewer's own stars (1–2 = negative, 4–5 = positive; 3-star, Reddit, neutral/mixed excluded) | % agreement + confusion counts |
| V3 Grounding | Supporting quote must be verbatim | % verified |
| V4 Schema | Raw model output re-validated against the taxonomy | % needing no correction |
| V6 Keyword recall | Control-sample relevance rate vs candidate relevance rate | Estimated % of relevant feedback the keyword screen captures |
| V7 Stability | Weekly: production tagger re-tags a fixed 100-entry panel | Exact agreement (sentiment, funnel stage), barrier overlap |
| V8 Translation | Second model family scores each translation | % passed |
| V9 Human | Part 2 interviews | Done: 6 interviews. H1 contradicted, H2 confirmed (narrowed to produce ripeness), H3 unclear, H4 confirmed for routine orders, H5 unclear, H6 confirmed. Notes and summary in [will-it-suit-me/docs/interviews](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/interviews/v9-summary.md); verdicts on the Validation page |
| V10 Answer checks | Every Ask answer: citations valid, numbers traced to the data, support score from a second model | % of answers passing, mean support score |

**Cohen's κ in one line:** how much two raters agree beyond what they'd agree by chance (1 = perfect, 0 = chance). For list fields it's computed per label (present/absent) and averaged over labels with enough examples.

### How the hourly run is organised (and why)

The first hourly run spent all 45 minutes on the relevance gate and never reached tagging, because stages ran one after another and the relevance queue was long. Groq's limits are **per model**, so stages now run in **parallel lanes, one per model**:

| Lane | Stages (in order) |
|---|---|
| gpt-oss-20b | relevance |
| gpt-oss-120b | tagging → stability |
| qwen3.8-27b | translation check → cross-check |

The pre-filter runs first. Embeddings, themes and metrics run last in reserved time. A downstream stage whose queue is empty waits (polling every 20 s) while its upstream stage is still producing work, instead of giving up.

## 8. The website

Code: `web/` (Next.js 16.4.6, App Router, TypeScript, Tailwind). Run locally: `npm --prefix web run dev` → http://localhost:3000. It needs `web/.env.local` with `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`; Vercel will get the same two.

| Page | What it shows | Data (public views, `supabase/migrations/0003_public_views.sql`) |
|---|---|---|
| Overview `/` | Totals, source table, star-rating mix (incl. short reviews), the **written-reviews-skew-negative bias note**, daily volume (last 90 days) | `v_source_counts`, `v_rating_mix`, `v_daily_volume`, `pipeline_runs` |
| Ask `/ask` | The insight engine: chat with the eight research questions as one-click prompts; each answer shows cited entries, check results and the steps taken | `/api/ask` → agent tools (`search_feedback`, `count_feedback`, `v_themes`, `v_validation`) |
| Evidence `/evidence` | Every analysable item: full-text search (word forms, "phrases"), source/rating/AI-tag filters, link to the original, 25 per page | `v_evidence`, or `v_evidence_tagged` when an AI-tag filter is set (no author info) |
| Health `/health` | **Run the pipeline now** button (passcode + 3-hour cooldown), every run with per-source results and recorded gaps; how far each source / subreddit has collected | `/api/run` (GitHub API), `pipeline_runs`, `v_cursors` |

**How it reads data:** server-side only, via Supabase's REST API with the *publishable* key (`web/lib/supabase.ts`). That key maps to the `anon` role, which can read only the public views and the run log. Raw rows and author hashes stay locked by Row Level Security.

**Caching (this Next.js version is different):** with `cacheComponents` on, every data read must either be cached (`'use cache'` + `cacheLife`) or sit inside `<Suspense>`. All reads in `web/lib/data.ts` use `cacheLife('minutes')`: fresh within ~1 minute, which suits a pipeline that writes hourly. Even "today's date" for the 90-day chart is computed inside the cached function, because reading the clock during rendering is flagged by the framework. The production build prerenders Overview and Health (revalidated every minute) and streams Evidence results per search.

**Design (redesigned 2026-11-24 to follow Blinkit's app):** the palette was read from blinkit.com's live CSS: white and `#F8F8F8` panels, `#E8E8E8` borders, `#1F1F1F` / `#666666` text, green `#0C831F` for actions, yellow `#F8CB46` for the hero and highlights, pale blue `#EDF4FB` and pale green `#F7FFF9` tiles. Blinkit's font ("Okra") is proprietary, so the site uses Plus Jakarta Sans, the closest free match. Layout patterns borrowed from Blinkit:
- a white sticky header with a big rounded **ask bar** (like Blinkit's "Search 'milk'"); it sends the question to the Ask page (`/ask?q=…`), which asks it once and then cleans the address;
- a **tab strip** on desktop and a **bottom tab bar** on phones (Home, Ask, Themes, Evidence, Learn), like the Blinkit app;
- Home: a yellow hero with the question box, the 8 research questions as **category-style tiles**, three coloured **banner cards** (Themes, Evidence, Validation) with live numbers, then "Data at a glance";
- every page has a one-line header and a **"How this works →"** link; all explanations live on How it works (4-step summary, section links, evidence-search tips, how the checks work, glossary), so the working pages stay short;
- Evidence: search bar first, the other filters folded under "More filters"; Themes: summary chips, two quotes per theme, "Ask about this theme".

There's no Blinkit logo (a yellow "D" badge instead), and the header and footer say it's an independent project, because brand colours make a site look official. Charts stay on the colour-blind-safe Okabe–Ito palette and state their numbers in text; light and dark mode; no text under 14px; checked at 375px phone width with no sideways scrolling.

**Production hardening (2026-11-23), tested against `next build` + `next start`, 42/42 checks passing:**

| Area | What's in place | How it was verified |
|---|---|---|
| Security headers | CSP (static-friendly, no nonces), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, HSTS; `x-powered-by` removed (`web/next.config.ts`) | Response headers checked; no CSP errors in the browser console; client navigation still works |
| Secrets | Only `SUPABASE_URL` + publishable key on the web side, read server-side only | Scanned built JS + HTML for every `.env` secret and the publishable key: none present |
| Hostile input | Search capped at 100 chars, regex-escaped, page clamped; firewall-blocked queries show a calm message; pages past the end offer "Go to the last page" | 14 edge cases (SQL-ish, `<script>`, regex chars, 5k chars, Hindi, emoji, bad page/source/rating…) render normally, never the error page |
| Database down | `app/error.tsx` shows "couldn't load its data" + Try again (HTTP 500); prerendered pages keep serving their last good copy | Ran a second production server pointed at a non-existent database |
| 404 | `app/not-found.tsx` with links back | `/definitely-not-a-page` → 404 |
| Accessibility | WCAG contrast fixed (dark-mode button was 2.2:1, now 7:1; chart colours ≥ 3:1), skip-to-content link, labelled charts, landmarks | Contrast computed for 22 colour pairs × 2 themes; accessibility tree inspected |
| Sharing / SEO | Title/description, Open Graph + generated preview card (`app/opengraph-image.tsx`), `robots.txt` (search-result URLs not crawled), absolute `metadataBase` from Vercel's production URL | Checked in HTML |
| Performance | Warm pages 2–30 ms; first-load JS 174 KB gzipped (React/Next runtime; our own client code is just the nav); DB queries 0.3–30 ms at ~14k rows | Timed 5× per page; `EXPLAIN ANALYZE` on Supabase |
| Freshness | Pages are cached and refresh in the background: new pipeline data appears within a few minutes | Watched run #3 appear on Health without a redeploy |

**Search detail (since 2026-11-24):** search uses Postgres full-text search on an indexed `fts` column: English word forms (`refund` finds refunds/refunded), whole words only (`pet` doesn't match "petty"), `"quoted phrases"`, `OR` and `-exclusions`. It replaced a regex search that took 1.4 s for common words. An exact count of a common word (30,000+ matches) takes seconds, so large result totals are the planner's estimate, shown as "About 30,851 results".

## 8b. Deployment (Vercel)

- Project `blinkit-discovery-engine` on the Hobby (free) plan, connected to the GitHub repo. **Every push to `main` deploys automatically**; nothing to run by hand.
- **Live URL: https://blinkit-discovery-engine-six.vercel.app**. The plain `blinkit-discovery-engine.vercel.app` belongs to someone else's project, so Vercel added `-six`.
- Settings (set with the Vercel CLI): Root Directory `web`, framework Next.js, Node `24.x`.
- **Function region `hnd1` (Tokyo)**, set in `web/vercel.json`. Vercel's default is Washington DC (`iad1`), but the database is in Tokyo, so every search crossed the Pacific twice. The search page took ~1.1 s live versus 30 ms locally. Running functions next to the database is Vercel's own recommendation; static parts are still served from the Mumbai edge.
- Environment variables (Production + Preview), piped from `.env` by the CLI and stored as hidden secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (pages); since phase C also `GEMINI_API_KEY`, `GROQ_API_KEY` and `SUPABASE_SECRET_KEY` (the Ask API: model calls, rate guard, cache), and `REFRESH_PASSCODE` + `GITHUB_DISPATCH_TOKEN` (the run button). All are read on the server only; none reach the browser.
- **Run button setup (one-time):** the passcode is generated into `.env` as `REFRESH_PASSCODE` (look it up there; it isn't in git). The GitHub token: github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token. Repository access: **Only select repositories** → `blinkit-discovery-engine`. Permissions → Repository permissions → **Actions: Read and write** (Metadata: read-only is added automatically). Expiration: up to a year. Paste it into `.env` as `GITHUB_DISPATCH_TOKEN=…`; it is then piped to Vercel. When it expires, the button says "GitHub refused to start the run"; make a new token the same way.
- Data freshness doesn't need redeploys: pages re-read Supabase in the background (about every minute, visible within a few minutes).
- Useful commands (from `web/`, after `npx vercel login`):
  ```powershell
  npx vercel@66.6.0 ls                       # recent deployments
  npx vercel@66.6.0 env ls                   # configured variables (values hidden)
  npx vercel@66.6.0 project inspect blinkit-discovery-engine
  ```

## 9. Running it yourself

From the `pipeline/` folder (one-time setup: `python -m venv .venv` then `.venv\Scripts\python -m pip install -r requirements-dev.txt`):

```powershell
.venv\Scripts\python -m pytest                                              # unit tests (no network)
.venv\Scripts\python -m engine collect --source all --mode backfill --max 200   # small test pull
.venv\Scripts\python -m engine collect --source all --mode incremental          # only new items
.venv\Scripts\python -m engine summary                                      # counts per source
```

`--store supabase` writes to Supabase instead of the local SQLite file (needs the Supabase keys in `.env`).

**On GitHub (automatic):** `.github/workflows/collect.yml` runs hourly (minute 17) with `--store supabase`, using the repo secrets `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `AUTHOR_HASH_SALT`. Start a one-off run (e.g. a backfill) from the repo's **Actions → collect → Run workflow**, or:

```powershell
gh workflow run collect.yml -f mode=backfill -f source=all
```

`tests.yml` runs the unit tests on every push that touches `pipeline/`.

## 10. Common problems and fixes

| Symptom | Cause | Fix |
|---|---|---|
| Reddit `Timeout. Maybe slow down a bit` (HTTP 422) | Arctic Shift is a free, volunteer-run service under load | Long windows are split; short ones retried with backoff. Persistent gaps show as `failed_windows` and are retried next run |
| Reddit backfill very slow | Server load varies a lot by time of day | Check `skipped_threads`/`reused_threads` in the run stats; re-running is cheap because stored threads are reused |
| Reddit `'after' must be a valid date` | ISO dates with fractional seconds are rejected | We send epoch seconds |
| Supabase `PGRST125 Invalid path` | `SUPABASE_URL` was pasted with `/rest/v1/` on the end, doubling the path | The code now strips that suffix automatically |
| `password authentication failed` although the password is right | The password contains `%`. Inside a connection *URL*, `%xx` is decoded as an escaped character, so a different password was sent | `migrate` splits the URL and passes the password exactly as written. Write passwords in `.env` as-is, never URL-encoded |
| `(ECIRCUITBREAKER) too many authentication failures` | Supabase's pooler locks out logins for a while after repeated failures, even correct ones | Don't retry logins in a loop (`migrate` tries once). Wait ~10 minutes |
| Login works on one try and fails on the next, right after a password reset | The new password reaches the pooler's servers one by one | Wait a few minutes; try once |

## Glossary

- **RAG**: retrieval-augmented generation. The model answers only from retrieved reviews and cites them.
- **Embedding**: a list of numbers that captures a text's meaning, so similar reviews end up close together.
- **Cursor**: the newest timestamp a source has been collected up to; incremental runs start from it.
- **Upsert**: insert a row, or update it if it already exists, so re-runs never create duplicates.
- **Cross-model agreement**: two different AI models tag the same review without seeing each other's answer. Where they agree, the tag is more trustworthy; where they don't, it gets flagged.
- **Cohen's κ (kappa)**: agreement between two taggers, corrected for chance. 0.6+ counts as substantial.
- **Grounding**: checking that every quote the AI cites really exists in the source text.

## Roadmap: what would make it better (as of 2026-11-24)

| Priority | Phase | Why | Effort |
|---|---|---|---|
| ✅ | **Raise keyword-screen recall**: done 2026-11-24 with the learned screen (28% → 78%) | | |
| 1 | **Relevance-gate throughput**: ~39,000 entries wait for the AI gate at ~900/day. Options: use the learned screen's high-confidence scores (≥ 0.9 or ≤ 0.1) to skip the gate for clear cases (needs a measured error rate first), or run the gate on Gemini's spare quota | The tagged sample grows slowly | Medium |
| 2 | **Grow the tagged sample** using the Gemini quota for tagging on days the chat is quiet, or batch more entries per call | 442 tagged entries means ±4.7-point margins; segment and discovery questions need more | Small–medium |
| ✅ | **Part 2 interviews (V9)**: done, 6 interviews; [summary and notes](https://github.com/harshit29-4/will-it-suit-me/blob/main/docs/interviews/v9-summary.md) in the MVP repo; verdicts on the Validation page | | |
| 4 | **Semantic search for the Ask agent** (embeddings already exist for tagged entries; extend to all relevant ones) | Keyword search misses paraphrases ("stale", "not fresh", "old stock") | Medium |
| 5 | **Fix weak tags**: rewrite funnel stage and category behaviour definitions with examples, or drop them in favour of reliable fields | κ 0.2–0.3: not usable for decisions | Small |
| ✅ | **Part 4 MVP built**: Blinkit-style app concept "Will it suit you?" at https://will-it-suit-me.vercel.app (code in its own repo since 1 Dec 2026: [harshit29-4/will-it-suit-me](https://github.com/harshit29-4/will-it-suit-me); its database tables are in this project's Supabase; their migrations, 0018 and 0019, moved with it) | | |
| ✅ | **Deck**: the 10-slide [NL Blinkit.pdf](https://github.com/harshit29-4/will-it-suit-me/blob/main/deck/NL%20Blinkit.pdf), made in Canva, in the MVP repo; slide 4 links to the interview summary | | |
| Next | **Usability round**: 3–5 short sessions on the MVP (the usage log records card checks, shares, cart adds and first-category orders) | No sessions with real shoppers yet | Medium |
| Later | Forums / X / Instagram, competitor comparison (Zepto, Instamart), alerts when a theme grows week over week | Nice to have | Medium |
