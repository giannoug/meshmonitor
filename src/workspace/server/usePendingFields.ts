/**
 * Holds a Server page's fields that keep their own Save button (#6365): while
 * `changes` (the labels of the changed fields) is not empty, leaving the page
 * asks Discard / Keep editing, under the page's own title.
 */
import { useLocation } from 'react-router-dom';
import { useSettingsCategory } from '../settings/kit/useFieldRegistry';
import { usePendingEdit } from '../settings/settingsDock';

export function usePendingFields(changes: string[], discard: () => void): void {
  const { pathname } = useLocation();
  const title = useSettingsCategory()?.title ?? '';
  usePendingEdit(changes.length ? { scope: pathname, title, changes, discard } : null);
}
