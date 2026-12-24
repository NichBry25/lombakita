import type { ReactNode } from "react";
import { Icon } from "./icon";
import { joinClassNames } from "./class-names";

type RemovableChipProps = {
  children: ReactNode;
  // Names what the close button removes, such as "Hapus topik Robotika".
  removeLabel: string;
  onRemove: () => void;
  // Placed before the words: a number or an icon that is part of what the chip says.
  leading?: ReactNode;
  disabled?: boolean;
  // The full words when a long chip cuts them with an ellipsis.
  title?: string;
  className?: string;
};

export function RemovableChip({
  children,
  removeLabel,
  onRemove,
  leading,
  disabled = false,
  title,
  className,
}: RemovableChipProps) {
  return (
    <span className={joinClassNames("removable-chip", className)}>
      {leading}
      <span className="removable-chip-text" title={title}>
        {children}
      </span>
      <button
        type="button"
        className="removable-chip-remove"
        aria-label={removeLabel}
        disabled={disabled}
        onClick={onRemove}
      >
        <Icon name="close" size="sm" />
      </button>
    </span>
  );
}
