import type { Metadata } from "next";

import { SiteHeader } from "@/components/SiteHeader";
import { WallView } from "@/components/WallView";
import { getAllPhotos } from "@/lib/archive";
import { toFrames } from "@/lib/strip";

export const metadata: Metadata = { title: "Portrait wall" };

export default async function WallPage() {
  const photos = await getAllPhotos();
  return (
    <main>
      <SiteHeader />
      <h1 className="sr-only">Portrait wall: every photograph in the archive</h1>
      <WallView frames={toFrames(photos)} />
    </main>
  );
}
