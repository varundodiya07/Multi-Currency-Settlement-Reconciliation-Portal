export type IslandOrientation = "horizontal" | "vertical";
export type IslandSnapEdge = "bottom-center" | "top-center" | "left" | "right" | "free";

export interface IslandViewport {
  width: number;
  height: number;
}

export interface IslandSize {
  width: number;
  height: number;
}

export interface IslandCoordinates {
  x: number;
  y: number;
}

export interface IslandPersistedState {
  x: number | null;
  y: number | null;
  orientation: IslandOrientation;
  locked: boolean;
  snappedEdge: IslandSnapEdge;
}

export const ISLAND_VIEWPORT_MARGIN = 12;
export const ISLAND_SNAP_THRESHOLD = 28;
export const MOBILE_BREAKPOINT_PX = 768;

/**
 * Computes default bottom-center resting coordinates inside the visible viewport.
 */
export function getDefaultIslandPosition(
  viewport: IslandViewport,
  island: IslandSize,
  margin = ISLAND_VIEWPORT_MARGIN
): IslandCoordinates {
  const safeW = Math.max(island.width, 120);
  const safeH = Math.max(island.height, 48);
  const x = Math.round((viewport.width - safeW) / 2);
  const y = Math.round(viewport.height - safeH - margin - 4);
  return clampIslandPosition({ x, y }, viewport, { width: safeW, height: safeH }, margin);
}

/**
 * Strictly clamps island coordinates so no corner leaves the visible viewport.
 */
export function clampIslandPosition(
  coords: IslandCoordinates,
  viewport: IslandViewport,
  island: IslandSize,
  margin = ISLAND_VIEWPORT_MARGIN
): IslandCoordinates {
  const maxX = Math.max(margin, viewport.width - island.width - margin);
  const maxY = Math.max(margin, viewport.height - island.height - margin);
  return {
    x: Math.round(Math.min(Math.max(coords.x, margin), maxX)),
    y: Math.round(Math.min(Math.max(coords.y, margin), maxY)),
  };
}

/**
 * Applies magnetic snapping when released near horizontal/vertical edges or center line.
 */
export function snapIslandPosition(
  coords: IslandCoordinates,
  viewport: IslandViewport,
  island: IslandSize,
  margin = ISLAND_VIEWPORT_MARGIN,
  threshold = ISLAND_SNAP_THRESHOLD
): { coords: IslandCoordinates; snappedEdge: IslandSnapEdge } {
  const clamped = clampIslandPosition(coords, viewport, island, margin);
  const centerX = Math.round((viewport.width - island.width) / 2);
  const maxX = Math.max(margin, viewport.width - island.width - margin);
  const maxY = Math.max(margin, viewport.height - island.height - margin);

  let nextX = clamped.x;
  let nextY = clamped.y;
  let snappedEdge: IslandSnapEdge = "free";

  if (Math.abs(clamped.x - margin) <= threshold) {
    nextX = margin;
    snappedEdge = "left";
  } else if (Math.abs(clamped.x - maxX) <= threshold) {
    nextX = maxX;
    snappedEdge = "right";
  } else if (Math.abs(clamped.x - centerX) <= threshold) {
    nextX = centerX;
  }

  if (Math.abs(clamped.y - margin) <= threshold) {
    nextY = margin;
    if (snappedEdge === "free") snappedEdge = "top-center";
  } else if (Math.abs(clamped.y - maxY) <= threshold) {
    nextY = maxY;
    if (snappedEdge === "free") snappedEdge = "bottom-center";
  }

  return {
    coords: clampIslandPosition({ x: nextX, y: nextY }, viewport, island, margin),
    snappedEdge,
  };
}

/**
 * Resolves explicit preset coordinates for Navigation Position Settings shortcuts.
 */
export function getPresetIslandPosition(
  preset: Exclude<IslandSnapEdge, "free">,
  viewport: IslandViewport,
  island: IslandSize,
  margin = ISLAND_VIEWPORT_MARGIN
): { coords: IslandCoordinates; orientation: IslandOrientation } {
  const centerX = Math.round((viewport.width - island.width) / 2);
  const centerY = Math.round((viewport.height - island.height) / 2);
  const maxX = Math.max(margin, viewport.width - island.width - margin);
  const maxY = Math.max(margin, viewport.height - island.height - margin);

  switch (preset) {
    case "top-center":
      return {
        coords: clampIslandPosition({ x: centerX, y: margin }, viewport, island, margin),
        orientation: "horizontal",
      };
    case "left":
      return {
        coords: clampIslandPosition({ x: margin, y: centerY }, viewport, island, margin),
        orientation: "vertical",
      };
    case "right":
      return {
        coords: clampIslandPosition({ x: maxX, y: centerY }, viewport, island, margin),
        orientation: "vertical",
      };
    case "bottom-center":
    default:
      return {
        coords: clampIslandPosition({ x: centerX, y: maxY }, viewport, island, margin),
        orientation: "horizontal",
      };
  }
}

/**
 * Chooses whether an expanded submenu opens above/below or left/right of the island
 * based on available space inside the viewport.
 */
export function computeSubmenuPlacement(
  coords: IslandCoordinates,
  viewport: IslandViewport,
  island: IslandSize,
  orientation: IslandOrientation
): "above" | "below" | "right" | "left" {
  if (orientation === "vertical") {
    const spaceRight = viewport.width - (coords.x + island.width);
    const spaceLeft = coords.x;
    return spaceRight >= spaceLeft ? "right" : "left";
  }
  const spaceAbove = coords.y;
  const spaceBelow = viewport.height - (coords.y + island.height);
  return spaceAbove >= spaceBelow ? "above" : "below";
}
