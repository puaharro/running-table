import { preload } from "react-dom";

interface HomePhotoProps {
  file: string;
  alt: string;
  width: number;
  height: number;
  sizes: string;
  fetchPriority?: "high" | "low";
  intermediateWidth?: number;
  decoding?: "async" | "sync";
  mobileAvif?: string;
}

export const runnerAccountPhotos: Partial<
  Record<
    string,
    {
      file: string;
      height: number;
      alt: string;
      englishAlt: string;
      intermediateWidth?: number;
      ratingsMobileAvif?: string;
    }
  >
> = {
  "hzmb-half-marathon-2026": {
    file: "hzmb-sha-lo-wan.webp",
    height: 640,
    ratingsMobileAvif: "/images/home/hzmb-sha-lo-wan-ratings-mobile.avif",
    alt: "2018 年環境照：從沙螺灣望向港珠澳大橋香港連接路",
    englishAlt: "2018 location photo of the Hong Kong Link Road from Sha Lo Wan",
  },
  "standard-chartered-hk-marathon-2027": {
    file: "schkm-2026.webp",
    height: 720,
    intermediateWidth: 768,
    ratingsMobileAvif: "/images/home/schkm-2026-ratings-mobile.avif",
    alt: "2026 年渣馬跑手經過市區路段的補給站",
    englishAlt: "2026 Hong Kong Marathon runners passing an urban aid station",
  },
};

export function HomePhoto({
  file,
  alt,
  width,
  height,
  sizes,
  fetchPriority,
  intermediateWidth,
  decoding = "async",
  mobileAvif,
}: HomePhotoProps) {
  const source = `/images/home/${file}`;
  const base = source.slice(0, -".webp".length);
  const sources = [`${base}-360.webp 360w`, `${base}-640.webp 640w`];
  if (intermediateWidth) sources.push(`${base}-${intermediateWidth}.webp ${intermediateWidth}w`);
  sources.push(`${source} ${width}w`);
  const srcSet = sources.join(", ");

  const image = (
    // The static export serves prebuilt WebP variants directly.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={source}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      width={width}
      height={height}
      loading={fetchPriority === "high" ? "eager" : "lazy"}
      fetchPriority={fetchPriority}
      decoding={decoding}
    />
  );
  if (!mobileAvif) return image;

  const mobileMedia = "(width < 480px)";
  if (fetchPriority === "high") {
    preload(mobileAvif, {
      as: "image",
      type: "image/avif",
      media: mobileMedia,
      fetchPriority: "high",
    });
    preload(source, {
      as: "image",
      imageSrcSet: srcSet,
      imageSizes: sizes,
      media: "(width >= 480px)",
      fetchPriority: "high",
    });
  }
  return (
    <picture>
      <source media={mobileMedia} type="image/avif" srcSet={mobileAvif} />
      {image}
    </picture>
  );
}
