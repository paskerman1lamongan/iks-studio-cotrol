// js/video-parser.js
export function parseVideoSource(rawUrl = "") {
  const url = String(rawUrl || "").trim();
  if (!url) return { provider: "unknown", embedUrl: "", watchUrl: "" };

  const ytMatch = url.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i
  );
  if (ytMatch && ytMatch[1]) {
    const id = ytMatch[1];
    return {
      provider: "youtube",
      videoId: id,
      embedUrl: `https://www.youtube.com/embed/${id}`,
      watchUrl: `https://www.youtube.com/watch?v=${id}`
    };
  }

  const driveMatch = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/i);
  if (driveMatch && driveMatch[1]) {
    const id = driveMatch[1];
    return {
      provider: "gdrive",
      fileId: id,
      embedUrl: `https://drive.google.com/file/d/${id}/preview`,
      watchUrl: url
    };
  }

  return {
    provider: "link",
    embedUrl: "",
    watchUrl: url
  };
}