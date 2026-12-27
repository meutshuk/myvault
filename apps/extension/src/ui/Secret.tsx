/** Shows digits and symbols in their own colours so similar characters are easy to tell apart. */
export function Secret({ value }: { value: string }) {
  const runs = value.match(/[0-9]+|\p{L}+|[^0-9\p{L}]+/gu) ?? [];
  return (
    <span className="mv-secret">
      {runs.map((run, index) =>
        /^\p{L}/u.test(run) ? (
          run
        ) : (
          <span key={index} className={/^[0-9]/.test(run) ? "is-digit" : "is-symbol"}>
            {run}
          </span>
        ),
      )}
    </span>
  );
}
