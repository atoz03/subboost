import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buildCnRuleCandidateResponse: vi.fn((value) => value),
  buildCnRuleCandidateUnavailableResponse: vi.fn(() => ({ source: "unavailable" })),
  getCnRuleCandidateDiscovery: vi.fn(),
  normalizeRuleSearchType: vi.fn(() => "all"),
  parseCnRuleCandidateQuery: vi.fn(() => ({
    moduleIds: ["google"],
    excludedRuleKeys: [],
    debug: false,
  })),
  parsePagePagination: vi.fn(() => ({ page: 1, pageSize: 20 })),
  searchRules: vi.fn(),
  RuleIndexUnavailableError: class RuleIndexUnavailableError extends Error {},
}));

vi.mock("@local/lib/rule-catalog", () => ({
  getCnRuleCandidateDiscovery: mocks.getCnRuleCandidateDiscovery,
  searchRules: mocks.searchRules,
}));
vi.mock("@subboost/core/api/pagination", () => ({
  parsePagePagination: mocks.parsePagePagination,
}));
vi.mock("@subboost/server-core/rules", () => ({
  buildCnRuleCandidateResponse: mocks.buildCnRuleCandidateResponse,
  buildCnRuleCandidateUnavailableResponse: mocks.buildCnRuleCandidateUnavailableResponse,
  normalizeRuleSearchType: mocks.normalizeRuleSearchType,
  parseCnRuleCandidateQuery: mocks.parseCnRuleCandidateQuery,
  RuleIndexUnavailableError: mocks.RuleIndexUnavailableError,
}));

import { GET as getCnCandidates } from "../../../local/app/api/rules/cn-candidates/route";
import { GET as searchRuleIndex } from "../../../local/app/api/rules/search/route";

describe("local rule route failure behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rethrows unexpected CN candidate discovery failures", async () => {
    const failure = new Error("database failed");
    mocks.getCnRuleCandidateDiscovery.mockRejectedValue(failure);

    await expect(getCnCandidates(
      new Request("http://local.subboost.test/api/rules/cn-candidates") as never,
    )).rejects.toBe(failure);
  });

  it("uses a blank keyword and rethrows unexpected search failures", async () => {
    const failure = new Error("catalog failed");
    mocks.searchRules.mockRejectedValue(failure);

    await expect(searchRuleIndex(
      new Request("http://local.subboost.test/api/rules/search") as never,
    )).rejects.toBe(failure);

    expect(mocks.searchRules).toHaveBeenCalledWith({
      keyword: "",
      type: "all",
      page: 1,
      size: 20,
      allowStale: true,
    });
  });
});
