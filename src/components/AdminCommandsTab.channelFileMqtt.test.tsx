/**
 * @vitest-environment jsdom
 *
 * Channel files on the Admin Commands page: a missing MQTT uplink or downlink
 * flag means off, in an import and in an export (#6365). It used to mean on,
 * so an old or hand-made file switched a private channel's MQTT on.
 *
 * Nothing here reaches a radio: `apiService` is mocked.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  showToast: vi.fn(),
  apiPost: vi.fn(),
  apiSendAdminCommand: vi.fn(),
  importChannel: vi.fn(),
}));

// `t` must keep one identity across renders (see AdminCommandsTab.txDisabled.test.tsx).
vi.mock('react-i18next', () => {
  const t = (key: string, fallback?: string | Record<string, unknown>) => (typeof fallback === 'string' ? fallback : key);
  return { useTranslation: () => ({ t }) };
});
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('./ToastContainer', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('../hooks/useResolvedSourceId', () => ({ useResolvedSourceId: () => 'source-1' }));
vi.mock('../hooks/useTxStatus', () => ({ useTxStatus: () => ({ isTxDisabled: false }) }));
vi.mock('../services/api', () => ({
  default: {
    setBaseUrl: vi.fn(),
    post: h.apiPost,
    sendAdminCommand: h.apiSendAdminCommand,
    exportChannel: vi.fn(),
    importChannel: h.importChannel,
    getAllChannels: vi.fn().mockResolvedValue([]),
    ensureSessionPasskey: vi.fn().mockResolvedValue({ success: true, hasPasskey: true, remainingSeconds: 300 }),
  },
}));
vi.mock('./SectionNav', () => ({ default: () => null }));
vi.mock('./configuration/ImportConfigModal', () => ({ ImportConfigModal: () => null }));
vi.mock('./configuration/ExportConfigModal', () => ({ ExportConfigModal: () => null }));
vi.mock('./admin-commands/AutoFavoriteManagementSection', () => ({ default: () => null }));

import AdminCommandsTab from './AdminCommandsTab';

const LOCAL_NODE_ID = '!00000064';
const localNode = { nodeNum: 100, user: { id: LOCAL_NODE_ID, longName: 'Local Node', shortName: 'LOC1' } };
const remoteNode = { nodeNum: 200, user: { id: '!000000c8', longName: 'Remote Node', shortName: 'REM1' } };
const CHANNELS_ID = 'admin-channel-config';

function renderTab(node: 'local' | 'remote') {
  localStorage.setItem('adminCommandsExpandedSections', JSON.stringify({ 'radio-config': true, [CHANNELS_ID]: true }));
  render(<AdminCommandsTab nodes={[localNode, remoteNode]} currentNodeId={LOCAL_NODE_ID} channels={[]} />);
  if (node === 'local') return;
  fireEvent.focus(screen.getByPlaceholderText('Local Node'));
  fireEvent.click(screen.getByText('Remote Node'));
}

const channels = () => within(document.getElementById(CHANNELS_ID) as HTMLElement);

async function importFile(channel: Record<string, unknown>) {
  fireEvent.click(channels().getAllByRole('button', { name: /common\.import/ })[1]);
  const input = await waitFor(() => {
    const el = document.querySelector<HTMLInputElement>('input[type="file"][accept=".json"]');
    expect(el).not.toBeNull();
    return el!;
  });
  fireEvent.change(input, { target: { files: [new File([JSON.stringify({ version: '1.0', channel })], 'c.json')] } });
  const confirm = screen.getByRole('button', { name: 'admin_commands.import_channel_button' });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
}
const setChannelConfig = () =>
  h.apiSendAdminCommand.mock.calls.map(([body]) => body).find((b) => b.command === 'setChannel')?.config;

const bare = { name: 'Private', psk: 'AQ==', role: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.apiPost.mockResolvedValue({ channel: bare });
  h.apiSendAdminCommand.mockResolvedValue({ success: true });
  h.importChannel.mockResolvedValue({});
});
afterEach(() => vi.unstubAllGlobals());

describe('AdminCommandsTab channel files without MQTT flags', () => {
  it('import to a remote node with both off', async () => {
    renderTab('remote');
    await importFile(bare);
    await waitFor(() => expect(setChannelConfig()).toMatchObject({ name: 'Private', uplinkEnabled: false, downlinkEnabled: false }));
  });

  it('import to the own node with both off', async () => {
    renderTab('local');
    await importFile(bare);
    await waitFor(() => expect(h.importChannel).toHaveBeenCalledTimes(1));
    expect(h.importChannel.mock.calls[0][1]).toMatchObject({ uplinkEnabled: false, downlinkEnabled: false });
  });

  it('flags in the file are kept', async () => {
    renderTab('remote');
    await importFile({ ...bare, uplinkEnabled: 1, downlinkEnabled: false });
    await waitFor(() => expect(setChannelConfig()).toMatchObject({ uplinkEnabled: true, downlinkEnabled: false }));
  });

  it('a remote node that reports no flags exports with both off', async () => {
    const blobs: string[] = [];
    vi.stubGlobal('Blob', class { constructor(parts: string[]) { blobs.push(parts.join('')); } });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
    renderTab('remote');
    // The import's read-back is what gives the row its Export button.
    await importFile(bare);
    fireEvent.click(await channels().findByRole('button', { name: /common\.export/ }, { timeout: 4000 }));
    await waitFor(() => expect(blobs).toHaveLength(1));
    expect(JSON.parse(blobs[0]).channel).toMatchObject({ uplinkEnabled: false, downlinkEnabled: false });
  }, 15000);
});
