import { XCircle } from "lucide-react";
import { StatusBadge } from "@/components/ui";
import type { NodeConfigFormProps } from "./types";

export function UnknownNodeForm({ node }: NodeConfigFormProps) {
  return (
    <div className="flex flex-col gap-2">
      <StatusBadge tone="error" icon={XCircle} label="Unsupported node type" />
      <p className="ff-text-supporting text-[var(--text-secondary)]">
        This node type (<code className="font-mono">{node.type}@{node.version}</code>) is not
        registered in the canonical browser node catalog. Its raw configuration is preserved
        read-only so saving will not discard data.
      </p>
      <pre className="max-h-56 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-[12px] leading-[18px] text-[var(--text)]">
        {JSON.stringify(node.config, null, 2)}
      </pre>
    </div>
  );
}
