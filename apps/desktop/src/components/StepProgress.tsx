export type Step<Key extends string> = { key: Key; label: string };

type Props<Key extends string> = {
  steps: Step<Key>[];
  current: Key;
  /** Names the list for screen readers, such as "Account setup". */
  label: string;
};

/** A row of bars, one per step, with the ones reached filled in. */
export function StepProgress<Key extends string>({ steps, current, label }: Props<Key>) {
  const index = steps.findIndex((step) => step.key === current);
  return (
    <div className="steps">
      <ol className="steps-bars" aria-label={label}>
        {steps.map((step, position) => (
          <li
            key={step.key}
            className={position <= index ? "is-on" : undefined}
            aria-current={position === index ? "step" : undefined}
          >
            <span className="visually-hidden">
              {position < index ? `${step.label}, done` : step.label}
            </span>
          </li>
        ))}
      </ol>
      <span className="steps-label" aria-hidden="true">
        Step {index + 1} of {steps.length}
      </span>
    </div>
  );
}
