import {useCallback, useEffect, useMemo, useState} from 'react';

import {useFeatureFlag} from '@/features/feature-flags';
import {useLatest} from '@/lib/hooks';
import {useSendKey} from '@/lib/send-key';

import {
  SHORTCUT_CATEGORIES,
  type KeyboardKey,
  type ShortcutCategory,
  type ShortcutEntry,
  type ShortcutFilter,
  activeKeyIdsForShortcut,
  bindingForPlatform,
  buildKeyboardRows,
  buildShortcutEntries,
  eventToKeyId,
  filterShortcuts,
  shortcutsForKey,
} from './shortcut-catalog';

function detectMacPlatform(): boolean {
  return (
    typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac')
  );
}

function collectKeyIds(
  entries: readonly ShortcutEntry[],
  isMac: boolean,
): ReadonlySet<string> {
  const ids = new Set<string>();

  for (const entry of entries) {
    for (const keyId of activeKeyIdsForShortcut(entry, isMac)) {
      ids.add(keyId);
    }
  }

  return ids;
}

export interface ShortcutFilterTab {
  readonly id: ShortcutFilter;
  readonly label: string;
  readonly count: number;
}

export interface ShortcutGroup {
  readonly id: ShortcutCategory;
  readonly label: string;
  readonly items: readonly ShortcutEntry[];
}

/** State and live keyboard feedback for the Settings → Shortcuts visual keyboard view. */
export function useShortcutsView() {
  const sendKey = useSendKey();
  const voiceControl = useFeatureFlag('voiceControl');

  const [isMac, setIsMac] = useState(detectMacPlatform);
  const [filter, setFilter] = useState<ShortcutFilter>('all');
  const [selectedShortcutId, setSelectedShortcutId] = useState<string | null>(
    null,
  );

  const [hoveredShortcutId, setHoveredShortcutId] = useState<string | null>(
    null,
  );

  const [hoveredKeyId, setHoveredKeyId] = useState<string | null>(null);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);
  const [pressedKeys, setPressedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const entries = useMemo(
    () => buildShortcutEntries({sendKey, voiceControl}),
    [sendKey, voiceControl],
  );

  const rows = useMemo(() => buildKeyboardRows(isMac), [isMac]);

  const filterTabs = useMemo<readonly ShortcutFilterTab[]>(() => {
    const allPlatform = filterShortcuts(entries, 'all', isMac);
    const tabs: ShortcutFilterTab[] = [
      {id: 'all', label: 'All', count: allPlatform.length},
    ];

    for (const category of SHORTCUT_CATEGORIES) {
      const count = allPlatform.filter(
        entry => entry.category === category.id,
      ).length;

      if (count > 0) {
        tabs.push({id: category.id, label: category.label, count});
      }
    }

    return tabs;
  }, [entries, isMac]);

  const visibleShortcuts = useMemo(
    () => filterShortcuts(entries, filter, isMac),
    [entries, filter, isMac],
  );

  const groupedShortcuts = useMemo<readonly ShortcutGroup[]>(
    () =>
      SHORTCUT_CATEGORIES.map(category => ({
        ...category,
        items: visibleShortcuts.filter(entry => entry.category === category.id),
      })).filter(group => group.items.length > 0),
    [visibleShortcuts],
  );

  const boundKeyIds = useMemo(
    () => collectKeyIds(visibleShortcuts, isMac),
    [visibleShortcuts, isMac],
  );

  const primaryKeyIds = useMemo(() => {
    const ids = new Set<string>();

    for (const entry of visibleShortcuts) {
      const binding = bindingForPlatform(entry, isMac);
      if (!binding) continue;
      for (const keyId of binding.keyIds) ids.add(keyId);
    }

    return ids;
  }, [visibleShortcuts, isMac]);

  const inspectedShortcuts = useMemo<readonly ShortcutEntry[]>(() => {
    const shortcutId = hoveredShortcutId ?? selectedShortcutId;

    if (shortcutId) {
      const found = visibleShortcuts.find(entry => entry.id === shortcutId);

      return found ? [found] : [];
    }

    const keyId = hoveredKeyId ?? selectedKeyId;

    return keyId ? shortcutsForKey(entries, keyId, isMac, filter) : [];
  }, [
    entries,
    filter,
    hoveredKeyId,
    hoveredShortcutId,
    isMac,
    selectedKeyId,
    selectedShortcutId,
    visibleShortcuts,
  ]);

  const highlightedKeyIds = useMemo(
    () => collectKeyIds(inspectedShortcuts, isMac),
    [inspectedShortcuts, isMac],
  );

  const activeShortcutIds = useMemo(
    () => new Set(inspectedShortcuts.map(entry => entry.id)),
    [inspectedShortcuts],
  );

  const boundKeyIdsRef = useLatest(boundKeyIds);

  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      const id = eventToKeyId(event);
      if (!id) return;
      setPressedKeys(prev => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);

        return next;
      });

      if (boundKeyIdsRef.current.has(id)) {
        setSelectedShortcutId(null);
        setSelectedKeyId(id);
      }
    };

    const onKeyup = (event: KeyboardEvent) => {
      const id = eventToKeyId(event);
      if (!id) return;
      setPressedKeys(prev => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);

        return next;
      });
    };

    const clear = () => {
      setPressedKeys(prev => (prev.size > 0 ? new Set() : prev));
    };

    window.addEventListener('keydown', onKeydown);
    window.addEventListener('keyup', onKeyup);
    window.addEventListener('blur', clear);

    return () => {
      window.removeEventListener('keydown', onKeydown);
      window.removeEventListener('keyup', onKeyup);
      window.removeEventListener('blur', clear);
    };
  }, [boundKeyIdsRef]);

  const selectFilter = useCallback((next: ShortcutFilter) => {
    setFilter(next);
    setSelectedShortcutId(null);
    setSelectedKeyId(null);
  }, []);

  const toggleKey = useCallback(
    (key: KeyboardKey) => {
      if (!boundKeyIds.has(key.id)) return;
      setSelectedShortcutId(null);
      setSelectedKeyId(prev => (prev === key.id ? null : key.id));
    },
    [boundKeyIds],
  );

  const toggleShortcut = useCallback((entry: ShortcutEntry) => {
    setSelectedKeyId(null);
    setSelectedShortcutId(prev => (prev === entry.id ? null : entry.id));
  }, []);

  return {
    entries,
    isMac,
    setIsMac,
    filter,
    rows,
    filterTabs,
    groupedShortcuts,
    boundKeyIds,
    primaryKeyIds,
    highlightedKeyIds,
    pressedKeys,
    selectedKeyId,
    inspectedShortcuts,
    activeShortcutIds,
    setHoveredKeyId,
    setHoveredShortcutId,
    selectFilter,
    toggleKey,
    toggleShortcut,
  };
}
