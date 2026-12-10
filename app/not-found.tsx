export default function NotFound() {
  return (
    <main className="fallback-page">
      <img src="/brand/logo.svg" alt="Frontera Verde Nigeria" width={220} height={44} />
      <h1>Page not found</h1>
      <p>This address does not exist in the operations workspace.</p>
      <div className="form-actions">
        <a className="primary-button" href="/">Back to workspace</a>
      </div>
    </main>
  );
}
