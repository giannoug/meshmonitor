/**
 * @vitest-environment jsdom
 *
 * Classic's "Include replies" for unread badges: a per-viewer map preference,
 * set in You › Language & units. With it on, a device's badge also counts
 * unread channel replies and tapbacks to what this source sent (the server's
 * `includeReplies` count), as Classic's source card does. The DMs badge stays
 * direct messages only. Off by default.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '../../../components/ToastContainer';
import { renderWorkspace } from '../../test/renderWorkspace';
import { SOURCE_IDS } from '../../__fixtures__/athens';
import { renderPrefs } from '../../you/preferences/__tests__/prefsHarness';
import WorkspaceShell from '../WorkspaceShell';

const asked = () => vi.mocked(fetch).mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/messages/unread-by-source'));

function renderRail(preferences: Record<string, unknown> | null) {
  return renderWorkspace(
    <ToastProvider>
      <WorkspaceShell>
        <span />
      </WorkspaceShell>
    </ToastProvider>,
    {
      route: '/overview',
      fixtures: {
        'GET /api/user/map-preferences': () => ({ preferences }),
        'GET /api/messages/unread-by-source': (url: URL) => ({
          sources: {
            [SOURCE_IDS.heltec]: { directMessages: 2, ...(url.searchParams.get('includeReplies') === 'true' ? { channelReplies: 3 } : {}) },
          },
        }),
      },
    },
  );
}

describe('Include replies in unread badges', () => {
  it('on: a device badge adds its unread replies', async () => {
    renderRail({ unreadIncludeReplies: true });
    const rail = await screen.findByRole('navigation', { name: 'Devices' });
    await waitFor(() => expect(within(rail).getByRole('link', { name: /Heltec MeshCore, 5 unread/ })).toBeInTheDocument());
    expect(asked().some((u) => u.includes('includeReplies=true'))).toBe(true);
  });

  it('off by default: direct messages only', async () => {
    renderRail(null);
    const rail = await screen.findByRole('navigation', { name: 'Devices' });
    await waitFor(() => expect(within(rail).getByRole('link', { name: /Heltec MeshCore, 2 unread/ })).toBeInTheDocument());
    expect(asked().some((u) => u.includes('includeReplies=true'))).toBe(false);
  });

  it('You › Language & units has the switch; turning it on saves the map preference', async () => {
    const { log } = renderPrefs('/preferences/language');
    const sw = await screen.findByRole('switch', { name: 'Include replies' }, { timeout: 8000 });
    expect(sw).not.toBeChecked();
    fireEvent.click(sw);
    await waitFor(() => expect(log.mapPrefs).toContainEqual({ unreadIncludeReplies: true }));
  });
});
