/**
 * @vitest-environment jsdom
 *
 * Server pages ask before they drop a typed value (#6365): a field that saves
 * on blur and a field with its own Save button both hold their value, and
 * leaving the page asks Discard / Keep editing, as a device's settings do.
 * Nothing is saved by leaving. fireEvent.click moves no focus, so a blur field
 * is still unsaved when the link is clicked (as with Back or a typed value
 * that is not valid yet).
 */
import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import LeaveGuard from '../../settings/LeaveGuard';
import { grants, renderServer, type ServerRenderOptions } from './serverHarness';
import type { PendingEdit } from '../../settings/settingsDock';
import type { ServerLog } from '../../__fixtures__/server';

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const field = (label: string | RegExp) => screen.findByLabelText(label);
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const linkTo = (path: string) => {
  const a = document.querySelector<HTMLAnchorElement>(`a[href="${path}"]`);
  if (!a) throw new Error(`no link to ${path}`);
  return a;
};
const where = () => screen.getByTestId('where').textContent;
const QUESTION = 'Discard unsaved changes?';
const SECRET = (name: string) => ({ name, updatedAt: 1, status: 'ok' });
const saves = (log: ServerLog) => log.writes.filter((w) => w.method !== 'GET');

interface Case {
  name: string;
  path: string;
  edit(): Promise<void>;
  /** The page's name and the field's label, as the sheet lists them. */
  title: string;
  label: string;
  opts?: ServerRenderOptions;
}

const cases: Case[] = [
  { name: 'General: a number', path: '/server/general', edit: async () => type(await field('Destination retention cap'), '3000'), title: 'General', label: 'Destination retention cap' },
  { name: 'Backup: backups to keep', path: '/server/backup', edit: async () => type(await field('Maximum Backups to Keep'), '9'), title: 'Backup & maintenance', label: 'Maximum Backups to Keep' },
  { name: 'Backup: a retention period', path: '/server/backup', edit: async () => type(await field('Message Retention'), '45'), title: 'Backup & maintenance', label: 'Message Retention' },
  { name: 'Background jobs: a status number', path: '/server/background-jobs', edit: async () => type(await field('Maximum acceptable accuracy (km)'), '7'), title: 'Background jobs', label: 'Maximum acceptable accuracy (km)' },
  {
    // The page is View only for a non-admin, but today's server saves this row for a settings writer.
    name: 'Background jobs: a writer-only row',
    path: '/server/background-jobs',
    opts: { permissions: grants({ write: true }) },
    edit: async () => type(await writerNumber(), '77'),
    title: 'Background jobs',
    label: 'Router cluster max link',
  },
  { name: 'Integrations: a feed port', path: '/server/integrations', edit: async () => { fireEvent.click(await screen.findByRole('switch', { name: 'Enable CoT feed' })); await waitFor(() => expect(screen.getByLabelText('Feed port')).toBeEnabled()); type(screen.getByLabelText('Feed port'), '9000'); }, title: 'Integrations', label: 'Feed port' },
  { name: 'Integrations: a translation key', path: '/server/integrations', edit: async () => type(await field('DeepL Auth Key'), 'typed-key'), title: 'Integrations', label: 'DeepL Auth Key' },
  { name: 'Integrations: the MeshWars key', path: '/server/integrations', edit: async () => type(await field('MeshWars API key'), 'typed-key'), title: 'Integrations', label: 'MeshWars API key' },
  { name: 'Map: the Carto key', path: '/server/map', edit: async () => type(await field('Carto Basemap API Key'), 'typed-key'), title: 'Map & tiles', label: 'Carto Basemap API Key' },
  { name: 'Map: a new tile server', path: '/server/map', edit: async () => { fireEvent.click(await button('Add Custom Tile Server')); type((await screen.findAllByLabelText(/^NameA friendly/))[0], 'Coast tiles'); }, title: 'Map & tiles', label: 'Name' },
  { name: 'Map: a layer name', path: '/server/map', edit: async () => type(await screen.findByDisplayValue('Attica coverage'), 'Attica'), title: 'Map & tiles', label: 'Layer name' },
  { name: 'Map: a style name', path: '/server/map', edit: async () => type(await screen.findByDisplayValue('Athens dark (vector)'), 'Athens'), title: 'Map & tiles', label: 'Style name' },
  { name: 'Notification services: a URL', path: '/server/notification-services', edit: async () => type(await field('Apprise API Server URL'), 'http://apprise:8000'), title: 'Notification services', label: 'Apprise API Server URL' },
  { name: 'Notification services: the contact email', path: '/server/notification-services', edit: async () => type(await field(/^Contact Email/), 'mailto:ops@example.com'), title: 'Notification services', label: 'Contact Email (VAPID Subject), not saved' },
  { name: 'Security: a number', path: '/server/security', edit: async () => type(await field('Admin command attempts'), '5'), title: 'Security & privacy', label: 'Admin command attempts' },
  { name: 'Security: a disclosure URL', path: '/server/security', edit: async () => type(await field('Terms of service URL'), 'https://example.com/terms'), title: 'Security & privacy', label: 'Terms of service URL' },
  { name: 'Analytics: the form', path: '/server/analytics', edit: async () => type(await field('Domain'), 'stats.example.com'), title: 'Analytics', label: 'Domain' },
  { name: 'Channel database: a new key', path: '/server/channel-database', edit: async () => { fireEvent.click(await button('Add Channel')); type(await field('Channel Name'), 'Coast'); }, title: 'Channel database', label: 'Channel Name' },
  { name: 'Embed: a profile', path: '/server/embed', edit: async () => { fireEvent.click(await button('Edit Athens public')); type(await field(/Allowed Origins/), 'https://example.com'); }, title: 'Embed', label: 'Allowed Origins' },
  { name: 'Scripts: a new secret', path: '/server/scripts', edit: async () => type(await field('Name'), 'API_KEY'), title: 'Scripts', label: 'Script Secrets' },
];

/** The first number field a settings writer may edit on Background jobs. */
async function writerNumber() {
  await screen.findAllByRole('spinbutton');
  await waitFor(() => expect(screen.getAllByRole('spinbutton').some((el) => !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly)).toBe(true));
  return screen.getAllByRole('spinbutton').find((el) => !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly)!;
}

describe('Server pages ask before leaving with an unsaved value (#6365)', () => {
  it.each(cases)('$name', async ({ path, edit, title, label, opts }) => {
    const { log } = renderServer(path, opts);
    await edit();
    const before = saves(log).length;
    const target = path === '/server/general' ? '/server/map' : '/server/general';
    fireEvent.click(linkTo(target));
    const sheet = await screen.findByRole('dialog', { name: QUESTION });
    expect(sheet).toHaveTextContent(title);
    // These are MeshMonitor's settings, not a device's.
    expect(sheet).toHaveTextContent('You have changes that are not saved. Leaving this page drops them.');
    expect(sheet).toHaveTextContent(label);
    expect(where()).toBe(path);

    // Keep editing stays; the next click asks again.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull());
    expect(where()).toBe(path);

    fireEvent.click(linkTo(target));
    fireEvent.click(within(await screen.findByRole('dialog', { name: QUESTION })).getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(where()).toBe(target));
    await act(async () => {});
    expect(saves(log)).toHaveLength(before);
  });

  it('asks nothing when nothing changed, or when the stored value is typed back', async () => {
    renderServer('/server/analytics');
    const domain = await field('Domain');
    type(domain, 'x');
    type(domain, 'mesh.athensmesh.gr');
    fireEvent.click(linkTo('/server/general'));
    await waitFor(() => expect(where()).toBe('/server/general'));
    expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull();
  });

  it('asks nothing for a field typed and cleared again whose key was never stored', async () => {
    renderServer('/server/map', { settings: {} });
    const key = await field('Carto Basemap API Key');
    type(key, 'x');
    type(key, '');
    fireEvent.click(linkTo('/server/general'));
    await waitFor(() => expect(where()).toBe('/server/general'));
  });

  it('asks nothing after Save', async () => {
    const { log } = renderServer('/server/map');
    const key = await field('Carto Basemap API Key');
    type(key, 'typed-key');
    fireEvent.click(within(key.closest('[data-setting-id]') as HTMLElement).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saves(log)).toHaveLength(1));
    await screen.findByText('Saved');
    fireEvent.click(linkTo('/server/general'));
    await waitFor(() => expect(where()).toBe('/server/general'));
  });

  it('phone: a page under this one is another page, so it asks too', async () => {
    renderServer('/server/integrations', { phone: true });
    type(await field('DeepL Auth Key'), 'typed-key');
    fireEvent.click(linkTo('/server/integrations/adsb'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('DeepL Auth Key');
    expect(where()).toBe('/server/integrations');
  });

  it('phone: the retention page asks, and names itself', async () => {
    const { log } = renderServer('/server/backup/retention', { phone: true });
    type(await field('Message Retention'), '45');
    fireEvent.click(linkTo('/server/backup'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('Message Retention');
    expect(saves(log)).toHaveLength(0);
  });

  it('reload and close ask through the browser while a value is unsaved', async () => {
    renderServer('/server/map');
    const event = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const key = await field('Carto Basemap API Key');
    expect(event()).toBe(false);
    type(key, 'typed-key');
    await waitFor(() => expect(event()).toBe(true));
  });

  it('an unmount never saves a typed value', async () => {
    const { log, unmount } = renderServer('/server/backup');
    type(await field('Maximum Backups to Keep'), '9');
    unmount();
    await act(async () => {});
    expect(saves(log)).toHaveLength(0);
  });

  it('phone: a URL typed in its sheet, and a document draft left in its sheet, are held', async () => {
    renderServer('/server/security', { phone: true });
    fireEvent.click(await button(/athensmesh\.gr\/contact/));
    type(await screen.findByRole('textbox', { name: 'Contact URL' }), 'https://example.com');
    fireEvent.click(linkTo('/server'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('Contact URL');
  });

  it('a document edited and closed without Publish is held', async () => {
    renderServer('/server/security');
    fireEvent.click(await button('Edit Privacy Policy'));
    const sheet = await screen.findByRole('dialog', { name: 'Privacy Policy' });
    type(within(sheet).getByLabelText('Document (Markdown)'), '# Draft');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    fireEvent.click(linkTo('/server/general'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('Privacy Policy');
  });

  it('a script source typed and not saved is held', async () => {
    renderServer('/server/scripts');
    fireEvent.click(await button('Check for updates'));
    const source = await screen.findByLabelText(/^GitHub path for/);
    type(source, 'example/repo');
    fireEvent.click(linkTo('/server/general'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('Scripts');
  });

  it('typed secret: Delete on another row drops the open Replace field, so nothing is left to ask about', async () => {
    renderServer('/server/scripts', { fixtures: { 'GET /api/script-secrets': () => ({ success: true, data: { canStore: true, secrets: [SECRET('A_KEY'), SECRET('B_KEY')] } }) } });
    const row = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement;
    fireEvent.click(within(await row('A_KEY')).getByRole('button', { name: /Replace/ }));
    type((await row('A_KEY')).querySelector('input')!, 'typed');
    fireEvent.click(within(await row('B_KEY')).getByRole('button', { name: /Delete/ }));
    fireEvent.click(linkTo('/server/general'));
    await waitFor(() => expect(where()).toBe('/server/general'));
    expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull();
  });

  it('a script source typed and then filtered out of the list is still held', async () => {
    renderServer('/server/scripts');
    fireEvent.click(await button('Check for updates'));
    type(await screen.findByLabelText(/^GitHub path for/), 'example/repo');
    type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.queryByLabelText(/^GitHub path for/)).toBeNull();
    fireEvent.click(linkTo('/server/general'));
    expect(await screen.findByRole('dialog', { name: QUESTION })).toHaveTextContent('GitHub path for');
  });

  // Back moves no focus, so the field still has it when the sheet opens and takes it.
  describe('Back with the cursor still in the field', () => {
    const back = async () => {
      const rig = renderServer('/server/general');
      await field('Destination retention cap');
      fireEvent.click(linkTo('/server/backup'));
      const input = await field('Maximum Backups to Keep');
      act(() => input.focus());
      type(input, '9');
      await act(async () => {});
      act(() => rig.back());
      return { ...rig, input, sheet: await screen.findByRole('dialog', { name: QUESTION }) };
    };

    it('asks, and saves nothing meanwhile', async () => {
      const { log, sheet } = await back();
      await act(async () => {});
      expect(sheet).toBeInTheDocument();
      expect(sheet).toHaveTextContent('Maximum Backups to Keep');
      expect(saves(log)).toHaveLength(0);
      fireEvent.click(within(sheet).getByRole('button', { name: 'Discard changes' }));
      await waitFor(() => expect(where()).toBe('/server/general'));
      expect(saves(log)).toHaveLength(0);
    });

    it('Keep editing returns to the field, which then saves on blur as usual', async () => {
      const { log, sheet, input } = await back();
      fireEvent.click(within(sheet).getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(input).toHaveFocus());
      expect(input).toHaveValue(9);
      expect(saves(log)).toHaveLength(0);
      act(() => input.blur());
      await waitFor(() => expect(saves(log)).toHaveLength(1));
      // Nothing is left over: the next keystroke opens no sheet.
      act(() => input.focus());
      type(input, '1');
      await act(async () => {});
      expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull();
    });
  });

  it('a sheet whose edit was saved meanwhile closes for good', async () => {
    const edit = { scope: '/server/integrations', title: 'Integrations', changes: ['Key'], discard: () => {} };
    const guard = (pending: PendingEdit | null) => (
      <MemoryRouter initialEntries={['/server/integrations']}>
        <a href="/server/general">general</a>
        <LeaveGuard base="/server/integrations" exact pending={pending} />
      </MemoryRouter>
    );
    const { rerender } = render(guard(edit));
    fireEvent.click(screen.getByText('general'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    rerender(guard(null));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    rerender(guard(edit));
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Back to a page under this one asks too', async () => {
    const pending = { scope: '/server/integrations', title: 'Integrations', changes: ['Key'], discard: () => {} };
    render(
      <MemoryRouter initialEntries={['/server/integrations']}>
        <LeaveGuardOnce pending={pending} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('sub-page'));
    fireEvent.click(screen.getByText('open'));
    fireEvent.click(screen.getByText('edit'));
    await act(async () => {});
    fireEvent.click(screen.getByText('back'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

/** A guard that saw the page under it first, then holds an edit. */
function LeaveGuardOnce({ pending }: { pending: PendingEdit }) {
  const navigate = useNavigate();
  const [held, setHeld] = useState<PendingEdit | null>(null);
  return (
    <>
      <button type="button" onClick={() => void navigate('/server/integrations/adsb')}>sub-page</button>
      <button type="button" onClick={() => void navigate('/server/integrations')}>open</button>
      <button type="button" onClick={() => void navigate(-1)}>back</button>
      <button type="button" onClick={() => setHeld(pending)}>edit</button>
      <LeaveGuard base="/server/integrations" exact pending={held} />
    </>
  );
}
