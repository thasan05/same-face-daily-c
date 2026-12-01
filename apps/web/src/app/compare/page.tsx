import type { Metadata } from "next";
import { Suspense } from "react";

import { CompareStudio } from "@/components/CompareStudio";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getAllPhotos, getIndex } from "@/lib/archive";
import { toFrames } from "@/lib/strip";

export const metadata: Metadata = { title: "Compare" };

export default async function ComparePage() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  const frames = toFrames(photos);
  return (
    <main>
      <SiteHeader />
      <div className="px-5 pb-8 pt-12 sm:px-8">
        <h1 className="text-title">Compare two days</h1>
        <p className="measure mt-3 text-silver">
          Choose any two days. Both photographs zoom and move together, and the address of this page always points to
          exactly what you see, so you can share it.
        </p>
      </div>
      {frames.length > 0 ? (
        <Suspense fallback={<p className="px-5 text-silver sm:px-8">Loading…</p>}>
          <CompareStudio frames={frames} />
        </Suspense>
      ) : (
        <p className="px-5 text-silver sm:px-8">Photographs appear here after the first import.</p>
      )}
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
