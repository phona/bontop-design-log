import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StateSync } from './StateSync';

/** start() 会同时轮询五个端点；未在用例内特化的端点返回各自契约的合法空响应。 */
function defaultPollResponse(urlStr: string): Response {
  if (urlStr.includes('/api/config-status')) {
    return { ok: true, json: async () => ({ configs: [] }) } as Response;
  }
  if (urlStr.includes('/api/presentation-state')) {
    return { ok: true, json: async () => ({ default: 'open', roomOverrides: {}, updatedAt: '' }) } as Response;
  }
  if (urlStr.includes('/api/budget')) {
    return { ok: true, json: async () => ({ totalBudget: 0, totalActual: 0, categories: [], lineItems: [] }) } as Response;
  }
  return { ok: true, json: async () => [] } as Response;
}

describe('StateSync', () => {
  let stateSync: StateSync;

  beforeEach(() => {
    vi.useFakeTimers();
    stateSync = new StateSync();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    stateSync.dispose();
  });

  it('should use exponential backoff on scheme failure', async () => {
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          throw new Error('Network error');
        }
        return defaultPollResponse(urlStr);
      });

    const offlineCallback = vi.fn();
    stateSync.onOfflineChange(offlineCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(1000);

    await vi.advanceTimersByTimeAsync(2000);

    await vi.advanceTimersByTimeAsync(4000);

    await vi.advanceTimersByTimeAsync(8000);

    await vi.advanceTimersByTimeAsync(8000);

    expect(offlineCallback).toHaveBeenCalledWith(true);
  });

  it('should poll scheme and detect changes', async () => {
    const scheme1 = { version: 1, selections: [] };
    const scheme2 = { version: 2, selections: [{ topic: 'wall', optionId: 'opt1' }] };

    let schemeCallCount = 0;
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          schemeCallCount++;
          if (schemeCallCount === 1) return { ok: true, json: async () => scheme1 } as Response;
          if (schemeCallCount === 2) return { ok: true, json: async () => scheme1 } as Response;
          if (schemeCallCount === 3) return { ok: true, json: async () => scheme2 } as Response;
          return { ok: true, json: async () => scheme2 } as Response;
        }
        return defaultPollResponse(urlStr);
      });

    const schemeCallback = vi.fn();
    stateSync.onSchemeChange(schemeCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(schemeCallback).toHaveBeenCalledTimes(1);
    expect(schemeCallback).toHaveBeenCalledWith(scheme1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(schemeCallback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(schemeCallback).toHaveBeenCalledTimes(2);
    expect(schemeCallback).toHaveBeenCalledWith(scheme2);
  });

  it('should poll visual commands and deduplicate', async () => {
    const cmd1 = { commandId: 'cmd1', type: 'highlight_object', payload: {}, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() };
    const cmd2 = { commandId: 'cmd2', type: 'set_camera_target', payload: {}, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() };

    let vcCallCount = 0;
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request, options?: RequestInit) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
        }
        if (urlStr.includes('/api/visual-commands/ack')) {
          return { ok: true } as Response;
        }
        if (urlStr.includes('/api/visual-commands')) {
          vcCallCount++;
          if (vcCallCount === 1) return defaultPollResponse(urlStr);
          if (vcCallCount === 2) return { ok: true, json: async () => [cmd1] } as Response;
          if (vcCallCount === 3) return { ok: true, json: async () => [cmd1, cmd2] } as Response;
          return { ok: true, json: async () => [cmd1, cmd2] } as Response;
        }
        return defaultPollResponse(urlStr);
      });

    const commandCallback = vi.fn();
    stateSync.onVisualCommand(commandCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(500);
    expect(commandCallback).toHaveBeenCalledTimes(1);
    expect(commandCallback).toHaveBeenCalledWith(cmd1);

    await vi.advanceTimersByTimeAsync(500);
    expect(commandCallback).toHaveBeenCalledTimes(2);
    expect(commandCallback).toHaveBeenCalledWith(cmd2);

    await vi.advanceTimersByTimeAsync(500);
    expect(commandCallback).toHaveBeenCalledTimes(2);
  });

  it('should recover from offline state and reset backoff', async () => {
    const scheme = { version: 1, selections: [] };

    let schemeCallCount = 0;
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          schemeCallCount++;
          if (schemeCallCount === 1) throw new Error('Network error');
          return { ok: true, json: async () => scheme } as Response;
        }
        return defaultPollResponse(urlStr);
      });

    const offlineCallback = vi.fn();
    stateSync.onOfflineChange(offlineCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(offlineCallback).toHaveBeenCalledWith(true);

    await vi.advanceTimersByTimeAsync(1000);
    expect(offlineCallback).toHaveBeenCalledWith(false);
    expect(offlineCallback).toHaveBeenCalledTimes(2);
  });

  it('polls presentation state and emits only changes', async () => {
    const open = { default: 'open', roomOverrides: {}, updatedAt: '1' };
    const privacy = { default: 'privacy', roomOverrides: {}, updatedAt: '2' };
    let calls = 0;
    vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const value = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (value.includes('/api/presentation-state')) {
        calls++;
        return { ok: true, json: async () => calls < 3 ? open : privacy } as Response;
      }
      if (value.includes('/api/config-status')) return { ok: true, json: async () => ({ configs: [] }) } as Response;
      if (value.includes('/api/scheme/current')) return { ok: true, json: async () => ({ updatedAt: '', selections: {} }) } as Response;
      if (value.includes('/api/budget')) return { ok: true, json: async () => ({ totalBudget: 0, totalActual: 0, categories: [], lineItems: [] }) } as Response;
      return defaultPollResponse(value);
    });
    const callback = vi.fn();
    stateSync.onPresentationStateChange(callback);
    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(callback).toHaveBeenCalledWith(open);
    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(callback).toHaveBeenLastCalledWith(privacy);
  });

  it('updates curtain state through the persistent API', async () => {
    const persisted = { default: 'open', roomOverrides: { master_bedroom: 'blackout' }, updatedAt: '2' };
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ state: persisted }) } as Response);
    await expect(stateSync.updateCurtainState('blackout', 'master_bedroom', '1')).resolves.toEqual(persisted);
    // issue #64：写操作统一走 api-write，带 x-bontop-token（token 由 test-setup 预置）
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/presentation-state/curtains');
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe(JSON.stringify({ roomId: 'master_bedroom', state: 'blackout', expectedUpdatedAt: '1' }));
    expect(new Headers(init.headers).get('x-bontop-token')).toBe('test-write-token');
  });

  it('should call updateScheme with correct payload', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

    const selections = [{ topic: 'wall', optionId: 'opt1' }];
    await stateSync.updateScheme(selections);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/scheme/current');
    expect(init.method).toBe('PATCH');
    expect(init.body).toBe(JSON.stringify({ selections, source: 'user' }));
    expect(new Headers(init.headers).get('x-bontop-token')).toBe('test-write-token');
  });

  it('should call ackVisualCommands with correct payload', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

    await stateSync.ackVisualCommands(['cmd1', 'cmd2']);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/visual-commands/ack');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ ids: ['cmd1', 'cmd2'] }));
    expect(new Headers(init.headers).get('x-bontop-token')).toBe('test-write-token');
  });

  it('should call postViewContext with correct payload', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);

    await stateSync.postViewContext('wall:master_bedroom:north');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/view-context');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ objectId: 'wall:master_bedroom:north' }));
    expect(new Headers(init.headers).get('x-bontop-token')).toBe('test-write-token');
  });

  it('should cleanup processedCommandIds on dispose', async () => {
    const cmd = { commandId: 'cmd1', type: 'highlight_object', payload: {}, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() };

    let vcCallCount = 0;
    vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
        }
        if (urlStr.includes('/api/visual-commands/ack')) {
          return { ok: true } as Response;
        }
        if (urlStr.includes('/api/visual-commands')) {
          vcCallCount++;
          if (vcCallCount === 1) return { ok: true, json: async () => [cmd] } as Response;
          return defaultPollResponse(urlStr);
        }
        return defaultPollResponse(urlStr);
      });

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    stateSync.dispose();

    const stateSync2 = new StateSync();
    let vcCallCount2 = 0;
    const fetchMock2 = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
        }
        if (urlStr.includes('/api/visual-commands/ack')) {
          return { ok: true } as Response;
        }
        if (urlStr.includes('/api/visual-commands')) {
          vcCallCount2++;
          if (vcCallCount2 === 1) return { ok: true, json: async () => [cmd] } as Response;
          return defaultPollResponse(urlStr);
        }
        return defaultPollResponse(urlStr);
      });

    const commandCallback = vi.fn();
    stateSync2.onVisualCommand(commandCallback);

    stateSync2.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(commandCallback).toHaveBeenCalledTimes(1);
    stateSync2.dispose();
  });

  it('should cleanup expired processedCommandIds during polling', async () => {
    const expiredCmd = { commandId: 'cmd1', type: 'highlight_object', payload: {}, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 100).toISOString() };
    const newCmd = { commandId: 'cmd1', type: 'highlight_object', payload: {}, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() };

    let vcCallCount = 0;
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockImplementation(async (url: string | URL | Request) => {
        const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
        if (urlStr.includes('/api/scheme/current')) {
          return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
        }
        if (urlStr.includes('/api/visual-commands/ack')) {
          return { ok: true } as Response;
        }
        if (urlStr.includes('/api/visual-commands')) {
          vcCallCount++;
          if (vcCallCount === 1) return { ok: true, json: async () => [expiredCmd] } as Response;
          if (vcCallCount === 2) return defaultPollResponse(urlStr);
          if (vcCallCount === 3) return { ok: true, json: async () => [newCmd] } as Response;
          return defaultPollResponse(urlStr);
        }
        return defaultPollResponse(urlStr);
      });

    const commandCallback = vi.fn();
    stateSync.onVisualCommand(commandCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(commandCallback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(500);

    await vi.advanceTimersByTimeAsync(500);
    expect(commandCallback).toHaveBeenCalledTimes(2);
  });

  it('emits configError when a config is failed', async () => {
    vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes('/api/config-status')) {
        return { ok: true, json: async () => ({ configs: [{ path: 'config/x.yaml', status: 'failed', error: 'bad' }] }) } as Response;
      }
      return defaultPollResponse(urlStr);
    });

    const sync = new StateSync();
    const configErrorCallback = vi.fn();
    sync.onConfigError(configErrorCallback);
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    sync.dispose();
    expect(configErrorCallback).toHaveBeenCalledWith([{ path: 'config/x.yaml', error: 'bad' }]);
  });

  it('should register budget callback on onBudgetChange', () => {
    const budgetCallback = vi.fn();
    stateSync.onBudgetChange(budgetCallback);
    expect(stateSync['budgetCallbacks'].length).toBe(1);
  });

  it('should call budget callback when poll returns different data', async () => {
    const budget1 = { totalBudget: 100000, totalActual: 50000, categories: [], lineItems: [] };
    const budget2 = { totalBudget: 100000, totalActual: 75000, categories: [], lineItems: [] };

    let budgetCallCount = 0;
    vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes('/api/scheme/current')) {
        return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
      }
      if (urlStr.includes('/api/visual-commands')) {
        return defaultPollResponse(urlStr);
      }
      if (urlStr.includes('/api/budget')) {
        budgetCallCount++;
        if (budgetCallCount === 1) return { ok: true, json: async () => budget1 } as Response;
        if (budgetCallCount === 2) return { ok: true, json: async () => budget2 } as Response;
        return { ok: true, json: async () => budget2 } as Response;
      }
      return defaultPollResponse(urlStr);
    });

    const budgetCallback = vi.fn();
    stateSync.onBudgetChange(budgetCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(budgetCallback).toHaveBeenCalledTimes(1);
    expect(budgetCallback).toHaveBeenCalledWith(budget1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(budgetCallback).toHaveBeenCalledTimes(2);
    expect(budgetCallback).toHaveBeenCalledWith(budget2);
  });

  it('should NOT call budget callback when data has not changed', async () => {
    const budget = { totalBudget: 100000, totalActual: 50000, categories: [], lineItems: [] };

    vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes('/api/scheme/current')) {
        return { ok: true, json: async () => ({ version: 1, selections: [] }) } as Response;
      }
      if (urlStr.includes('/api/visual-commands')) {
        return defaultPollResponse(urlStr);
      }
      if (urlStr.includes('/api/budget')) {
        return { ok: true, json: async () => budget } as Response;
      }
      return defaultPollResponse(urlStr);
    });

    const budgetCallback = vi.fn();
    stateSync.onBudgetChange(budgetCallback);

    stateSync.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(budgetCallback).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);

    expect(budgetCallback).toHaveBeenCalledTimes(1);
  });

  it('emits empty configError array when all configs are ok', async () => {
    vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes('/api/config-status')) {
        return { ok: true, json: async () => ({ configs: [{ path: 'config/x.yaml', status: 'ok' }] }) } as Response;
      }
      return defaultPollResponse(urlStr);
    });

    const sync = new StateSync();
    const configErrorCallback = vi.fn();
    sync.onConfigError(configErrorCallback);
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    sync.dispose();
    expect(configErrorCallback).toHaveBeenCalledWith([]);
  });

  it('requests project and budget with the selected phase', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async () => ({
      ok: true,
      json: async () => ({ totalBudget: 200000, totalActual: 0, categories: [], lineItems: [] }),
    }) as Response);
    stateSync.setPhase('phase_1_basic_occupancy');
    await stateSync.fetchProject();
    await stateSync.fetchBudget();
    expect(fetchMock).toHaveBeenCalledWith('/api/project?phase=phase_1_basic_occupancy');
    expect(fetchMock).toHaveBeenCalledWith('/api/budget?phase=phase_1_basic_occupancy');
  });

  it('preserves the selected layout when fetching a phase project', async () => {
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({}),
    } as Response);

    stateSync.setPhase('phase_1_basic_occupancy');
    stateSync.setLayout('neighbor-baseline');
    await stateSync.fetchProject();

    expect(fetchMock).toHaveBeenCalledWith('/api/project?layout=neighbor-baseline&phase=phase_1_basic_occupancy');
  });

  it('fetchProjectSnapshot hits the single snapshot endpoint with the selected layout and phase', async () => {
    const snapshot = { walls: [{ id: 'w_kit_north', x1: 7.2, z1: 0, x2: 10.6, z2: 0, line_datum: 'centerline' }] };
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      if (urlStr.includes('/api/project-snapshot')) {
        return { ok: true, json: async () => snapshot } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    });

    stateSync.setPhase('phase_1_basic_occupancy');
    stateSync.setLayout('neighbor-baseline');
    await expect(stateSync.fetchProjectSnapshot()).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith('/api/project-snapshot?layout=neighbor-baseline&phase=phase_1_basic_occupancy');
  });

  it('fetchProjectSnapshot surfaces the server status and body on failure (no silent fallback to stale walls)', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => JSON.stringify({ error: '服务端内部错误' }),
    } as Response);

    await expect(stateSync.fetchProjectSnapshot()).rejects.toThrow(/HTTP 500[\s\S]*服务端内部错误/);
  });

  it('surfaces the server status and body on a failed project fetch (no dropped diagnostics)', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => JSON.stringify({ error: '服务端内部错误' }),
    } as Response);

    await expect(stateSync.fetchProject()).rejects.toThrow(/HTTP 500[\s\S]*服务端内部错误/);
  });
});
