"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { SideScrollRow } from "./side-scroll";

export type TabItem = { id: string; label: string; panel: ReactNode };

export function Tabs({
  label,
  tabs,
  selectedId,
  queryKey,
  onSelect,
  keepsHiddenPanels = false,
  hidesTabRow = false,
  endActions,
}: {
  label: string;
  tabs: readonly TabItem[];
  selectedId: string;
  // The search parameter that keeps the open tab in the address. Absent: the tab is not kept, as in
  // a form whose tabs are parts of one thing being edited.
  queryKey?: string;
  // For a page that shows something outside the panels that follows the open tab.
  onSelect?: (id: string) => void;
  // For a public page: every panel stays in the page, hidden, so search engines read all of them.
  keepsHiddenPanels?: boolean;
  // For a list that holds one tab for now: no tab row, tab role or panel role. The panel keeps its
  // place in the tree, so adding a second tab does not remount it.
  hidesTabRow?: boolean;
  // Controls at the right end of the tab row that act on the open tab.
  endActions?: ReactNode;
}) {
  const baseId = useId();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [currentId, setCurrentId] = useState(selectedId);
  // A page may open a tab itself, as when a save fails on a field in another tab.
  const [followedSelectedId, setFollowedSelectedId] = useState(selectedId);
  if (selectedId !== followedSelectedId) {
    setFollowedSelectedId(selectedId);
    setCurrentId(selectedId);
  }
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // On a narrow screen the tab row scrolls sideways, so the open tab is brought into the row's view.
  // Only the row scrolls: the page itself does not move.
  useEffect(() => {
    const openTab = tabRefs.current[tabs.findIndex((tab) => tab.id === currentId)];
    const row = openTab?.parentElement;
    if (!openTab || !row || row.scrollWidth <= row.clientWidth) return;
    const tabBox = openTab.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (tabBox.left < rowBox.left) row.scrollLeft -= rowBox.left - tabBox.left;
    else if (tabBox.right > rowBox.right) row.scrollLeft += tabBox.right - rowBox.right;
  }, [currentId, tabs]);

  const select = (tab: TabItem) => {
    setCurrentId(tab.id);
    onSelect?.(tab.id);
    if (queryKey === undefined) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set(queryKey, tab.id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const selectAndFocus = (index: number) => {
    const tab = tabs[index];
    if (!tab) return;
    select(tab);
    tabRefs.current[index]?.focus();
  };

  const targetIndexOf = (key: string, index: number): number | null => {
    if (key === "ArrowRight") return (index + 1) % tabs.length;
    if (key === "ArrowLeft") return (index - 1 + tabs.length) % tabs.length;
    if (key === "Home") return 0;
    if (key === "End") return tabs.length - 1;
    return null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const targetIndex = targetIndexOf(event.key, index);
    if (targetIndex === null) return;
    event.preventDefault();
    selectAndFocus(targetIndex);
  };

  const tabList = (
    <SideScrollRow role="tablist" aria-label={label} className="ui-tablist">
      {tabs.map((tab, index) => {
        const isSelected = tab.id === currentId;
        return (
          <button
            key={tab.id}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            type="button"
            role="tab"
            className="ui-tab"
            id={`${baseId}-tab-${tab.id}`}
            aria-selected={isSelected}
            aria-controls={`${baseId}-panel-${tab.id}`}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => select(tab)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {tab.label}
          </button>
        );
      })}
    </SideScrollRow>
  );

  const tabRow = endActions ? (
    <div className="ui-tablist-row">
      {tabList}
      <span className="ui-tablist-actions">{endActions}</span>
    </div>
  ) : (
    tabList
  );

  return (
    <div className={hidesTabRow ? undefined : "stack-md"}>
      {hidesTabRow ? null : tabRow}
      {tabs.map((tab) => {
        if (hidesTabRow) return <div key={tab.id}>{tab.panel}</div>;
        const isSelected = tab.id === currentId;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={`${baseId}-panel-${tab.id}`}
            aria-labelledby={`${baseId}-tab-${tab.id}`}
            tabIndex={0}
            hidden={!isSelected}
          >
            {isSelected || keepsHiddenPanels ? tab.panel : null}
          </div>
        );
      })}
    </div>
  );
}
