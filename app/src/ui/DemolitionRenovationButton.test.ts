import { describe, it, expect, vi } from 'vitest';
import { DemolitionRenovationButton } from './DemolitionRenovationButton.js';

describe('DemolitionRenovationButton', () => {
  function setup() {
    document.body.innerHTML = '<button id="demolition-renovation-btn"></button>';
    const onToggle = vi.fn();
    let state: 'loading' | 'ready' = 'loading';
    let active = false;
    const button = new DemolitionRenovationButton({ onToggle, getState: () => state, getActive: () => active });
    return {
      button,
      onToggle,
      el: () => document.getElementById('demolition-renovation-btn') as HTMLButtonElement,
      setReady: () => { state = 'ready'; button.sync(); },
      setActive: (value: boolean) => { active = value; button.sync(); },
    };
  }

  it('throws when the button element is missing', () => {
    document.body.innerHTML = '';
    expect(() => new DemolitionRenovationButton({ onToggle: () => {}, getState: () => 'ready', getActive: () => false })).toThrow();
  });

  it('is disabled while loading and reflects the active state once ready', () => {
    const harness = setup();
    expect(harness.el().disabled).toBe(true);
    expect(harness.el().textContent).toBe('拆改');
    harness.setReady();
    expect(harness.el().disabled).toBe(false);
    expect(harness.el().classList.contains('active')).toBe(false);
    harness.setActive(true);
    expect(harness.el().textContent).toBe('拆改 · 显示中');
    expect(harness.el().classList.contains('active')).toBe(true);
  });

  it('clicking toggles through the injected callback', () => {
    const harness = setup();
    harness.setReady();
    harness.el().click();
    expect(harness.onToggle).toHaveBeenCalledTimes(1);
    harness.el().click();
    expect(harness.onToggle).toHaveBeenCalledTimes(2);
  });
});
