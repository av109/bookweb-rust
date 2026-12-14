export function pdfOptions() {
  if (typeof location === "undefined") return {};
  const base = location.origin + "/pdf/";
  return {
    standardFontDataUrl: base + "standard_fonts/",
    cMapUrl: base + "cmaps/",
    cMapPacked: true,
    iccUrl: base + "iccs/",
  };
}
