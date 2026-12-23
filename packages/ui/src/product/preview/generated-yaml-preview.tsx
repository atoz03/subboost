"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { YamlHighlight } from "@subboost/ui/product/preview/diff-highlight";
import { useConfigStore } from "@subboost/ui/store/config-store";

/** Follows the generated text itself, so the page around it does not re-render with every edit. */
export function GeneratedYamlPreview() {
  const generatedYaml = useConfigStore((state) => state.generatedYaml);
  const generatedYamlError = useConfigStore((state) => state.generatedYamlError);

  if (generatedYamlError) {
    return (
      <div className="h-full p-4 text-sm text-rose-200">
        <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-rose-300" />
          <div>
            <div className="font-medium text-rose-100">基础和 DNS 配置有错误</div>
            <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-rose-100/90">
              {generatedYamlError}
            </pre>
          </div>
        </div>
      </div>
    );
  }

  if (generatedYaml) return <YamlHighlight content={generatedYaml} className="h-full" />;

  return (
    <pre className="p-4 font-mono text-xs text-fg-60 whitespace-pre">
      {`# 请先添加订阅或节点
# 配置将在此处预览

# 示例配置结构:
# proxies:
#   - name: "节点名称"
#     type: vmess
#     ...
#
# proxy-groups:
#   - name: "🚀 节点选择"
#     type: select
#     ...
#
# rules:
#   - RULE-SET,xxx,代理组
#   ...`}
    </pre>
  );
}
