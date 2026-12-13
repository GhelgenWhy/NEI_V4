import type { Entity } from "../../api/tauri";

export interface KnowledgeFolderNode {
  path: string;
  name: string;
  children: KnowledgeFolderNode[];
  items: Entity[];
  totalCount: number;
}

export function normalizeFolderPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .join("/");
}

export function resolveEntityFolder(entity: Entity): string {
  const customFolder = entity.properties_json?.folder;
  if (typeof customFolder === "string") {
    const clean = normalizeFolderPath(customFolder);
    if (clean) return clean;
  }

  const sourceIdentity = entity.properties_json?.source_identity;
  if (typeof sourceIdentity === "string") {
    const normalized = sourceIdentity.replace(/\\/g, "/");
    const lastSlash = normalized.lastIndexOf("/");
    if (lastSlash > 0) {
      const dir = normalizeFolderPath(normalized.slice(0, lastSlash));
      if (dir) return dir;
    }
  }

  if (entity.type === "knowledge") return "Knowledge";
  if (entity.type === "note") return "Notes";
  if (entity.type === "resource") return "Resources";
  if (entity.type === "decision") return "Decisions";
  return "General";
}

interface MutableFolder {
  path: string;
  name: string;
  children: Map<string, MutableFolder>;
  items: Entity[];
}

export function buildKnowledgeTree(
  entities: Entity[],
  extraFolders: string[] = [],
): KnowledgeFolderNode[] {
  const roots = new Map<string, MutableFolder>();

  const ensureFolderPath = (rawPath: string): MutableFolder | null => {
    const clean = normalizeFolderPath(rawPath);
    if (!clean) return null;
    const segments = clean.split("/");
    let map = roots;
    let currentPath = "";
    let node: MutableFolder | null = null;
    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let existing = map.get(seg);
      if (!existing) {
        existing = {
          path: currentPath,
          name: seg,
          children: new Map(),
          items: [],
        };
        map.set(seg, existing);
      }
      node = existing;
      map = existing.children;
    }
    return node;
  };

  for (const extra of extraFolders) {
    ensureFolderPath(extra);
  }

  for (const entity of entities) {
    const folderPath = resolveEntityFolder(entity);
    const folder = ensureFolderPath(folderPath);
    if (folder) {
      folder.items.push(entity);
    }
  }

  const finalize = (m: MutableFolder): KnowledgeFolderNode => {
    const children = Array.from(m.children.values())
      .map(finalize)
      .sort((a, b) => a.name.localeCompare(b.name));
    const items = [...m.items].sort((a, b) => a.title.localeCompare(b.title));
    const totalCount =
      items.length + children.reduce((acc, child) => acc + child.totalCount, 0);
    return {
      path: m.path,
      name: m.name,
      children,
      items,
      totalCount,
    };
  };

  return Array.from(roots.values())
    .map(finalize)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function collectAllFolderPaths(nodes: KnowledgeFolderNode[]): string[] {
  const out: string[] = [];
  const walk = (list: KnowledgeFolderNode[]) => {
    for (const n of list) {
      out.push(n.path);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
