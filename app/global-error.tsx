"use client";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "Arial, Helvetica, sans-serif", padding: 40, color: "#1a211d" }}>
        <h1>Frontera Verde Operations is unavailable</h1>
        <p>The workspace could not load. Try again in a moment, and tell your administrator if it continues.</p>
        <button onClick={() => reset()}>Try again</button>
      </body>
    </html>
  );
}
