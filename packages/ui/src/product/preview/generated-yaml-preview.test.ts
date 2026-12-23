import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  state: { generatedYaml: "", generatedYamlError: null as string | null },
}));

vi.mock("@subboost/ui/store/config-store", () => ({
  useConfigStore: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));

vi.mock("@subboost/ui/product/preview/diff-highlight", () => ({
  YamlHighlight: ({ content }: { content: string }) => React.createElement("pre", { "data-highlighted": true }, content),
}));

import { GeneratedYamlPreview } from "./generated-yaml-preview";

const render = () => renderToStaticMarkup(React.createElement(GeneratedYamlPreview));

describe("GeneratedYamlPreview", () => {
  beforeEach(() => {
    mocks.state = { generatedYaml: "", generatedYamlError: null };
  });

  it("explains what will appear here while there is no config", () => {
    expect(render()).toContain("# 请先添加订阅或节点");
  });

  it("highlights the generated config", () => {
    mocks.state.generatedYaml = "mixed-port: 7890";
    expect(render()).toBe('<pre data-highlighted="true">mixed-port: 7890</pre>');
  });

  it("shows the generation error instead of an outdated config", () => {
    mocks.state = { generatedYaml: "bad yaml", generatedYamlError: "dns is invalid" };
    const html = render();
    expect(html).toContain("基础和 DNS 配置有错误");
    expect(html).toContain("dns is invalid");
    expect(html).not.toContain("data-highlighted");
  });
});
