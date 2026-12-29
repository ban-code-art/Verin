import type { VisualRect } from '../types/domain';
interface TooltipHooks {
    native: boolean;
    allowed: () => boolean;
    show: (text: string, anchor: VisualRect) => Promise<void>;
    hide: () => Promise<void>;
}
/** One delayed tooltip; leaving or rerendering always invalidates pending work. */
export class CapsuleTooltipController {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private generation = 0;
    private target: HTMLElement | null = null;
    private readonly popup = document.createElement('div');
    constructor(private readonly hooks: TooltipHooks) {
        this.popup.className = 'cap-tooltip';
        this.popup.id = 'capsuleTooltip';
        this.popup.role = 'tooltip';
        this.popup.hidden = true;
        document.body.append(this.popup);
        document.addEventListener('pointerover', e => this.enter(e.target));
        document.addEventListener('pointerout', e => {
            if (this.target && !this.target.contains(e.relatedTarget as Node | null))
                this.hide();
        });
        document.addEventListener('focusin', e => this.enter(e.target));
        document.addEventListener('focusout', () => this.hide());
        document.addEventListener('pointerdown', () => this.hide());
        window.addEventListener('blur', () => this.hide());
    }
    private enter(node: EventTarget | null): void {
        const target = node instanceof Element ? node.closest<HTMLElement>('[data-tip]') : null;
        if (target === this.target)
            return;
        this.hide();
        if (!target || !this.hooks.allowed())
            return;
        this.target = target;
        const generation = this.generation;
        this.timer = setTimeout(() => {
            this.timer = null;
            if (generation !== this.generation || !target.isConnected || !this.hooks.allowed())
                return;
            const text = target.dataset.tip ?? '';
            const r = target.getBoundingClientRect();
            if (this.hooks.native) {
                void this.hooks.show(text, { x: r.x, y: r.y, w: r.width, h: r.height }).catch(() => { });
            }
            else {
                this.popup.textContent = text;
                this.popup.hidden = false;
                const p = this.popup.getBoundingClientRect();
                const below = r.top < p.height + 10;
                this.popup.style.left = `${Math.max(0, Math.min(innerWidth - p.width, r.x + (r.width - p.width) / 2))}px`;
                this.popup.style.top = `${Math.max(0, Math.min(innerHeight - p.height, below ? r.bottom + 10 : r.top - p.height - 10))}px`;
                this.popup.classList.toggle('is-below', below);
                this.popup.classList.add('is-visible');
                target.setAttribute('aria-describedby', this.popup.id);
            }
        }, 340);
    }
    hide(): void {
        ++this.generation;
        if (this.timer)
            clearTimeout(this.timer);
        this.timer = null;
        this.target?.removeAttribute('aria-describedby');
        this.target = null;
        this.popup.hidden = true;
        this.popup.classList.remove('is-visible');
        if (this.hooks.native)
            void this.hooks.hide().catch(() => { });
    }
}
