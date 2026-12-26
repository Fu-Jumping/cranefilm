// 全站统一只读保护横幅：明确锁标、琥珀色提示与「能否导出」的真实口径。
import { Lock, Settings } from "lucide-react";

import { navigate } from "../../lib/router.js";
import { cn } from "../../lib/utils.js";

export interface ReadonlyBannerProps {
  /** 当前页面在只读档位下是否仍允许导出草稿或清单。 */
  canExport?: boolean;
  /** 可选自定义说明（覆盖默认说明）。 */
  message?: string;
  /** 是否显示跳转「应用设置」切换档位的入口。 */
  showSettingsAction?: boolean;
  className?: string;
  testId?: string;
}

export function ReadonlyBanner({
  canExport = false,
  message,
  showSettingsAction = true,
  className,
  testId = "readonly-banner",
}: ReadonlyBannerProps) {
  const defaultMessage = canExport
    ? "当前为只读模式，正式稿件不会被修改；仍可预览并导出草稿。"
    : "当前为只读模式，正式稿件不会被修改，也无法保存或导出。";

  return (
    <div
      className={cn("readonly-banner", className)}
      role="status"
      aria-live="polite"
      data-testid={testId}
      data-can-export={canExport ? "true" : "false"}
    >
      <div className="readonly-banner__main">
        <Lock aria-hidden size={15} strokeWidth={2} />
        <span className="readonly-banner__text">{message ?? defaultMessage}</span>
      </div>
      {showSettingsAction && (
        <button
          type="button"
          className="btn btn-sm btn-soft"
          data-testid={`${testId}-settings`}
          onClick={() => navigate("app-settings")}
        >
          <Settings aria-hidden size={13} />
          <span>切换档位</span>
        </button>
      )}
    </div>
  );
}
