import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './client';

const repo = 'https://github.com/ban-code-art/Verin';

export const updates = {
  open: async () => {
    if (isTauriRuntime()) await invoke('open_repository');
    else window.open(repo, '_blank', 'noopener,noreferrer');
  },
  check: async () => {
    if (isTauriRuntime()) return invoke<string | null>('check_update');
    window.open(repo + '/releases/latest', '_blank', 'noopener,noreferrer');
    return undefined;
  },
  install: (version: string) => invoke<void>('install_update', { version })
};

export type UpdateStatus =
  | { phase: 'ready' | 'checking' | 'current' | 'failed' | 'installing' }
  | { phase: 'available'; version: string };
