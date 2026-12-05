import { describe, expect, it } from "vitest";
import {
  forgetOriginalPageIfReached,
  forgetOriginalPages,
  getOriginalPageOrigin,
  getOriginalPageToShow,
  isReloadingOriginalPage,
  markOriginalPagesForReturn,
  recordOriginalPage,
  recordOriginalPagesOfSuspendedTabs,
  resolveOriginalPageReturn,
  setOriginalPageShouldReturn,
  trackOriginalPage,
} from "./original-page";
import { updateTab } from "./mutations";
import { createNode } from "./test-helpers";
import type { OriginalPage, TabNode, TreeState } from "./types";

const PAGE_URL = "https://example.com/page";
const LOGIN_URL = "https://example.com/login?return=%2Fpage";

function createOriginalPage(overrides: Partial<OriginalPage> = {}) {
  return {
    url: PAGE_URL,
    title: "Page",
    favIconUrl: "https://example.com/favicon.ico",
    shouldReturn: true,
    ...overrides,
  };
}

function createTree(...nodes: TabNode[]): TreeState {
  return {
    nodes: Object.fromEntries(nodes.map((node) => [node.id, node])),
    rootIds: nodes.map((node) => node.id),
  };
}

describe("recordOriginalPage", () => {
  it("records the tab’s current page, marked to be returned to", () => {
    const tree = createTree(
      createNode({
        id: 1,
        url: PAGE_URL,
        title: "Page",
        favIconUrl: "https://example.com/favicon.ico",
      }),
    );

    const result = recordOriginalPage(tree, 1);

    expect(result.nodes[1]?.originalPage).toEqual(createOriginalPage());
  });

  it("keeps an existing original page rather than replacing it with the current one", () => {
    const tree = createTree(
      createNode({
        id: 1,
        url: LOGIN_URL,
        title: "Login",
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
    );

    const result = recordOriginalPage(tree, 1);

    expect(result.nodes[1]?.originalPage).toEqual(createOriginalPage());
  });

  it("returns the same tree when the tab already has an original page marked to be returned to", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    expect(recordOriginalPage(tree, 1)).toBe(tree);
  });

  it("returns the same tree for an unknown tab", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(recordOriginalPage(tree, 2)).toBe(tree);
  });
});

describe("forgetOriginalPageIfReached", () => {
  it("forgets the original page once the tab lands on it", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    const result = forgetOriginalPageIfReached(tree, 1, PAGE_URL);

    expect(result.nodes[1]?.originalPage).toBeNull();
  });

  it("forgets the original page once the tab lands on an equivalent URL", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    const result = forgetOriginalPageIfReached(
      tree,
      1,
      "https://www.example.com/page/",
    );

    expect(result.nodes[1]?.originalPage).toBeNull();
  });

  it("keeps the original page while the tab lands somewhere else", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    expect(forgetOriginalPageIfReached(tree, 1, LOGIN_URL)).toBe(tree);
  });

  it("returns the same tree for a tab without an original page", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(forgetOriginalPageIfReached(tree, 1, PAGE_URL)).toBe(tree);
  });
});

describe("setOriginalPageShouldReturn", () => {
  it("sets and clears whether to return to the original page", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    const cleared = setOriginalPageShouldReturn(tree, 1, false);
    expect(cleared.nodes[1]?.originalPage?.shouldReturn).toBe(false);

    const set = setOriginalPageShouldReturn(cleared, 1, true);
    expect(set.nodes[1]?.originalPage?.shouldReturn).toBe(true);
  });

  it("returns the same tree when nothing changes", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
    );

    expect(setOriginalPageShouldReturn(tree, 1, true)).toBe(tree);
  });

  it("does nothing for a tab without an original page", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(setOriginalPageShouldReturn(tree, 1, true)).toBe(tree);
  });
});

const NO_CHANGE = {
  wasSuspended: false,
  isActive: false,
  hasStartedLoadingInBackground: false,
  loadedUrl: undefined,
};

describe("trackOriginalPage", () => {
  it("records the page of a tab that just got suspended", () => {
    const tree = createTree(
      createNode({ id: 1, url: PAGE_URL, title: "Page", suspended: true }),
    );

    const result = trackOriginalPage(tree, 1, NO_CHANGE);

    expect(result.nodes[1]?.originalPage).toEqual(
      createOriginalPage({ favIconUrl: undefined }),
    );
  });

  it("marks a tab suspended again before making it back, keeping its original page", () => {
    const tree = createTree(
      createNode({
        id: 1,
        url: LOGIN_URL,
        suspended: true,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
    );

    const result = trackOriginalPage(tree, 1, NO_CHANGE);

    expect(result.nodes[1]?.originalPage).toEqual(createOriginalPage());
  });

  it("records the page of a tab found suspended without one", () => {
    const tree = createTree(
      createNode({ id: 1, url: PAGE_URL, suspended: true }),
    );

    const result = trackOriginalPage(tree, 1, {
      ...NO_CHANGE,
      wasSuspended: true,
    });

    expect(result.nodes[1]?.originalPage?.url).toBe(PAGE_URL);
  });

  it("leaves a tab that stays suspended alone", () => {
    const tree = createTree(
      createNode({
        id: 1,
        suspended: true,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
    );

    expect(
      trackOriginalPage(tree, 1, { ...NO_CHANGE, wasSuspended: true }),
    ).toBe(tree);
  });

  it("leaves an active tab reported as suspended alone", () => {
    // Chrome briefly reports a suspended tab being activated as unloaded
    // while reloading it, after its mark got cleared for requesting its
    // original page.
    const tree = createTree(
      createNode({
        id: 1,
        url: PAGE_URL,
        suspended: true,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
    );

    expect(trackOriginalPage(tree, 1, { ...NO_CHANGE, isActive: true })).toBe(
      tree,
    );
  });

  it("forgets the original page once the tab finishes loading it", () => {
    const tree = createTree(
      createNode({ id: 1, url: PAGE_URL, originalPage: createOriginalPage() }),
    );

    const result = trackOriginalPage(tree, 1, {
      ...NO_CHANGE,
      hasStartedLoadingInBackground: true,
      loadedUrl: PAGE_URL,
    });

    expect(result.nodes[1]?.originalPage).toBeNull();
  });

  it("keeps the original page once the tab finishes loading somewhere else", () => {
    const tree = createTree(
      createNode({ id: 1, url: LOGIN_URL, originalPage: createOriginalPage() }),
    );

    expect(
      trackOriginalPage(tree, 1, { ...NO_CHANGE, loadedUrl: LOGIN_URL }),
    ).toBe(tree);
  });

  it("marks a tab that started loading in the background", () => {
    const tree = createTree(
      createNode({
        id: 1,
        url: PAGE_URL,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
    );

    const result = trackOriginalPage(tree, 1, {
      ...NO_CHANGE,
      wasSuspended: true,
      hasStartedLoadingInBackground: true,
    });

    expect(result.nodes[1]?.originalPage?.shouldReturn).toBe(true);
  });

  it("does nothing for a tab without an original page that isn’t suspended", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(
      trackOriginalPage(tree, 1, {
        wasSuspended: true,
        isActive: false,
        hasStartedLoadingInBackground: true,
        loadedUrl: PAGE_URL,
      }),
    ).toBe(tree);
  });

  it("returns the same tree for an unknown tab", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(trackOriginalPage(tree, 2, NO_CHANGE)).toBe(tree);
  });
});

describe("recordOriginalPagesOfSuspendedTabs", () => {
  it("records the page of every suspended tab without one", () => {
    const tree = createTree(
      createNode({ id: 1, url: PAGE_URL, suspended: true }),
      createNode({
        id: 2,
        url: LOGIN_URL,
        suspended: true,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
      createNode({ id: 3, url: "https://example.com/loaded" }),
    );

    const result = recordOriginalPagesOfSuspendedTabs(tree);

    expect(result.nodes[1]?.originalPage?.url).toBe(PAGE_URL);
    expect(result.nodes[2]?.originalPage).toEqual(
      createOriginalPage({ shouldReturn: false }),
    );
    expect(result.nodes[3]?.originalPage).toBeNull();
  });
});

describe("getOriginalPageOrigin", () => {
  it("returns the original page’s origin", () => {
    const node = createNode({
      id: 1,
      url: LOGIN_URL,
      originalPage: createOriginalPage({
        url: "https://example.com:8443/page",
      }),
    });

    expect(getOriginalPageOrigin(node)).toBe("https://example.com:8443");
  });

  it("returns undefined for a tab without an original page", () => {
    expect(getOriginalPageOrigin(createNode({ id: 1 }))).toBeUndefined();
  });

  it("returns undefined for an original page without a meaningful origin", () => {
    const node = createNode({
      id: 1,
      originalPage: createOriginalPage({ url: "file:///tmp/a.html" }),
    });

    expect(getOriginalPageOrigin(node)).toBeUndefined();
  });
});

describe("markOriginalPagesForReturn", () => {
  it("marks every other tab whose original page is on the origin", () => {
    const tree = createTree(
      createNode({
        id: 1,
        originalPage: createOriginalPage({ shouldReturn: false }),
      }),
      createNode({
        id: 2,
        originalPage: createOriginalPage({
          url: "https://example.com/other",
          shouldReturn: false,
        }),
      }),
      createNode({
        id: 3,
        originalPage: createOriginalPage({
          url: "https://example.org/page",
          shouldReturn: false,
        }),
      }),
      createNode({ id: 4 }),
    );

    const result = markOriginalPagesForReturn(tree, "https://example.com", 1);

    expect(result.nodes[1]?.originalPage?.shouldReturn).toBe(false);
    expect(result.nodes[2]?.originalPage?.shouldReturn).toBe(true);
    expect(result.nodes[3]?.originalPage?.shouldReturn).toBe(false);
    expect(result.nodes[4]?.originalPage).toBeNull();
  });

  it("returns the same tree when there’s nothing to mark", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
      createNode({ id: 2, originalPage: createOriginalPage() }),
    );

    expect(markOriginalPagesForReturn(tree, "https://example.com", 1)).toBe(
      tree,
    );
  });
});

describe("resolveOriginalPageReturn", () => {
  it("returns the original page’s URL for a tab marked to be returned to it and elsewhere", () => {
    const node = createNode({
      id: 1,
      url: LOGIN_URL,
      originalPage: createOriginalPage(),
    });

    expect(resolveOriginalPageReturn(node)).toBe(PAGE_URL);
  });

  it("returns undefined for a tab already on its original page", () => {
    const node = createNode({
      id: 1,
      url: "https://www.example.com/page/",
      originalPage: createOriginalPage(),
    });

    expect(resolveOriginalPageReturn(node)).toBeUndefined();
  });

  it("returns undefined for a tab not marked to be returned", () => {
    const node = createNode({
      id: 1,
      url: LOGIN_URL,
      originalPage: createOriginalPage({ shouldReturn: false }),
    });

    expect(resolveOriginalPageReturn(node)).toBeUndefined();
  });

  it("returns undefined for a tab without an original page", () => {
    expect(
      resolveOriginalPageReturn(createNode({ id: 1, url: LOGIN_URL })),
    ).toBeUndefined();
  });
});

describe("isReloadingOriginalPage", () => {
  it("is true for a tab suspended on its original page", () => {
    const node = createNode({
      id: 1,
      url: PAGE_URL,
      originalPage: createOriginalPage(),
    });

    expect(isReloadingOriginalPage(node, true)).toBe(true);
  });

  it("is false for a tab suspended somewhere else", () => {
    const node = createNode({
      id: 1,
      url: LOGIN_URL,
      originalPage: createOriginalPage(),
    });

    expect(isReloadingOriginalPage(node, true)).toBe(false);
  });

  it("is false for a tab that wasn’t suspended", () => {
    const node = createNode({
      id: 1,
      url: PAGE_URL,
      originalPage: createOriginalPage(),
    });

    expect(isReloadingOriginalPage(node, false)).toBe(false);
  });

  it("is false for a tab without an original page", () => {
    expect(
      isReloadingOriginalPage(createNode({ id: 1, url: PAGE_URL }), true),
    ).toBe(false);
  });
});

// Activates tab `id` the way the background service worker is going to:
// resolves where to take the tab and, if it’s going to request its original
// page, clears its mark and marks the other tabs on the same origin.
function activate(
  tree: TreeState,
  id: number,
): { tree: TreeState; returnUrl: string | undefined } {
  const node = tree.nodes[id];
  if (node === undefined) {
    return { tree, returnUrl: undefined };
  }

  const returnUrl = resolveOriginalPageReturn(node);
  const origin = getOriginalPageOrigin(node);
  if (returnUrl === undefined || origin === undefined) {
    return { tree, returnUrl };
  }

  let updated = setOriginalPageShouldReturn(tree, id, false);
  updated = markOriginalPagesForReturn(updated, origin, id);
  updated = updateTab(updated, id, { url: returnUrl });
  return { tree: updated, returnUrl };
}

function redirectToLogin(tree: TreeState, id: number): TreeState {
  return updateTab(tree, id, { url: LOGIN_URL, title: "Login" });
}

// The scenarios these functions are meant to handle together.
describe("returning suspended tabs to their original pages", () => {
  it("doesn’t return a tab again when switched back to without anything else requesting the origin", () => {
    // Suspended, then reloaded onto the login page.
    let tree = recordOriginalPage(
      createTree(createNode({ id: 1, url: PAGE_URL })),
      1,
    );
    tree = redirectToLogin(tree, 1);

    const first = activate(tree, 1);
    expect(first.returnUrl).toBe(PAGE_URL);

    // Redirected to the login page again, then switched away (e.g. to look
    // up a 2FA code elsewhere) and back.
    tree = redirectToLogin(first.tree, 1);
    const second = activate(tree, 1);
    expect(second.returnUrl).toBeUndefined();
  });

  it("returns a tab again after another tab on the same origin requested its own original page", () => {
    let tree = createTree(
      createNode({ id: 1, url: PAGE_URL }),
      createNode({ id: 2, url: "https://example.com/other" }),
    );
    tree = recordOriginalPage(tree, 1);
    tree = recordOriginalPage(tree, 2);
    tree = redirectToLogin(tree, 1);
    tree = redirectToLogin(tree, 2);

    const first = activate(tree, 1);
    expect(first.returnUrl).toBe(PAGE_URL);
    tree = redirectToLogin(first.tree, 1);

    const second = activate(tree, 2);
    expect(second.returnUrl).toBe("https://example.com/other");
    tree = redirectToLogin(second.tree, 2);

    // Tab 2 overwrote where the service sends back to, so tab 1 needs to
    // request its own page again.
    const third = activate(tree, 1);
    expect(third.returnUrl).toBe(PAGE_URL);
  });

  it("only returns a tab whose original page keeps redirecting once", () => {
    let tree = recordOriginalPage(
      createTree(createNode({ id: 1, url: "https://example.com/old" })),
      1,
    );
    tree = updateTab(tree, 1, { url: "https://example.com/new" });

    const first = activate(tree, 1);
    expect(first.returnUrl).toBe("https://example.com/old");
    tree = updateTab(first.tree, 1, { url: "https://example.com/new" });

    expect(activate(tree, 1).returnUrl).toBeUndefined();
    expect(tree.nodes[1]?.originalPage).not.toBeNull();
  });
});

describe("getOriginalPageToShow", () => {
  it("returns the original page of a tab somewhere else", () => {
    const node = createNode({
      id: 1,
      url: LOGIN_URL,
      originalPage: createOriginalPage({ shouldReturn: false }),
    });

    expect(getOriginalPageToShow(node)).toEqual(
      createOriginalPage({ shouldReturn: false }),
    );
  });

  it("returns undefined for a tab on its original page", () => {
    const node = createNode({
      id: 1,
      url: "https://www.example.com/page/",
      originalPage: createOriginalPage(),
    });

    expect(getOriginalPageToShow(node)).toBeUndefined();
  });

  it("returns undefined for a tab without an original page", () => {
    expect(
      getOriginalPageToShow(createNode({ id: 1, url: LOGIN_URL })),
    ).toBeUndefined();
  });
});

describe("forgetOriginalPages", () => {
  it("forgets the original pages of the given tabs only", () => {
    const tree = createTree(
      createNode({ id: 1, originalPage: createOriginalPage() }),
      createNode({ id: 2 }),
      createNode({ id: 3, originalPage: createOriginalPage() }),
    );

    const result = forgetOriginalPages(tree, [1, 2]);

    expect(result.nodes[1]?.originalPage).toBeNull();
    expect(result.nodes[2]?.originalPage).toBeNull();
    expect(result.nodes[3]?.originalPage).toEqual(createOriginalPage());
  });

  it("returns the same tree when none of the given tabs has an original page", () => {
    const tree = createTree(createNode({ id: 1 }));

    expect(forgetOriginalPages(tree, [1, 2])).toBe(tree);
  });
});
