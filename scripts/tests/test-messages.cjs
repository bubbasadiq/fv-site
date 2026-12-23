// Messages: who can use it, and that private conversations stay private.
// Management and administrators must not read a private channel, a direct
// conversation or a record discussion unless they are in it.
// Needs the dev seed accounts and a running app at BASE_URL.
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL || "bubbasadiq@gmail.com";
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD || "AdminPass-12345";
const u = (handle) => (handle.includes("@") ? handle : `${handle}@fv.test`);
const tag = Date.now().toString(36).slice(-5);

async function main() {
  for (const handle of ["proc", "proc2", "coo", "store", "hse", "guard", "site", "board", "cfo"]) await signIn(u(handle), PASSWORD);
  await signIn(ADMIN_EMAIL, ADMIN_PASSWORD);
  const me = async (handle) => (await call(u(handle), "GET", "/api/me")).data;
  const idOf = async (handle) => (await me(handle)).user?.id ?? (await me(handle)).id;
  const people = (await call(u("proc"), "GET", "/api/messages/people")).data.people;
  const person = (handle) => people.find((item) => item.email === u(handle));
  const [proc2, coo, store, hse, board] = ["proc2", "coo", "store", "hse", "board"].map(person);

  // Who uses Messages
  for (const handle of ["guard", "site"]) {
    const result = await call(u(handle), "GET", "/api/messages");
    check(`${handle} (not office staff) cannot open Messages`, result.status === 403, result.status);
  }
  check("Guards and site staff are not offered as people to message", !person("guard") && !person("site"), JSON.stringify(people.map((p) => p.email)));
  check("Office staff are offered", Boolean(proc2 && coo && store && hse), people.length);

  // Private channel
  const priv = await call(u("proc"), "POST", "/api/messages", { kind: "CHANNEL", name: `buyers-${tag}`, isPrivate: true, memberIds: [proc2.id] });
  check("Procurement makes a private channel", priv.status === 201, JSON.stringify(priv.data));
  const privId = priv.data.id;
  const posted = await call(u("proc"), "POST", `/api/messages/${privId}/messages`, { body: `Supplier price list for ${tag}` });
  check("Member posts in the private channel", posted.status === 201, JSON.stringify(posted.data));
  for (const handle of ["coo", "board", "cfo", ADMIN_EMAIL]) {
    const detail = await call(u(handle), "GET", `/api/messages/${privId}`);
    const read = await call(u(handle), "GET", `/api/messages/${privId}/messages`);
    const write = await call(u(handle), "POST", `/api/messages/${privId}/messages`, { body: "Can I see this?" });
    const join = await call(u(handle), "POST", `/api/messages/${privId}/members`, { action: "join" });
    const list = await call(u(handle), "GET", "/api/messages");
    const listed = list.status === 200 && list.data.conversations.some((item) => item.id === privId);
    check(`${handle} cannot see, read, post in or join a private channel they are not in`,
      [403, 404].includes(detail.status) && [403, 404].includes(read.status) && [403, 404].includes(write.status) && [403, 404].includes(join.status) && !listed,
      `${detail.status} ${read.status} ${write.status} ${join.status} ${listed}`);
  }
  const memberRead = await call(u("proc2"), "GET", `/api/messages/${privId}/messages`);
  check("Added member reads the private channel", memberRead.status === 200 && memberRead.data.messages.some((m) => m.body.includes(tag)), memberRead.status);
  const cooAdded = await call(u("proc"), "POST", `/api/messages/${privId}/members`, { action: "add", userIds: [coo.id] });
  const cooNow = await call(u("coo"), "GET", `/api/messages/${privId}/messages`);
  check("Once added, the COO can read it", cooAdded.status === 200 && cooNow.status === 200, `${cooAdded.status} ${cooNow.status}`);

  // Direct conversation
  const dm = await call(u("proc"), "POST", "/api/messages", { kind: "DIRECT", memberIds: [store.id] });
  check("Procurement opens a direct conversation with Stores", dm.status === 200, JSON.stringify(dm.data));
  const again = await call(u("store"), "POST", "/api/messages", { kind: "DIRECT", memberIds: [(await idOf("proc")) || people.find((p) => p.email === u("proc")).id] });
  check("The same two people get the same conversation", again.data.id === dm.data.id, `${again.data.id} ${dm.data.id}`);
  await call(u("proc"), "POST", `/api/messages/${dm.data.id}/messages`, { body: "Are the rods in?" });
  const storeList = await call(u("store"), "GET", "/api/messages");
  const dmEntry = storeList.data.conversations.find((item) => item.id === dm.data.id);
  check("Stores sees one unread message", dmEntry && dmEntry.unread === 1 && storeList.data.unread >= 1, JSON.stringify(dmEntry));
  await call(u("store"), "POST", `/api/messages/${dm.data.id}/read`);
  const storeAfter = (await call(u("store"), "GET", "/api/messages")).data.conversations.find((item) => item.id === dm.data.id);
  check("Reading it clears the count", storeAfter.unread === 0, JSON.stringify(storeAfter));
  for (const handle of ["coo", "board", ADMIN_EMAIL]) {
    const read = await call(u(handle), "GET", `/api/messages/${dm.data.id}/messages`);
    check(`${handle} cannot read a direct conversation between others`, [403, 404].includes(read.status), read.status);
  }
  const addToDm = await call(u("proc"), "POST", `/api/messages/${dm.data.id}/members`, { action: "add", userIds: [coo.id] });
  check("Nobody can be added to a direct conversation", addToDm.status === 400, addToDm.status);

  // Public channel
  const pub = await call(u("proc"), "POST", "/api/messages", { kind: "CHANNEL", name: `general-${tag}`, isPrivate: false });
  check("Public channel is created", pub.status === 201, JSON.stringify(pub.data));
  await call(u("proc"), "POST", `/api/messages/${pub.data.id}/messages`, { body: `Morning all, @COO see below`, mentions: [coo.id] });
  const cooPublic = await call(u("coo"), "GET", `/api/messages/${pub.data.id}/messages`);
  check("Anyone who uses Messages reads a public channel", cooPublic.status === 200 && cooPublic.data.messages.length === 1, cooPublic.status);
  const dup = await call(u("store"), "POST", "/api/messages", { kind: "CHANNEL", name: `general-${tag}` });
  check("Channel names are unique", dup.status === 409, dup.status);
  const mentions = await call(u("coo"), "GET", "/api/messages/mentions");
  check("The mention shows on the COO's home feed", mentions.status === 200 && mentions.data.items.some((item) => item.conversationId === pub.data.id), JSON.stringify(mentions.data).slice(0, 200));

  // Record discussion on a purchase request
  const procurement = (await me("proc")).departments.find((d) => d.name === "Procurement").id;
  const request = await call(u("proc"), "POST", "/api/workflows?module=PROCUREMENT", { departmentId: procurement, title: `Rods for slab ${tag}`, description: "Block C", amount: 500000, currency: "NGN", dueDate: "2027-01-20", details: { urgency: "NORMAL", quantity: 40, unit: "lengths" } });
  check("Purchase request raised", request.status === 201, JSON.stringify(request.data).slice(0, 200));
  const reqId = request.data.workflow.id;
  const started = await call(u("proc"), "POST", `/api/messages/records/PURCHASE_REQUEST/${reqId}`);
  check("Discussion starts on the request", started.status === 200 && started.data.conversation?.isMember, JSON.stringify(started.data));
  const convId = started.data.conversation.id;
  await call(u("proc"), "POST", `/api/messages/${convId}/messages`, { body: "Can we split delivery in two?" });

  const outsider = await call(u("store"), "GET", `/api/messages/records/PURCHASE_REQUEST/${reqId}`);
  check("People who cannot open the record learn nothing about its discussion", outsider.status === 404, outsider.status);
  const outsiderRead = await call(u("store"), "GET", `/api/messages/${convId}/messages`);
  check("and cannot read it", outsiderRead.status === 404, outsiderRead.status);

  const cooState = await call(u("coo"), "GET", `/api/messages/records/PURCHASE_REQUEST/${reqId}`);
  check("COO can open the request and sees who is in its discussion", cooState.status === 200 && cooState.data.conversation && !cooState.data.conversation.isMember && cooState.data.conversation.canRequest && cooState.data.members.length >= 1, JSON.stringify(cooState.data).slice(0, 300));
  const cooRead = await call(u("coo"), "GET", `/api/messages/${convId}/messages`);
  check("but cannot read the discussion without being in it", cooRead.status === 404, cooRead.status);
  const cooPost = await call(u("coo"), "POST", `/api/messages/${convId}/messages`, { body: "Approved in principle" });
  check("nor post in it", cooPost.status === 403, cooPost.status);
  const asked = await call(u("coo"), "POST", `/api/messages/${convId}/members`, { action: "request" });
  check("COO asks to join", asked.status === 200, JSON.stringify(asked.data));
  const stillNo = await call(u("coo"), "GET", `/api/messages/${convId}/messages`);
  check("Asking alone does not open it", stillNo.status === 404, stillNo.status);
  const selfApprove = await call(u("coo"), "POST", `/api/messages/${convId}/members`, { action: "approve", userIds: [coo.id] });
  check("COO cannot approve their own request", selfApprove.status === 403, selfApprove.status);
  const requests = (await call(u("proc"), "GET", `/api/messages/${convId}`)).data.requests;
  check("Members see the request", requests.some((item) => item.id === coo.id), JSON.stringify(requests));
  const approved = await call(u("proc"), "POST", `/api/messages/${convId}/members`, { action: "approve", userIds: [coo.id] });
  const cooIn = await call(u("coo"), "GET", `/api/messages/${convId}/messages`);
  check("After a member lets them in, the COO reads the discussion", approved.status === 200 && cooIn.status === 200 && cooIn.data.messages.some((m) => m.body.includes("split delivery")), `${approved.status} ${cooIn.status}`);

  const addHse = await call(u("proc"), "POST", `/api/messages/${convId}/members`, { action: "add", userIds: [hse.id] });
  check("Someone who cannot open the record cannot be added", addHse.status === 403, addHse.status);
  const mentionHse = await call(u("proc"), "POST", `/api/messages/${convId}/messages`, { body: "@HSE fyi", mentions: [hse.id] });
  const hseRead = await call(u("hse"), "GET", `/api/messages/${convId}/messages`);
  check("Mentioning them does not let them in either", mentionHse.status === 201 && hseRead.status === 404, `${mentionHse.status} ${hseRead.status}`);
  const mentionProc2 = await call(u("proc"), "POST", `/api/messages/${convId}/messages`, { body: "@Procurement two can you check stock", mentions: [proc2.id] });
  const proc2Read = await call(u("proc2"), "GET", `/api/messages/${convId}/messages`);
  check("Mentioning a colleague who can open the record brings them in", mentionProc2.status === 201 && proc2Read.status === 200, `${mentionProc2.status} ${proc2Read.status}`);

  const submitted = await call(u("proc"), "PATCH", `/api/workflows/${reqId}?module=PROCUREMENT`, { status: "SUBMITTED" });
  const afterSubmit = await call(u("proc"), "GET", `/api/messages/${convId}/messages`);
  check("Status changes appear in the discussion", submitted.status === 200 && afterSubmit.data.messages.some((m) => m.system && /submitted/.test(m.body)), JSON.stringify(afterSubmit.data.messages.map((m) => m.body)));

  // Threads and deletion
  const parent = afterSubmit.data.messages.find((m) => m.body.includes("split delivery"));
  const reply = await call(u("coo"), "POST", `/api/messages/${convId}/messages`, { body: "Yes, two trips is fine", parentId: parent.id });
  const thread = await call(u("proc"), "GET", `/api/messages/${convId}/messages?thread=${parent.id}`);
  check("Replies form a thread", reply.status === 201 && thread.data.messages.length === 2, JSON.stringify(thread.data).slice(0, 200));
  const top = (await call(u("proc"), "GET", `/api/messages/${convId}/messages`)).data.messages.find((m) => m.id === parent.id);
  check("The thread count shows on the message", top.replyCount === 1, JSON.stringify(top));
  const replyMine = (await call(u("proc"), "GET", "/api/messages/mentions")).data.items.some((item) => item.id === reply.data.id);
  check("The reply shows on the author's feed", replyMine, "");
  const deleteOther = await call(u("proc"), "DELETE", `/api/messages/message/${reply.data.id}`);
  const deleteOwn = await call(u("coo"), "DELETE", `/api/messages/message/${reply.data.id}`);
  check("Only the author can delete a message", deleteOther.status === 403 && deleteOwn.status === 200, `${deleteOther.status} ${deleteOwn.status}`);

  // Audit trail keeps membership, never content
  summary();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
