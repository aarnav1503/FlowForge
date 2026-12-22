import { WORKFLOW_LIMITS } from "@flowforge/shared";
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@/components/ui";
import { getFieldIssues } from "../../node-status";
import { FieldRow, KeyValueField } from "../fields";
import type { NodeConfigFormProps } from "./types";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;

export function HttpRequestForm({ node, issues, patchConfig }: NodeConfigFormProps) {
  const cfg = node.config;
  const methodIssues = getFieldIssues(issues, "config.method");
  const urlIssues = getFieldIssues(issues, "config.url");
  const bodyTypeIssues = getFieldIssues(issues, "config.bodyType");
  const bodyIssues = getFieldIssues(issues, "config.body");
  const headersIssues = getFieldIssues(issues, "config.headers");
  const queryIssues = getFieldIssues(issues, "config.queryParams");
  const timeoutIssues = getFieldIssues(issues, "config.timeoutMs");
  const redirectIssues = getFieldIssues(issues, "config.maxRedirects");

  const bodyType = typeof cfg.bodyType === "string" ? cfg.bodyType : "none";
  const urlValue = typeof cfg.url === "string" ? cfg.url : "";

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
        <FieldRow htmlFor="cfg-http-method" label="Method" required issues={methodIssues}>
          <Select
            value={typeof cfg.method === "string" ? cfg.method : "GET"}
            onValueChange={(method) => patchConfig({ method })}
          >
            <SelectTrigger id="cfg-http-method">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HTTP_METHODS.map((method) => (
                <SelectItem key={method} value={method}>
                  {method}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldRow>

        <FieldRow
          htmlFor="cfg-http-url"
          label="URL"
          required
          issues={urlIssues}
          description={
            urlValue.trim() === ""
              ? "Enter an http(s):// URL or template expression ({{...}})."
              : undefined
          }
        >
          <Input
            id="cfg-http-url"
            mono
            maxLength={2048}
            placeholder="https://api.example.com/v1/resource"
            invalid={urlIssues.some((i) => i.severity === "error")}
            value={urlValue}
            onChange={(e) => patchConfig({ url: e.target.value })}
          />
        </FieldRow>
      </div>

      <KeyValueField
        idPrefix="cfg-http-headers"
        label="Headers"
        value={cfg.headers ?? {}}
        keyPlaceholder="Accept"
        valuePlaceholder="application/json"
        warnSensitiveHeaders
        issues={headersIssues}
        onChangeRecord={(headers) => patchConfig({ headers })}
      />

      <KeyValueField
        idPrefix="cfg-http-query"
        label="Query parameters"
        value={cfg.queryParams ?? {}}
        keyPlaceholder="limit"
        valuePlaceholder="25"
        issues={queryIssues}
        onChangeRecord={(queryParams) => patchConfig({ queryParams })}
      />

      <FieldRow htmlFor="cfg-http-body-type" label="Body type" issues={bodyTypeIssues}>
        <Select value={bodyType} onValueChange={(nextType) => patchConfig({ bodyType: nextType })}>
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
      </FieldRow>

      {bodyType !== "none" ? (
        <FieldRow
          htmlFor="cfg-http-body"
          label="Request body"
          description="Supports template expressions such as {{trigger.body.id}}."
          issues={bodyIssues}
        >
          <Textarea
            id="cfg-http-body"
            mono
            rows={4}
            value={
              typeof cfg.body === "string"
                ? cfg.body
                : cfg.body !== undefined
                  ? JSON.stringify(cfg.body, null, 2)
                  : ""
            }
            onChange={(e) => patchConfig({ body: e.target.value })}
          />
        </FieldRow>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <FieldRow
          htmlFor="cfg-http-timeout"
          label="Timeout (ms)"
          description={`100–${WORKFLOW_LIMITS.maxHttpTimeoutMs.toLocaleString()} ms`}
          issues={timeoutIssues}
        >
          <Input
            id="cfg-http-timeout"
            type="number"
            mono
            min={100}
            max={WORKFLOW_LIMITS.maxHttpTimeoutMs}
            invalid={timeoutIssues.some((i) => i.severity === "error")}
            value={
              typeof cfg.timeoutMs === "number"
                ? cfg.timeoutMs
                : WORKFLOW_LIMITS.defaultHttpTimeoutMs
            }
            onChange={(e) => patchConfig({ timeoutMs: Number(e.target.value) })}
          />
        </FieldRow>

        <FieldRow
          htmlFor="cfg-http-redirects"
          label="Max redirects"
          description={`0–${WORKFLOW_LIMITS.maxHttpRedirects}`}
          issues={redirectIssues}
        >
          <Input
            id="cfg-http-redirects"
            type="number"
            mono
            min={0}
            max={WORKFLOW_LIMITS.maxHttpRedirects}
            invalid={redirectIssues.some((i) => i.severity === "error")}
            value={typeof cfg.maxRedirects === "number" ? cfg.maxRedirects : 5}
            onChange={(e) => patchConfig({ maxRedirects: Number(e.target.value) })}
          />
        </FieldRow>
      </div>

      <div className="flex flex-col gap-2 rounded-[6px] border border-[var(--border)] bg-[var(--bg)] p-3">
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
    </div>
  );
}
