/**
 * @vitest-environment jsdom
 *
 * The packet monitor panel works on the source it is shown for (#6365): the
 * relay guess reads that source's direct-neighbour RSSI, not every readable
 * source's.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';

const monitor = vi.hoisted(() => ({ sourceId: 'src-a' as string | null }));
vi.mock('./usePacketMonitor', async (orig) => ({
  ...(await orig<typeof import('./usePacketMonitor')>()),
  usePacketMonitor: () => ({
    sourceId: monitor.sourceId, canView: true, canWriteSettings: false, deviceInfo: null, nodes: [],
    autoScroll: true, setAutoScroll: vi.fn(), filters: { search: '' }, setFilters: vi.fn(), timeWindow: 'all',
    setTimeWindow: vi.fn(), showFilters: false, setShowFilters: vi.fn(), hideOwnPackets: false, setHideOwnPackets: vi.fn(),
    captureEnabled: null, togglingCapture: false, handleToggleCapture: vi.fn(), fromNodeOptions: [], relayFilterOptions: [],
    packets: [], hiddenCount: 0, total: 0, loading: false, loadingMore: false, hasMore: false, rateLimitError: null,
    loadMore: vi.fn(), fetchPackets: vi.fn(), handleExport: vi.fn(),
  }),
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ authStatus: { authenticated: true, user: { isAdmin: false } } }) }));
vi.mock('../contexts/SettingsContext', () => ({ useSettings: () => ({ timeFormat: '24', dateFormat: 'MM/DD/YYYY' }) }));
vi.mock('../hooks/usePublicInstanceView', () => ({ usePublicInstanceView: () => ({ active: false }) }));
vi.mock('../services/api', async (orig) => {
  const actual = await orig<typeof import('../services/api')>();
  actual.default.getDirectNeighborStats = vi.fn().mockResolvedValue({});
  return actual;
});

import PacketMonitorPanel from './PacketMonitorPanel';
import apiService from '../services/api';

beforeEach(() => {
  vi.mocked(apiService.getDirectNeighborStats).mockClear();
});

describe('PacketMonitorPanel on a source', () => {
  it("reads the relay estimate from the panel's own source", async () => {
    monitor.sourceId = 'src-a';
    await act(async () => { render(<PacketMonitorPanel onClose={vi.fn()} />); });
    expect(apiService.getDirectNeighborStats).toHaveBeenCalledWith(24, 'src-a');
  });

  it('with no source (a legacy single-source view) keeps the unscoped calls', async () => {
    monitor.sourceId = null;
    await act(async () => { render(<PacketMonitorPanel onClose={vi.fn()} />); });
    expect(apiService.getDirectNeighborStats).toHaveBeenCalledWith(24, undefined);
  });
});
