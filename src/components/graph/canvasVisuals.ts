import { attachmentReadDataUrl, type Entity, type EntityType } from "../../api/tauri";

export type CanvasVisualKind = "sticky" | "shape" | "text" | "frame" | "image";
export type CanvasShapeVariant = "rect" | "rounded" | "ellipse" | "diamond";

export interface CanvasColorOption {
  id: string;
  label: string;
  hex: string;
}

export const CANVAS_COLOR_PALETTE: CanvasColorOption[] = [
  { id: "yellow", label: "Yellow", hex: "#F5C451" },
  { id: "blue", label: "Blue", hex: "#6AA6E8" },
  { id: "green", label: "Green", hex: "#5CC98D" },
  { id: "pink", label: "Pink", hex: "#E87AA4" },
  { id: "purple", label: "Purple", hex: "#A682E8" },
  { id: "slate", label: "Slate", hex: "#6E7681" },
];

export function getCanvasKind(entity: Entity): CanvasVisualKind | null {
  const props = entity.properties_json ?? {};
  const raw = props.canvas_kind;
  if (
    raw === "sticky" ||
    raw === "shape" ||
    raw === "text" ||
    raw === "frame" ||
    raw === "image"
  ) {
    return raw;
  }
  if (props.quick_note === true) {
    return "sticky";
  }
  return null;
}

export function isVisualCanvasEntity(entity: Entity): boolean {
  return getCanvasKind(entity) !== null;
}

export function isPureCanvasVisual(entity: Entity): boolean {
  const kind = getCanvasKind(entity);
  return kind === "shape" || kind === "text" || kind === "frame" || kind === "image";
}

export function getCanvasShapeVariant(entity: Entity): CanvasShapeVariant {
  const raw = entity.properties_json?.canvas_shape;
  if (raw === "rect" || raw === "rounded" || raw === "ellipse" || raw === "diamond") {
    return raw;
  }
  return "rounded";
}

export function getCanvasColor(entity: Entity, fallback = "#6AA6E8"): string {
  const raw = entity.properties_json?.canvas_color;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  const kind = getCanvasKind(entity);
  if (kind === "sticky") return "#F5C451";
  if (kind === "frame") return "#6E7681";
  return fallback;
}

export function isStatelessEntityType(type: EntityType): boolean {
  return type === "log";
}

const imageDataUrlCache = new Map<string, string>();
const imageLoadInflight = new Map<string, Promise<string>>();

export async function loadCachedAttachmentDataUrl(
  relativePath: string,
  mime: string,
): Promise<string> {
  const cacheKey = `${relativePath}|${mime}`;
  const cached = imageDataUrlCache.get(cacheKey);
  if (cached) return cached;

  const existing = imageLoadInflight.get(cacheKey);
  if (existing) return existing;

  const promise = attachmentReadDataUrl(relativePath, mime)
    .then((url) => {
      imageDataUrlCache.set(cacheKey, url);
      imageLoadInflight.delete(cacheKey);
      return url;
    })
    .catch((err) => {
      imageLoadInflight.delete(cacheKey);
      throw err;
    });
  imageLoadInflight.set(cacheKey, promise);
  return promise;
}
