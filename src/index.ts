import { modifiers } from './constants';
import {
  addKeyNode,
  createKeyNode,
  getKeyNode,
  removeKeyNode,
  reprNodeTree,
} from './node';
import { Subject } from './subject';
import {
  IKeyNode,
  IShortcut,
  IShortcutCondition,
  IShortcutConditionCache,
  IShortcutOptions,
  IShortcutServiceOptions,
} from './types';
import { buildKey, normalizeSequence, parseCondition } from './util';

export const version = __VERSION__;
export * from './constants';
export * from './types';
export * from './util';

export class KeyboardService {
  private _context: Record<string, unknown> = {};

  private _conditionData: { [key: string]: IShortcutConditionCache } = {};

  /** Whether the context changed since conditions were last evaluated. */
  private _dirty = false;

  private _data: IShortcut[] = [];

  private _root = createKeyNode();

  private _cur: IKeyNode | undefined;

  sequence = new Subject<string[]>([]);

  private _timer = 0;

  static defaultOptions: IShortcutServiceOptions = {
    sequenceTimeout: 500,
  };

  options: IShortcutServiceOptions;

  constructor(options?: Partial<IShortcutServiceOptions>) {
    this.options = {
      ...KeyboardService.defaultOptions,
      ...options,
    };
  }

  private _reset = () => {
    this._cur = undefined;
    this.sequence.set([]);
    this._resetTimer();
  };

  private _resetTimer() {
    if (this._timer) {
      window.clearTimeout(this._timer);
      this._timer = 0;
    }
  }

  private _addCondition(condition: string) {
    let cache = this._conditionData[condition];
    if (!cache) {
      const value = parseCondition(condition);
      cache = {
        count: 0,
        value,
        result: this._evalCondition(value),
      };
      this._conditionData[condition] = cache;
    }
    cache.count += 1;
  }

  private _removeCondition(condition: string) {
    const cache = this._conditionData[condition];
    if (cache) {
      cache.count -= 1;
      if (!cache.count) {
        delete this._conditionData[condition];
      }
    }
  }

  private _evalCondition(conditions: IShortcutCondition[]) {
    return conditions.every((cond) => {
      let value = this._context[cond.field];
      if (cond.not) value = !value;
      return value;
    });
  }

  private _checkShortcut(item: IShortcut) {
    const cache = item.condition && this._conditionData[item.condition];
    const enabled = !cache || cache.result;
    if (item.enabled !== enabled) {
      item.enabled = enabled;
      this._enableShortcut(item);
    }
  }

  private _enableShortcut(item: IShortcut) {
    (item.enabled ? addKeyNode : removeKeyNode)(
      this._root,
      item.sequence,
      item,
    );
  }

  enable() {
    this.disable();
    document.addEventListener('keydown', this.handleKey);
  }

  /** Stop listening to keys and cancel the pending sequence, if any. */
  disable() {
    document.removeEventListener('keydown', this.handleKey);
    this.reset();
  }

  /**
   * Cancel the pending key sequence, if any, without firing a shortcut.
   * Useful when the pending state should not outlive a UI change, e.g. on
   * blur or navigation, especially with `sequenceTimeout: Infinity`.
   */
  reset() {
    this._reset();
  }

  register(
    key: string,
    callback: () => void,
    options?: Partial<IShortcutOptions>,
  ) {
    const { caseSensitive, condition, sequenceTimeout }: IShortcutOptions = {
      caseSensitive: false,
      ...options,
    };
    const sequence = normalizeSequence(key, caseSensitive).map((key) =>
      buildKey(key),
    );
    const item: IShortcut = {
      sequence,
      condition,
      callback,
      enabled: false,
      caseSensitive,
      sequenceTimeout,
    };
    if (condition) this._addCondition(condition);
    this._checkShortcut(item);
    this._data.push(item);
    return () => {
      const index = this._data.indexOf(item);
      if (index >= 0) {
        this._data.splice(index, 1);
        if (condition) this._removeCondition(condition);
        item.enabled = false;
        this._enableShortcut(item);
      }
    };
  }

  /**
   * Set a context value. Conditions are evaluated lazily, once, when they are
   * needed next, so consecutive calls are cheap.
   */
  setContext(key: string, value: unknown) {
    if (this._context[key] === value && key in this._context) return;
    this._context[key] = value;
    this._dirty = true;
  }

  /** Evaluate conditions and update shortcuts if the context has changed. */
  private _flush() {
    if (!this._dirty) return;
    this._dirty = false;
    for (const cache of Object.values(this._conditionData)) {
      cache.result = this._evalCondition(cache.value);
    }
    for (const item of this._data) {
      this._checkShortcut(item);
    }
  }

  /** Call the first enabled shortcut on the node, if any. */
  private _fire(node: IKeyNode | undefined) {
    const [shortcut] = node?.shortcuts || [];
    if (!shortcut) return false;
    try {
      shortcut.callback();
    } catch {
      // ignore
    }
    return true;
  }

  /**
   * Handle one key.
   * Returns 0 if nothing is matched, 1 if a sequence is pending, 2 if a
   * shortcut is fired.
   */
  private _handleKeyOnce(keyExps: string[], fromRoot: boolean): 0 | 1 | 2 {
    let cur: IKeyNode | undefined = this._cur;
    if (fromRoot || !cur) {
      // set fromRoot to true to avoid another retry
      fromRoot = true;
      cur = this._root;
    }
    let next: IKeyNode | undefined;
    for (const key of keyExps) {
      next = getKeyNode(cur, [key]);
      if (next) {
        this.sequence.set([...this.sequence.get(), key]);
        break;
      }
    }
    if (!next && !fromRoot) {
      // Nothing is matched with the last key. If the pending node is a
      // shortcut itself (e.g. `g` while `g g` exists), fire it now, then
      // rematch the last key from root.
      this._reset();
      this._fire(cur);
      return this._handleKeyOnce(keyExps, true);
    }
    this._cur = next;
    if (!next) return 0;
    if (next.children.size) {
      // Wait for more keys, even if `next` has its own shortcut
      return 1;
    }
    this._fire(next);
    return 2;
  }

  private _getTimeout() {
    const [pending] = this._cur?.shortcuts || [];
    const timeout = pending?.sequenceTimeout ?? this.options.sequenceTimeout;
    return timeout > 0 && Number.isFinite(timeout) ? timeout : 0;
  }

  private _onTimeout = () => {
    this._flush();
    const cur = this._cur;
    this._reset();
    this._fire(cur);
  };

  handleKey = (e: KeyboardEvent) => {
    // Chrome sends a trusted keydown event with no key when choosing from autofill
    if (!e.key || modifiers[e.key.toLowerCase()]) return;
    this._resetTimer();
    this._flush();
    const keyExps = [
      // case sensitive mode, `e.key` is the character considering Alt/Shift
      buildKey({
        base: e.key,
        modifierState: {
          c: e.ctrlKey,
          m: e.metaKey,
        },
        caseSensitive: true,
      }),
      // case insensitive mode, using `e.code` with modifiers including Alt/Shift
      buildKey({
        base: e.code,
        modifierState: {
          c: e.ctrlKey,
          s: e.shiftKey,
          a: e.altKey,
          m: e.metaKey,
        },
        caseSensitive: false,
      }),
      // case insensitive mode, using `e.key` with modifiers
      buildKey({
        // Note: `e.key` might be different from what you expect because of Alt Graph
        // ref: https://en.wikipedia.org/wiki/AltGr_key
        base: e.key,
        modifierState: {
          c: e.ctrlKey,
          s: e.shiftKey,
          a: e.altKey,
          m: e.metaKey,
        },
        caseSensitive: false,
      }),
    ];
    const state = this._handleKeyOnce(keyExps, false);
    if (state) {
      e.preventDefault();
      if (state === 2) this._reset();
    }
    if (this._cur) {
      const timeout = this._getTimeout();
      if (timeout) this._timer = window.setTimeout(this._onTimeout, timeout);
    }
  };

  repr() {
    this._flush();
    return reprNodeTree(this._root);
  }
}

let service: KeyboardService;

export function getService() {
  if (!service) {
    service = new KeyboardService();
    service.enable();
  }
  return service;
}

export const register = (...args: Parameters<KeyboardService['register']>) =>
  getService().register(...args);
export const enable = () => getService().enable();
export const disable = () => getService().disable();
export const reset = () => getService().reset();
export const handleKey = (...args: Parameters<KeyboardService['handleKey']>) =>
  getService().handleKey(...args);
