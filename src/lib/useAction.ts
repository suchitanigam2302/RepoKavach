import { useState } from 'react';
import { useToast } from '@/context/ToastContext';
import { errorMessage } from './api';

/** Runs a change on the server, and shows a message if it fails. */
export function useAction() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const act = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (err) {
      toast('error', 'That did not work', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}
