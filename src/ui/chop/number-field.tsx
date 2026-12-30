import { NumericInput } from '../persistence/numeric-input';

export function NumberField({ label, ...props }: {
  label: string; value: number; min?: number; max?: number;
  step?: number | 'any'; disabled?: boolean; onChange: (value: number) => void;
}) {
  return <label>{label}<NumericInput label={label} {...props} /></label>;
}
