import type { Metadata } from "next";

import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { TimelineView } from "@/components/TimelineView";
import { getAllPhotos, getIndex } from "@/lib/archive";
import { toFrames } from "@/lib/strip";

export const metadata: Metadata = { title: "Timeline" };

export default async function TimelinePage() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  return (
    <main>
      <SiteHeader />
      <div className="px-5 pb-8 pt-12 sm:px-8">
        <h1 className="text-title">Timeline</h1>
        <p className="measure mt-3 text-silver">
          Each year as a single band: one thin slice of the face for every calendar day.{" "}
          <span className="pointer-coarse:hidden">Point at a slice to see the day, or jump straight to a day number or date.</span>
          <span className="hidden pointer-coarse:inline">Drag a finger along the band to see each day, or jump straight to a day number or date.</span>
        </p>
      </div>
      <TimelineView frames={toFrames(photos)} startDate={index.stats.start_date} currentDay={index.stats.current_day_number} />
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
