/**
 * Holds an open add / edit form (a tile server, a channel key, an embed
 * profile) for the leave guard while it differs from what it opened with
 * (#6365). Key it by the item, so another item's form starts clean.
 */
import { useState } from 'react';
import { usePendingFields } from './usePendingFields';

export default function HoldForm<T extends object>({ form, labels, discard }: { form: T; labels: Array<[keyof T, string]>; discard(): void }) {
  const [opened] = useState(form);
  const changed = labels.filter(([k]) => JSON.stringify(form[k]) !== JSON.stringify(opened[k])).map(([, label]) => label);
  usePendingFields([...new Set(changed)], discard);
  return null;
}
