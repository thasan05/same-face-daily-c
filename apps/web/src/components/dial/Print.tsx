import { Portrait } from "@/components/Portrait";
import type { Asset } from "@/lib/types";

import { imprintText, Segments } from "./Segments";

/** A photograph as a print, with the camera-back date imprint burned into its corner. */
export function Print(props: {
  assets: Asset[]; lqip?: string | null; alt: string; sizes: string; width: number; height: number;
  date: string; priority?: boolean; square?: boolean; stampSize?: string; className?: string; imgClassName?: string;
}) {
  const { date, square, stampSize = "text-[0.95rem]", className = "", imgClassName, ...rest } = props;
  return (
    <div className={`relative ${className}`}>
      <Portrait
        {...rest}
        imgClassName={imgClassName ?? (square ? "aspect-square w-full object-cover" : "h-auto w-full")}
      />
      <Segments text={imprintText(date)} className={`imprint pointer-events-none absolute bottom-[5%] right-[6%] ${stampSize}`} />
    </div>
  );
}
