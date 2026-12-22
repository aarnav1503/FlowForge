import { ChevronDown, ChevronRight, Loader2, Plus, Sparkles, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { EXAMPLE_PROMPTS } from "../example-prompts";
import {
  AI_GENERATION_LIMITS,
  type PreferredTriggerType,
} from "../types";
import type { UseAiBuilderResult } from "../use-ai-builder";

export interface PromptComposerProps {
  builder: UseAiBuilderResult;
}

export function PromptComposer({ builder }: PromptComposerProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [clarificationDraft, setClarificationDraft] = useState("");

  const canSubmit = builder.descriptionValidation.valid && !builder.isGenerating;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canSubmit) {
      event.preventDefault();
      void builder.generate();
    }
  };

  const handleAddClarification = () => {
    if (!clarificationDraft.trim()) return;
    builder.addClarification(clarificationDraft);
    setClarificationDraft("");
  };

  return (
    <section
      aria-label="Prompt composer"
      className="flex flex-col gap-4 rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="ai-prompt-input"
            className="text-[13px] leading-[20px] font-semibold text-[var(--text)]"
          >
            Describe your automation
          </label>
          <span
            className={`font-mono text-[12px] leading-[16px] ${
              builder.descriptionValidation.length > AI_GENERATION_LIMITS.maxDescriptionLength
                ? "text-[var(--error)]"
                : "text-[var(--text-secondary)]"
            }`}
          >
            {builder.descriptionValidation.length} /{" "}
            {AI_GENERATION_LIMITS.maxDescriptionLength.toLocaleString()}
          </span>
        </div>

        <Textarea
          id="ai-prompt-input"
          rows={5}
          value={builder.description}
          disabled={builder.isGenerating}
          invalid={builder.descriptionValidation.error !== null}
          onChange={(e) => builder.setDescription(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Example: When a webhook receives a new order, check if total is above 500. If true, send an HTTP POST request to our CRM endpoint; otherwise wait 1 minute and transform the payload."
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          {builder.descriptionValidation.error ? (
            <p role="alert" className="text-[12px] leading-[16px] text-[var(--error)]">
              {builder.descriptionValidation.error}
            </p>
          ) : (
            <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
              Include the trigger, conditions, transformations, or HTTP steps. Press{" "}
              <kbd className="rounded-[4px] border border-[var(--border)] bg-[var(--bg)] px-1 font-mono text-[12px]">
                Ctrl/Cmd+Enter
              </kbd>{" "}
              to generate.
            </p>
          )}
        </div>
      </div>

      {/* Example prompts */}
      <div className="flex flex-col gap-2">
        <span className="text-[12px] leading-[16px] font-medium text-[var(--text-secondary)]">
          Example starting points
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {EXAMPLE_PROMPTS.map((example) => (
            <button
              key={example.id}
              type="button"
              disabled={builder.isGenerating}
              onClick={() => builder.setDescription(example.prompt)}
              className="flex cursor-pointer flex-col items-start gap-0.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-left transition-colors hover:border-[var(--border-control)] hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
                {example.title}
              </span>
              <span className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                {example.nodesHint}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Optional advanced context matching aiGenerationRequestSchema */}
      <div className="border-t border-[var(--border)] pt-3">
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((open) => !open)}
          className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] leading-[16px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text)]"
        >
          {advancedOpen ? (
            <ChevronDown className="size-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5" aria-hidden="true" />
          )}
          <span>Optional context</span>
          {builder.clarifications.length > 0 || builder.preferredTriggerType !== "auto" ? (
            <span className="rounded-[4px] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[12px] text-[var(--accent)]">
              Configured
            </span>
          ) : null}
        </button>

        {advancedOpen ? (
          <div className="mt-3 flex flex-col gap-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3">
            <div className="flex flex-col gap-1.5 sm:max-w-[260px]">
              <label
                htmlFor="ai-trigger-pref"
                className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
              >
                Preferred trigger
              </label>
              <Select
                value={builder.preferredTriggerType}
                onValueChange={(v) => builder.setPreferredTriggerType(v as PreferredTriggerType)}
              >
                <SelectTrigger id="ai-trigger-pref" className="bg-[var(--surface)]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Let AI choose</SelectItem>
                  <SelectItem value="manual_trigger">Manual Trigger</SelectItem>
                  <SelectItem value="webhook_trigger">Webhook Trigger</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="ai-clarification-input"
                className="text-[12px] leading-[16px] font-medium text-[var(--text)]"
              >
                Additional clarifications ({builder.clarifications.length}/
                {AI_GENERATION_LIMITS.maxClarifications})
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="ai-clarification-input"
                  value={clarificationDraft}
                  maxLength={AI_GENERATION_LIMITS.maxClarificationLength}
                  disabled={
                    builder.isGenerating ||
                    builder.clarifications.length >= AI_GENERATION_LIMITS.maxClarifications
                  }
                  onChange={(e) => setClarificationDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddClarification();
                    }
                  }}
                  placeholder="e.g. Use HTTP POST with JSON body"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={
                    !clarificationDraft.trim() ||
                    builder.clarifications.length >= AI_GENERATION_LIMITS.maxClarifications
                  }
                  onClick={handleAddClarification}
                >
                  <Plus aria-hidden="true" />
                  <span>Add</span>
                </Button>
              </div>
              {builder.clarifications.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1">
                  {builder.clarifications.map((item, idx) => (
                    <li
                      key={`${idx}-${item.slice(0, 16)}`}
                      className="flex items-center justify-between gap-2 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--text)]"
                    >
                      <span className="min-w-0 flex-1 break-words">{item}</span>
                      <IconButton
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove clarification ${idx + 1}`}
                        onClick={() => builder.removeClarification(idx)}
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/* Primary submit row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-[12px] leading-[16px] text-[var(--text-secondary)]">
          Proposals are draft-only — never saved, activated, or executed automatically.
        </span>
        <Button
          variant="primary"
          disabled={!canSubmit}
          onClick={() => void builder.generate()}
        >
          {builder.isGenerating ? (
            <>
              <Loader2 className="animate-spin" aria-hidden="true" />
              <span>Generating...</span>
            </>
          ) : (
            <>
              <Sparkles aria-hidden="true" />
              <span>Generate workflow</span>
            </>
          )}
        </Button>
      </div>
    </section>
  );
}
