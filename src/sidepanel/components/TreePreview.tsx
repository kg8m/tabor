import {
  getChildren,
  getPinnedNodes,
  getUnpinnedRootNodes,
} from "../../shared/tree/queries";
import type { TreeState } from "../../shared/tree/types";
import { ReadOnlyTabNodeRow } from "./ReadOnlyTabNodeRow";

interface TreePreviewProps {
  tree: TreeState;
  // Nodes to set apart from the others, e.g. those whose tabs restoring a
  // backup is to open (see `ReadOnlyTabNodeRow`).
  highlightedIds?: ReadonlySet<number>;
}

const NO_HIGHLIGHTED_IDS: ReadonlySet<number> = new Set();

/**
 * A read-only rendering of a saved tree (pinned tabs first, then the
 * unpinned hierarchy), for previewing one inside a subview (see
 * `SubviewFrame`) before acting on it. Laid out the same as the live tree (`PinnedTabList`/`TabTree`),
 * minus anything interactive, and with every node expanded regardless of
 * its saved collapsed state.
 */
export function TreePreview({
  tree,
  highlightedIds = NO_HIGHLIGHTED_IDS,
}: TreePreviewProps) {
  const pinnedNodes = getPinnedNodes(tree);
  const rootNodes = getUnpinnedRootNodes(tree);

  if (pinnedNodes.length === 0 && rootNodes.length === 0) {
    return <p className="subview__empty">No tabs in this window.</p>;
  }

  return (
    <>
      {pinnedNodes.length > 0 && (
        <ul className="pinned-tab-list">
          {pinnedNodes.map((node) => (
            <li key={node.id} className="pinned-tab-list__item">
              <ReadOnlyTabNodeRow
                node={node}
                hasChildren={false}
                isHighlighted={highlightedIds.has(node.id)}
              />
            </li>
          ))}
        </ul>
      )}
      <ul className="tab-tree">
        {rootNodes.map((node) => (
          <TreePreviewNode
            key={node.id}
            tree={tree}
            nodeId={node.id}
            ancestorIds={new Set()}
            highlightedIds={highlightedIds}
          />
        ))}
      </ul>
    </>
  );
}

function TreePreviewNode({
  tree,
  nodeId,
  ancestorIds,
  highlightedIds,
}: {
  tree: TreeState;
  nodeId: number;
  ancestorIds: Set<number>;
  highlightedIds: ReadonlySet<number>;
}) {
  const node = tree.nodes[nodeId];
  // Same cycle guard as `TabTree`’s own `TreeNode`.
  if (node === undefined || ancestorIds.has(nodeId)) {
    return null;
  }

  const childAncestorIds = new Set(ancestorIds);
  childAncestorIds.add(nodeId);

  const children = getChildren(tree, nodeId);

  return (
    <li className="tab-tree__item">
      <ReadOnlyTabNodeRow
        node={node}
        hasChildren={children.length > 0}
        isHighlighted={highlightedIds.has(nodeId)}
      />
      {children.length > 0 && (
        <ul className="tab-tree__children">
          {children.map((child) => (
            <TreePreviewNode
              key={child.id}
              tree={tree}
              nodeId={child.id}
              ancestorIds={childAncestorIds}
              highlightedIds={highlightedIds}
            />
          ))}
        </ul>
      )}
    </li>
  );
}
