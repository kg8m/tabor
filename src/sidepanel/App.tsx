import { useEffect, useState, type MouseEvent } from "react";
import { BackupHistorySubview } from "./components/BackupHistorySubview";
import { ContextMenu } from "./components/ContextMenu";
import { ExportImportSubview } from "./components/ExportImportSubview";
import { HeaderButton } from "./components/HeaderButton";
import {
  ExportImportIcon,
  HistoryIcon,
  SavedTreesIcon,
} from "./components/icons";
import { PinnedTabList } from "./components/PinnedTabList";
import { SavedTreesSubview } from "./components/SavedTreesSubview";
import { TabTree } from "./components/TabTree";
import { useActiveTabId } from "./hooks/useActiveTabId";
import { useContextMenu } from "./hooks/useContextMenu";
import { useDragAndDrop } from "./hooks/useDragAndDrop";
import { useNoteEditor } from "./hooks/useNoteEditor";
import { useScrollActiveIntoView } from "./hooks/useScrollActiveIntoView";
import { useSelection } from "./hooks/useSelection";
import { useWindowId } from "./hooks/useWindowId";
import { useWindowTree } from "./hooks/useWindowTree";
import { getDescendantIds } from "../shared/tree/queries";

/**
 * The side panel’s root component: wires the tree, selection, drag-and-drop,
 * and the context menu/note-editor popovers together.
 */
export function App() {
  const windowId = useWindowId();
  // A single value rather than one flag per subview, since only one can be
  // open at a time.
  const [openSubview, setOpenSubview] = useState<
    "backupHistory" | "savedTrees" | "exportImport" | null
  >(null);
  const { tree, isLoading } = useWindowTree(windowId);
  const activeTabId = useActiveTabId(windowId);
  const { selectedIds, handleNodeClick, clearSelection } = useSelection(
    tree,
    activeTabId,
  );
  const dragAndDrop = useDragAndDrop(selectedIds, tree);
  // A separate instance from `dragAndDrop`, so a pinned tab’s drag state
  // never leaks into `TabTree`’s handlers or vice versa—each side only ever
  // sees a drag that started within its own area.
  const pinnedDragAndDrop = useDragAndDrop(selectedIds, tree);
  const { menu, openMenu, closeMenu } = useContextMenu();
  const { editor: noteEditor, openEditor, closeEditor } = useNoteEditor();
  const contextMenuTargetIds = menu
    ? new Set(menu.targetIds)
    : new Set<number>();
  // The context menu’s own note item only applies to a single-tab
  // selection, so this is `undefined` for a multi-selection.
  const contextMenuSingleTargetId =
    menu?.targetIds.length === 1 ? menu.targetIds[0] : undefined;
  useScrollActiveIntoView(activeTabId, tree);

  // Escape only clears the selection when no context menu is open: the menu
  // has its own Escape handler to close itself, and letting both fire at
  // once would drop the selection out from under a menu the user might still
  // want to act on after backing out of an accidental right-click.
  useEffect(() => {
    if (menu) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        clearSelection();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menu, clearSelection]);

  // Clears the selection on a click that doesn’t land on any tab row—checked
  // via `closest` rather than target === currentTarget, so this also catches
  // clicks in the indentation/guide-line gutters between rows, not just the
  // empty space below the last one.
  const handleBackgroundClick = (event: MouseEvent): void => {
    if ((event.target as HTMLElement).closest(".tab-node")) {
      return;
    }
    clearSelection();
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <HeaderButton
          label="Closed windows"
          description="View or remove the trees saved for them"
          icon={<SavedTreesIcon />}
          onClick={() => setOpenSubview("savedTrees")}
        />
        <HeaderButton
          label="Backup history"
          description="Preview or restore an earlier state of this window’s tree"
          icon={<HistoryIcon />}
          onClick={() => setOpenSubview("backupHistory")}
        />
        <HeaderButton
          label="Export/Import"
          description="Save this window’s tabs and their tree to a file, or open the tabs in one"
          icon={<ExportImportIcon />}
          onClick={() => setOpenSubview("exportImport")}
        />
      </header>
      <div className="app" onClick={handleBackgroundClick}>
        {isLoading ? (
          <div className="app__loading">
            <span className="app__loading-spinner" />
            <p className="app__loading-text">Loading tabs…</p>
          </div>
        ) : (
          <>
            <PinnedTabList
              tree={tree}
              windowId={windowId}
              selectedIds={selectedIds}
              contextMenuTargetIds={contextMenuTargetIds}
              onNodeClick={handleNodeClick}
              onNodeContextMenu={(id, event) =>
                openMenu(id, event, selectedIds)
              }
              dragAndDrop={pinnedDragAndDrop}
              activeTabId={activeTabId}
              noteEditor={noteEditor}
              onOpenNoteEditor={openEditor}
              onCloseNoteEditor={closeEditor}
            />
            <TabTree
              tree={tree}
              windowId={windowId}
              selectedIds={selectedIds}
              contextMenuTargetIds={contextMenuTargetIds}
              onNodeClick={handleNodeClick}
              onNodeContextMenu={(id, event) =>
                openMenu(id, event, selectedIds)
              }
              dragAndDrop={dragAndDrop}
              activeTabId={activeTabId}
              noteEditor={noteEditor}
              onOpenNoteEditor={openEditor}
              onCloseNoteEditor={closeEditor}
            />
          </>
        )}
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            windowId={windowId}
            targetIds={menu.targetIds}
            allTabIds={Object.keys(tree.nodes).map(Number)}
            unpinnedTabIds={Object.values(tree.nodes)
              .filter((node) => !node.pinned)
              .map((node) => node.id)}
            treeIds={[
              ...new Set(
                menu.targetIds.flatMap((id) => [
                  id,
                  ...getDescendantIds(tree, id),
                ]),
              ),
            ]}
            isEveryTargetPinned={menu.targetIds.every(
              (id) => tree.nodes[id]?.pinned,
            )}
            isAnyTargetPinned={menu.targetIds.some(
              (id) => tree.nodes[id]?.pinned,
            )}
            activeTabId={activeTabId}
            targetNote={
              contextMenuSingleTargetId === undefined
                ? undefined
                : tree.nodes[contextMenuSingleTargetId]?.note
            }
            onOpenNoteEditor={(anchor) => {
              if (contextMenuSingleTargetId !== undefined) {
                openEditor(contextMenuSingleTargetId, anchor);
              }
            }}
            originalPageTargetIds={menu.targetIds.filter(
              (id) => tree.nodes[id]?.originalPage != null,
            )}
            onClose={closeMenu}
          />
        )}
      </div>
      {openSubview === "backupHistory" && (
        <BackupHistorySubview
          windowId={windowId}
          onClose={() => setOpenSubview(null)}
        />
      )}
      {openSubview === "savedTrees" && (
        <SavedTreesSubview onClose={() => setOpenSubview(null)} />
      )}
      {openSubview === "exportImport" && (
        <ExportImportSubview
          windowId={windowId}
          tree={tree}
          isLoading={isLoading}
          onClose={() => setOpenSubview(null)}
        />
      )}
    </div>
  );
}
