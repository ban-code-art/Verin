import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppSettings,
  BootstrapState,
  FinishRequestOutcome,
  MorphCanvas,
  QuickCompleteOutcome,
  ResetRoundOutcome,
  ResizeCanvas,
  ResizeEdge,
  ResizeStep,
  SessionFilter,
  SessionPageDto,
  StatsSummary,
  VisualRect,
  SettingsUpdateResult,
  TimerTickPayload,
  TourStageBounds,
  WindowSurface
} from '../types/domain';
import { createMockBackend } from './mockBackend';

export const isTauriRuntime = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const tauriIpc = {
  getBootstrapState: () => invoke<BootstrapState>('get_bootstrap_state'),

  // Pomodoro
  startFocus: (taskId?: number | null) =>
    invoke<BootstrapState>('start_focus', { taskId: taskId === undefined ? undefined : taskId }),
  pauseFocus: () => invoke<BootstrapState>('pause_focus'),
  resumeFocus: () => invoke<BootstrapState>('resume_focus'),
  adjustActiveFocus: (deltaMin: number) =>
    invoke<{ targetMin: number; state: BootstrapState }>('adjust_active_focus', { deltaMin }),
  requestFinishFocus: () =>
    invoke<{ result: FinishRequestOutcome; state: BootstrapState }>('request_finish_focus'),
  confirmFinishFocus: (choice: 'overlearn' | 'early_break' | 'early_idle') =>
    invoke<BootstrapState>('confirm_finish_focus', { choice }),
  finishOverlearning: () => invoke<BootstrapState>('finish_overlearning'),
  abortFocus: () => invoke<BootstrapState>('abort_focus'),
  completeCurrentTaskQuick: () =>
    invoke<{ result: QuickCompleteOutcome; state: BootstrapState }>('complete_current_task_quick'),
  undoQuickComplete: () =>
    invoke<{ undone: boolean; state: BootstrapState }>('undo_quick_complete'),
  resetActiveRound: () =>
    invoke<{ result: ResetRoundOutcome; state: BootstrapState }>('reset_active_round'),
  extendBreak: (deltaMin: number) =>
    invoke<{ targetSec: number; state: BootstrapState }>('extend_break', { deltaMin }),
  skipBreak: () => invoke<BootstrapState>('skip_break'),
  startNextFromBreakDone: () => invoke<BootstrapState>('start_next_from_break_done'),

  // Tasks & Later
  createTask: (name: string, note: string, subs: string[]) =>
    invoke<BootstrapState>('create_task', { name, note, subs }),
  updateTask: (id: number, name: string, note: string, subs: string[]) =>
    invoke<BootstrapState>('update_task', { id, name, note, subs }),
  toggleTaskDone: (id: number) => invoke<BootstrapState>('toggle_task_done', { id }),
  toggleSubstep: (taskId: number, subId: number) =>
    invoke<BootstrapState>('toggle_substep', { taskId, subId }),
  deleteTask: (id: number) => invoke<BootstrapState>('delete_task', { id }),
  selectCurrentTask: (taskId: number | null) =>
    invoke<BootstrapState>('select_current_task', { taskId }),
  addLaterItem: (text: string) => invoke<BootstrapState>('add_later_item', { text }),
  promoteLaterToTask: (id: number) => invoke<BootstrapState>('promote_later_to_task', { id }),
  deleteLaterItem: (id: number) => invoke<BootstrapState>('delete_later_item', { id }),

  // Sessions & Stats
  createManualSession: (
    taskId: number | null,
    minutes: number,
    note: string,
    endedAtMs?: number | null
  ) =>
    invoke<BootstrapState>('create_manual_session', {
      taskId,
      minutes,
      note,
      endedAtMs: endedAtMs ?? null
    }),
  updateSessionNote: (id: number, note: string) =>
    invoke<BootstrapState>('update_session_note', { id, note }),
  deleteSession: (id: number) => invoke<BootstrapState>('delete_session', { id }),
  restoreDeletedSession: () =>
    invoke<{ restored: boolean; state: BootstrapState }>('restore_deleted_session'),
  getStatsSummary: () => invoke<StatsSummary>('get_stats_summary'),
  queryFocusSessions: (params?: { limit?: number; offset?: number; filter?: SessionFilter }) =>
    invoke<SessionPageDto>('query_focus_sessions', {
      limit: params?.limit ?? 40,
      offset: params?.offset ?? 0,
      filter: params?.filter ?? 'all'
    }),

  // Settings & Data
  updateSettings: (patch: Partial<AppSettings>) =>
    invoke<{ result: SettingsUpdateResult; state: BootstrapState }>('update_settings', { patch }),
  resetWindowPositions: () => invoke<BootstrapState>('reset_window_positions'),
  resetCapsuleSize: () => invoke<BootstrapState>('reset_capsule_size'),
  openDataDir: () => invoke<void>('open_data_dir'),

  // Native Window & Overlays
  setSurface: (surface: WindowSurface) => invoke<BootstrapState>('set_surface', { surface }),
  prepareMorphCanvas: (targetStandardHeight?: number) =>
    invoke<MorphCanvas>('prepare_morph_canvas', {
      targetStandardHeight: targetStandardHeight ?? null
    }),
  presentMorphCanvas: (id: number) => invoke<void>('present_morph_canvas', { id }),
  revealMorphFrame: (id: number, entering: boolean) => invoke<void>('reveal_morph_frame', { id, entering }),
  commitMorphCanvas: (id?: number) => invoke<void>('commit_morph_canvas', { id: id ?? null }),
  syncStandardHeight: (logicalHeight: number) =>
    invoke<void>('sync_standard_height', { logicalHeight }),
  hideWindow: () => invoke<void>('hide_window'),
  showWindow: () => invoke<void>('show_window'),
  beginWindowDrag: (origin: [number, number]) => invoke<void>('begin_window_drag', { origin }),
  stepWindowDrag: () => invoke<{ x: number; y: number }>('step_window_drag'),
  endWindowDrag: () => invoke<void>('end_window_drag'),
  beginCapsuleResize: (edge: ResizeEdge, origin: [number, number]) =>
    invoke<ResizeCanvas | null>('begin_capsule_resize', { edge, origin }),
  stepCapsuleResize: () => invoke<ResizeStep>('step_capsule_resize'),
  endCapsuleResize: (finalRect?: VisualRect | null) =>
    invoke<BootstrapState>('end_capsule_resize', { finalRect: finalRect ?? null }),
  expandSlipBounds: (open: boolean) => invoke<boolean>('expand_slip_bounds', { open }),
  setPauseWarningCardBounds: (open: boolean, keepVisible: boolean) =>
    invoke<boolean>('set_pause_warning_card_bounds', { open, keepVisible }),
  showAuxTooltip: (text: string, anchorRect: VisualRect) => invoke<void>('show_aux_tooltip', { text, anchorRect }),
  hideAuxTooltip: () => invoke<void>('hide_aux_tooltip'),
  showAuxToast: (message: string) => invoke<void>('show_aux_toast', { message }),
  hideAuxToast: () => invoke<void>('hide_aux_toast'),
  showCapsuleContextMenu: () => invoke<void>('show_capsule_context_menu'),
  enterTourStage: () => invoke<TourStageBounds>('enter_tour_stage'),
  exitTourStage: () => invoke<void>('exit_tour_stage'),

  // Diagnostics
  logFrontendError: (source: string, message: string, stack?: string) =>
    invoke<void>('log_frontend_error', { source, message, stack: stack ?? null }),

  // Event Subscriptions
  onTimerTick: (cb: (payload: TimerTickPayload) => void): Promise<UnlistenFn> =>
    listen<TimerTickPayload>('timer:tick', (e) => cb(e.payload)),
  onStateSnapshot: (cb: (state: BootstrapState) => void): Promise<UnlistenFn> =>
    listen<BootstrapState>('state:snapshot', (e) => cb(e.payload)),
  onWindowEnvironmentChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen('window:environment_changed', cb),
  onFocusCompleted: (
    cb: (payload: { breakKind: 'short' | 'long'; autoEnterBreak: boolean; fromHidden: boolean }) => void
  ): Promise<UnlistenFn> =>
    listen('timer:focus_completed', (e) =>
      cb(e.payload as { breakKind: 'short' | 'long'; autoEnterBreak: boolean; fromHidden: boolean })
    ),
  onBreakEnded: (cb: (payload: { wasLong: boolean }) => void): Promise<UnlistenFn> =>
    listen('timer:break_ended', (e) => cb(e.payload as { wasLong: boolean })),
  onSleepPauseIgnored: (cb: () => void): Promise<UnlistenFn> =>
    listen('timer:sleep_pause_ignored', () => cb()),
  onToast: (cb: (payload: { message: string }) => void): Promise<UnlistenFn> =>
    listen('system:toast', (e) => cb(e.payload as { message: string })),
  onTrayToggleVisible: (cb: () => void): Promise<UnlistenFn> =>
    listen('tray:toggle-visible', () => cb()),
  onTrayTogglePause: (cb: () => void): Promise<UnlistenFn> =>
    listen('tray:toggle-pause', () => cb()),
  onContextAction: (cb: (actionId: string) => void): Promise<UnlistenFn> =>
    listen<string>('ctx:action', (e) => cb(e.payload)),
  onTourToggleVisible: (cb: () => void): Promise<UnlistenFn> =>
    listen('tour:toggle-visible', () => cb()),
  onTourShowWindow: (cb: () => void): Promise<UnlistenFn> =>
    listen('tour:show-window', () => cb())
};

export type AppIpcClient = typeof tauriIpc;
export const ipc: AppIpcClient = isTauriRuntime() ? tauriIpc : createMockBackend();
