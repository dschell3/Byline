// SCRUM-25: single-key shortcuts for working through the review queue (P19, P20).
// A shortcut is a faster route to a button that is already on screen, never the only one.
import { useEffect, useRef } from 'react';

// The parts of a keydown event the rules below look at. A plain object in tests.
export type KeyLike = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
};

type ElementLike = {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
// Enter already means something on these, so a page shortcut on Enter must leave them alone.
const PRESSABLE_TAGS = new Set(['A', 'BUTTON', 'SUMMARY']);

// True while focus is somewhere the key is text: a field, a dropdown, an editable region.
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as ElementLike | null;
  if (!el?.tagName) return false;
  return TYPING_TAGS.has(el.tagName.toUpperCase()) || el.isContentEditable === true;
}

// The shortcut a keydown asks for, or null when the page should ignore it: focus is in a
// text field, a modifier is held (so browser and screen reader keys keep working), something
// else already handled the key, or a modal (the phone menu, a dialog) is open over the page.
export function shortcutKey(event: KeyLike): string | null {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return null;
  if (isTypingTarget(event.target)) return null;
  const el = event.target as ElementLike | null;
  if (el?.closest?.('[aria-modal="true"], [role="dialog"]')) return null;
  if (event.key === 'Enter') {
    return el?.tagName && PRESSABLE_TAGS.has(el.tagName.toUpperCase()) ? null : 'Enter';
  }
  return event.key.length === 1 ? event.key.toLowerCase() : null;
}

function modalOpen(): boolean {
  return document.querySelector('[aria-modal="true"]') !== null;
}

// Runs handlers[key] for each shortcut pressed on the page while `enabled` is true.
// The latest handlers are always used, so callers can pass a fresh object every render.
export function useShortcuts(handlers: Record<string, () => void>, enabled = true): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    function onKey(event: KeyboardEvent) {
      const key = shortcutKey(event);
      if (key === null || modalOpen()) return;
      const handler = latest.current[key];
      if (!handler) return;
      event.preventDefault();
      handler();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled]);
}
