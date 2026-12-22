import { CONDITION_OPERATORS } from "@flowforge/node-sdk/manifest";
import type { ValidationIssue, WorkflowNode } from "@flowforge/workflow-schema";
import { AlertTriangle, HelpCircle, Plus, Trash2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import {
  VISUAL_CATEGORY_STYLES,
  getNodeIcon,
  getNodeManifest,
  getVisualCategory,
} from "../node-catalog";

export interface EditorInspectorProps {
  node: WorkflowNode | null;
  issues: ValidationIssue[];
  isUnknown: boolean;
  onUpdateMeta: (
    nodeId: string,
    patch: { label?: string; description?: string; disabled?: boolean },
  ) => void;
  onUpdateConfig: (nodeId: string, config: Record<string, unknown>) => void;
  onDeleteNode: (nodeId: string) => void;
  onOpenNodePicker: () => void;
}

function JsonObjectField({
  id,
  label,
  value,
  hint,
  onChangeObject,
}: {
  id: string;
  label: string;
  value: unknown;
  hint?: string;
  onChangeObject: (next: Record<string, unknown>) => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(value ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    setText(JSON.stringify(value ?? {}, null, 2));
    setParseError(null);
  }, [value]);

  const handleBlur = () => {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setParseError("Value must be a JSON object.");
        return;
      }
      setParseError(null);
      onChangeObject(parsed as Record<string, unknown>);
    } catch {
      setParseError("Invalid JSON syntax.");
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
        {label}
      </label>
      <Textarea
        id={id}
        mono
        rows={4}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (parseError) setParseError(null);
        }}
        onBlur={handleBlur}
        invalid={Boolean(parseError)}
      />
      {parseError ? (
        <p className="text-[12px] leading-[16px] text-[var(--error)]">{parseError}</p>
      ) : hint ? (
        <p className="text-[12px] leading-[16px] text-[var(--text-secondary)]">{hint}</p>
      ) : null}
    </div>
  );
}

function StringRecordField({
  id,
  label,
  value,
  onChangeRecord,
}: {
  id: string;
  label: string;
  value: unknown;
  onChangeRecord: (next: Record<string, string>) => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(value ?? {}, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    setText(JSON.stringify(value ?? {}, null, 2));
    setParseError(null);
  }, [value]);

  const handleBlur = () => {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        setParseError("Must be a JSON object mapping keys to strings.");
        return;
      }
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        next[k] = typeof v === "string" ? v : String(v);
      }
      setParseError(null);
      onChangeRecord(next);
    } catch {
      setParseError("Invalid JSON syntax.");
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
        {label}
      </label>
      <Textarea
        id={id}
        mono
        rows={3}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (parseError) setParseError(null);
        }}
        onBlur={handleBlur}
        invalid={Boolean(parseError)}
      />
      {parseError ? (
        <p className="text-[12px] leading-[16px] text-[var(--error)]">{parseError}</p>
      ) : null}
    </div>
  );
}

export function EditorInspector({
  node,
  issues,
  isUnknown,
  onUpdateMeta,
  onUpdateConfig,
  onDeleteNode,
  onOpenNodePicker,
}: EditorInspectorProps) {
  if (!node) {
    return (
      <aside
        aria-label="Node inspector"
        className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--surface)] p-6 text-center"
      >
        <p className="ff-text-section-title text-[var(--text)]">No node selected</p>
        <p className="ff-text-supporting max-w-[240px] text-[var(--text-secondary)]">
          Select a node on the canvas to inspect and edit its configuration, or add a new node.
        </p>
        <Button variant="secondary" size="sm" onClick={onOpenNodePicker}>
          <Plus aria-hidden="true" />
          <span>Add node</span>
        </Button>
      </aside>
    );
  }

  const manifest = getNodeManifest(node.type, node.version);
  const category = VISUAL_CATEGORY_STYLES[getVisualCategory(node.type)];
  const Icon = isUnknown ? HelpCircle : getNodeIcon(manifest?.icon);
  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");

  // Always preserve unedited properties on node.config.
  const patchConfig = (patch: Record<string, unknown>) => {
    onUpdateConfig(node.id, { ...node.config, ...patch });
  };

  const renderNodeConfigFields = () => {
    if (isUnknown) {
      return (
        <div className="flex flex-col gap-2">
          <StatusBadge tone="error" icon={XCircle} label="Unsupported node type" />
          <p className="ff-text-supporting text-[var(--text-secondary)]">
            This node type is not registered in the canonical browser node catalog. Its raw
            configuration is preserved read-only so saving will not lose data.
          </p>
          <pre className="max-h-56 overflow-auto rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-[12px] leading-[18px] text-[var(--text)]">
            {JSON.stringify(node.config, null, 2)}
          </pre>
        </div>
      );
    }

    const cfg = node.config;

    switch (node.type) {
      case "manual_trigger":
        return (
          <JsonObjectField
            id="cfg-sample-payload"
            label="Sample payload (JSON)"
            value={cfg.samplePayload ?? {}}
            hint="Optional sample JSON object used during testing and simulation."
            onChangeObject={(samplePayload) => patchConfig({ samplePayload })}
          />
        );

      case "webhook_trigger":
        return (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-expected-method" className="text-[12px] leading-[16px] font-medium">
                Expected HTTP method
              </label>
              <Select
                value={typeof cfg.expectedMethod === "string" ? cfg.expectedMethod : "POST"}
                onValueChange={(expectedMethod) => patchConfig({ expectedMethod })}
              >
                <SelectTrigger id="cfg-expected-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="POST">POST</SelectItem>
                  <SelectItem value="PUT">PUT</SelectItem>
                  <SelectItem value="GET">GET</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-auth-mode" className="text-[12px] leading-[16px] font-medium">
                Authentication mode
              </label>
              <Select
                value={typeof cfg.authMode === "string" ? cfg.authMode : "hmac_sha256"}
                onValueChange={(authMode) => patchConfig({ authMode })}
              >
                <SelectTrigger id="cfg-auth-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hmac_sha256">HMAC-SHA256</SelectItem>
                  <SelectItem value="header_token">Header token</SelectItem>
                  <SelectItem value="url_secret">URL secret</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-sig-header" className="text-[12px] leading-[16px] font-medium">
                Signature header
              </label>
              <Input
                id="cfg-sig-header"
                mono
                value={typeof cfg.signatureHeader === "string" ? cfg.signatureHeader : ""}
                onChange={(e) => patchConfig({ signatureHeader: e.target.value })}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-idem-header" className="text-[12px] leading-[16px] font-medium">
                Idempotency header
              </label>
              <Input
                id="cfg-idem-header"
                mono
                value={typeof cfg.idempotencyHeader === "string" ? cfg.idempotencyHeader : ""}
                onChange={(e) => patchConfig({ idempotencyHeader: e.target.value })}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-dedup-window" className="text-[12px] leading-[16px] font-medium">
                Deduplication window (seconds)
              </label>
              <Input
                id="cfg-dedup-window"
                type="number"
                mono
                min={60}
                max={604800}
                value={typeof cfg.dedupWindowSeconds === "number" ? cfg.dedupWindowSeconds : 86400}
                onChange={(e) => patchConfig({ dedupWindowSeconds: Number(e.target.value) })}
              />
            </div>
          </>
        );

      case "http_request":
        return (
          <>
            <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-http-method" className="text-[12px] leading-[16px] font-medium">
                  Method
                </label>
                <Select
                  value={typeof cfg.method === "string" ? cfg.method : "GET"}
                  onValueChange={(method) => patchConfig({ method })}
                >
                  <SelectTrigger id="cfg-http-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-http-url" className="text-[12px] leading-[16px] font-medium">
                  URL
                </label>
                <Input
                  id="cfg-http-url"
                  mono
                  placeholder="https://api.example.com/v1/resource"
                  value={typeof cfg.url === "string" ? cfg.url : ""}
                  onChange={(e) => patchConfig({ url: e.target.value })}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-http-body-type" className="text-[12px] leading-[16px] font-medium">
                Body type
              </label>
              <Select
                value={typeof cfg.bodyType === "string" ? cfg.bodyType : "none"}
                onValueChange={(bodyType) => patchConfig({ bodyType })}
              >
                <SelectTrigger id="cfg-http-body-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="json">JSON</SelectItem>
                  <SelectItem value="text">Text</SelectItem>
                  <SelectItem value="form">Form</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {cfg.bodyType && cfg.bodyType !== "none" ? (
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-http-body" className="text-[12px] leading-[16px] font-medium">
                  Body
                </label>
                <Textarea
                  id="cfg-http-body"
                  mono
                  rows={3}
                  value={
                    typeof cfg.body === "string"
                      ? cfg.body
                      : cfg.body !== undefined
                        ? JSON.stringify(cfg.body, null, 2)
                        : ""
                  }
                  onChange={(e) => patchConfig({ body: e.target.value })}
                />
              </div>
            ) : null}

            <StringRecordField
              id="cfg-http-headers"
              label="Headers (JSON)"
              value={cfg.headers ?? {}}
              onChangeRecord={(headers) => patchConfig({ headers })}
            />

            <StringRecordField
              id="cfg-http-query"
              label="Query parameters (JSON)"
              value={cfg.queryParams ?? {}}
              onChangeRecord={(queryParams) => patchConfig({ queryParams })}
            />

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-http-timeout" className="text-[12px] leading-[16px] font-medium">
                  Timeout (ms)
                </label>
                <Input
                  id="cfg-http-timeout"
                  type="number"
                  mono
                  min={100}
                  max={30000}
                  value={typeof cfg.timeoutMs === "number" ? cfg.timeoutMs : 10000}
                  onChange={(e) => patchConfig({ timeoutMs: Number(e.target.value) })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="cfg-http-redirects" className="text-[12px] leading-[16px] font-medium">
                  Max redirects
                </label>
                <Input
                  id="cfg-http-redirects"
                  type="number"
                  mono
                  min={0}
                  max={10}
                  value={typeof cfg.maxRedirects === "number" ? cfg.maxRedirects : 5}
                  onChange={(e) => patchConfig({ maxRedirects: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-[12px] leading-[16px] text-[var(--text)]">
                <input
                  type="checkbox"
                  checked={cfg.failOnHttpError !== false}
                  onChange={(e) => patchConfig({ failOnHttpError: e.target.checked })}
                  className="size-3.5 accent-[var(--accent)]"
                />
                <span>Fail on HTTP error status (4xx/5xx)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[12px] leading-[16px] text-[var(--text)]">
                <input
                  type="checkbox"
                  checked={cfg.followRedirects !== false}
                  onChange={(e) => patchConfig({ followRedirects: e.target.checked })}
                  className="size-3.5 accent-[var(--accent)]"
                />
                <span>Follow redirects</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[12px] leading-[16px] text-[var(--text)]">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.allowUnsafeRetry)}
                  onChange={(e) => patchConfig({ allowUnsafeRetry: e.target.checked })}
                  className="size-3.5 accent-[var(--accent)]"
                />
                <span>Allow unsafe retry on non-idempotent requests</span>
              </label>
            </div>
          </>
        );

      case "condition": {
        const rules = Array.isArray(cfg.rules)
          ? (cfg.rules as Array<Record<string, unknown>>)
          : [];
        return (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-cond-comb" className="text-[12px] leading-[16px] font-medium">
                Combinator
              </label>
              <Select
                value={cfg.combinator === "or" ? "or" : "and"}
                onValueChange={(combinator) => patchConfig({ combinator })}
              >
                <SelectTrigger id="cfg-cond-comb">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="and">AND (all rules must match)</SelectItem>
                  <SelectItem value="or">OR (any rule may match)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] leading-[16px] font-medium">Rules</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    patchConfig({
                      rules: [...rules, { left: "", operator: "eq", right: "" }],
                    })
                  }
                >
                  <Plus aria-hidden="true" />
                  <span>Add rule</span>
                </Button>
              </div>
              {rules.length === 0 ? (
                <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                  No rules defined yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {rules.map((rule, index) => {
                    if ("combinator" in rule) {
                      return (
                        <div
                          key={index}
                          className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2 text-[12px] text-[var(--text-secondary)]"
                        >
                          Nested rule group (preserved as stored)
                        </div>
                      );
                    }
                    const updateRule = (patch: Record<string, unknown>) => {
                      const next = rules.map((r, i) => (i === index ? { ...r, ...patch } : r));
                      patchConfig({ rules: next });
                    };
                    return (
                      <div
                        key={index}
                        className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                            Rule {index + 1}
                          </span>
                          <IconButton
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove rule ${index + 1}`}
                            onClick={() =>
                              patchConfig({ rules: rules.filter((_, i) => i !== index) })
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </IconButton>
                        </div>
                        <Input
                          mono
                          aria-label={`Rule ${index + 1} left operand`}
                          placeholder="{{trigger.body.total}}"
                          value={typeof rule.left === "string" ? rule.left : String(rule.left ?? "")}
                          onChange={(e) => updateRule({ left: e.target.value })}
                        />
                        <Select
                          value={typeof rule.operator === "string" ? rule.operator : "eq"}
                          onValueChange={(operator) => updateRule({ operator })}
                        >
                          <SelectTrigger aria-label={`Rule ${index + 1} operator`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CONDITION_OPERATORS.map((op) => (
                              <SelectItem key={op} value={op}>
                                {op}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          mono
                          aria-label={`Rule ${index + 1} right operand`}
                          placeholder="Comparison value"
                          value={
                            rule.right === undefined
                              ? ""
                              : typeof rule.right === "string"
                                ? rule.right
                                : String(rule.right)
                          }
                          onChange={(e) => updateRule({ right: e.target.value })}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        );
      }

      case "transform": {
        const mappings = Array.isArray(cfg.mappings)
          ? (cfg.mappings as Array<Record<string, unknown>>)
          : [];
        return (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-tx-mode" className="text-[12px] leading-[16px] font-medium">
                Mode
              </label>
              <Select
                value={cfg.mode === "merge" ? "merge" : "replace"}
                onValueChange={(mode) => patchConfig({ mode })}
              >
                <SelectTrigger id="cfg-tx-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="replace">Replace</SelectItem>
                  <SelectItem value="merge">Merge</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] leading-[16px] font-medium">Mappings</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    patchConfig({
                      mappings: [
                        ...mappings,
                        { targetKey: "", valueType: "template", value: "" },
                      ],
                    })
                  }
                >
                  <Plus aria-hidden="true" />
                  <span>Add mapping</span>
                </Button>
              </div>
              {mappings.length === 0 ? (
                <p className="rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2.5 text-[12px] leading-[16px] text-[var(--text-secondary)]">
                  No field mappings defined yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {mappings.map((mapping, index) => {
                    const updateMapping = (patch: Record<string, unknown>) => {
                      const next = mappings.map((m, i) => (i === index ? { ...m, ...patch } : m));
                      patchConfig({ mappings: next });
                    };
                    return (
                      <div
                        key={index}
                        className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                            Mapping {index + 1}
                          </span>
                          <IconButton
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove mapping ${index + 1}`}
                            onClick={() =>
                              patchConfig({ mappings: mappings.filter((_, i) => i !== index) })
                            }
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </IconButton>
                        </div>
                        <Input
                          mono
                          aria-label={`Mapping ${index + 1} target key`}
                          placeholder="targetKey"
                          value={typeof mapping.targetKey === "string" ? mapping.targetKey : ""}
                          onChange={(e) => updateMapping({ targetKey: e.target.value })}
                        />
                        <Select
                          value={mapping.valueType === "literal" ? "literal" : "template"}
                          onValueChange={(valueType) => updateMapping({ valueType })}
                        >
                          <SelectTrigger aria-label={`Mapping ${index + 1} value type`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="template">Template</SelectItem>
                            <SelectItem value="literal">Literal</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          mono
                          aria-label={`Mapping ${index + 1} value`}
                          placeholder="{{trigger.body.id}}"
                          value={
                            typeof mapping.value === "string"
                              ? mapping.value
                              : String(mapping.value ?? "")
                          }
                          onChange={(e) => updateMapping({ value: e.target.value })}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        );
      }

      case "delay":
        return (
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-delay-duration" className="text-[12px] leading-[16px] font-medium">
                Duration
              </label>
              <Input
                id="cfg-delay-duration"
                type="number"
                mono
                min={1}
                value={typeof cfg.duration === "number" ? cfg.duration : 5}
                onChange={(e) => patchConfig({ duration: Number(e.target.value) })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-delay-unit" className="text-[12px] leading-[16px] font-medium">
                Unit
              </label>
              <Select
                value={typeof cfg.unit === "string" ? cfg.unit : "seconds"}
                onValueChange={(unit) => patchConfig({ unit })}
              >
                <SelectTrigger id="cfg-delay-unit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ms">Milliseconds</SelectItem>
                  <SelectItem value="seconds">Seconds</SelectItem>
                  <SelectItem value="minutes">Minutes</SelectItem>
                  <SelectItem value="hours">Hours</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        );

      case "merge":
        return (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-merge-policy" className="text-[12px] leading-[16px] font-medium">
                Join policy
              </label>
              <Select
                value={cfg.joinPolicy === "ALL_ACTIVE" ? "ALL_ACTIVE" : "ANY_ACTIVE"}
                onValueChange={(joinPolicy) => patchConfig({ joinPolicy })}
              >
                <SelectTrigger id="cfg-merge-policy">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ANY_ACTIVE">ANY_ACTIVE</SelectItem>
                  <SelectItem value="ALL_ACTIVE">ALL_ACTIVE</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="cfg-merge-output" className="text-[12px] leading-[16px] font-medium">
                Output mode
              </label>
              <Select
                value={typeof cfg.outputMode === "string" ? cfg.outputMode : "keyed"}
                onValueChange={(outputMode) => patchConfig({ outputMode })}
              >
                <SelectTrigger id="cfg-merge-output">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="keyed">Keyed</SelectItem>
                  <SelectItem value="array">Array</SelectItem>
                  <SelectItem value="shallow_merge">Shallow merge</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </>
        );

      default:
        return null;
    }
  };

  return (
    <aside
      aria-label="Node inspector"
      className="flex h-full min-h-0 flex-col bg-[var(--surface)]"
    >
      {/* Inspector Header */}
      <div className="flex items-start gap-3 border-b border-[var(--border)] p-4">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-[6px]"
          style={{
            color: isUnknown ? "var(--text-secondary)" : category.color,
            backgroundColor: isUnknown ? "var(--surface-hover)" : category.background,
          }}
        >
          <Icon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="ff-text-section-title truncate text-[var(--text)]">
            {node.label || manifest?.displayName || node.type}
          </h2>
          <p className="truncate font-mono text-[12px] leading-[16px] text-[var(--text-secondary)]">
            {node.type}@v{node.version} · {node.id}
          </p>
        </div>
      </div>

      {/* Validation summary strip */}
      {errors.length > 0 || warnings.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-2.5">
          {errors.map((issue, idx) => (
            <div key={`e-${idx}`} className="flex items-start gap-1.5 text-[12px] leading-[16px] text-[var(--error)]">
              <XCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{issue.message}</span>
            </div>
          ))}
          {warnings.map((issue, idx) => (
            <div key={`w-${idx}`} className="flex items-start gap-1.5 text-[12px] leading-[16px] text-[var(--warning)]">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{issue.message}</span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Scrollable form body */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="node-label" className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
              Label
            </label>
            <Input
              id="node-label"
              value={node.label ?? ""}
              maxLength={80}
              placeholder={manifest?.displayName ?? node.type}
              onChange={(e) => onUpdateMeta(node.id, { label: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="node-description" className="text-[12px] leading-[16px] font-medium text-[var(--text)]">
              Description
            </label>
            <Textarea
              id="node-description"
              rows={2}
              value={node.description ?? ""}
              maxLength={500}
              placeholder="Optional note about this step"
              onChange={(e) => onUpdateMeta(node.id, { description: e.target.value })}
            />
          </div>
        </div>

        <div className="border-t border-[var(--border)] pt-4">
          <h3 className="mb-3 text-[12px] leading-[16px] font-semibold text-[var(--text)]">
            Configuration
          </h3>
          <div className="flex flex-col gap-3">{renderNodeConfigFields()}</div>
        </div>
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-3">
        <span className="ff-text-supporting text-[var(--text-secondary)]">
          {category.label}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onDeleteNode(node.id)}
          className="text-[var(--error)] hover:bg-[var(--error-subtle)] hover:text-[var(--error)]"
        >
          <Trash2 aria-hidden="true" />
          <span>Delete node</span>
        </Button>
      </div>
    </aside>
  );
}
