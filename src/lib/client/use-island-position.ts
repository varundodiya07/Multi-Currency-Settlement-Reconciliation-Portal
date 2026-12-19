"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  MOBILE_BREAKPOINT_PX,
  clampIslandPosition,
  computeSubmenuPlacement,
  getDefaultIslandPosition,
  getPresetIslandPosition,
  snapIslandPosition,
  type IslandCoordinates,
  type IslandOrientation,
  type IslandPersistedState,
  type IslandSize,
  type IslandSnapEdge,
  type IslandViewport,
} from "./island-position";

const STORAGE_KEY = "settlement_dynamic_island_v1";

const DEFAULT_PERSISTED: IslandPersistedState = {
  x: null,
  y: null,
  orientation: "horizontal",
  locked: false,
  snappedEdge: "bottom-center",
};

function readViewport(): IslandViewport {
  if (typeof window === "undefined") {
    return { width: 1280, height: 800 };
  }
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width ?? window.innerWidth),
    height: Math.round(vv?.height ?? window.innerHeight),
  };
}

export function useIslandPosition(islandRef: React.RefObject<HTMLDivElement | null>) {
  const [mounted, setMounted] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [viewport, setViewport] = useState<IslandViewport>({ width: 1280, height: 800 });
  const [islandSize, setIslandSize] = useState<IslandSize>({ width: 520, height: 58 });
  const [state, setState] = useState<IslandPersistedState>(DEFAULT_PERSISTED);
  const [isDragging, setIsDragging] = useState(false);

  const dragMetaRef = useRef<{
    pointerId: number;
    startPointerX: number;
    startPointerY: number;
    originX: number;
    originY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const islandSizeRef = useRef(islandSize);
  islandSizeRef.current = islandSize;

  const savePersisted = useCallback((next: IslandPersistedState) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }, []);

  // Load persisted coordinates after mount (prevents SSR/CSR hydration drift)
  useEffect(() => {
    let loaded = DEFAULT_PERSISTED;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<IslandPersistedState>;
        loaded = {
          x: typeof parsed.x === "number" ? parsed.x : null,
          y: typeof parsed.y === "number" ? parsed.y : null,
          orientation: parsed.orientation === "vertical" ? "vertical" : "horizontal",
          locked: Boolean(parsed.locked),
          snappedEdge: parsed.snappedEdge || "bottom-center",
        };
      }
    } catch {
      // Use defaults
    }
    const vp = readViewport();
    setViewport(vp);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT_PX);
    setState(loaded);
    setMounted(true);
  }, []);

  // Observe island bounding box so clamping always matches live expanded/collapsed dimensions
  const syncMeasurements = useCallback(() => {
    if (typeof window === "undefined") return;
    const vp = readViewport();
    const mobile = window.innerWidth < MOBILE_BREAKPOINT_PX;
    const vv = window.visualViewport;
    const kbOpen = Boolean(
      mobile && vv && window.innerHeight - vv.height > 140
    );

    setViewport((prev) =>
      prev.width === vp.width && prev.height === vp.height ? prev : vp
    );
    setIsMobile((prev) => (prev === mobile ? prev : mobile));
    setKeyboardOpen((prev) => (prev === kbOpen ? prev : kbOpen));

    const el = islandRef.current;
    if (!el) return;
    const nextSize: IslandSize = {
      width: Math.max(el.offsetWidth, 120),
      height: Math.max(el.offsetHeight, 48),
    };

    setIslandSize((prev) =>
      prev.width === nextSize.width && prev.height === nextSize.height
        ? prev
        : nextSize
    );

    if (!mobile) {
      setState((prev) => {
        if (prev.x === null || prev.y === null) return prev;
        const clamped = clampIslandPosition({ x: prev.x, y: prev.y }, vp, nextSize);
        if (clamped.x === prev.x && clamped.y === prev.y) return prev;
        const next = { ...prev, x: clamped.x, y: clamped.y };
        savePersisted(next);
        return next;
      });
    }
  }, [islandRef, savePersisted]);

  useEffect(() => {
    if (!mounted) return;
    syncMeasurements();

    const el = islandRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => syncMeasurements());
      observer.observe(el);
    }

    const onResize = () => syncMeasurements();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.visualViewport?.addEventListener("resize", onResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [mounted, islandRef, syncMeasurements]);

  const hasExplicitCoords = state.x !== null && state.y !== null;
  const resolvedCoords: IslandCoordinates = hasExplicitCoords
    ? clampIslandPosition({ x: state.x as number, y: state.y as number }, viewport, islandSize)
    : getDefaultIslandPosition(viewport, islandSize);

  const dragListenersRef = useRef<{
    move: (e: PointerEvent) => void;
    end: (e: PointerEvent) => void;
  } | null>(null);

  const detachDragListeners = useCallback(() => {
    const active = dragListenersRef.current;
    if (!active || typeof window === "undefined") return;
    window.removeEventListener("pointermove", active.move);
    window.removeEventListener("pointerup", active.end);
    window.removeEventListener("pointercancel", active.end);
    dragListenersRef.current = null;
  }, []);

  useEffect(() => detachDragListeners, [detachDragListeners]);

  const finishDrag = useCallback(() => {
    detachDragListeners();
    const meta = dragMetaRef.current;
    if (!meta) return;
    dragMetaRef.current = null;
    setIsDragging(false);

    const { coords, snappedEdge } = snapIslandPosition(
      { x: meta.curX, y: meta.curY },
      viewportRef.current,
      islandSizeRef.current
    );
    setState((prev) => {
      const next: IslandPersistedState = {
        ...prev,
        x: coords.x,
        y: coords.y,
        snappedEdge,
      };
      savePersisted(next);
      return next;
    });
  }, [detachDragListeners, savePersisted]);

  const onDragStart = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (isMobile || state.locked) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      detachDragListeners();

      const wrapperRect = e.currentTarget
        .closest('[data-testid="dynamic-island-wrapper"]')
        ?.getBoundingClientRect();
      const originX = wrapperRect ? Math.round(wrapperRect.left) : resolvedCoords.x;
      const originY = wrapperRect ? Math.round(wrapperRect.top) : resolvedCoords.y;

      dragMetaRef.current = {
        pointerId: e.pointerId,
        startPointerX: e.clientX,
        startPointerY: e.clientY,
        originX,
        originY,
        curX: originX,
        curY: originY,
      };
      setIsDragging(true);

      const handleMove = (ev: PointerEvent) => {
        const meta = dragMetaRef.current;
        if (!meta || meta.pointerId !== ev.pointerId) return;
        const dx = ev.clientX - meta.startPointerX;
        const dy = ev.clientY - meta.startPointerY;
        const next = clampIslandPosition(
          { x: meta.originX + dx, y: meta.originY + dy },
          viewportRef.current,
          islandSizeRef.current
        );
        meta.curX = next.x;
        meta.curY = next.y;
        setState((prev) => ({
          ...prev,
          x: next.x,
          y: next.y,
          snappedEdge: "free",
        }));
      };

      const handleEnd = (ev: PointerEvent) => {
        const meta = dragMetaRef.current;
        if (!meta || meta.pointerId !== ev.pointerId) return;
        finishDrag();
      };

      dragListenersRef.current = { move: handleMove, end: handleEnd };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleEnd);
      window.addEventListener("pointercancel", handleEnd);
    },
    [isMobile, state.locked, resolvedCoords.x, resolvedCoords.y, detachDragListeners, finishDrag]
  );

  const onDragMove = useCallback(() => {
    // Handled synchronously via window pointermove listener attached in onDragStart
  }, []);

  const onDragEnd = useCallback(() => {
    finishDrag();
  }, [finishDrag]);

  const setOrientation = useCallback(
    (orientation: IslandOrientation) => {
      setState((prev) => {
        const estimated: IslandSize =
          orientation === "vertical"
            ? { width: 64, height: Math.min(340, viewport.height - 40) }
            : { width: Math.min(540, viewport.width - 40), height: 58 };
        const cur =
          prev.x !== null && prev.y !== null
            ? { x: prev.x, y: prev.y }
            : getDefaultIslandPosition(viewport, estimated);
        const clamped = clampIslandPosition(cur, viewport, estimated);
        const next: IslandPersistedState = {
          ...prev,
          orientation,
          x: clamped.x,
          y: clamped.y,
        };
        savePersisted(next);
        return next;
      });
    },
    [viewport, savePersisted]
  );

  const toggleLocked = useCallback(() => {
    setState((prev) => {
      const next = { ...prev, locked: !prev.locked };
      savePersisted(next);
      return next;
    });
  }, [savePersisted]);

  const snapToPreset = useCallback(
    (preset: Exclude<IslandSnapEdge, "free">) => {
      setState((prev) => {
        const estimated: IslandSize =
          preset === "left" || preset === "right"
            ? { width: 64, height: Math.min(340, viewport.height - 40) }
            : { width: Math.min(540, viewport.width - 40), height: 58 };
        const { coords, orientation } = getPresetIslandPosition(preset, viewport, estimated);
        const next: IslandPersistedState = {
          ...prev,
          x: coords.x,
          y: coords.y,
          orientation,
          snappedEdge: preset,
        };
        savePersisted(next);
        return next;
      });
    },
    [viewport, savePersisted]
  );

  const resetPosition = useCallback(() => {
    const next: IslandPersistedState = {
      x: null,
      y: null,
      orientation: "horizontal",
      locked: false,
      snappedEdge: "bottom-center",
    };
    setState(next);
    savePersisted(next);
  }, [savePersisted]);

  const effectiveOrientation: IslandOrientation = isMobile ? "horizontal" : state.orientation;
  const submenuPlacement = computeSubmenuPlacement(
    resolvedCoords,
    viewport,
    islandSize,
    effectiveOrientation
  );

  return {
    mounted,
    isMobile,
    keyboardOpen,
    isDragging,
    hasCustomCoords: hasExplicitCoords,
    coords: resolvedCoords,
    orientation: effectiveOrientation,
    locked: state.locked,
    snappedEdge: state.snappedEdge,
    submenuPlacement,
    onDragStart,
    onDragMove,
    onDragEnd,
    setOrientation,
    toggleLocked,
    snapToPreset,
    resetPosition,
  };
}
