import Link from "next/link";
import { notFound } from "next/navigation";

import { CorrectionForm } from "@/components/admin/CorrectionForm";
import { Badge, PageTitle, Section, adminMedia, button, input, statusTone, when } from "@/components/admin/ui";
import { one, q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

import { requestJob, setVisibility } from "../../../actions";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

export default async function PhotoDetail(props: PageProps<"/admin/photos/[id]">) {
  await requireAdmin();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const p = await one<{
    id: string; media_key: string; day_number: number | null; parsed_day_number: number | null; capture_date: string | null;
    parsed_capture_date: string | null; caption_display: string | null; original_caption: string | null; caption_year: number | null;
    parsing_status: string | null; parsing_rule: string | null; parsing_confidence: string | null; parser_version: number | null;
    published_at: string | null; published_text: string | null; visibility: string; verification: string;
    verification_reasons: string[]; width: number; height: number; owner_verified: boolean;
  }>(`select c.*, c.capture_date::text, c.parsed_capture_date::text from archive.photo_chronology c where c.id = $1`, [id]);
  if (!p) notFound();
  const [assets, versions, overrides, face, meta, audit, photo] = await Promise.all([
    q<{ variant: string; storage_key: string }>(`select variant, storage_key from archive.photo_assets where photo_id = $1 and kind = 'display' order by width`, [id]),
    q<{ original_caption: string | null; observed_at: string; source_name: string; parsing_status: string }>(
      `select s.original_caption, s.observed_at, i.source_name, s.parsing_status from archive.source_records s
       join archive.imports i on i.id = s.import_id where s.photo_id = $1 order by s.id`, [id]),
    q<{ field: string; value: unknown; reason: string; created_by: string; created_at: string; superseded_at: string | null }>(
      "select field, value, reason, created_by, created_at, superseded_at from archive.date_overrides where photo_id = $1 order by id desc", [id]),
    one<{ status: string; score: number; roll_deg: number; quality: { reasons?: string[] } }>(
      "select status, score, roll_deg, quality from archive.face_analyses where photo_id = $1 order by created_at desc limit 1", [id]),
    one<{ source_type: string | null; exif_present: boolean; gps_present: boolean }>("select * from archive.photo_metadata where photo_id = $1", [id]),
    q<{ at: string; actor: string; action: string; table_name: string }>(
      `select at, actor, action, table_name from archive.audit_logs where row_id = $1 or (after ->> 'photo_id') = $1 order by at desc limit 30`, [id]),
    one<{ original_storage_key: string; original_bytes: number }>("select original_storage_key, original_bytes from archive.photos where id = $1", [id]),
  ]);
  const big = assets.filter((a) => a.variant.endsWith(".jpg")).at(-2) ?? assets.at(-1);

  return (
    <div>
      <PageTitle aside={<Link href="/admin/photos" className="text-caption underline">All photographs</Link>}>
        Day {p.day_number ?? "?"} <span className="text-silver">{p.capture_date}</span>
      </PageTitle>
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div>
          {big ? <img src={adminMedia(big.storage_key)} alt={`Day ${p.day_number}`} className="w-full" /> : <p className="text-silver">Display images are still being generated.</p>}
          <p className="mt-2 text-caption text-silver">
            Original {p.width} × {p.height}.{" "}
            {photo && <a href={adminMedia(photo.original_storage_key)} className="underline">Download the original</a>}
          </p>
        </div>
        <div>
          <p className="flex flex-wrap gap-2">
            <Badge tone={statusTone(p.visibility)}>{p.visibility}</Badge>
            <Badge tone={statusTone(p.verification)}>{p.verification.replace("_", " ")}</Badge>
          </p>
          {p.verification_reasons.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-caption text-edge">{p.verification_reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          )}
          <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-caption">
            <dt className="text-silver">Caption (verbatim)</dt><dd className="italic">“{p.original_caption}”</dd>
            {p.caption_display !== p.original_caption && <><dt className="text-silver">Shown as</dt><dd className="italic">“{p.caption_display}”</dd></>}
            <dt className="text-silver">Read from caption</dt>
            <dd>day {p.parsed_day_number ?? "?"}, {p.parsed_capture_date ?? "no date"} <span className="text-silver">({p.parsing_status}, rule {p.parsing_rule ?? "–"}, confidence {p.parsing_confidence}, parser v{p.parser_version}; year {p.caption_year} derived from the day number)</span></dd>
            <dt className="text-silver">In the archive as</dt><dd>day {p.day_number ?? "?"}, {p.capture_date ?? "?"}</dd>
            <dt className="text-silver">Posted to Instagram</dt><dd>{when(p.published_at)} <span className="text-silver">(export showed “{p.published_text}”)</span></dd>
            <dt className="text-silver">Capture time</dt><dd className="text-silver">Not available (Instagram removes camera data)</dd>
            <dt className="text-silver">Face alignment</dt><dd>{face ? <>{face.status}{face.quality?.reasons?.length ? `: ${face.quality.reasons.join("; ")}` : ""}</> : "pending"}</dd>
            <dt className="text-silver">Source</dt><dd>{meta?.source_type ?? "?"}; EXIF {meta?.exif_present ? "present" : "none"}; GPS {meta?.gps_present ? "present (never published)" : "none"}</dd>
            <dt className="text-silver">Instagram media key</dt><dd className="break-all">{p.media_key}</dd>
          </dl>

          <Section title="Correct">
            <div className="grid gap-6 sm:grid-cols-2">
              <CorrectionForm photoId={p.id} field="day_number" label="Day number" defaultValue={String(p.day_number ?? "")} />
              <CorrectionForm photoId={p.id} field="capture_date" label="Date (YYYY-MM-DD)" defaultValue={p.capture_date ?? ""} />
            </div>
            <div className="mt-6">
              <CorrectionForm photoId={p.id} field="caption_display" label="Caption shown on the site" defaultValue={p.caption_display ?? ""} wide />
            </div>
            <p className="mt-3 text-caption text-silver">Corrections never change the original caption and survive every future import.</p>
          </Section>

          <Section title="Visibility">
            <div className="flex flex-wrap items-end gap-3">
              {p.visibility !== "public" && (
                <form action={setVisibility}>
                  <input type="hidden" name="photo_id" value={p.id} /><input type="hidden" name="visibility" value="public" />
                  <button className={button}>Approve and publish</button>
                </form>
              )}
              {p.visibility !== "hidden" && (
                <form action={setVisibility} className="flex items-end gap-2">
                  <input type="hidden" name="photo_id" value={p.id} /><input type="hidden" name="visibility" value="hidden" />
                  <label className="text-caption text-silver">Reason<input name="reason" className={input} placeholder="e.g. duplicate post" /></label>
                  <button className={button}>Hide from the site</button>
                </form>
              )}
              <form action={requestJob}>
                <input type="hidden" name="kind" value="reprocess_photo" /><input type="hidden" name="p_photo_id" value={p.id} />
                <input type="hidden" name="back" value={`/admin/photos/${p.id}`} />
                <button className={button}>Reprocess images</button>
              </form>
            </div>
          </Section>

          <Section title="History">
            <ul className="space-y-2 text-caption">
              {overrides.map((o, i) => (
                <li key={i} className={o.superseded_at ? "text-dim" : ""}>
                  {when(o.created_at)}: {o.field.replace("_", " ")} → <strong>{JSON.stringify(o.value)}</strong> by {o.created_by}: “{o.reason}”
                  {o.superseded_at && " (replaced)"}
                </li>
              ))}
              {versions.map((v, i) => (
                <li key={`v${i}`} className="text-silver">{when(v.observed_at)}: caption in {v.source_name}: “{v.original_caption}” ({v.parsing_status})</li>
              ))}
              {audit.filter((a) => a.table_name === "photos").map((a, i) => (
                <li key={`a${i}`} className="text-silver">{when(a.at)}: visibility changed by {a.actor}</li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  );
}
