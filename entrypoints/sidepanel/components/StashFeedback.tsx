import { useEffect, useState } from 'react';
import type { StashResult } from '@/src/services/stash-protocol';
import styles from './StashFeedback.module.css';

const FEEDBACK = 'stow:stash-feedback';
function report(text: string) {
  window.dispatchEvent(new CustomEvent(FEEDBACK, { detail: text }));
}

export function runStashAction(action: Promise<StashResult | void>, bulk = false) {
  void action.then((result) => {
    if (!result) return;
    if (result.closeFailed) {
      report(`Saved ${result.saved}; ${result.closeFailed} could not close${result.skipped ? `; skipped ${result.skipped}` : ''}.`);
    } else if (bulk) {
      report(`Stashed ${result.saved}${result.skipped ? `; skipped ${result.skipped}` : ''}.`);
    } else if (!result.saved && result.skipped) {
      report('This page cannot be stashed.');
    }
  }).catch((error: unknown) => report(error instanceof Error ? error.message : 'Stow could not complete the action.'));
}

export function StashFeedback() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    const listener = (event: Event) => setMessage((event as CustomEvent<string>).detail);
    window.addEventListener(FEEDBACK, listener);
    return () => window.removeEventListener(FEEDBACK, listener);
  }, []);
  return <div role="status" className={styles.feedback}>
    {message && <>{message} <button type="button" onClick={() => setMessage('')} aria-label="Dismiss stash status">×</button></>}
  </div>;
}
