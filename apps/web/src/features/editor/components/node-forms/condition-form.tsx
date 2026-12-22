import { CONDITION_OPERATORS } from "@flowforge/node-sdk/manifest";
import { FolderPlus, Plus, Trash2 } from "lucide-react";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import { getFieldIssues } from "../../node-status";
import { FieldRow } from "../fields";
import type { NodeConfigFormProps } from "./types";

const MAX_RULE_DEPTH = 4;
const UNARY_OPERATORS = new Set([
  "exists",
  "not_exists",
  "is_empty",
  "is_not_empty",
  "is_true",
  "is_false",
]);

interface LeafRule {
  left: unknown;
  operator: string;
  right?: unknown;
  [key: string]: unknown;
}

interface RuleGroup {
  combinator: "and" | "or";
  rules: Array<LeafRule | RuleGroup>;
  [key: string]: unknown;
}

function isRuleGroup(entry: LeafRule | RuleGroup): entry is RuleGroup {
  return "combinator" in entry && Array.isArray((entry as RuleGroup).rules);
}

function formatOperand(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function parseOperand(raw: string, previous: unknown): unknown {
  // Preserve numeric/boolean literals when user edits a numeric/boolean operand.
  if (typeof previous === "number" && raw.trim() !== "" && !Number.isNaN(Number(raw))) {
    return Number(raw);
  }
  if (typeof previous === "boolean") {
    if (raw === "true") return true;
    if (raw === "false") return false;
  }
  return raw;
}

interface RuleGroupEditorProps {
  group: RuleGroup;
  depth: number;
  pathLabel: string;
  onChange: (next: RuleGroup) => void;
  onRemove?: () => void;
}

function RuleGroupEditor({ group, depth, pathLabel, onChange, onRemove }: RuleGroupEditorProps) {
  const canNest = depth < MAX_RULE_DEPTH;

  const updateChild = (index: number, nextChild: LeafRule | RuleGroup) => {
    onChange({
      ...group,
      rules: group.rules.map((item, i) => (i === index ? nextChild : item)),
    });
  };

  const removeChild = (index: number) => {
    onChange({
      ...group,
      rules: group.rules.filter((_, i) => i !== index),
    });
  };

  return (
    <div
      className={
        depth === 1
          ? "flex flex-col gap-2"
          : "flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
            {depth === 1 ? "Match" : `Group (depth ${depth})`}
          </span>
          <Select
            value={group.combinator === "or" ? "or" : "and"}
            onValueChange={(val) =>
              onChange({ ...group, combinator: val === "or" ? "or" : "and" })
            }
          >
            <SelectTrigger
              aria-label={`${pathLabel} combinator`}
              className="h-7 w-[112px] text-[12px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="and">AND (all)</SelectItem>
              <SelectItem value="or">OR (any)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {onRemove ? (
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={`Remove ${pathLabel}`}
            onClick={onRemove}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>

      {group.rules.length === 0 ? (
        <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-[12px] leading-[16px] text-[var(--text-secondary)]">
          No rules in this group yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {group.rules.map((item, index) => {
            const childLabel = `${pathLabel} item ${index + 1}`;
            if (isRuleGroup(item)) {
              return (
                <RuleGroupEditor
                  key={index}
                  group={item}
                  depth={depth + 1}
                  pathLabel={childLabel}
                  onChange={(nextGroup) => updateChild(index, nextGroup)}
                  onRemove={() => removeChild(index)}
                />
              );
            }

            const op = typeof item.operator === "string" ? item.operator : "eq";
            const isUnary = UNARY_OPERATORS.has(op);

            return (
              <div
                key={index}
                className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
                    Rule {index + 1}
                  </span>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${childLabel}`}
                    onClick={() => removeChild(index)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </IconButton>
                </div>

                <Input
                  mono
                  aria-label={`${childLabel} left operand`}
                  placeholder="{{trigger.body.total}}"
                  value={formatOperand(item.left)}
                  onChange={(e) =>
                    updateChild(index, {
                      ...item,
                      left: parseOperand(e.target.value, item.left),
                    })
                  }
                />

                <Select
                  value={op}
                  onValueChange={(nextOp) => {
                    const nextRule: LeafRule = { ...item, operator: nextOp };
                    if (UNARY_OPERATORS.has(nextOp)) {
                      delete nextRule.right;
                    } else if (!("right" in nextRule)) {
                      nextRule.right = "";
                    }
                    updateChild(index, nextRule);
                  }}
                >
                  <SelectTrigger aria-label={`${childLabel} operator`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONDITION_OPERATORS.map((operator) => (
                      <SelectItem key={operator} value={operator}>
                        {operator}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {!isUnary ? (
                  <Input
                    mono
                    aria-label={`${childLabel} right operand`}
                    placeholder="Comparison value"
                    value={formatOperand(item.right)}
                    onChange={(e) =>
                      updateChild(index, {
                        ...item,
                        right: parseOperand(e.target.value, item.right),
                      })
                    }
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() =>
            onChange({
              ...group,
              rules: [...group.rules, { left: "", operator: "eq", right: "" }],
            })
          }
        >
          <Plus aria-hidden="true" />
          <span>Add rule</span>
        </Button>

        {canNest ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              onChange({
                ...group,
                rules: [...group.rules, { combinator: "and", rules: [] }],
              })
            }
          >
            <FolderPlus aria-hidden="true" />
            <span>Add group</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ConditionForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const rootGroup: RuleGroup = {
    combinator: cfg.combinator === "or" ? "or" : "and",
    rules: Array.isArray(cfg.rules) ? (cfg.rules as Array<LeafRule | RuleGroup>) : [],
  };

  return (
    <FieldRow
      label="Condition rule tree"
      description="Routes to the True branch when rules match, otherwise False. Max nesting depth: 4, max leaf rules: 25."
      issues={getFieldIssues(issues, "config.rules")}
    >
      <RuleGroupEditor
        group={rootGroup}
        depth={1}
        pathLabel="Root"
        onChange={(nextGroup) =>
          patchConfig({
            combinator: nextGroup.combinator,
            rules: nextGroup.rules,
          })
        }
      />
    </FieldRow>
  );
}
