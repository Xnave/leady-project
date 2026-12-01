import { fillUi, type UiCopy } from "@/lib/ui";
import type { PlanUsage } from "@/lib/plan-usage";

export function PlanMeter({ ui, usage }: { ui: UiCopy; usage: PlanUsage }) {
  const pct = usage.limit > 0 ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0;
  return (
    <div className="plan-card" aria-label={ui.plan.title}>
      <div className="plan-top">
        <span className="plan-icon" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3l2.2 4.5L19 8.2l-3.5 3.4.8 4.9L12 14.8 7.7 16.5l.8-4.9L5 8.2l4.8-.7L12 3z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span>{ui.plan.title}</span>
        <span className="plan-status">{ui.plan.active}</span>
      </div>
      <strong>{ui.plan.blurb}</strong>
      <div className="plan-meter" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      <small>{fillUi(ui.plan.usage, { used: usage.used.toLocaleString(), limit: usage.limit.toLocaleString() })}</small>
    </div>
  );
}
