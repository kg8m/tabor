import { useState } from "react";
import {
  getUnopenableReason,
  type UnopenablePageQuery,
  type UnopenableReason,
} from "../shared/unopenable-page";

interface UnopenablePageProps {
  query: UnopenablePageQuery;
}

const REASON_TEXTS: Record<UnopenableReason | "unknown", string> = {
  invalidUrl: "It isn’t a valid URL.",
  javascriptUrl: "Extensions aren’t allowed to open JavaScript URLs.",
  debugUrl:
    "It’s one of the browser’s debug URLs, which crash, hang or quit the browser.",
  unknown:
    "The browser didn’t open it for Tabor, e.g. as it’s a page of another browser or app.",
};

/**
 * Shown in place of a tab Tabor couldn’t open itself (see
 * `unopenable-page.ts`), keeping its place in the tree: its title and URL,
 * why it wasn’t opened, and ways to open it by hand.
 *
 * “Open in this tab” is only offered when trying could work and is safe: not
 * for a URL known not to open or one that would crash or quit the browser,
 * nor for a URL cut short, which wouldn’t be the original page anymore.
 */
export function UnopenablePage({ query }: UnopenablePageProps) {
  const [isCopied, setIsCopied] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [openError, setOpenError] = useState<string | undefined>(undefined);
  const reason = getUnopenableReason(query.url);
  const canOpen = reason === undefined && !query.isUrlTruncated;

  const handleCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(query.url);
    setIsCopied(true);
  };

  const handleOpen = async (): Promise<void> => {
    setIsOpening(true);
    setOpenError(undefined);
    try {
      const tab = await chrome.tabs.getCurrent();
      if (tab?.id === undefined) {
        throw new Error("This tab couldn’t be found.");
      }
      await chrome.tabs.update(tab.id, { url: query.url });
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : String(error));
    } finally {
      // Still here even if it worked, e.g. when the browser hands the URL
      // to another app, so let it be tried again.
      setIsOpening(false);
    }
  };

  return (
    <main className="unopenable">
      <h1 className="unopenable__title">{query.title || query.url}</h1>
      <p>
        Tabor couldn’t open this page itself.{" "}
        {REASON_TEXTS[reason ?? "unknown"]} Open it yourself if needed, e.g. by
        copying its URL into the address bar.
      </p>
      <p className="unopenable__url">{query.url}</p>
      {query.isUrlTruncated && (
        <p className="unopenable__warning">
          This URL was too long to keep in full and has been cut short, so it
          can’t take you to the original page.
        </p>
      )}
      <div className="unopenable__actions">
        <button
          type="button"
          className="unopenable__button"
          onClick={() => void handleCopy()}
        >
          {isCopied ? "Copied" : "Copy URL"}
        </button>
        {canOpen && (
          <button
            type="button"
            className="unopenable__button unopenable__button--primary"
            disabled={isOpening}
            onClick={() => void handleOpen()}
          >
            Open in this tab
          </button>
        )}
      </div>
      {openError !== undefined && (
        <p className="unopenable__warning">Couldn’t open it: {openError}</p>
      )}
      <p className="unopenable__note">
        Reloading or disabling Tabor closes this tab, and its URL is lost along
        with it.
      </p>
    </main>
  );
}
