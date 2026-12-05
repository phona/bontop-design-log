// 拆改检视层开关。与吊顶/贴砖/涂漆等图层平级，只负责按钮表现，不直接碰场景。
export type DemolitionRenovationButtonState = 'loading' | 'ready';

export class DemolitionRenovationButton {
  private el: HTMLButtonElement;
  private getState: () => DemolitionRenovationButtonState;
  private getActive: () => boolean;
  private onToggle: () => void;

  constructor(opts: {
    onToggle: () => void;
    getState: () => DemolitionRenovationButtonState;
    getActive: () => boolean;
  }) {
    this.onToggle = opts.onToggle;
    this.getState = opts.getState;
    this.getActive = opts.getActive;
    const el = document.getElementById('demolition-renovation-btn') as HTMLButtonElement | null;
    if (!el) throw new Error('DemolitionRenovationButton: #demolition-renovation-btn element not found in DOM');
    this.el = el;
    this.el.addEventListener('click', () => this.onToggle());
    this.sync();
  }

  sync(): void {
    const state = this.getState();
    const active = state === 'ready' && this.getActive();
    this.el.disabled = state !== 'ready';
    this.el.textContent = active ? '拆改 · 显示中' : '拆改';
    this.el.classList.toggle('active', active);
  }
}
