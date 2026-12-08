"use client";
import { createContext, useContext, type RefObject } from "react";

/**
 * Some views (e.g. the deck detail column) are not scrolled by `.main-content`.
 * Provide the actual scroll container so shared infinite-scroll behavior can
 * listen to the right element.
 */
export const ScrollRootContext = createContext<RefObject<HTMLElement | null> | null>(null);

export function useScrollRoot(): RefObject<HTMLElement | null> | null {
  return useContext(ScrollRootContext);
}
