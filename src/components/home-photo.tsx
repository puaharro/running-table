interface HomePhotoProps {
  file: string;
  alt: string;
  width: number;
  height: number;
  sizes: string;
  priority?: boolean;
  intermediateWidth?: number;
}

export const runnerAccountPhotos: Partial<
  Record<
    string,
    { file: string; height: number; alt: string; englishAlt: string; intermediateWidth?: number }
  >
> = {
  "hzmb-half-marathon-2026": {
    file: "hzmb-sha-lo-wan.webp",
    height: 640,
    alt: "2018 年環境照：從沙螺灣望向港珠澳大橋香港連接路",
    englishAlt: "2018 location photo of the Hong Kong Link Road from Sha Lo Wan",
  },
  "standard-chartered-hk-marathon-2027": {
    file: "schkm-2026.webp",
    height: 720,
    intermediateWidth: 768,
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
  priority = false,
  intermediateWidth,
}: HomePhotoProps) {
  const source = `/images/home/${file}`;
  const base = source.slice(0, -".webp".length);
  const sources = [`${base}-360.webp 360w`, `${base}-640.webp 640w`];
  if (intermediateWidth) sources.push(`${base}-${intermediateWidth}.webp ${intermediateWidth}w`);
  sources.push(`${source} ${width}w`);

  return (
    // The static export serves prebuilt WebP variants directly.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={source}
      srcSet={sources.join(", ")}
      sizes={sizes}
      alt={alt}
      width={width}
      height={height}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
    />
  );
}
