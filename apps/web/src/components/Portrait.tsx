import { mediaUrl, srcSet } from "@/lib/media";
import type { Asset } from "@/lib/types";

type Props = {
  assets: Asset[];
  alt: string;
  sizes: string;
  lqip?: string | null;
  className?: string;
  imgClassName?: string;
  priority?: boolean;
  width: number;
  height: number;
};

/** A photograph: AVIF with JPEG fallback, responsive widths, blurred placeholder underneath. */
export function Portrait({ assets, alt, sizes, lqip, className, imgClassName, priority, width, height }: Props) {
  const jpegs = assets.filter((a) => a.f === "jpeg").sort((a, b) => a.w - b.w);
  const fallback = jpegs.find((a) => a.w >= 1080) ?? jpegs.at(-1);
  if (!fallback) return null;
  const modern = assets.some((a) => a.f === "avif") ? "avif" : "webp";
  return (
    <picture
      className={className}
      style={lqip ? { backgroundImage: `url(${lqip})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
    >
      <source type={`image/${modern}`} srcSet={srcSet(assets, modern)} sizes={sizes} />
      <img
        src={mediaUrl(fallback.k)}
        srcSet={srcSet(assets, "jpeg")}
        sizes={sizes}
        alt={alt}
        width={width}
        height={height}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
        className={imgClassName}
      />
    </picture>
  );
}
