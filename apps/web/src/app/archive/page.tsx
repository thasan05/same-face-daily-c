import type { Metadata } from "next";
import { Suspense } from "react";

import { ArchiveBrowser } from "@/components/ArchiveBrowser";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getAllPhotos, getIndex } from "@/lib/archive";
import { toFrames } from "@/lib/strip";

export const metadata: Metadata = { title: "Archive" };

export default async function ArchivePage() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  const frames = toFrames(photos, { all: true, captions: true });
  return (
    <main>
      <SiteHeader />
      <div className="px-5 pb-6 pt-12 sm:px-8">
        <h1 className="text-title">Archive</h1>
        <p className="measure mt-3 text-silver">
          Every photograph in the order of its day number. Empty calendar squares are days not yet in the archive.
        </p>
      </div>
      <Suspense fallback={<p className="px-5 text-silver sm:px-8">Loading the archive…</p>}>
        <ArchiveBrowser frames={frames} startDate={index.stats.start_date} />
      </Suspense>
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
