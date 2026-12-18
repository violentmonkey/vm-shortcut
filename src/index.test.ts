import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { KeyboardService } from '.';

function press(service: KeyboardService, key: string) {
  const code = /^[a-z]$/i.test(key)
    ? `Key${key.toUpperCase()}`
    : /^\d$/.test(key)
      ? `Digit${key}`
      : key;
  const e = {
    key,
    code,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  service.handleKey(e as unknown as KeyboardEvent);
  return e.defaultPrevented;
}

function setup(options?: ConstructorParameters<typeof KeyboardService>[0]) {
  const service = new KeyboardService(options);
  const log: string[] = [];
  const reg = (
    key: string,
    opts?: Parameters<KeyboardService['register']>[2],
  ) => service.register(key, () => log.push(key), opts);
  return { service, log, reg };
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('KeyboardService', () => {
  test('single key and sequence without overlap', () => {
    const { service, log, reg } = setup();
    reg('a');
    reg('b c');
    expect(press(service, 'a')).toBe(true);
    expect(log).toEqual(['a']);
    expect(press(service, 'b')).toBe(true);
    expect(log).toEqual(['a']);
    expect(press(service, 'c')).toBe(true);
    expect(log).toEqual(['a', 'b c']);
    expect(press(service, 'x')).toBe(false);
  });

  test('pure prefix still resets on timeout', () => {
    const { service, log, reg } = setup();
    reg('b c');
    press(service, 'b');
    vi.advanceTimersByTime(500);
    expect(service.sequence.get()).toEqual([]);
    press(service, 'c');
    expect(log).toEqual([]);
  });

  test('pure prefix rematches a mismatched key from root', () => {
    const { service, log, reg } = setup();
    reg('b c');
    reg('x');
    press(service, 'b');
    expect(press(service, 'x')).toBe(true);
    expect(log).toEqual(['x']);
  });

  describe('shortcut that is also a prefix', () => {
    test('waits and lets a child win', () => {
      const { service, log, reg } = setup();
      reg('g');
      reg('g g');
      reg('g 1');
      expect(press(service, 'g')).toBe(true);
      expect(log).toEqual([]);
      expect(service.sequence.get()).toEqual(['i:g']);
      expect(press(service, 'g')).toBe(true);
      expect(log).toEqual(['g g']);
      expect(service.sequence.get()).toEqual([]);
      press(service, 'g');
      press(service, '1');
      expect(log).toEqual(['g g', 'g 1']);
      vi.runAllTimers();
      expect(log).toEqual(['g g', 'g 1']);
    });

    test('fires on mismatch, then handles the key from root', () => {
      const { service, log, reg } = setup();
      reg('g');
      reg('g g');
      reg('j');
      press(service, 'g');
      expect(press(service, 'j')).toBe(true);
      expect(log).toEqual(['g', 'j']);
      expect(service.sequence.get()).toEqual([]);
      // an unregistered key fires the pending shortcut but is not prevented
      press(service, 'g');
      expect(press(service, 'x')).toBe(false);
      expect(log).toEqual(['g', 'j', 'g']);
      vi.runAllTimers();
      expect(log).toEqual(['g', 'j', 'g']);
    });

    test('mismatched key can start a new pending sequence', () => {
      const { service, log, reg } = setup();
      reg('g');
      reg('g 1');
      reg('h');
      reg('h h');
      press(service, 'g');
      press(service, 'h');
      expect(log).toEqual(['g']);
      expect(service.sequence.get()).toEqual(['i:h']);
      press(service, 'h');
      expect(log).toEqual(['g', 'h h']);
    });

    test('fires on timeout', () => {
      const { service, log, reg } = setup({ sequenceTimeout: 300 });
      reg('g');
      reg('g g');
      press(service, 'g');
      vi.advanceTimersByTime(299);
      expect(log).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(log).toEqual(['g']);
      expect(service.sequence.get()).toEqual([]);
      // next `g` starts over
      press(service, 'g');
      expect(log).toEqual(['g']);
    });

    test('per-shortcut timeout of Infinity waits for the next key', () => {
      const { service, log, reg } = setup();
      reg('g', { sequenceTimeout: Infinity });
      reg('g g');
      press(service, 'g');
      vi.advanceTimersByTime(60_000);
      expect(log).toEqual([]);
      expect(service.sequence.get()).toEqual(['i:g']);
      press(service, 'g');
      expect(log).toEqual(['g g']);

      press(service, 'g');
      vi.advanceTimersByTime(60_000);
      press(service, 'x');
      expect(log).toEqual(['g g', 'g']);
    });

    test('per-shortcut timeout overrides the service timeout', () => {
      const { service, log, reg } = setup();
      reg('g', { sequenceTimeout: 2000 });
      reg('g g');
      press(service, 'g');
      vi.advanceTimersByTime(1000);
      press(service, 'g');
      expect(log).toEqual(['g g']);
      press(service, 'g');
      vi.advanceTimersByTime(2000);
      expect(log).toEqual(['g g', 'g']);
    });

    test('conditions decide which shortcuts are enabled', () => {
      const { service, log, reg } = setup();
      reg('g', { condition: 'goto' });
      reg('g g');
      reg('j');
      // `g` disabled: behaves like a plain prefix
      press(service, 'g');
      press(service, 'j');
      expect(log).toEqual(['j']);
      press(service, 'g');
      vi.runAllTimers();
      expect(log).toEqual(['j']);

      service.setContext('goto', true);
      press(service, 'g');
      press(service, 'j');
      expect(log).toEqual(['j', 'g', 'j']);

      // child disabled: `g` fires right away
      const { service: s2, log: log2, reg: reg2 } = setup();
      reg2('g');
      reg2('g g', { condition: 'top' });
      press(s2, 'g');
      expect(log2).toEqual(['g']);
      s2.setContext('top', true);
      press(s2, 'g');
      expect(log2).toEqual(['g']);
      press(s2, 'g');
      expect(log2).toEqual(['g', 'g g']);
    });

    test('consecutive setContext calls evaluate conditions once, lazily', () => {
      const { service, log, reg } = setup();
      reg('a', { condition: 'x && !y' });
      reg('b', { condition: 'y' });
      const evalSpy = vi.spyOn(
        service as unknown as { _evalCondition: () => boolean },
        '_evalCondition',
      );
      service.setContext('x', true);
      service.setContext('y', true);
      service.setContext('y', false);
      service.setContext('y', false);
      // registered while conditions are stale, sharing a cached condition
      reg('c', { condition: 'x && !y' });
      expect(evalSpy).not.toHaveBeenCalled();
      press(service, 'a');
      press(service, 'b');
      press(service, 'c');
      expect(log).toEqual(['a', 'c']);
      // one evaluation per condition, on the first key only
      expect(evalSpy).toHaveBeenCalledTimes(2);
      // setting an unchanged value does not mark the context dirty
      service.setContext('x', true);
      press(service, 'a');
      expect(evalSpy).toHaveBeenCalledTimes(2);
    });

    test('condition change while pending is respected on timeout', () => {
      const { service, log, reg } = setup();
      reg('g', { condition: 'goto' });
      reg('g g');
      service.setContext('goto', true);
      press(service, 'g');
      service.setContext('goto', false);
      vi.runAllTimers();
      expect(log).toEqual([]);
    });

    test('reset() cancels a pending shortcut without firing it', () => {
      const { service, log, reg } = setup();
      reg('g', { sequenceTimeout: Infinity });
      reg('g g');
      reg('j');
      press(service, 'g');
      expect(service.sequence.get()).toEqual(['i:g']);
      service.reset();
      expect(service.sequence.get()).toEqual([]);
      press(service, 'j');
      expect(log).toEqual(['j']);
      // a reset pending prefix with a timeout does not fire later
      press(service, 'g');
      service.reset();
      vi.runAllTimers();
      press(service, 'g');
      press(service, 'g');
      expect(log).toEqual(['j', 'g g']);
    });

    test('disable() cancels a pending shortcut', () => {
      vi.stubGlobal('document', {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
      const { service, log, reg } = setup();
      reg('g');
      reg('g g');
      press(service, 'g');
      service.disable();
      expect(service.sequence.get()).toEqual([]);
      vi.runAllTimers();
      expect(log).toEqual([]);
      service.enable();
      press(service, 'g');
      press(service, 'g');
      expect(log).toEqual(['g g']);
    });

    test('works across case-sensitive and case-insensitive registrations', () => {
      const { service, log, reg } = setup();
      reg('g', { caseSensitive: true });
      reg('g g', { caseSensitive: true });
      reg('esc');
      press(service, 'g');
      press(service, 'Escape');
      expect(log).toEqual(['g', 'esc']);
    });
  });
});
