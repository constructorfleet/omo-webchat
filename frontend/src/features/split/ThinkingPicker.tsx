import { IconChevron } from "../../components/icons";

interface ThinkingPickerProps {
  /** Every offered level; an authoritative unknown value is already listed. */
  readonly levels: readonly string[];
  /** The reported level; empty while unloaded, which selects no level. */
  readonly level: string;
  readonly label: string;
  readonly onChange: (level: string) => void;
}

/** Reasoning control, independent of the model control. */
export function ThinkingPicker({ levels, level, label, onChange }: ThinkingPickerProps) {
  return (
    <span className="th-thinking-picker" title={level ? `${label}: ${level}` : label}>
      <select className="th-thinking-picker-select" aria-label={label} value={level}
        onChange={event => onChange(event.target.value)}>
        {!level && <option value="" disabled>{label}</option>}
        {levels.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
      <span className="th-thinking-picker-chevron" aria-hidden="true"><IconChevron size={12} /></span>
    </span>
  );
}
