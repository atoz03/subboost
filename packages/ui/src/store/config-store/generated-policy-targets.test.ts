import { describe, expect, it } from "vitest";
import { getGeneratedConfigPreview, getGeneratedPolicyTargetContext } from "./generated-policy-targets";

describe("generated policy targets", () => {
  it("uses the actual generated groups and nodes in their fallback order", () => {
    expect(getGeneratedPolicyTargetContext("proxy-groups:\n  - name: Regional\nproxies:\n  - name: module:cn\n"))
      .toEqual({ availablePolicyTargets: ["Regional", "module:cn", "DIRECT", "REJECT"], fallbackPolicyTarget: "Regional" });
    expect(getGeneratedPolicyTargetContext("proxy-groups: []\nproxies:\n  - name: Node\n"))
      .toEqual({ availablePolicyTargets: ["Node", "DIRECT", "REJECT"], fallbackPolicyTarget: "Node" });
    expect(getGeneratedPolicyTargetContext("proxy-groups: []\nproxies: []\n"))
      .toEqual({ availablePolicyTargets: ["DIRECT", "REJECT"], fallbackPolicyTarget: "DIRECT" });
  });

  it("does not infer a policy context from empty or invalid generated YAML", () => {
    expect(getGeneratedPolicyTargetContext("")).toBeUndefined();
    expect(getGeneratedPolicyTargetContext("proxy-groups: [")).toBeUndefined();
    expect(getGeneratedPolicyTargetContext("proxy-groups: []")).toBeUndefined();
  });

  it("ignores malformed generated entries while retaining real groups and nodes", () => {
    const yaml = [
      "proxy-groups:", "  - null", "  - not-a-group", "  - name: 42", "  - name: Regional",
      "proxies:", "  - null", "  - {}", "  - name: module:cn",
    ].join("\n");
    expect(getGeneratedPolicyTargetContext(yaml)).toEqual({
      availablePolicyTargets: ["Regional", "module:cn", "DIRECT", "REJECT"],
      fallbackPolicyTarget: "Regional",
    });
  });

  it("shares one parse between everything that reads the same text", () => {
    const yaml = "proxy-groups:\n  - name: Regional\nproxies:\n  - name: Node\n";
    const preview = getGeneratedConfigPreview(yaml);

    expect(preview?.nodes).toEqual([{ name: "Node" }]);
    expect(getGeneratedConfigPreview(yaml)).toBe(preview);
    expect(getGeneratedPolicyTargetContext(yaml)).toBe(preview?.policyContext);
  });

  it("keeps the policy context until a target name or the fallback changes", () => {
    const yaml = (groups: string[], nodes: string[], port = 7890) => [
      `mixed-port: ${port}`, "proxy-groups:", ...groups.map((name) => `  - name: ${name}`),
      "proxies:", ...nodes.map((name) => `  - name: ${name}`),
    ].join("\n");
    const context = getGeneratedPolicyTargetContext(yaml(["Regional"], ["A", "B"]));

    expect(getGeneratedPolicyTargetContext(yaml(["Regional"], ["A", "B"], 7891))).toBe(context);
    expect(getGeneratedPolicyTargetContext("proxy-groups: [")).toBeUndefined();
    expect(getGeneratedPolicyTargetContext(yaml(["Regional"], ["A", "B"], 7892))).toBe(context);
    expect(getGeneratedPolicyTargetContext(yaml(["Regional"], ["B", "A"]))).toBe(context);
    expect(getGeneratedPolicyTargetContext(yaml(["Regional"], ["B", "C"]))?.availablePolicyTargets)
      .toEqual(["Regional", "B", "C", "DIRECT", "REJECT"]);
    expect(getGeneratedPolicyTargetContext(yaml(["Regional"], ["B"]))?.availablePolicyTargets)
      .toEqual(["Regional", "B", "DIRECT", "REJECT"]);
    expect(getGeneratedPolicyTargetContext(yaml(["B"], ["Regional"]))).toEqual({
      availablePolicyTargets: ["B", "Regional", "DIRECT", "REJECT"], fallbackPolicyTarget: "B",
    });
  });
});
