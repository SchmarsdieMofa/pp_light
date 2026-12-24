"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { cn } from "@/lib/utils";

/** One choice out of a few that are all visible. Values are strings; label each Radio with an enclosing <label>. */
export function RadioGroup({ className, onValueChange, ...props }: Omit<RadioGroupPrimitive.Props<string>, "onValueChange"> & {
  onValueChange?: (value: string) => void;
}) {
  return <RadioGroupPrimitive {...props} onValueChange={(value) => onValueChange?.(value)} className={cn("space-y-1.5", className)} />;
}

/** Counterpart of Checkbox: a circle that fills with the primary color. */
export function Radio({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      {...props}
      className={cn(
        "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-background shadow-xs transition-colors outline-none",
        "hover:border-primary/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        "data-checked:border-primary data-checked:bg-primary",
        "data-disabled:cursor-default data-disabled:opacity-50",
        className,
      )}
    >
      <RadioPrimitive.Indicator className="size-1.5 rounded-full bg-primary-foreground data-unchecked:hidden" />
    </RadioPrimitive.Root>
  );
}
