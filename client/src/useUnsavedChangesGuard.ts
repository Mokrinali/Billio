// Asks before unsaved edits are thrown away: on reload or closing the tab (the browser's own question)
// and on any move to another page of the app — menu links, the browser's Back and Forward buttons.
import { useEffect } from 'react';
import { useBlocker } from 'react-router-dom';

export const UNSAVED_QUESTION = 'შეუნახავი ცვლილებები დაიკარგება. გახვიდე შენახვის გარეშე?';

/** Pages holding unsaved edits right now; things that are not navigation (the company picker) ask too. */
let guardedPages = 0;

/** True, or the user agreed to lose the unsaved edits. */
export function confirmLeavingUnsaved(): boolean {
  return guardedPages === 0 || window.confirm(UNSAVED_QUESTION);
}

export function useUnsavedChangesGuard(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    guardedPages++;
    return () => {
      guardedPages--;
    };
  }, [active]);

  // Only a different page counts: the editor itself replaces its own address after saving.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      active && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  );

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (window.confirm(UNSAVED_QUESTION)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);

  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);
}
