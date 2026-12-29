import type { WindowSurface } from '../types/domain';
import type { PopoverSide } from './positioning';

export type TourStepId =
  | 'intro-rhythm'
  | 'define-task'
  | 'vernier-dial'
  | 'start-focus'
  | 'single-focus'
  | 'capsule-control'
  | 'rest-horizon'
  | 'cycle-review'
  | 'tour-ready';

export type TourVisualCard =
  | 'none'
  | 'rhythm'
  | 'task-contrast'
  | 'single-focus-rule'
  | 'rest-guide'
  | 'review-prompts';

export interface TourMissionDef {
  key: string;
  pendingText: string;
  doneText: string;
}

export interface TourStepDef {
  id: TourStepId;
  category: string;
  title: string;
  body: string;
  surface: WindowSurface;
  /** CSS selectors inside #floatWindow to union into the spotlight cutout. */
  targetSelectors: string[];
  /** Optional fallback selector if primary targets are temporarily unmounted. */
  fallbackSelector?: string;
  /** Spotlight corner radius & padding around target. */
  spotlightRadius: number;
  spotlightPad: number;
  preferredSide: PopoverSide;
  visualCard: TourVisualCard;
  missions?: TourMissionDef[];
  nextLabel?: string;
  /** Accent palette matching the current Verin surface. */
  accent?: 'vermilion' | 'celadon';
}

export const DEMO_TASK_VAGUE_ID = 9001;
export const DEMO_TASK_CLEAR_ID = 9002;
export const DEMO_TASK_EXTRA_ID = 9003;

export const DEMO_TASK_VAGUE_NAME = '复习英语';
export const DEMO_TASK_CLEAR_NAME = '背 10 个单词';

export const TOUR_STEPS: readonly TourStepDef[] = [
  {
    id: 'intro-rhythm',
    category: '认识番茄钟',
    title: '先学 25 分钟，再休息 5 分钟',
    body: '挑一件事，计时开始后就专心做它。时间到了就休息，学完第 4 轮可以歇 20 分钟。',
    surface: 'standard',
    targetSelectors: ['.home-header', '.hero-clock'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 22,
    spotlightPad: 0,
    preferredSide: 'right',
    visualCard: 'rhythm',
    nextLabel: '试着选个任务'
  },
  {
    id: 'define-task',
    category: '选任务',
    title: '这 25 分钟，你想做完什么？',
    body: '把「复习英语」换成「背 10 个单词」。这样一开始就知道该做什么，结束时也能看看自己记住了几个。',
    surface: 'standard',
    targetSelectors: ['.current-task-trigger'],
    fallbackSelector: '.drawer-sheet',
    spotlightRadius: 16,
    spotlightPad: 8,
    preferredSide: 'right',
    visualCard: 'task-contrast',
    missions: [
      {
        key: 'select-clear-task',
        pendingText: '点任务名，选「背 10 个单词」。',
        doneText: '选好了，这一轮就背这 10 个单词。'
      }
    ]
  },
  {
    id: 'vernier-dial',
    category: '调时间',
    title: '选一个能专心学下去的时长',
    body: '第一次用，先试试 25 分钟。想多学一会儿，可以左右拖动刻度，或把鼠标放上去滚动滚轮。',
    surface: 'standard',
    targetSelectors: ['.vernier-block'],
    fallbackSelector: '#vernierDial',
    spotlightRadius: 14,
    spotlightPad: 8,
    preferredSide: 'right',
    visualCard: 'none',
    missions: [
      {
        key: 'adjust-vernier',
        pendingText: '试着把时间调长一点。',
        doneText: '时间调好了，开始后也能加减 5 分钟。'
      }
    ]
  },
  {
    id: 'start-focus',
    category: '开始学习',
    title: '准备好了就开始吧',
    body: '点「开始专注」，计时器会变成一个小窗。把单词书翻到要背的那一页，先读第一个单词。',
    surface: 'standard',
    targetSelectors: ['.hero-actions [data-act="start-focus"]'],
    fallbackSelector: '.hero-actions',
    spotlightRadius: 999,
    spotlightPad: 8,
    preferredSide: 'right',
    visualCard: 'none',
    missions: [
      {
        key: 'clicked-start',
        pendingText: '点一下「开始专注」。',
        doneText: '开始计时了。'
      }
    ],
    nextLabel: '下一步'
  },
  {
    id: 'single-focus',
    category: '记下打断',
    title: '突然想起别的事怎么办？',
    body: '比如背单词时想起要还书，先记下来，等休息时再处理。记的时候，计时会继续。',
    surface: 'capsule',
    targetSelectors: ['#floatWindow'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 19,
    spotlightPad: 6,
    preferredSide: 'bottom',
    visualCard: 'single-focus-rule',
    missions: [
      {
        key: 'capture-slip',
        pendingText: '点小窗右边的「＋」，输入「还书」，按回车保存。',
        doneText: '已经记在「稍后处理」里了。'
      }
    ]
  },
  {
    id: 'capsule-control',
    category: '移动和隐藏',
    title: '把小窗放在顺手的地方',
    body: '按住小窗空白处就能拖动，双击可以展开。如果挡住了课本，也可以先藏起来，时间照常走。',
    surface: 'capsule',
    targetSelectors: ['#floatWindow'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 19,
    spotlightPad: 6,
    preferredSide: 'bottom',
    visualCard: 'none',
    missions: [
      {
        key: 'drag-capsule',
        pendingText: '试着把小窗拖到一边。',
        doneText: '小窗移好了。'
      },
      {
        key: 'hide-and-summon',
        pendingText: '按 Alt+H 隐藏，再按一次显示。也可以用下面的按钮。',
        doneText: '小窗回来了，计时还在继续。'
      }
    ],
    nextLabel: '看看怎么休息'
  },
  {
    id: 'rest-horizon',
    category: '休息一下',
    title: '时间到了，放下书歇一歇',
    body: '小窗会提醒你休息。起身倒杯水，看看窗外。还想多休息一会儿，可以给自己再加两分钟。',
    surface: 'rest',
    targetSelectors: ['#floatWindow'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 24,
    spotlightPad: 6,
    preferredSide: 'right',
    visualCard: 'rest-guide',
    accent: 'celadon',
    missions: [
      {
        key: 'extend-rest',
        pendingText: '点一下「+2 分钟」。',
        doneText: '休息时间加了 2 分钟。'
      }
    ]
  },
  {
    id: 'cycle-review',
    category: '回顾一下',
    title: '刚才的单词还记得几个？',
    body: '合上书，试着想想刚才背过的单词。记不牢的圈出来，下一轮先复习它们。',
    surface: 'rest',
    targetSelectors: ['.rest-body', '.rest-actions'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 18,
    spotlightPad: 8,
    preferredSide: 'right',
    visualCard: 'review-prompts',
    accent: 'celadon',
    nextLabel: '下一步'
  },
  {
    id: 'tour-ready',
    category: '开始自己的一轮',
    title: '现在轮到你了',
    body: '回到首页，在「任务」里写下今天想学的内容，选好时间，点「开始专注」。以后可以在「记录」里看学习时长，也可以从「设置」再看一遍指南。',
    surface: 'standard',
    targetSelectors: ['.home-nav'],
    fallbackSelector: '#floatWindow',
    spotlightRadius: 22,
    spotlightPad: 0,
    preferredSide: 'right',
    visualCard: 'none',
    nextLabel: '完成引导'
  }
];
