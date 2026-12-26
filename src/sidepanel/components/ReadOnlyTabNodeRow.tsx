import { useRef } from "react";
import type { TabNode } from "../../shared/tree/types";
import { useTooltip } from "../hooks/useTooltip";
import { NoteIcon } from "./icons";
import { TabNodeContent } from "./TabNodeContent";
import { getTabTooltipContent } from "../tab-tooltip";
import { Tooltip } from "./Tooltip";

interface ReadOnlyTabNodeRowProps {
  node: TabNode;
  hasChildren: boolean;
  isHighlighted?: boolean;
}

/**
 * A single tab row in a saved tree’s preview (see `TreePreview`): the same
 * `TabNodeContent` and hover tooltip as the live tree’s `TabNodeRow`, minus
 * anything interactive. A note-having row shows a non-clickable note icon
 * where `TabNodeRow` shows its note button. A highlighted row is marked at
 * its left edge.
 */
export function ReadOnlyTabNodeRow({
  node,
  hasChildren,
  isHighlighted = false,
}: ReadOnlyTabNodeRowProps) {
  const rowReference = useRef<HTMLDivElement>(null);
  const faviconReference = useRef<HTMLElement>(null);
  // Shown only on hovering the favicon but positioned off of the whole row,
  // the same as `TabNodeRow`’s.
  const rowTooltip = useTooltip(faviconReference, {
    placement: "above",
    anchorReference: rowReference,
  });

  const className = [
    "tab-node",
    "tab-node--readonly",
    node.suspended && "tab-node--suspended",
    node.note !== null && "tab-node--has-note",
    isHighlighted && "tab-node--highlighted",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={rowReference} className={className}>
      {/* Loading and audible were only true as of when the tree was saved,
          so they’re left out rather than shown as if still current. Every
          node is shown expanded (see `TreePreview`), so its chevron says so
          too, whatever its saved collapsed state. */}
      <TabNodeContent
        node={{ ...node, loading: false, audible: false, collapsed: false }}
        hasChildren={hasChildren}
        faviconReference={(element) => {
          faviconReference.current = element;
        }}
        onFaviconMouseEnter={rowTooltip.onMouseEnter}
        onFaviconMouseLeave={rowTooltip.onMouseLeave}
      />
      {node.note !== null && (
        <span
          className="tab-node__note-indicator"
          role="img"
          aria-label="Has note"
        >
          <NoteIcon />
        </span>
      )}
      {rowTooltip.isVisible && (
        <Tooltip
          {...getTabTooltipContent(node, { isPreview: true })}
          anchor={rowTooltip.anchor}
        />
      )}
    </div>
  );
}
