import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/ui";
import {
  getGroupedCanonicalNodes,
  getNodeIcon,
} from "../node-catalog";

export interface NodePickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectNode: (type: string, version: number) => void;
}

export function NodePickerDialog({ open, onOpenChange, onSelectNode }: NodePickerDialogProps) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const groups = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return getGroupedCanonicalNodes()
      .map((group) => ({
        ...group,
        manifests: normalized
          ? group.manifests.filter(
              (manifest) =>
                manifest.displayName.toLowerCase().includes(normalized) ||
                manifest.type.toLowerCase().includes(normalized) ||
                manifest.description.toLowerCase().includes(normalized) ||
                group.category.label.toLowerCase().includes(normalized),
            )
          : group.manifests,
      }))
      .filter((group) => group.manifests.length > 0);
  }, [query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(540px,calc(100vw-32px))] gap-3">
        <DialogHeader>
          <DialogTitle>Add node</DialogTitle>
          <DialogDescription>
            Choose one of the canonical FlowForge node types to insert onto the canvas.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--icon-muted)]"
            aria-hidden="true"
          />
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search nodes by name, type, or category..."
            aria-label="Search nodes"
            className="pl-8"
          />
        </div>

        <div className="flex max-h-[min(560px,70dvh)] flex-col gap-3 overflow-y-auto pr-0.5">
          {groups.length === 0 ? (
            <p className="py-6 text-center text-[13px] leading-[20px] text-[var(--text-secondary)]">
              No matching nodes found.
            </p>
          ) : (
            groups.map(({ category, manifests }) => (
              <div key={category.key} className="flex flex-col gap-1">
                <div className="px-2 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]">
                  {category.label}
                </div>
                <ul className="flex flex-col gap-1">
                  {manifests.map((manifest) => {
                    const Icon = getNodeIcon(manifest.icon);
                    return (
                      <li key={`${manifest.type}@${manifest.version}`}>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenChange(false);
                            onSelectNode(manifest.type, manifest.version);
                          }}
                          className="flex w-full cursor-pointer items-start gap-3 rounded-[6px] border border-transparent px-2.5 py-2 text-left transition-colors hover:border-[var(--border)] hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--accent)]"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[6px]"
                            style={{ color: category.color, backgroundColor: category.background }}
                          >
                            <Icon className="size-4" />
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-[13px] leading-[18px] font-medium text-[var(--text)]">
                                {manifest.displayName}
                              </span>
                              <code className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                                {manifest.type}
                              </code>
                              {manifest.isTrigger ? (
                                <span className="rounded-[4px] border border-[var(--information-border)] bg-[var(--information-subtle)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium text-[var(--information)]">
                                  Trigger
                                </span>
                              ) : null}
                              {manifest.credentialSlots && manifest.credentialSlots.length > 0 ? (
                                <span className="rounded-[4px] border border-[var(--warning-border)] bg-[var(--warning-subtle)] px-1.5 py-0.5 text-[12px] leading-[14px] font-medium text-[var(--warning)]">
                                  Credential slot
                                </span>
                              ) : null}
                            </span>
                            <span className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
                              {manifest.description}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
