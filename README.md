# Bodywise CRM

Collects form submissions from the Bodywise websites through an API and gives an admin one place to manage them.

- **API**: submit an entry, fetch all entries for a `personalID`, or update an entry
- **Admin**: login, then search, filter, sort, edit, delete, set a status and export to CSV
- **Stack**: Next.js, SQLite, Docker, and Caddy for HTTPS

## Deploy to an Ubuntu server

You need an Ubuntu server with ports 80 and 443 open. 2 GB of RAM is recommended for the build.

1. Copy this folder to the server, with `git clone` or from your computer:

   ```bash
   rsync -av --exclude node_modules --exclude .next --exclude .env --exclude data ./ user@SERVER_IP:bodywise-crm/
   ```

2. On the server, inside the folder, run:

   ```bash
   sudo ./deploy.sh
   ```

This installs Docker if it's missing, generates an admin password and an API key, builds the app and starts it. The address, login and API key are printed at the end. The app restarts by itself after a reboot.

### Add your domain (HTTPS)

Your websites use HTTPS, so browsers will block their forms from calling a plain `http://` address. Before connecting the real forms, point a DNS A record (for example `crm.bodywise.com`) at the server, then run:

```bash
sudo ./deploy.sh --domain crm.bodywise.com
```

The certificate is issued and renewed automatically. Don't sign in with real data over plain HTTP: the password would travel unencrypted.

### Go live

Form submissions start open to everyone so you can test in Postman. To accept them only from `https://www.bodywise.com` and `https://www.bodywisestore.com`:

```bash
sudo ./deploy.sh --live
```

Use `--public` to open it again. The admin shows a notice while it's open. The allowed list is `ALLOWED_ORIGINS` in `.env`; entries must match exactly, so `https://bodywise.com` (no `www`) has to be added if a form is served from it.

This check relies on the `Origin` header, which browsers set honestly but a script can fake. Someone determined could still submit junk entries. They can't read or change entries, because that needs the secret key.

### Update, back up, inspect

| Task | Command |
| --- | --- |
| Update after copying new code, or apply changes to `.env` | `sudo ./deploy.sh` |
| Back up the database to `backups/` | `sudo ./backup.sh` |
| View logs | `sudo docker compose logs -f app` |
| Stop (data is kept) | `sudo docker compose down` |

Entries live in the Docker volume `bodywise-crm_crm-data`. `docker compose down -v` deletes them.

To restore a backup:

```bash
sudo docker compose stop app
sudo docker compose run --rm --no-deps -T --entrypoint sh app -c 'cat > /data/crm.db && rm -f /data/crm.db-wal /data/crm.db-shm' < backups/FILE.db
sudo docker compose start app
```

## Settings

All settings are in `.env`. Run `sudo ./deploy.sh` after editing.

| Name | Purpose |
| --- | --- |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Admin login. Changing either signs everyone out. Put the password in single quotes if it contains `$`, `#` or spaces. |
| `SESSION_SECRET` | Signs the login cookie. At least 32 characters. |
| `API_KEY` | Secret for `GET` and `PATCH`. At least 32 characters. To replace it, clear the value and run `deploy.sh`: a new key is generated and printed. |
| `API_ACCESS` | Who can submit forms: `public` or `restricted` |
| `ALLOWED_ORIGINS` | Comma-separated sites allowed when restricted |
| `DOMAIN` | Domain for HTTPS. Empty means HTTP on the server's IP. |
| `HTTP_PORT`, `HTTPS_PORT` | Change if 80 or 443 is taken. Automatic HTTPS needs the defaults. |

## API

| Request | Who can call it |
| --- | --- |
| `POST /api/entries` | Your website forms. No key needed. |
| `GET /api/entries` | Your server, with the secret key |
| `PATCH /api/entries/:id` | Your server, with the secret key |

Send the key in an `X-API-Key` header. It is `API_KEY` in `.env`.

> **Never put the key in a web page or its JavaScript.** Visitors could read it there. Call `GET` and `PATCH` from your website's server code instead. Browsers block these calls from any web page, even with the key.

Form submissions and requests with a wrong key are limited to 60 per minute for each IP address. Requests with the right key are not limited.

For Postman, import `postman_collection.json` and set its `baseUrl` and `apiKey` variables.

### `POST /api/entries`

Accepts JSON, or a regular HTML form body.

| Field | Required | Rules |
| --- | --- | --- |
| `fullName` | Yes | Up to 200 characters |
| `emailAddress` | Yes | Valid email address |
| `contactNumber` | Yes | Digits, spaces and `+ ( ) . -`, at least 5 digits |
| `message` | No | Up to 5,000 characters |
| `personalID` | Yes | Up to 100 characters |

```bash
curl -X POST http://localhost:3000/api/entries -H 'Content-Type: application/json' -d '{"fullName":"Maria Santos","emailAddress":"maria@example.com","contactNumber":"+63 917 555 0142","message":"Which plan suits a beginner?","personalID":"BW-1001"}'
```

Returns `201`:

```json
{
  "entry": {
    "id": 1,
    "fullName": "Maria Santos",
    "emailAddress": "maria@example.com",
    "contactNumber": "+63 917 555 0142",
    "message": "Which plan suits a beginner?",
    "personalID": "BW-1001",
    "status": "new",
    "createdAt": "2026-01-15T08:30:00.000Z"
  }
}
```

Invalid fields return `422`:

```json
{ "error": "Validation failed", "fields": { "emailAddress": "emailAddress must be a valid email address" } }
```

### `GET /api/entries?personalID=BW-1001`

Needs the API key. Returns every entry with exactly that ID (case-sensitive), newest first. An unknown ID returns an empty list.

```bash
curl 'http://localhost:3000/api/entries?personalID=BW-1001' -H 'X-API-Key: YOUR_KEY'
```

```json
{ "personalID": "BW-1001", "count": 1, "entries": [{ "id": 1, "fullName": "Maria Santos", "…": "…" }] }
```

### `PATCH /api/entries/:id`

Needs the API key. Updates one entry. Use the `id` returned by `POST` or `GET`, and send only the fields you want to change; the rest stay as they are. The field rules are the same as for `POST`, plus:

| Field | Values |
| --- | --- |
| `status` | `new`, `contacted` or `closed` |

Send `"message": null` to clear the message.

```bash
curl -X PATCH http://localhost:3000/api/entries/1 -H 'X-API-Key: YOUR_KEY' -H 'Content-Type: application/json' -d '{"contactNumber":"+63 917 555 0199","status":"contacted"}'
```

Returns `200` with the full updated entry, in the same shape as `POST`. Returns `404` if the entry doesn't exist, and `400` if a field name isn't recognised.

### Other errors

`400` missing `personalID` or unreadable body, `401` missing or wrong API key, `403` origin not allowed, `413` body too large, `429` too many requests.

### Read or update entries from your website's server

```js
const res = await fetch("https://crm.bodywise.com/api/entries/1", {
  method: "PATCH",
  headers: { "Content-Type": "application/json", "X-API-Key": process.env.CRM_API_KEY },
  body: JSON.stringify({ status: "contacted" }),
});
```

### Connect a website form

Give the inputs the field names above, then:

```html
<script>
  const form = document.querySelector("#contact-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const res = await fetch("https://crm.bodywise.com/api/entries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await res.json();
    if (res.ok) form.reset();
    else console.error(data.fields ?? data.error);
  });
</script>
```

## Storefront members

Members can see and edit their own entries on the Shopify storefront, without
the key ever reaching a browser. The shop forwards the request instead:

```
member's browser  ->  bodywise.com/apps/crm/entries      (no key, same site)
                        Shopify forwards it server to server, adding a
                        signature and the signed-in customer's id
                      YOUR-CRM-DOMAIN/shopify/proxy/entries
```

| Request | What it does |
| --- | --- |
| `GET /shopify/proxy/entries` | The signed-in member's own entries, newest first. Same shape as `GET /api/entries`. |
| `POST /shopify/proxy/entries/:id` | Changes one of their entries. `PATCH` works too. |

**The browser never says whose entries it wants.** The personal ID is read here
from the customer's `data.commissionEngineCustomer` metafield, using the
customer id Shopify puts in the forwarded request. A member cannot reach
another member's entries by editing a request, which matters because personal
IDs travel in public referral links.

A member may change only `fullName`, `emailAddress`, `contactNumber` and
`status`. `personalID` is refused, so an entry cannot be handed to someone else
or taken, and so is `message`, which is what the visitor wrote.

### Setting it up

1. In your Shopify app's configuration, add an **App proxy**:

   | Field | Value |
   | --- | --- |
   | Subpath prefix | `apps` |
   | Subpath | `crm` |
   | Proxy URL | `https://YOUR-CRM-DOMAIN/shopify/proxy` |

2. Give the app the `read_customers` scope and install it, so the personal ID
   can be looked up.

3. Fill in `SHOPIFY_APP_SECRET`, `SHOPIFY_SHOP` and `SHOPIFY_CLIENT_ID` in
   `.env`, then run `sudo ./deploy.sh`. The server requests its own Admin API
   tokens and renews them. An older app with a permanent token can use
   `SHOPIFY_ADMIN_TOKEN` instead of the client ID.

Leave those empty and the feature stays off: the member endpoints answer
`503` and nothing else changes.

### When it refuses

| Status | Meaning |
| --- | --- |
| `401` | The request was not signed by your shop, is more than 90 seconds old, or nobody is signed in |
| `403` | The customer has no personal ID in their metafield |
| `404` | That entry does not exist, or belongs to another member |
| `422` | A field is invalid, keyed by field name as everywhere else |
| `429` | More than 120 requests in a minute from one member |
| `503` | The settings above are not filled in |

A signed request refused for being out of date writes a line to the log saying
so: that one means this server's clock is wrong, not the shop.

To rotate the app's client secret without a gap, put the new one in
`SHOPIFY_APP_SECRET`, keep the old one in `SHOPIFY_APP_SECRET_PREVIOUS` until
the change has gone out, then clear it.

## Run on your computer

Needs Node.js 22 or newer.

```bash
npm install
```

```bash
cp .env.example .env
```

Set `ADMIN_PASSWORD`, `SESSION_SECRET` and `API_KEY` in `.env`, then start it at http://localhost:3000:

```bash
npm run dev
```
