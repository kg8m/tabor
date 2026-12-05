import { useRef } from "react";
import { createPortal } from "react-dom";
import type { TooltipAnchor } from "../hooks/useTooltip";
import { useViewportClampedPosition } from "../hooks/useViewportClampedPosition";
import { NoteIcon, OriginalPageIcon } from "./icons";

// A URL can run far longer than anything meant to be read in full (tracking
// params, encoded query strings); truncate rather than let the tooltip grow
// to match it.
const MAX_URL_LENGTH = 100;

function truncateUrl(url: string): string {
  return url.length > MAX_URL_LENGTH ? `${url.slice(0, MAX_URL_LENGTH)}…` : url;
}

interface TooltipProps {
  text: string;
  // Rendered on its own line below `text`, e.g. a tab’s URL below its title:
  // truncated, and wrapped anywhere rather than between words (see
  // `.tooltip__url`).
  url?: string;
  // Rendered on its own line below `text`, e.g. what a button does: prose,
  // wrapped between words and shown in full, unlike `url`.
  secondaryText?: string;
  // Rendered below `url`, for a tab shown as its original page
  // (see `getOriginalPageToShow`): where it actually is now, and whether
  // activating it takes it back.
  currentPage?: { url: string; willReturn: boolean };
  // Rendered below `currentPage`, e.g. a tab’s note. Shown in full
  // (line breaks preserved) rather than truncated—unlike `url`, this is
  // content the user wrote themselves, not an incidental URL.
  noteText?: string;
  anchor: TooltipAnchor;
}

/**
 * A hover tooltip, portaled to `document.body` and positioned `fixed` off of
 * `anchor` (the trigger element’s own rect, below or above it per
 * `anchor.placement`)—same reasoning as
 * `NoteEditor`’s own portal (a row can carry `opacity`, e.g.
 * `.tab-node--suspended`, which would wash out an in-place popover
 * regardless of its own `position`).
 */
export function Tooltip({
  text,
  url,
  secondaryText,
  currentPage,
  noteText,
  anchor,
}: TooltipProps) {
  const elementReference = useRef<HTMLDivElement>(null);
  const position = useViewportClampedPosition(elementReference, anchor);

  return createPortal(
    <div
      ref={elementReference}
      className="tooltip"
      role="tooltip"
      style={position}
    >
      <div className="tooltip__text">{text}</div>
      {url !== undefined && (
        <div className="tooltip__secondary tooltip__url">
          {truncateUrl(url)}
        </div>
      )}
      {secondaryText !== undefined && (
        <div className="tooltip__secondary">{secondaryText}</div>
      )}
      {currentPage !== undefined && (
        <div className="tooltip__section">
          <OriginalPageIcon />
          <div>
            <div>Now on another page:</div>
            <div className="tooltip__secondary tooltip__url">
              {truncateUrl(currentPage.url)}
            </div>
            {currentPage.willReturn && (
              <div className="tooltip__hint">
                Activating this tab takes it back to the page above.
              </div>
            )}
          </div>
        </div>
      )}
      {noteText !== undefined && (
        <div className="tooltip__note">
          <NoteIcon />
          <span>{noteText}</span>
        </div>
      )}
    </div>,
    document.body,
  );
}
