import { Button } from "../../../components/Button";
import { Icon } from "../../../components/Icon";
import { api } from "../../../lib/ipc";
import { couldNot, useSay } from "../../../lib/toast";
import { describeWebsite } from "../../../lib/website";

type Props = { id: string; urls: string[] };

/** Every website a login is for, one line each. Rust opens them; the page only names which one. */
export function WebsitesCard({ id, urls }: Props) {
  const say = useSay();
  if (urls.length === 0) return null;
  const heading = urls.length === 1 ? "Website" : "Websites";

  function open(index: number, text: string) {
    api
      .itemOpenWebsite(id, index)
      .then(() => say(`Opening ${text} in your browser…`))
      .catch((err) => say(couldNot(`open ${text}`, err)));
  }

  return (
    <section className="card websites" aria-label={heading}>
      <span className="cell-label">{heading}</span>
      {urls.map((url, index) => {
        const site = describeWebsite(url);
        return (
          <div key={index} className="website">
            <span className="website-text">
              <span className="mono">{site.text}</span>
              {site.insecure && <span className="website-warning">Not protected</span>}
              {site.app && <span className="hint">Android app</span>}
            </span>
            {site.canOpen && (
              <Button size="small" aria-label={`Open ${site.text}`} onClick={() => open(index, site.text)}>
                Open
                <Icon name="external" size={16} />
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}
