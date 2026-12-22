import { Loader2, Wifi, WifiOff } from "lucide-react";
import { StatusBadge, type StatusTone } from "@/components/ui";
import type { RealtimeConnectionState } from "../types";

export interface RealtimeStatusBadgeProps {
  state: RealtimeConnectionState;
}

const STATE_CONFIG: Record<
  RealtimeConnectionState,
  { tone: StatusTone; label: string; icon: typeof Wifi }
> = {
  connected: { tone: "success", label: "Connected", icon: Wifi },
  connecting: { tone: "info", label: "Connecting", icon: Loader2 },
  reconnecting: { tone: "warning", label: "Reconnecting", icon: Loader2 },
  disconnected: { tone: "neutral", label: "Disconnected", icon: WifiOff },
  unavailable: { tone: "error", label: "Unavailable", icon: WifiOff },
};

export function RealtimeStatusBadge({ state }: RealtimeStatusBadgeProps) {
  const cfg = STATE_CONFIG[state];
  return <StatusBadge tone={cfg.tone} icon={cfg.icon} label={cfg.label} />;
}
