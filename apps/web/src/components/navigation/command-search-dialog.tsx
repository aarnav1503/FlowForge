import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/ui";
import { NAV_ITEMS } from "./nav-config";

export interface CommandSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CommandSearchDialog({ open, onOpenChange }: CommandSearchDialogProps) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setQuery("");
    }
  }, [open]);

  const filteredItems = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return NAV_ITEMS;
    }
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(normalized) ||
        item.description.toLowerCase().includes(normalized) ||
        item.path.toLowerCase().includes(normalized),
    );
  }, [query]);

  const handleSelect = (path: string) => {
    onOpenChange(false);
    navigate(path);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(520px,calc(100vw-32px))] gap-3">
        <DialogHeader>
          <DialogTitle>Search navigation</DialogTitle>
          <DialogDescription>Jump to a section in FlowForge.</DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--icon-muted)]"
            aria-hidden="true"
          />
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search sections..."
            aria-label="Search sections"
            className="pl-8"
          />
        </div>

        <div
          className="max-h-[min(420px,60dvh)] overflow-y-auto"
          role="listbox"
          aria-label="Navigation results"
        >
          {filteredItems.length === 0 ? (
            <p className="rounded-[6px] px-3 py-6 text-center text-[13px] leading-[20px] text-[var(--text-secondary)]">
              No matching sections found.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {filteredItems.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(item.path)}
                      className="flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-[6px] px-3 py-2 text-left text-[13px] leading-[20px] text-[var(--text)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-[var(--accent)]"
                    >
                      <Icon className="size-4 shrink-0 text-[var(--icon-muted)]" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{item.label}</span>
                        <span className="truncate text-[12px] leading-[16px] text-[var(--text-secondary)]">
                          {item.description}
                        </span>
                      </span>
                      <span className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                        {item.path}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
