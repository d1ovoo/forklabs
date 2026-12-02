/** Server wrapper: cuts the scene once on the server and hands it to the animated loader. */
import { sceneCrop } from "@/lib/ascii-landscape";
import { AsciiLoader } from "./ascii-loader";

const FULL = sceneCrop();
/** Smaller window for loaders inside a card-sized area (the swipe deck). */
export const DECK_SCENE = sceneCrop(70, 210, 44);

export function SceneLoader({ label, className }: { label?: string; className?: string }) {
  return <AsciiLoader scene={FULL} label={label} className={className} />;
}
