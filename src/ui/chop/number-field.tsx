import { NumericInput } from '../persistence/numeric-input';

export function NumberField({ label, ...props }: {
  label: string; value: number; min?: number; max?: number;
  step?: number | 'any'; disabled?: boolean; onChange: (value: number) => void;
}) {
  return <NumericInput label={label} {...props} />;
}
