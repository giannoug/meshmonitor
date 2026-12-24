/**
 * @vitest-environment jsdom
 *
 * Texts that say which permission is missing, in both layouts, name it as the
 * Users page does, not by its internal id (#6365).
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, Trans, initReactI18next } from 'react-i18next';
import en from '../../public/locales/en.json';

describe('messages.permission_denied', () => {
  it('names "Messages & DM" in words', async () => {
    const i18n = i18next.createInstance();
    await i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <Trans i18nKey="messages.permission_denied" components={{ strong: <strong /> }} />
      </I18nextProvider>,
    );
    expect(container.textContent).toBe('You need read access to Messages & DM to view direct messages.');
    expect(container.querySelector('strong')?.textContent).toBe('Messages & DM');
  });
});

describe('texts that name a permission', () => {
  it.each([
    ['security.no_permission_messages', 'You need read access to Messages & DM to view direct messages.'],
    ['security.no_permission_send', 'You need write access to Messages & DM to send notifications.'],
    // What GET /api/packets asks for; channel and message access then decide which packets are listed.
    ['settings.packet_monitor_description', 'Configure the mesh traffic monitor that displays all packets on the network. Viewing it needs read access to Packet Monitor.'],
  ])('%s', (key, text) => {
    expect((en as Record<string, string>)[key]).toBe(text);
  });
});
