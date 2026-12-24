/**
 * @vitest-environment jsdom
 *
 * The radius of a fence that follows a waypoint is stored in km and shown in
 * the viewer's Distance Unit, as the drawn circle's radius is (#6365).
 */
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import GeofenceWaypointPicker from './GeofenceWaypointPicker';
import type { GeofenceWaypointAnchor } from './geofenceAnchor';

const settings = vi.hoisted(() => ({ unit: 'km' as 'km' | 'mi' }));
vi.mock('../../contexts/SettingsContext', () => ({ useSettingsOptional: () => ({ distanceUnit: settings.unit }) }));
vi.mock('../../services/api', () => ({ default: { get: vi.fn().mockResolvedValue([{ waypointId: 7, name: 'Hill' }]) } }));

const anchor: GeofenceWaypointAnchor = { type: 'waypoint', sourceId: 's1', waypointId: 7, radiusKm: 0.4 };
const onChange = vi.fn();
function Harness() {
  const [value, setValue] = useState<GeofenceWaypointAnchor | undefined>(anchor);
  return <GeofenceWaypointPicker value={value} sources={[{ id: 's1', name: 'S1' } as never]} onChange={(v) => { onChange(v); setValue(v); }} />;
}
const show = async () => { render(<Harness />); await act(async () => {}); };

describe('GeofenceWaypointPicker radius', () => {
  beforeEach(() => { onChange.mockClear(); });

  it('in km', async () => {
    settings.unit = 'km';
    await show();
    const field = screen.getByLabelText('Radius (km)');
    expect(field).toHaveValue(0.4);
    fireEvent.change(field, { target: { value: '2' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...anchor, radiusKm: 2 });
  });

  it('in miles, stored in km', async () => {
    settings.unit = 'mi';
    await show();
    const field = screen.getByLabelText('Radius (mi)');
    expect(field).toHaveValue(0.25);
    fireEvent.change(field, { target: { value: '2' } });
    expect(onChange.mock.calls.at(-1)![0].radiusKm).toBeCloseTo(3.21869, 4);
    expect(field).toHaveValue(2);
  });
});
