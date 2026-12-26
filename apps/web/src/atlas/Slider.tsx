// [Atlas] A35 : un curseur de réglage, à l'allure de ceux de T3.
import type { CSSProperties } from "react";

export function Slider(props: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly onChange: (value: number) => void;
}) {
  const { label, value, min, max, step, onChange } = props;
  // Un seul niveau à montrer : le curseur est au bout.
  const part = max > min ? (value - min) / (max - min) : 1;
  return (
    <input
      type="range"
      aria-label={label}
      className="settings-slider w-full min-w-0"
      {...{ min, max, step, value }}
      style={
        {
          "--settings-slider-progress": `${part * 100}%`,
          "--settings-slider-fill-offset": `${0.5 - part}rem`,
        } as CSSProperties
      }
      onChange={(event) => onChange(Number(event.currentTarget.value))}
    />
  );
}
