// shadcn/ui Checkbox（本地化拷贝；不引 Radix，原生 input + appearance-none）。
// 规范（DESIGN.md·Form Inputs & Checkboxes）：14×14、4px 圆角、边 1px #D4D4D4；
// 选中态 #000000 底 + 锐利 #FFFFFF 对勾（CSS 边框勾，不引图片资产、不碰 CSP）。
import type { ComponentProps } from "react";

import { cn } from "../../lib/utils.js";

function Checkbox({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn(
        "relative size-4 shrink-0 cursor-pointer appearance-none rounded-sm border border-[var(--wb-input-border)] bg-canvas transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "before:absolute before:-inset-[5px] before:content-['']",
        "checked:border-primary checked:bg-primary",
        // 选中态对勾：使用主题前景色（深色暗黑对亮青，浅色纯白对深青），确保双主题高对比度。
        "checked:after:absolute checked:after:left-[4px] checked:after:top-[1px] checked:after:size-2",
        "checked:after:rotate-45 checked:after:border-r-[1.5px] checked:after:border-b-[1.5px] checked:after:border-primary-foreground checked:after:content-['']",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Checkbox };
