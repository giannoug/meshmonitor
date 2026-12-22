/**
 * @vitest-environment jsdom
 *
 * Channel file import on the connected node, shared by both layouts: a missing
 * MQTT uplink or downlink flag means off (#6365). It used to mean on.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useChannelActions } from './channelSlots';
import apiService from '../../services/api';

vi.mock('../ToastContainer', () => ({ useToast: () => ({ showToast: () => undefined }) }));

afterEach(() => vi.restoreAllMocks());

const importFile = async (channel: Record<string, unknown>) => {
  const send = vi.spyOn(apiService, 'importChannel').mockResolvedValue({} as never);
  const { result } = renderHook(() => useChannelActions('src-1'));
  expect(await result.current.importJson(3, JSON.stringify({ channel }))).toBe(true);
  return send.mock.calls[0][1];
};

describe('importJson MQTT flags', () => {
  it.each([[{}], [{ uplinkEnabled: null, downlinkEnabled: null }]])('are off when the file has %j', async (flags) => {
    expect(await importFile({ name: 'Private', ...flags })).toMatchObject({ uplinkEnabled: false, downlinkEnabled: false });
  });

  it('are kept when the file has them', async () => {
    expect(await importFile({ name: 'Open', uplinkEnabled: true, downlinkEnabled: 1 })).toMatchObject({ uplinkEnabled: true, downlinkEnabled: true });
  });
});
