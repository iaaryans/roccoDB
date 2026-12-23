# roccoDB via CDN — the complete guide

> Use roccoDB in **any** HTML / CSS / JS project — local apps, prototypes,
> school projects, PWAs — with **one script tag and zero installation**.
> No npm. No build step. No server. This guide covers setup, syntax, every
> API and every feature, step by step.

roccoDB is an embedded, crash-safe NoSQL document database written in pure
TypeScript. In the browser it persists to **IndexedDB** with the same
crash-safety semantics as the server engine: CRC-32 checksummed WAL frames,
BEGIN/COMMIT transactions, committed-only replay on recovery, torn-tail
detection, atomic checkpoints, and a single-writer queue.

---

## 1. The CDN URLs

The built bundles live in the [`roccoDB`](https://github.com/iaaryans/roccoDB)
repo and are served by jsDelivr. Four files:

| File | Format | Global / import | Use it for |
|---|---|---|---|
| [`dist/rocco-db.min.js`](https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-db.min.js) | IIFE | global `roccoDB` | `<script>` tag — the normal way |
| [`dist/rocco-db.esm.min.js`](https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-db.esm.min.js) | ESM | `import { open, RoccoDB }` | bundlers / module projects |
| [`dist/rocco-client.min.js`](https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-client.min.js) | IIFE | global `Rocco` | talk to a running roccoDB **server** |
| [`dist/rocco-client.esm.min.js`](https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-client.esm.min.js) | ESM | `import { Rocco }` | server client, module projects |

Base URL pattern:

```text
https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/<path>
```

> **Two flavors, pick one:**
> - **Embedded** (`rocco-db`) — the whole engine runs inside your page, data
>   lives in that browser's IndexedDB. No server. **This is what you want for
>   a local CRUD app.**
> - **Client** (`rocco-client`) — your page calls a roccoDB server over HTTP
>   (CORS-enabled), data lives on the server and is shared across devices.

---

## 2. Setup — one script tag

### Step 2.1 — Create an HTML file (or open any existing project)

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>my app</title>
</head>
<body>
  <!-- your app markup -->

  <script src="https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-db.min.js"></script>
  <script>
    // your code here — roccoDB is a global now
  </script>
</body>
</html>
```

That's the whole setup. Double-click the file and it works (`file://` is
fine — classic `<script>` tags don't need CORS).

### Step 2.2 — Or use ES modules

If your project uses modules (Vite, Next, plain `<script type="module">`):

```js
import { open, RoccoDB, RoccoError } from
  'https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-db.esm.min.js';

const db = await open('my-app');
```

> Note: ES module files must be served over `http(s)` — open such pages via a
> local server (`npx serve`, VS Code Live Server, …), not `file://`.

---

## 3. Open a database

```js
const db = await roccoDB.open('my-app');   // name = your database
```

- The name is also the IndexedDB database name (`rocco:<name>`). Different
  names = completely separate databases.
- First call **creates** the database; later calls **recover** from it
  (snapshot + WAL replay) — that's how your data survives reloads.
- Collections are created automatically on first insert.

### Open options

```js
const db = await roccoDB.open('my-app', {
  // runs ONCE, only when the database is brand new (empty):
  onSeed: async (fresh) => {
    await fresh.insert('tasks', { title: 'welcome', done: false });
  },
});
await db.ready;   // resolves when seeding has finished
```

`onSeed` is perfect for demo data: it never runs again once the database has
data, so a seed-once behavior is guaranteed.

---

## 4. CRUD — the full syntax

Every document is a JSON-style object. roccoDB adds an immutable `_id`
(string) to every document automatically.

### 4.1 CREATE — `insert(collection, doc)` → `Promise<RoccoDocument>`

```js
const doc = await db.insert('tasks', {
  title: 'ship the prototype',
  priority: 'high',
  done: false,
  createdAt: Date.now(),
});
console.log(doc._id);        // e.g. "my047zjm00123ax5l"
```

Want your own id? Pass one (must match `[A-Za-z0-9_-]{4,64}`):

```js
await db.insert('tasks', { _id: 'task-42', title: 'fixed id' });
```

Inserting a second doc with the same client id throws a `RoccoError`.

### 4.2 READ one — `get(collection, id)` → `RoccoDocument | null` (sync)

```js
const doc = db.get('tasks', 'my047zjm00123ax5l');
if (!doc) console.log('not found');
```

### 4.3 READ many — `list(collection, options?)` → `RoccoDocument[]` (sync)

```js
db.list('tasks');                                          // everything
db.list('tasks', { filter: { done: false } });             // where done == false
db.list('tasks', { filter: { priority: 'high' },
                    sort: { field: 'createdAt', dir: -1 }, // newest first
                    limit: 10,
                    skip: 0 });                            // pagination
```

Options object:

| Option | Type | Meaning |
|---|---|---|
| `filter` | `Filter` | matcher object — see §5 |
| `sort` | `{ field, dir: 1 \| -1 }` | sort by a field, ascending / descending |
| `limit` | `number` | max documents returned |
| `skip` | `number` | offset into the result (pagination) |

### 4.4 UPDATE — `update(collection, id, patch)` → `Promise<RoccoDocument>`

```js
await db.update('tasks', doc._id, { done: true });
// shallow merge: only the fields you pass change; _id is immutable
```

This is a **shallow patch merge** — top-level fields are replaced, nested
objects are not deep-merged.

### 4.5 DELETE — `delete(collection, id)` → `Promise<boolean>`

```js
await db.delete('tasks', doc._id);
```

### Full CRUD round-trip (copy-paste into DevTools console)

```js
const db = await roccoDB.open('scratch');
const doc  = await db.insert('notes', { text: 'hello rocco', done: false });
console.log(db.list('notes'));                    // [ {…} ]
await db.update('notes', doc._id, { done: true });
console.log(db.list('notes', { filter: { done: true } }));
await db.delete('notes', doc._id);
console.log(db.list('notes'));                    // []
```

---

## 5. Queries — filter operators

Filters are plain objects. A field with a plain value means "equals":

```js
{ done: false }               → done === false
{ priority: 'high' }          → priority === 'high'
```

A field with an operator object unlocks the full set:

```js
{ year:    { $gt: 2025 } }               → year > 2025
{ stack:   { $in: ['Kotlin', 'C#'] } }   → stack is one of these
{ title:   { $contains: 'west' } }       → substring / array membership
```

| Operator | Meaning | Example |
|---|---|---|
| `$eq` | equals (default for plain values) | `{ age: { $eq: 21 } }` |
| `$ne` | not equals | `{ status: { $ne: 'draft' } }` |
| `$gt` | greater than | `{ year: { $gt: 2025 } }` |
| `$gte` | greater than or equal | `{ year: { $gte: 2025 } }` |
| `$lt` | less than | `{ price: { $lt: 500 } }` |
| `$lte` | less than or equal | `{ price: { $lte: 500 } }` |
| `$in` | value is in the given array | `{ tag: { $in: ['a','b'] } }` |
| `$nin` | value is not in the given array | `{ tag: { $nin: ['x'] } }` |
| `$contains` | string contains / array includes | `{ title: { $contains: 'ship' } }` |

Multiple fields in one filter are AND-ed together:

```js
db.list('tasks', {
  filter: { done: false, priority: { $ne: 'low' } },
});
```

Missing fields never match — `{ filter: { done: false } }` skips documents
that have no `done` field.

---

## 6. Collections

```js
await db.createCollection('customers');   // explicit, validated name
await db.dropCollection('customers');     // removes collection + documents
```

- Collections are auto-created on first `insert`, so explicit creation is
  optional.
- Names must match `[a-zA-Z0-9_-]{1,64}` (this also makes path traversal
  impossible).

---

## 7. Maintenance & observability

```js
await db.checkpoint();   // atomic snapshot (tmp + rename + fsync semantics),
                         // then WAL reset. Auto-checkpoint also runs
                         // every 64 commits.

await db.reset();        // wipe everything in this database (danger!)

const s = db.stats();    // sync — engine + collection stats
// {
//   version, storage: 'indexeddb', database: 'rocco:my-app',
//   collections: [{ name, count }], totalDocuments,
//   walFrames, walBytes, txCount, commitsSinceCheckpoint,
//   autoCheckpointEvery: 64,
//   lastRecovery: { frames, dropped, stoppedAt }, lastCheckpointAt
// }

db.recentWal();          // last 240 WAL events, decoded (seq, type, tx, bytes…)
db.close();              // close the IndexedDB connection
db.name;                 // the database name you opened
db.ready;                // Promise that resolves after seeding
```

---

## 8. Features you get for free

| Feature | What it means for you |
|---|---|
| **Crash-safe writes** | Every mutation is a CRC-32 checksummed WAL transaction (BEGIN → ops → COMMIT). A tab crash mid-write leaves zero half-applied state. |
| **Recovery on open** | Snapshot + committed-transactions-only replay; torn or corrupt tails are detected and dropped. |
| **Atomic checkpoints** | Snapshot write is atomic; auto-checkpoint every 64 commits keeps the WAL small. |
| **Single-writer queue** | Concurrent mutations serialize — no corrupted state from race conditions. |
| **Flexible schema** | JSON-style documents, no migrations, add fields whenever. |
| **Pure TypeScript bundle** | ~13 kB minified, zero dependencies, ES2018 target — runs everywhere. |
| **Works offline after load** | Once cached, the page works without network; data is local. |

---

## 9. Rules & limits (prototype)

| Rule | Value |
|---|---|
| Collection name | `[a-zA-Z0-9_-]{1,64}` |
| Client-supplied `_id` | `[A-Za-z0-9_-]{4,64}`, must be unique |
| Max document size | 1 MB (JSON serialized) |
| Data location | the browser's IndexedDB for `rocco:<name>` — per browser profile |
| Multi-tab | each tab is its own engine instance; write from one tab at a time (prototype limitation) |
| Not included yet | indexes (O(log n) lookups), MVCC, auth — see the [roadmap](https://github.com/iaaryans/rocco-v2/blob/main/docs/ROADMAP.md) |

---

## 10. Server mode — `Rocco` client

If you want data **shared across devices**, run the roccoDB console server
and use the client bundle instead:

```bash
# on your machine, inside the rocco-v2 repo
npm install && npm run dev      # console + HTTP API on http://localhost:3000
```

```html
<script src="https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-client.min.js"></script>
<script>
  const rocco = new Rocco('http://localhost:3000');

  await rocco.insert('notes', { text: 'hello', done: false });
  const docs  = await rocco.list('notes', { done: false },
                                 { sort: { field: '_id', dir: 1 } });
  const one   = await rocco.get('notes', docs[0]._id);
  await rocco.update('notes', docs[0]._id, { done: true });
  await rocco.delete('notes', docs[0]._id);

  await rocco.createCollection('customers');
  console.log(await rocco.collections());      // [{ name, count }]
  await rocco.checkpoint();                    // server-side snapshot
  console.log(await rocco.stats());            // engine stats
</script>
```

Same CRUD syntax, same filter operators — the data just lives in the
server's `./data/` directory instead of the browser. The API is
CORS-enabled, so it works from any origin (including `file://`).

---

## 11. CDN caching & version pinning

- `@main` is cached by jsDelivr for **12 hours**. After a push it can take
  that long (or a cache purge) to show up.
- **Purge instantly** (no login needed):

  ```text
  https://purge.jsdelivr.net/gh/iaaryans/roccoDB@main/dist/rocco-db.min.js
  ```

- **Pin forever** — use the release branch (frozen snapshot) instead of
  `main`:

  ```text
  https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@v0.2.0/dist/rocco-db.min.js
  ```

  > jsDelivr caches branch resolution — a **freshly created** release branch
  > can take a few hours (up to ~12 h) before `@v0.2.0` resolves. `@main` and
  > commit-SHA links work immediately.

- Or pin an exact commit SHA for absolute reproducibility (works instantly):

  ```text
  https://cdn.jsdelivr.net/gh/iaaryans/roccoDB@1811502592566f3b43aefa4b1f53f9f9d662ee10/dist/rocco-db.min.js
  ```

> The dev repo [`rocco-v2`](https://github.com/iaaryans/rocco-v2) is private,
> so jsDelivr can't serve from it. The public
> [`roccoDB`](https://github.com/iaaryans/roccoDB) repo holds the
> built bundles. If you ever make `rocco-v2` public, the same paths work from
> it too (`gh/iaaryans/rocco-v2@main/dist/…`).

---

## 12. FAQ / troubleshooting

**Does it work from `file://`?**
Yes with the IIFE bundle (`rocco-db.min.js`) — double-click and go. IndexedDB
on `file://` is per-browser and generally works in Chrome/Edge/Firefox. For
the ESM bundle you need a local server.

**Do I need the internet every time?**
The script tag fetches the bundle per load (browser/CDN caching applies).
For a fully offline app, download `dist/rocco-db.min.js` next to your HTML
and reference it locally — same API.

**Where is my data?**
In the browser's IndexedDB, database `rocco:<name>`. Clearing site data /
using another browser or device = a different dataset. For shared data use
the server client (§10).

**How do I see the WAL working?**
`db.recentWal()` after a few inserts, or open the repo's console
(`npm run dev`) which visualizes every frame.

**TypeScript types?**
The source is typed. For now use it as JS (JSDoc in
`src/client/rocco-client.ts` documents shapes). Typed `.d.ts` shipping on the
CDN is on the roadmap.

**Something failed with a `RoccoError`?**
These are validation errors (bad name, duplicate `_id`, doc > 1 MB, …) — the
message tells you exactly which rule was hit. Network/IndexedDB errors throw
plain `Error`s.

**`collection "tasks" does not exist` on first run?**
Collections are created by the first `insert` — but `list` / `get` on a
collection that doesn't exist yet throws a 404-style `RoccoError`. On a
brand-new database either insert first, or guard the read:

```js
const exists = db.stats().collections.some((c) => c.name === 'tasks');
const docs = exists ? db.list('tasks') : [];
```

---

## 13. Runnable examples in this repo

| File | What it shows |
|---|---|
| [`examples/minimal.html`](../examples/minimal.html) | the smallest possible CDN setup + full CRUD round-trip |
| [`examples/local-crud-app.html`](../examples/local-crud-app.html) | a complete local CRUD app (insert / search `$contains` / filter tabs / update / delete / checkpoint / stats) — double-click it |

Both load the engine from the GitHub CDN — exactly how your own project will.
