import { describe, expect, it } from 'vitest';
import { isTypingTarget, shortcutKey, type KeyLike } from './shortcuts';

// A stand-in for a focused element: just the parts the rules read.
const el = (tagName: string, extra: { isContentEditable?: boolean; inModal?: boolean } = {}) =>
  ({
    tagName,
    isContentEditable: extra.isContentEditable ?? false,
    closest: () => (extra.inModal ? {} : null),
  }) as unknown as EventTarget;

const press = (key: string, patch: Partial<KeyLike> = {}): KeyLike => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  defaultPrevented: false,
  target: el('BODY'),
  ...patch,
});

describe('isTypingTarget', () => {
  it('is true for fields, dropdowns and editable regions', () => {
    expect(isTypingTarget(el('INPUT'))).toBe(true);
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true);
    expect(isTypingTarget(el('SELECT'))).toBe(true);
    expect(isTypingTarget(el('DIV', { isContentEditable: true }))).toBe(true);
  });
  it('is false for the page, buttons and links', () => {
    expect(isTypingTarget(el('BODY'))).toBe(false);
    expect(isTypingTarget(el('BUTTON'))).toBe(false);
    expect(isTypingTarget(el('A'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('shortcutKey', () => {
  it('reads the queue keys, in either case', () => {
    expect(shortcutKey(press('j'))).toBe('j');
    expect(shortcutKey(press('K'))).toBe('k');
    expect(shortcutKey(press('a'))).toBe('a');
    expect(shortcutKey(press('r'))).toBe('r');
  });
  it('never fires while focus is in a text field', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(shortcutKey(press('a', { target: el(tag) }))).toBeNull();
      expect(shortcutKey(press('Enter', { target: el(tag) }))).toBeNull();
    }
  });
  it('leaves keys with a modifier to the browser and screen reader', () => {
    expect(shortcutKey(press('r', { ctrlKey: true }))).toBeNull();
    expect(shortcutKey(press('r', { metaKey: true }))).toBeNull();
    expect(shortcutKey(press('a', { altKey: true }))).toBeNull();
  });
  it('ignores a key something else already handled, or one pressed inside a dialog', () => {
    expect(shortcutKey(press('j', { defaultPrevented: true }))).toBeNull();
    expect(shortcutKey(press('j', { target: el('BUTTON', { inModal: true }) }))).toBeNull();
  });
  it('leaves Enter alone on links and buttons, which already use it', () => {
    expect(shortcutKey(press('Enter'))).toBe('Enter');
    expect(shortcutKey(press('Enter', { target: el('A') }))).toBeNull();
    expect(shortcutKey(press('Enter', { target: el('BUTTON') }))).toBeNull();
    expect(shortcutKey(press('j', { target: el('BUTTON') }))).toBe('j');
  });
  it('ignores other named keys', () => {
    expect(shortcutKey(press('Tab'))).toBeNull();
    expect(shortcutKey(press('ArrowDown'))).toBeNull();
  });
});
