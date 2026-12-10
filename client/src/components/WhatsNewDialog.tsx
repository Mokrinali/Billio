import { isoToDisplay, type WhatsNewDto } from '@billio/shared';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';

/** Once after an update: what changed since the version the user last saw. */
export function WhatsNewDialog() {
  const [news, setNews] = useState<WhatsNewDto | null>(null);

  useEffect(() => {
    api
      .get<WhatsNewDto>(`/whats-new?version=${encodeURIComponent(__APP_VERSION__)}`)
      .then((found) => found.entries.length > 0 && setNews(found))
      // Not worth bothering the user about: it is asked again at the next start.
      .catch(() => {});
  }, []);

  const close = () => {
    const version = news?.version;
    setNews(null);
    if (version) void api.put('/whats-new/seen', { version }).catch(() => {});
  };

  return (
    <Dialog
      open={news !== null}
      title={`Billio განახლდა: ${news?.version ?? ''}`}
      description="რა შეიცვალა:"
      onClose={close}
      actions={<Button onClick={close}>გასაგებია</Button>}
    >
      <div className="whats-new">
        {news?.entries.map((entry) => (
          <section key={entry.version} className="whats-new__version">
            {news.entries.length > 1 && (
              <h3 className="whats-new__title">
                {entry.version} <span className="muted">· {isoToDisplay(entry.date)}</span>
              </h3>
            )}
            <ul className="whats-new__list">
              {entry.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
