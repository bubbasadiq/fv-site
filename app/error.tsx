"use client";

import { useEffect } from "react";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="fallback-page">
      <img src="/brand/logo.svg" alt="Frontera Verde Nigeria" width={220} height={44} />
      <h1>Something went wrong on this page</h1>
      <p>Your work that was already saved is safe. Try again, and if it keeps happening, tell your administrator{error.digest ? ` and quote reference ${error.digest}` : ""}.</p>
      <div className="form-actions">
        <button className="primary-button" onClick={() => reset()}>Try again</button>
        <a className="secondary-button" href="/">Back to workspace</a>
      </div>
    </main>
  );
}
