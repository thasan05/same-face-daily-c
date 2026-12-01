# Instagram export format and chronology rules

## What the export looks like (verified on the 22 November 2026 export)

```
meta-2026-Nov-22-21-55-52/
  instagram-samefacedaily-2026-11-22-gsCAE7VX/        account folder (random suffix)
    your_instagram_activity/media/posts.html          verbose: one table per post
    your_instagram_activity/media/posts_1.html        compact: caption, image, time
    your_instagram_activity/media/{stories,profile_photos,other_content,recently_deleted_content}.html
    media/posts/<media_key>.jpg  and  media/posts/YYYYMM/<media_key>.jpg
```

- Both posts files list the same posts; future exports may paginate (`posts_2.html`, …). The
  importer reads every `posts*.html` and merges by image path.
- Each image path appears twice in the markup (`href` and `src`); that is not duplication.
- Folders (`media/posts/` vs `media/posts/202610/`) and media keys do **not** follow chronology.
- Images not referenced by posts (profile photo, recently deleted, stories) are reported and skipped.
- **No post JPEG contains EXIF.** Instagram strips camera data, so capture time is unknown and is
  never invented (`actual_capture_at` stays empty unless an export ever contains EXIF with a time
  zone offset).
- The HTML contains a device identifier and coordinates (all zero). Neither is ever stored.

### Timestamps

Post times are rendered without a time zone, e.g. `Nov 21, 2026 11:22 am`. The page header pairs a
machine instant with its rendering:

```html
<time datetime="2026-11-23T06:02Z">Sunday 22 November 2026 at 22:02 UTC</time>
```

The difference (−8 h in this export, despite the "UTC" label) is the display offset. The importer
derives it **for every export** from all header pairs and converts every post time to true UTC. If
the pairs are missing or disagree, the import stops with `needs_attention` instead of guessing.
Evidence: with −8 h and Asia/Dhaka, 318 of 326 posts fall on their caption date; the rest are
posts made shortly after midnight and one caption typo.

### Full vs. monthly exports

The header also states the period covered ("from 1 January 2004 to 22 November 2026"). A window
starting before 2010 is treated as full history. Monthly exports contain only the new month, so:
- a photograph missing from a monthly export is **not** deleted or flagged;
- a photograph missing from a full-history export is flagged (`absent_since_import`), never deleted;
- caption edits made on Instagram to older posts arrive only in full-history exports.

### JSON exports

`instagram_json.py` supports Meta's JSON format (Unix timestamps; Latin-1 mojibake repaired). It has
not yet been seen for this account: run `sfe inspect` on the first JSON export before relying on it.

## Caption grammar (`parser_version = 1`)

| Rule | Shape | Example | Confidence |
|---|---|---|---|
| A | `Day N <sep> Month D[.]` | `Day 326, November 22.` | 1.0 |
| B | `Month D <sep> Day N[.]` | `March 13, Day 72.` | 1.0 |
| A+text / B+text | the above followed by free text | `Day 10, Jan 10, Today is my birthday 😂` | 0.9 |
| partial | only one of day number or date found | `Day 300 🔥` | 0.5 → review |
| unrecognized | neither found | `So that you can text me` | 0 → review |

Matching ignores case, accepts full and short month names (`Jan`, `Sept`), zero padding, ordinals
(`3rd`), `Day #12`, and any of `, ; : . - – — | /` as separators. The caption itself is stored
verbatim; normalisation is applied only to a copy used for matching.

**Year.** Captions have no year. The year is *derived*: the one that puts the caption's month/day
closest to the expected date of its day number. Day 366 "January 1" therefore becomes 2027.

## Chronology rules

- Expected date of day *N* = start date + (N − 1) days. Numbering never restarts.
- A photograph is **verified** when the caption parses completely, its date equals the expected date,
  and it was posted (in the project time zone) between one day before and two days after that date.
- Everything else is **needs review**. New verified photographs are published automatically (this can
  be switched off); photographs needing review stay private until the owner approves or corrects them.
- Warnings: duplicate day number, same date with different day numbers, missing day number, caption
  date ≠ expected date, unrecognised caption, edited caption, identity conflict, similar photographs,
  failed face alignment.
- Suggestions (never applied automatically):
  - **set day number** when the caption's date is exactly a missing day's date, its own number is
    already used, and the posting date agrees with the caption date (the Day 288 → 298 case);
  - **set date** when the posting date agrees with the expected date and not with the caption's
    date (the "Day 276, September 03" case).

## What the November 2026 export contained

326 photographs, all captions recognised (318 rule A, 7 rule B, 1 with extra text), 324 verified.
Review items: Day 288 used twice (October 15 and October 25), Day 298 missing, Day 276 dated
"September 03". The regression test `tests/integration/test_real_export.py` checks these numbers.
