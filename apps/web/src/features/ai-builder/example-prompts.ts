export interface ExamplePrompt {
  id: string;
  title: string;
  nodesHint: string;
  prompt: string;
}

/**
 * Grounded strictly in FlowForge's 7 canonical core nodes.
 * Starting points only — no external integration is implied to be pre-configured.
 */
export const EXAMPLE_PROMPTS: readonly ExamplePrompt[] = [
  {
    id: "http-transform",
    title: "Fetch & transform data",
    nodesHint: "Manual Trigger → HTTP Request → Transform",
    prompt:
      "When triggered manually, send a GET HTTP request to an external JSON endpoint, then transform the response body to extract id, name, and status fields.",
  },
  {
    id: "condition-route",
    title: "Evaluate a condition",
    nodesHint: "Webhook Trigger → Condition → HTTP Request",
    prompt:
      "When a webhook receives an order payload, check whether the order total is greater than 1000. If true, send an HTTP POST request to our notification endpoint.",
  },
  {
    id: "delay-step",
    title: "Delay before continuing",
    nodesHint: "Manual Trigger → Delay → HTTP Request",
    prompt:
      "Start manually, wait 30 seconds before continuing, and then send a follow-up HTTP POST request with the original trigger payload.",
  },
  {
    id: "merge-branches",
    title: "Merge two branches",
    nodesHint: "Condition → HTTP Request / Transform → Merge",
    prompt:
      "When triggered by a webhook, evaluate whether priority equals high. On the true branch send an HTTP POST request, on the false branch run a Transform step, then merge both branches into a single output.",
  },
];
