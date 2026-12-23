import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ header: vi.fn() }));

vi.mock("@subboost/ui/components/layout/header", () => ({
  Header: (props: Record<string, unknown>) => {
    mocks.header(props);
    return null;
  },
}));

import { LocalHeader } from "./local-header";

describe("LocalHeader", () => {
  it("renders the shared header in local mode without checking for releases", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderToStaticMarkup(React.createElement(LocalHeader));

    expect(mocks.header).toHaveBeenCalledWith({ mode: "local" });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
