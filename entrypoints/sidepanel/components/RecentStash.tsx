import { recoverStashEntry } from '@/src/services/stash-actions';
import type { Recovery } from '@/src/storage/stash-ledger';
import { runStashAction } from './StashFeedback';
import styles from './RecentStash.module.css';

export function RecentStash({ records }: { records: Recovery[] }) {
  if (!records.length) return null;
  return <details className={styles.recent}>
    <summary>Recently taken out ({records.length})</summary>
    <p>Original links kept for up to 7 days, at most 20.</p>
    <ul>{records.map(({ entry }) =>
      <li key={entry.id}>
        <span title={entry.url}>{entry.title}</span>
        <button type="button" aria-label={`Put ${entry.title} back in stash`}
          onClick={() => runStashAction(recoverStashEntry(entry.id))}>Put back</button>
      </li>
    )}</ul>
  </details>;
}
