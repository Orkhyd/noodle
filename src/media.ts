export type Media = { image: Buffer; type: "jpg" | "gif"; video: string };
export type MediaInfo = Pick<Media, "type" | "video">;

export type ImageType = "image/png" | "image/jpeg" | "image/webp";

export const MAX_PICTURES = 6;
const MAX_IMAGES = 8;

export function imageType(image: Buffer): ImageType | null {
  const start = image.toString("latin1", 0, 12);
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return start.startsWith("RIFF") && start.slice(8) === "WEBP" ? "image/webp" : null;
}

export function videoOf(address: string): string {
  const youtube = /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,20})(?:[?#]|$)/.exec(address);
  if (youtube) return `youtube/${youtube[1]}`;
  const vimeo = /^https:\/\/player\.vimeo\.com\/video\/(\d{4,15})(?:[?#]|$)/.exec(address);
  return vimeo ? `vimeo/${vimeo[1]}` : "";
}

export function chooseMedia(found: { images: string[]; videos: string[]; cover: string }): { image: string; video: string }[] {
  const fromItch = (address: string) => URL.canParse(address) && new URL(address).origin === "https://img.itch.zone";
  const images = [...new Set(found.images)].filter(fromItch).slice(0, MAX_IMAGES);
  const video = found.videos.map(videoOf).find(Boolean) ?? "";
  if (!video) return images.map((image) => ({ image, video: "" }));
  const poster = video.startsWith("youtube/") ? `https://i.ytimg.com/vi/${video.slice(8)}/hqdefault.jpg` : fromItch(found.cover) ? found.cover : images[0];
  return [...(poster ? [{ image: poster, video }] : []), ...images.map((image) => ({ image, video: "" }))];
}
