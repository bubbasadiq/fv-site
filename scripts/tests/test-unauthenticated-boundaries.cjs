const BASE_URL = process.env.BASE_URL || "http://localhost:3000";

const tests = [
  { name: "Read department assignments", method: "GET", path: "/api/departments", expected: 401 },
  { name: "Read operational records", method: "GET", path: "/api/records", expected: 401 },
  { name: "Read management dashboard", method: "GET", path: "/api/dashboard", expected: 401 },
  { name: "Read business leads", method: "GET", path: "/api/business-leads", expected: 401 },
  { name: "Read suppliers", method: "GET", path: "/api/suppliers", expected: 401 },
  { name: "Create supplier", method: "POST", path: "/api/suppliers", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Read purchase orders", method: "GET", path: "/api/purchase-orders", expected: 401 },
  { name: "Create purchase order", method: "POST", path: "/api/purchase-orders", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Create supplier delivery", method: "POST", path: "/api/purchase-orders/not-a-uuid/deliveries", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Update supplier delivery", method: "PATCH", path: "/api/purchase-orders/not-a-uuid/deliveries/not-a-uuid", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Create goods receipt", method: "POST", path: "/api/purchase-orders/not-a-uuid/receipts", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Correct goods receipt", method: "PATCH", path: "/api/purchase-orders/not-a-uuid/receipts/not-a-uuid", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Register supplier invoice", method: "POST", path: "/api/purchase-orders/not-a-uuid/invoices", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Create business lead", method: "POST", path: "/api/business-leads", expected: 401, headers: { "Content-Type": "application/json" }, body: "{}" },
  { name: "Read vehicle documents", method: "GET", path: "/api/vehicle-documents?vehicleRef=FV-04", expected: 401 },
  { name: "Download vehicle document", method: "GET", path: "/api/vehicle-documents/not-a-uuid/download", expected: 401 },
  {
    name: "Create operational record",
    method: "POST",
    path: "/api/records",
    expected: 401,
    headers: { "Content-Type": "application/json" },
    body: "{}",
  },
  {
    name: "Upload document",
    method: "POST",
    path: "/api/upload",
    expected: 401,
    headers: { "Content-Type": "text/plain" },
    body: "unauthenticated-boundary-test",
  },
];

async function main() {
  let passed = 0;

  for (const test of tests) {
    let status = 0;

    try {
      const response = await fetch(`${BASE_URL}${test.path}`, {
        method: test.method,
        headers: test.headers || {},
        body: test.body,
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });

      status = response.status;
      await response.body?.cancel();
    } catch {
      console.log(`FAIL | ${test.name} | server did not respond`);
      continue;
    }

    const ok = status === test.expected;
    if (ok) passed++;

    console.log(
      `${ok ? "PASS" : "FAIL"} | ${test.name} | ` +
      `status=${status} | expected=${test.expected}`
    );
  }

  console.log(`\nResults: ${passed}/${tests.length} passed.`);
  if (passed !== tests.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(`Test failed to run: ${error.message}`);
  process.exitCode = 1;
});
