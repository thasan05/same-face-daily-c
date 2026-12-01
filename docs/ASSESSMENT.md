# SAME.FACE.EVERYDAY — Independent Assessment (Milestone 1)

Status: **for owner review, nothing implemented or deployed yet**
Source inspected: `meta-2026-Nov-22-21-55-52-20261201T171932Z-1-001.zip` (88.8 MB, SHA-256 `fd643c22…c5a6c3`)
Repository: `thasan05/same-face-everyday-c` (empty, no commits)
Date: 2 December 2026

---

## 0. Executive summary

The export is in good shape, and the caption-based chronology works. **All 326 captions parse, and 324 of 326 photos verify automatically.** Inspecting the real archive also turned up several things the brief does not mention, and some of them change the design:

| # | Finding | Consequence |
|---|---|---|
| F1 | **Day 298 is missing.** The second "Day 288" caption reads *October 25*. That is exactly Day 298's date, and the photo was published between Day 297 and Day 299. | This is almost certainly a typo (288→298). The importer will *suggest* the correction but never apply it. |
| F2 | **Day 276 says "September 03".** It should be October 3: it was published 3 Oct (Dhaka), so it duplicates Day 246's date. | The brief does not mention this conflict. It needs its own review item. |
| F3 | **The timestamps in the HTML are UTC−8, not UTC**, even though the header labels them "UTC" (`datetime="2026-11-23T06:02Z"` is rendered as "22:02 UTC"). | Day 1 appears as "Dec 31, **2025**". Reading the times naively puts the first post in the wrong year. The offset has to be derived for each export. |
| F4 | **Not one post JPEG contains EXIF.** Instagram strips it, so there is no camera model, no DateTimeOriginal and no GPS. | No post has a reliable capture time. The brief's "some images contain EXIF" holds only for the *story* video's HTML. `actual_capture_time` stays NULL. |
| F5 | **Captions are edited after posting.** Days 5, 9, 10 and 11 were edited 4–10 months later. | The importer has to keep caption *versions* and handle a caption that changes in a later export. |
| F6 | **The Drive delivery is most likely an extracted folder, not a ZIP.** The suffix `-20261201T171932Z-1-001.zip` is the pattern Google Drive uses when you download a folder. | The collector has to walk folder trees through the Drive API. ZIP support is still needed for manual uploads. |
| F7 | **Perceptual hashes don't work for this project.** Every photo has the same framing: 789 pairs of *different days* sit within pHash distance ≤ 8, and 9 pairs within ≤ 2. | Exact duplicates are caught by SHA-256 only. pHash is a weak hint for review and never triggers an automatic action. |
| F8 | **Neither the media folder nor the media ID follows chronology.** 158 files sit in `media/posts/` and 168 in `media/posts/YYYYMM/`, with no pattern. The numeric media IDs are out of day order 169 times. | This confirms the rule in the brief: only the caption and the configured start date define chronology. |
| F9 | **"Repeated references" in posts.html is just markup.** Each path appears twice (`href` + `src`). Both HTML files list the same 326 posts with identical captions. | Merge `posts*.html` by media key and treat the two files as two views of the same records. |
| F10 | **The HTML exposes a Device ID** (a hardware UUID) in 324 records. | It is never stored in the database or published. |

---

## 1. Independent assessment of the proposed brief

Where I agree and where I would change course:

**Agree**
- Using the caption as the primary source of chronology, with no silent corrections. The data shows this is right: neither filenames, folders, media IDs nor publication times would give the correct order.
- Python worker + Postgres + object storage + Next.js. Nothing in the problem calls for microservices.
- Keeping AI out of the runtime path.

**Change**
1. **Drop MediaPipe; use OpenCV's YuNet detector.** MediaPipe's legacy `solutions` API has been removed from current releases. The Tasks API needs a separately downloaded model and adds a heavy dependency that churns often. YuNet ships inside OpenCV (already a dependency). The model is a 232 KB file that can be pinned in the repo with a checksum. It found a face in **326/326** photos here, and gives the 5 landmarks (eyes, nose, mouth corners) that *conservative* alignment needs. The brief asks us not to distort faces, so alignment should be a **similarity transform only** (rotation, uniform scale, translation). Dense 478-point meshes are only useful for non-rigid warping, which we don't want. Measured head roll is small (median 3.3°, max 7.6°), which suits this approach.
2. **Use two R2 buckets, not five.** The security boundary that matters is private vs public.
   - `sfe-private`: originals, raw exports, aligned working images, database backups. No public access. Bucket lock/retention on `originals/` if the account supports it.
   - `sfe-public`: approved display variants, films, contact sheets, composites, served from a custom domain.

   Prefixes cover the organisation. Five buckets would mean five sets of credentials and five policies to get right, with no added safety.
3. **Read Drive with a service account rather than a user OAuth refresh token.** Meta writes files with its own Google app, so reading them needs the restricted `drive.readonly` scope. With a personal OAuth app left in "Testing" mode, Google expires refresh tokens after 7 days, and the automation would quietly stop. A service account is given Viewer access to the export folder. It is still OAuth 2.0, but nothing expires and no consent screen is needed. A user-OAuth flow stays available as a fallback.
4. **The VPS accepts no inbound connections.** The admin dashboard writes *job requests* to Postgres (through RLS), and the worker polls the queue (`SELECT … FOR UPDATE SKIP LOCKED`). The VPS exposes only SSH, so there is no worker API to secure, and the site keeps working while the worker is down.
5. **The public site must not depend on the worker.** After each successful import, the worker publishes the public data (`public_photos` view). The site uses static generation with on-demand revalidation, so pages are served from Vercel's cache even if Supabase is briefly unreachable. The worker also writes a versioned `manifest.json` to R2. This is a portable public snapshot that a plain static site could rebuild from in 20 years, without Next.js or Supabase.
6. **Keep the schema portable.** Use plain SQL migrations and standard Postgres. Supabase-specific pieces are limited to Auth and RLS policies. That way the data can move to any Postgres host.
7. **Bring the Drive collector forward (it was Milestone 7).** The Dec 22 export is the only chance to verify the three biggest open questions *before* the frontend is built: whether media IDs stay stable across exports, whether each export holds the full history or only the last month, and how caption edits show up. Collecting needs to work by then, even if processing is minimal.
8. **Framer Motion is now published as `motion`.** Use it sparingly. Most of the museum feel should come from typography, scale and pacing, not animation.
9. **Consider switching the Meta transfer to JSON.** Instagram's JSON export is expected to carry Unix timestamps, which would end the timezone guessing in F3. The importer will support **both** formats either way. This needs one JSON sample before deciding (see §6).

---

## 2. Recommended architecture

```
 Instagram ──monthly transfer──▶ Google Drive (export folder, never modified)
                                       │  (service account, read-only)
                                       ▼
 ┌───────────────────── Linux VPS (no inbound ports) ─────────────────────┐
 │  sfe (one Python package, one CLI)                                     │
 │   timers: collect (6h) · work (1 min) · backup (daily) · health (15m)  │
 │                                                                        │
 │  collect → snapshot → parse → chronology → import(txn) → derive        │
 │      │                                           │            │        │
 │      ▼                                           ▼            ▼        │
 │  local staging (state dir)              Postgres jobs     R2 uploads   │
 └────────────────────────────────────────────────────────────────────────┘
                 │                                  │
                 ▼                                  ▼
       Supabase Postgres (+Auth, RLS)      R2: sfe-private / sfe-public
                 │   public views only              │ custom domain
                 ▼                                  ▼
         Next.js on Vercel  ◀── on-demand revalidate after import
         public museum site + /admin (Supabase Auth, owner only)
```

**Worker (`services/archive-engine`)**: Python 3.12, dependencies locked with `uv`, run by systemd timers. There is one entry point, `sfe <command>`:
- `collect`: lists the Drive folder and finds new exports by Drive file ID + modified time + a content fingerprint. It downloads into an immutable local snapshot and verifies sizes and checksums. A partially delivered export (Meta still uploading) is held back until the listing stops changing for 2 polls.
- `import`: detects the format and runs the matching **adapter** (HTML now, JSON later; each adapter turns the files into the same `SourceRecord` list). It parses captions, runs chronology checks, and upserts everything in **one transaction per export**. Re-running an export does nothing new.
- `work`: drains `processing_jobs` (variants, face analysis, composites, films, re-processing). It uses leases, retries with exponential backoff, and a dead-letter status.
- `backup`: runs `pg_dump`, encrypts with `age`, and uploads to `sfe-private/backups/`. A monthly restore drill loads the dump into a throwaway Postgres and checks row counts.
- `health`: sends a heartbeat to an external dead-man's-switch (e.g. healthchecks.io), so you hear about it when the worker *stops* running.
- `notify`: email via SMTP (with an optional Telegram bot). It sends an import report per export and an alert for anything that needs review.

**Identity of a photo**: internal UUID. Source keys are kept separately:
1. Instagram media key = filename stem (e.g. `17871978600658537`). This is the only ID the export exposes, and it has **not** yet been shown to be stable across exports.
2. SHA-256 of the original bytes.
3. Publication instant to the minute + caption.

A new export is matched on key 1, cross-checked against 2 and 3. Any disagreement becomes a review item and nothing is merged silently.

**Data model (summary; full DDL in Milestone 3)**
- `imports`: one row per detected export (Drive IDs, format, structure fingerprint, offset derived, counts, status, report JSON).
- `source_records`: append-only observations of a post *as seen in a given export*: the verbatim caption, raw timestamp text, and parsed fields with `parser_version`. Caption edits show up as new observations, and nothing is overwritten.
- `photos`: canonical entity (media key, sha256, phash, dimensions, visibility: `pending|public|hidden`).
- `photo_metadata`: safe technical metadata only. No device ID, no coordinates.
- `date_overrides`: field-level manual corrections (`day_number`, `capture_date`, `caption_display`), with history. Imports **never** write here, so corrections survive every re-import.
- `photo_chronology` (view): effective values = active override, else the latest parse, plus a `verification` status.
- `chronology_warnings`: typed (`duplicate_day`, `missing_day`, `date_mismatch`, `duplicate_date`, `unparsed_caption`, `caption_changed`, `identity_conflict`, `absent_from_export`), linked to photos, with status and resolution.
- `photo_assets`, `face_analyses` (detector version, box, 5 landmarks, transform, quality flags), `artifacts` (composites, films, contact sheets with an input-set hash), `processing_jobs`, `project_settings`, `audit_logs` (written by triggers, append-only).
- **No unique constraint** on `day_number` or `capture_date`.
- `anon` can only `SELECT` from public views that expose safe columns.

**Website**: Next.js 16 (App Router, TypeScript), Tailwind, `motion`. Every image is a pre-generated variant on the R2 custom domain (AVIF + JPEG, 5 widths), not Vercel image optimisation. That keeps costs flat and the URLs permanent.

**Design direction (to develop in M4).** The idea is "The Ledger": the archive as a museum accession register, not a portfolio. The day number is the primary typographic object. It is set large and tabular, in a serif for editorial text and a monospaced face for data, on warm near-black with paper-white type and one accent colour reserved for *today*.

The signature interaction is "the strip": a horizontally scrubbable filmstrip of every face under the hero, where scrubbing is literally moving through time. This deliberately differs from everyday.photo, which uses a light thumbnail grid with a large trait-filter panel.

Computational images (averages, composites) always carry a visible "COMPOSITE · n photographs · days a–b" label, and they never appear in the photo stream.

---

## 3. ZIP inspection report (real data)

**Structure**
```
meta-2026-Nov-22-21-55-52/
  instagram-samefacedaily-2026-11-22-gsCAE7VX/      ← random suffix; match by prefix
    start_here.html
    files/Instagram-Logo.png
    media/posts/*.jpg                (160 files: 158 posts + 2 non-post)
    media/posts/2026MM/*.jpg         (168 posts across 202601–202610)
    media/stories/202607/*.mp4       (1)
    your_instagram_activity/
      media/posts.html               (verbose: 22 fields per post)
      media/posts_1.html             (compact: caption, image, source props, time)
      media/stories.html · profile_photos.html · other_content.html
      media/recently_deleted_content.html
      edits/no-data.txt · other_activity/no-data.txt
```
339 ZIP entries; ZIP integrity test passes.

**Counts (verified)**

| Item | Value |
|---|---|
| JPEG files | 328 |
| Post records in posts_1.html | 326 (1 image each, no carousels) |
| Post records in posts.html | 326; same media, identical captions |
| Unreferenced JPEGs | 2: `18101872555743795.jpg` (profile photo / other content), `18089681537278879.jpg` (recently deleted) |
| Referenced but missing | 0 |
| Exact duplicates (SHA-256) | 0 |
| Total post image bytes | 88.2 MB (88 KB – 991 KB each) |
| Colour mode | RGB (all) |
| Dimensions | 11 sizes; 1440², 2268², 2062² most common; 16 portrait (3:4, 4:5), 310 square |
| EXIF in JPEG | **0 of 326** (no camera, no capture time, no GPS) |
| Lat/Long in HTML | all `0` |
| Device ID in HTML | 324 records (never imported) |
| Source type | `camera` 147, `LIBRARY`/`library` 179 (case varies) |
| Faces (YuNet) | 326/326 found; 4 photos also detect a second face (Days 111, 116, 133, 246), and the largest face is used |
| Face width / frame | median 0.54 (p5 0.48, p95 0.59) |

**Caption formats observed**

| Pattern | Count | Example |
|---|---|---|
| `Day N, Month D.` | 251 | `Day 326, November 22.` |
| `Day N, Mon D` (abbrev., with or without period) | 56 | `Day 14, Jan 14` |
| `Day N, Month D` (no period) | 11 | |
| `Month D, Day N.` / `Mon D, Day N` | 7 | `March 13, Day 72.` (Days 2, 12, 57, 60, 70–72) |
| With trailing text | 1 | `Day 10, Jan 10, Today is my birthday 😂` |

Also seen: zero-padded numbers (`Day 01`, `October 02`), and abbreviations `Jan`, `Feb`, `Jun`.

**Chronology**

| Check | Result |
|---|---|
| Day range | 1 – 326 (expected through 22 Nov 2026 = Day 326 ✔) |
| Unique day numbers | 325 |
| Duplicate day numbers | **288 ×2**: "October 15" (consistent) and "October 25" (inconsistent) |
| Missing day numbers | **298** |
| Caption date ≠ start date + (N−1) | **Day 288 "Oct 25"** (+10 days), **Day 276 "September 03"** (−30 days) |
| Duplicate capture dates | 2026-09-03 (Days 246 and 276) |
| Publication order out of day order | 1 (the Oct 25 "288" is published after Day 297) |
| Auto-verifiable | **324 / 326** |

**Timezone evidence (F3).** The export header contains a machine-readable instant and its rendering, and the two give an offset of **−8 h**. Treating post times as fixed UTC−8 and converting them to Asia/Dhaka, **318/326** posts land on their caption date. The remaining 7 were posted on the next calendar day, mostly just after midnight, plus the Day 276 typo. A DST-aware US/Pacific reading fits worse (306/326), and a plain UTC reading fits worse still. So: the offset is fixed, it is derived from each export's header rather than hard-coded, and the project day is Dhaka time (to be confirmed).

**Caption edits.** 6 posts have `Update time` more than 24 h after publication: Days 5, 9, 10, 11 (edited May–Nov) and Days 249, 293.

---

## 4. Chronology parsing strategy

1. **Normalise, don't alter.** Keep the caption verbatim (Unicode NFC only for matching). Matching folds case, treats `,;:.-–—` as interchangeable separators, accepts full and 3–4 letter months (`Sept`), optional ordinals (`3rd`), zero padding, and `Day #N`.
2. **Ordered grammar** (`parser_version = 1`):
   - Strict A `^Day N <sep> Month D[.]$` → confidence 1.0
   - Strict B `^Month D <sep> Day N[.]$` → 1.0
   - Prefix A/B followed by free text → 0.9, with the trailing text kept
   - Either component found anywhere → `partial`, 0.5, goes to review
   - Nothing found → `unrecognized`, 0, goes to review; never guessed

   Every rule is a named, unit-tested pattern, and adding a format means bumping `parser_version`. Re-parsing is a job that never touches overrides.
3. **Year.** Captions have no year. `caption_year` is **derived, and labelled as derived**: it is the year that puts (month, day) nearest to `start + N − 1`. Day 366 "January 1" therefore resolves to 2027 with no special casing. Without a day number, the year comes from the publication date. Impossible dates (`Feb 30`) are flagged as `invalid_date`.
4. **Four separate time concepts** are stored in separate columns:
   - `day_number`: from the caption
   - `capture_date`: the caption's date (date only)
   - `published_at`: a UTC instant, with `published_at_precision = minute` and `published_at_offset_source = export_header`
   - `actual_capture_at`: NULL unless EXIF provides it. None does today.
5. **Verification.** A photo is `verified` when the parse is complete, `capture_date == start + day_number − 1`, and the publication date in the project timezone falls between `capture_date − 1` and `capture_date + 2`. Everything else is `needs_review` with typed warnings.
6. **Conflicts are evidence, not errors.** For Day 288/298, the review card shows both photos, expected dates, publication order, and a **suggested** fix ("renumber to 298: fills the gap, matches its caption date and publication order"). Accepting it writes a `date_overrides` row with your user ID and reason. The original caption stays untouched.
7. **Public order** = effective `day_number`, then `published_at`. Only `verified` (or owner-resolved) photos are public. Until you resolve them, the Oct 25 "288" and Day 276 stay hidden from the public archive, and both stay visible in admin.
8. **Re-imports.** If a later export changes a caption, the new observation is stored and re-parsed. If the new parse differs from the effective value, a `caption_changed` warning is raised. An existing override always wins, and the warning notes that it is now stale relative to the source.

---

## 5. Implementation milestones (revised)

| # | Milestone | Done when |
|---|---|---|
| 0 | Repo bootstrap: monorepo layout, `uv` + `pnpm`, CI, pre-commit guard that rejects `*.zip`, `*.jpg` and secrets outside `fixtures/synthetic` | CI green on an empty skeleton |
| 1 | **Inspection** (this document) → becomes the `sfe inspect` command | Report reproducible from the ZIP |
| 2 | Caption parser + HTML adapter + chronology engine, DB-less | Unit tests on synthetic fixtures; **real-ZIP regression test** (ZIP path from an env var, run locally/on the VPS) asserts the exact numbers in §3 |
| 3 | Schema, migrations, RLS, transactional importer, R2 storage, variants | Importing the November ZIP twice gives identical state; overrides survive re-import |
| 4 | **Drive collector + scheduling + notifications** (moved up) | Live before 22 Dec; December export collected and diffed against November |
| 5 | Admin dashboard (review queue first), homepage, archive, day pages, calendar | Owner resolves 288/298 and 276 in the UI; browser-tested |
| 6 | Timeline, comparison studio, portrait wall | Browser-tested on desktop and mobile |
| 7 | Face analysis, alignment, rolling averages, composites, contact sheets, films | Alignment failures flagged, not forced; 2026 film rendered |
| 8 | VPS deployment, backups + restore drill, disaster-recovery docs | Full restore from backups onto a fresh VPS, documented step by step |

Every milestone ends with tests, a commit, and an honest "not done yet" list.

---

## 5a. Owner decisions (2 Dec 2026)

| Question | Answer | Design consequence |
|---|---|---|
| Project timezone | Asia/Dhaka | `project_settings.timezone = 'Asia/Dhaka'`; verification uses Dhaka dates |
| Drive delivery | ZIP | Collector watches for `.zip`; folder support kept for manual imports |
| Export scope | New month only (first export was full history) | Each export's coverage window comes from its header (`Contains data … from X to Y`). A post missing from an incremental export is **never** treated as deleted. Chronology checks run on the whole archive, not one export. Caption edits to older posts will not reach us through incremental exports. |
| Format / quality | HTML, Higher | HTML adapter is primary; JSON adapter is deferred until a sample exists |
| Unresolved conflicts | Hidden from public until reviewed | Default visibility `pending` for `needs_review` photos |
| Domain | None yet | Start on `*.vercel.app` + R2 `r2.dev` dev URL for public variants; custom domain later is a config change |

## 6. Risks and unresolved assumptions

**Questions for the owner (these change behaviour)**
1. **Project timezone**: is the "day" defined in Bangladesh time (Asia/Dhaka)? The data strongly suggests yes.
2. **What's in Drive**: does each monthly transfer appear as a folder (`meta-2026-…`) or a ZIP, and does it contain the *full history* or only the new month?
3. **Transfer format and quality**: is the transfer set to HTML or JSON, and to Higher media quality? I recommend Higher, and JSON if you're willing to recreate the transfer.
4. **Held-back photos**: OK to keep unresolved conflicts (currently 2) off the public site until you review them?
5. **Domain**: do you have a domain for the site and the R2 public bucket?
6. **Accounts**: Supabase, Cloudflare, Vercel, a VPS provider, and a Google Cloud project for the service account. Nothing will be created or connected without your go-ahead.

**Technical risks**
- *Media-key stability across exports* has not been proven. It is mitigated by multi-key matching with conflict flags, and is verified on the Dec 22 export.
- *Meta changes the export format.* The adapter design plus structure fingerprinting means an unknown layout **stops** the import with a clear report instead of importing garbage.
- *The UTC−8 offset may differ in other exports.* It is derived for each export from the header; a missing header puts the import on hold.
- *Supabase free-tier projects pause when idle.* The worker's queries keep the project active, but a paid tier should be considered for a decades-long archive. The portable schema limits lock-in.
- *Instagram stores re-encoded copies, not true originals.* The best originals are on your phone. I recommend an optional "upload true original" path in admin later; the archive treats the Instagram JPEG as its original for now.
- *Long-term operation.* The VPS needs OS updates, and the dead-man's-switch heartbeat covers silent failure. `BACKUP_RECOVERY.md` will make a restore doable by someone who isn't a developer.

**Process note.** The tool for attaching the GitHub repository for push access was refused by this environment's permission check. I could clone the repo read-only (it is empty), but I **cannot push commits yet**. This needs resolving before implementation; see the chat message.
