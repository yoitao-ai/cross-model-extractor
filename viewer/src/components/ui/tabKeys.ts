import type { KeyboardEvent } from 'react';

const KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];

/**
 * Arrow keys, Home and End move between the tabs of a tablist, wrapping at the
 * ends. Selection follows focus. Attach to the element with role="tablist".
 */
export function onTabKeydown(event: KeyboardEvent<HTMLElement>): void {
  if (!KEYS.includes(event.key)) return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
  const current = tabs.indexOf(event.target as HTMLElement);
  if (current < 0) return;
  const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 }[event.key] ?? current;
  event.preventDefault();
  const tab = tabs[(next + tabs.length) % tabs.length];
  tab?.focus();
  tab?.click();
}
