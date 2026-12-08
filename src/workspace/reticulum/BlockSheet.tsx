/**
 * Block a Reticulum destination (#6743), as today's ReticulumBlockDialog:
 * future messages from it are dropped for every user of this source; the
 * choice adds "and delete history". Asks first, Enter does not confirm. The
 * caller's `onConfirm` throws on failure so the sheet shows the error.
 * Database only: nothing goes over RNS or LXMF.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { UseReticulumState } from '../../components/Reticulum/hooks/useReticulum';
import ConfirmSheet from '../patterns/ConfirmSheet';
import styles from './Reticulum.module.css';

export interface BlockSheetProps {
  open: boolean;
  peerName: string;
  onConfirm(opts: { deleteHistory: boolean }): Promise<void>;
  onCancel(): void;
}

export default function BlockSheet({ open, peerName, onConfirm, onCancel }: BlockSheetProps) {
  const { t } = useTranslation();
  const [deleteHistory, setDeleteHistory] = useState(false);
  const close = () => {
    setDeleteHistory(false);
    onCancel();
  };
  return (
    <ConfirmSheet
      open={open}
      title={t('reticulum.block.title', 'Block {{peer}}?', { peer: peerName })}
      body={
        <>
          <p>{t('reticulum.block.help')}</p>
          <label className={styles.checkRow}>
            <input type="checkbox" checked={deleteHistory} onChange={(e) => setDeleteHistory(e.target.checked)} />
            <span>{t('reticulum.block.delete_help')}</span>
          </label>
        </>
      }
      confirmLabel={deleteHistory ? t('reticulum.block.confirm_delete', 'Block and delete history') : t('reticulum.block.confirm', 'Block')}
      danger
      submitOnEnter={false}
      onCancel={close}
      onConfirm={async () => {
        await onConfirm({ deleteHistory });
        setDeleteHistory(false);
      }}
    />
  );
}

/**
 * Block, then delete the stored history when asked (today's two routes, in
 * today's order). Throws for the sheet: a failed block with the generic copy,
 * a block that held but a delete that failed with words that say so.
 */
export async function blockThenDelete(
  rns: Pick<UseReticulumState, 'blockDestination' | 'deleteConversation'>,
  destinationHash: string,
  deleteHistory: boolean,
  t: TFunction,
): Promise<void> {
  if (!(await rns.blockDestination(destinationHash))) throw new Error();
  if (deleteHistory && (await rns.deleteConversation(destinationHash)) === null) {
    throw new Error(t('workspace.reticulum.block_delete_failed', 'Blocked, but the stored history could not be deleted.'));
  }
}
