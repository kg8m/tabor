import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { parseUnopenablePageQuery } from "../shared/unopenable-page";
import { UnopenablePage } from "./UnopenablePage";
import "./style.css";

const root = document.querySelector("#root");
if (root === null) {
  throw new Error("#root element not found");
}

const query = parseUnopenablePageQuery(location.search);
// Set here rather than from the component, so that the tab shows the
// original page’s title from the start, both in the tree and in the native
// tab bar.
document.title = query.title || query.url;

createRoot(root).render(
  <StrictMode>
    <UnopenablePage query={query} />
  </StrictMode>,
);
