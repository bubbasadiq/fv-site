require("dotenv/config");
const { Client } = require("pg");

(async () => {
  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  try {
    await client.connect();

    const result = await client.query(
      'SELECT email FROM "user" WHERE email LIKE $1 ORDER BY email',
      ["fv-test-%@example.com"]
    );

    if (result.rows.length === 0) {
      console.log("CLEAR: no matching test accounts found.");
    } else {
      console.log("COLLISIONS FOUND:");
      for (const row of result.rows) console.log(row.email);
    }
  } finally {
    await client.end();
  }
})().catch(error => {
  console.error("Check failed:", error.message);
  process.exitCode = 1;
});
