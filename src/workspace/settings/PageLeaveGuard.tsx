/**
 * A page's own leave guard where there is no radio frame (a broker, a bridge,
 * a Server page): the frame holds the dock and the guard on a radio, so there
 * this draws only the page. Elsewhere it provides a dock for the page's drafts
 * (`usePendingEdit`) and a LeaveGuard over `base` (a device's settings, or the
 * Server page's own path). `exact`: a page under this one is another page.
 */
import { useContext, useMemo, type ReactNode } from 'react';
import LeaveGuard from './LeaveGuard';
import { SettingsDockContext, usePendingEdits, type SettingsDock } from './settingsDock';

export default function PageLeaveGuard({ base, exact, message, children }: { base: string | null | undefined; exact?: boolean; message?: string; children: ReactNode }) {
  const frameDock = useContext(SettingsDockContext);
  const [pending, addPending] = usePendingEdits();
  const ownDock = useMemo<SettingsDock>(() => ({ claim: () => () => {}, addPending }), [addPending]);
  if (frameDock || !base) return <>{children}</>;
  return (
    <SettingsDockContext.Provider value={ownDock}>
      {children}
      <LeaveGuard base={base} exact={exact} message={message} pending={pending} />
    </SettingsDockContext.Provider>
  );
}
