// Tool sandbox surface. Execution stays disabled until a governed runner exists.
import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Tool } from "@/lib/bff-v1";
import { useT } from "@/platform/hooks";

export const ToolSandboxPanel = ({ tool }: { tool: Tool }) => {
  const t = useT();
  const [payload, setPayload] = useState<string>(() =>
    JSON.stringify({ tool: tool.id, args: {} }, null, 2),
  );

  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        {t("tool.sandbox.runnerUnavailable", {
          defaultValue:
            "Tool execution is disabled until the BFF exposes a governed tool-runner command with a command id, audit receipt, and readback trace.",
        })}
      </div>
      <Card className="p-4 space-y-3">
        <div className="text-xs uppercase tracking-wider text-muted-foreground">{t("tool.sandbox.request")}</div>
        <Textarea value={payload} onChange={(e) => setPayload(e.target.value)} rows={8} className="text-mono text-xs" />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setPayload(JSON.stringify({ tool: tool.id, args: {} }, null, 2))}>{t("actions.reset")}</Button>
        </div>
      </Card>
    </div>
  );
};
