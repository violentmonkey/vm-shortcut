export interface IShortcutModifiers {
  c?: boolean;
  s?: boolean;
  a?: boolean;
  m?: boolean;
}

export interface IShortcutCondition {
  field: string;
  not: boolean;
}

export interface IShortcut {
  sequence: string[];
  condition?: string;
  callback: () => void;
  enabled: boolean;
  caseSensitive: boolean;
  sequenceTimeout?: number;
}

export interface IKeyNode {
  shortcuts: Set<IShortcut>;
  children: Map<string, IKeyNode>;
}

export interface IShortcutConditionCache {
  count: number;
  value: IShortcutCondition[];
  result: boolean;
}

export interface IShortcutOptions {
  condition?: string;
  caseSensitive: boolean;
  /**
   * Only used when this shortcut is also the prefix of a longer sequence,
   * e.g. `g` while `g g` is registered too. In that case the shortcut is not
   * fired right away but kept pending, and fired when the next key does not
   * continue a longer sequence, or after this timeout (in milliseconds).
   *
   * Defaults to the service's `sequenceTimeout`.
   * Pass `Infinity` (or `0`) to wait for the next key without a timeout.
   */
  sequenceTimeout?: number;
}

export interface IShortcutServiceOptions {
  /**
   * Max timeout between two keys within a sequence, in milliseconds.
   * `Infinity` (or `0`) disables the timeout.
   */
  sequenceTimeout: number;
}

export interface IShortcutKey {
  base: string;
  modifierState: IShortcutModifiers;
  caseSensitive: boolean;
}
