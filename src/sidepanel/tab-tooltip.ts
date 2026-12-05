import { getOriginalPageToShow } from "../shared/tree/original-page";
import type { TabNode } from "../shared/tree/types";

/**
 * What a tab row’s tooltip shows (see `Tooltip`): the page the row shows,
 * i.e. the tab’s original page if it’s been sent away from it (see
 * `getOriginalPageToShow`), plus where it actually is now in that case, and
 * its note.
 *
 * A saved tree’s preview (`isPreview`) leaves out whether activating the tab
 * takes it back: there’s no live tab there to activate.
 */
export function getTabTooltipContent(
  node: TabNode,
  { isPreview = false }: { isPreview?: boolean } = {},
) {
  const originalPage = getOriginalPageToShow(node);
  const page = originalPage ?? node;
  return {
    text: page.title,
    secondaryText: page.url,
    currentPage:
      originalPage === undefined
        ? undefined
        : {
            url: node.url,
            willReturn: !isPreview && originalPage.shouldReturn,
          },
    noteText: node.note ?? undefined,
  };
}
