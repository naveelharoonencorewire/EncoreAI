# Deploying Nudge

The whole thing on a bare Ubuntu server, in the order it has to happen, then how to run it, update it and roll it back, and how to add an OpenAI key. Allow about half an hour, most of which is copying the image.

Placeholders used throughout: `you@server` for the login, `SERVER` for its address, `nudge.example.com` for the hostname you will end up using.

## How it is shaped

The API serves the built web bundle from its own origin, so Nudge deploys as one process behind one certificate and the CORS allowlist stays empty. Anything under `/api` is declined by the static handler, a missing file with an extension stays a 404 rather than getting the app shell, and an encoded traversal is decoded before it is checked.

```
GET /api/health   liveness: the commit and uptime, names nobody, no database call
GET /api/ready    readiness: a real database round trip, 503 when it fails
```

Readiness throws rather than returning a 200 carrying "not ready", because every load balancer reads a 200 as healthy. The reason goes to the log and never to the response, since a connection error names the host and the login. It's public, so the database is asked at most once every 5 seconds and that answer serves every probe in between: a fault or a recovery shows up to 5 seconds late.

The Dockerfile is multi-stage, runs as a non-root user (uid 1000), stamps the commit, and its healthcheck asks readiness every thirty seconds, so an orchestrator only sends traffic once the database answers. It runs compiled JavaScript, for the decorator metadata reason in the README's toolchain notes.

Voice needs a secure context for microphone access, so without HTTPS the spoken half of the product does not work outside localhost.

## What the server needs

- **Ubuntu with Docker available**, which since 24.04 means the distribution's own archive.
- **2 vCPU and 4 GB of memory** is enough. It idles at about 50 MB and the container is capped at 2 GB below.
- **10 GB of free disk**, of which the image is about half a gigabyte.
- **A route to your SQL Server on 1433.** The server needs this, not your laptop.
- **Outbound HTTPS to `api.openai.com`**, if you are using a model key.
- **Inbound 443** from wherever the users are.
- **A TLS certificate and private key** for the hostname you intend to use.

Two things people expect to need and do not. **The server never needs Node, pnpm or a checkout of this repository**, because everything ships inside the image. And **it does not need a container registry**: the image travels as a file.

## If your own machine is Windows

**Everything you type on the server is Linux either way**, so steps 1, 2 and 6 onwards are unaffected. Only building the image, copying it over and the local checks differ, and there are two ways to handle that.

**The easy way is Git Bash**, which ships with Git for Windows. Open it instead of PowerShell and every command below works exactly as written, including the pipe into `gzip`.

**If you would rather stay in PowerShell**, four things will catch you out.

**Never write an image file with `>`.** PowerShell's redirect is text-oriented and quietly corrupts binary output, roughly doubling the file, and Docker then refuses it with `archive/tar: invalid tar header`. **Use `docker save -o FILE` instead**, which writes the file itself and never goes near the pipeline.

**`gzip` does not exist in PowerShell.** Either send the uncompressed tar, which is about five times larger and so five times slower to copy, or compress it with the built-in `tar`:

```powershell
docker save nudge:$COMMIT -o nudge-$COMMIT.tar
tar -czf nudge-$COMMIT.tar.gz nudge-$COMMIT.tar
```

That produces a gzipped tar **containing** the image tar, so on the server it is two steps rather than one:

```bash
tar -xzf nudge-$COMMIT.tar.gz
docker load -i nudge-$COMMIT.tar
```

**`curl` in PowerShell is an alias for `Invoke-WebRequest`**, which takes different arguments and returns an object rather than text. Every `curl` here means the real one, so type **`curl.exe`** in PowerShell.

**`sha256sum` does not exist.** Use `Get-FileHash -Algorithm SHA256 FILE`, which prints the hash in upper case while Linux prints lower case, so compare them case-insensitively.

`ssh` and `scp` are built into Windows and work as written. The exception is a PuTTY `.ppk` key: OpenSSH cannot read that format, so either export it to OpenSSH format from PuTTYgen under **Conversions**, or use PuTTY's own `pscp` and `plink`, which read `.ppk` natively.

## 1. Get onto it, and check it can reach what it needs

```bash
ssh you@SERVER
```

Before installing anything, prove the network works, because every later step assumes it and a firewall problem is much easier to read now than at the end:

```bash
# your database, from the server itself
timeout 6 bash -c "cat < /dev/null > /dev/tcp/YOUR_SQL_HOST/1433" && echo "database reachable" || echo "database NOT reachable"

# the model, only needed if you are setting a key
timeout 6 bash -c "cat < /dev/null > /dev/tcp/api.openai.com/443" && echo "openai reachable" || echo "openai NOT reachable"
```

A refusal is a firewall or a routing problem, and it is worth fixing before you go on. A hang usually means no route at all rather than a closed port.

**Check the swap and the memory while you are here:**

```bash
free -h
```

Cloud images frequently have **no swap at all**. That is fine, and it is why the container gets an explicit memory limit later: with no swap the kernel kills a process rather than slowing it down.

## 2. Install Docker

```bash
sudo apt-get update
sudo apt-get install -y docker.io
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker
```

Use the distribution's package rather than adding Docker's own repository, unless you need a version the distribution does not carry. It keeps security updates on one track and leaves whoever inherits the server no third-party apt source to discover.

Adding yourself to the `docker` group takes effect on your **next** login, so log out and back in, then check:

```bash
docker version --format '{{.Server.Version}}'
```

## 3. Build the image and carry it over

On your own machine, in a checkout of this repository. Stamp it with the commit so a running instance can say what it is. `--pull` fetches the newest `node:22-slim` on every build: without it Docker reuses whatever Node 22 it pulled first, which can be months behind and missing a security release. The API prints the Node version it runs on in its `listening on` line.

```bash
COMMIT=$(git rev-parse --short HEAD)

docker build --pull \
  --build-arg NUDGE_COMMIT=$COMMIT \
  --build-arg NUDGE_BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ) \
  -t nudge:$COMMIT .

docker save nudge:$COMMIT | gzip -1 > nudge-$COMMIT.tar.gz
sha256sum nudge-$COMMIT.tar.gz
```

The same thing in PowerShell, given the caveats above:

```powershell
$COMMIT = git rev-parse --short HEAD
$BUILT  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

docker build --pull --build-arg NUDGE_COMMIT=$COMMIT --build-arg NUDGE_BUILT_AT=$BUILT -t nudge:$COMMIT .

docker save nudge:$COMMIT -o nudge-$COMMIT.tar
tar -czf nudge-$COMMIT.tar.gz nudge-$COMMIT.tar
Get-FileHash nudge-$COMMIT.tar.gz -Algorithm SHA256
```

That produces about **100 MB**. Copy it over and check it survived:

```bash
scp nudge-$COMMIT.tar.gz you@SERVER:~
ssh you@SERVER "sha256sum nudge-$COMMIT.tar.gz"
```

**Compare the two checksums.** A truncated transfer fails at load in a way that does not say "truncated". Over a slow VPN the copy can take several minutes, so budget for it rather than expecting seconds.

Then, on the server:

```bash
gunzip -c nudge-$COMMIT.tar.gz | docker load
docker images nudge
```

If you compressed it with `tar` from PowerShell, the archive holds the image tar rather than being it, so unpack first:

```bash
tar -xzf nudge-$COMMIT.tar.gz
docker load -i nudge-$COMMIT.tar
```

## 4. Write the environment file

```bash
umask 077
nano ~/nudge.env
```

A working file, with the database values replaced:

```
NUDGE_ENV=qa
# QA/local require on; production defaults to on. An explicit off disables voice anywhere.
NUDGE_VOICE_ENABLED=off
API_PORT=4000

NUDGE_SQL_SERVER=10.0.0.10
NUDGE_SQL_DATABASE=yourdatabase
NUDGE_SQL_USER=youruser
NUDGE_SQL_PASSWORD=yourpassword
NUDGE_SQL_ENTITY=1002
NUDGE_SQL_POOL_MAX=20

NUDGE_GROUNDING_THRESHOLD=0.05
NUDGE_CORS_ORIGINS=
NUDGE_RESEARCH=off
NUDGE_OFFLINE=1
```

Six things about that file are worth saying plainly.

**`NUDGE_AUTH_SECRET` must be set and must be long.** It is left out of the sample on purpose, because it should be generated on the server rather than typed or pasted, so it never crosses a network:

```bash
printf 'NUDGE_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)" >> ~/nudge.env
```

Leave it empty, or shorter than 16 characters, and one is generated at each boot, which signs every rep out whenever the container restarts and makes a second instance reject the first one's tokens.

**Forgot password needs three more lines.** `SENDGRID_API_KEY`, `NUDGE_PASSWORD_RESET_TEMPLATE_ID` and `NUDGE_PUBLIC_URL`, the address reps open this deployment at (`https://nudge-qa.idea4industry.com` on the QA box, `https://nudge.idea4industry.com` on prod). The reset link and its token are built from that address, so a QA box given prod's address sends links to prod. `NUDGE_EMAIL_FROM` is optional. Without the three the server still starts, and a reset request answers 503. A reset writes the new password to `dbo.MainUsers`, so the SQL login needs UPDATE on that table.

**`NUDGE_SQL_ENTITY` is not optional once the database is configured**, and the API refuses to start without it. The database holds several distributors, customer names are not unique across them, and an unscoped lookup would answer a rep with another company's account while looking perfectly correct. It is the default rather than a hard limit: somebody who holds accounts at only one distributor is signed in to that one, and this is what anyone holding several gets.

**The SQL connection is encrypted but does not check the server's certificate unless told to.** `NUDGE_SQL_TRUST_SERVER_CERT=false` makes every pool validate it. A database presenting a self-signed certificate fails validation with `self-signed certificate`, so leave the setting unset there, and set it to `false` once the database presents a certificate the container trusts, either one signed by a public authority or their own authority's certificate given to Node with `NODE_EXTRA_CA_CERTS`, and check that `/api/ready` still answers before relying on it.

**Do not set `NUDGE_DEV_PASSWORD`.** Setting it switches on the built-in demo logins, which is right on a laptop and wrong on anything other people can reach.

**`OPENAI_API_KEY` is deliberately absent here.** Add it when you are ready, following [Adding your own OpenAI key](#adding-your-own-openai-key). Without it everything runs and answers, using the offline router and template writer, which is enough to prove the deployment and not enough to judge the product.

**`NUDGE_OFFLINE=1` is what lets it start without the key.** The API refuses to start without a model key and all four database settings unless it is set, and says which are missing, so a server that loses a setting stops before it can answer reps from the offline fakes or the demo book. **Remove the line when you add the key**, or that protection stays off.

Then lock the file down:

```bash
chmod 600 ~/nudge.env
```

`.env.example` in the repository lists every other setting, with a note on each.

For internal Android Chrome voice testing, change only `NUDGE_VOICE_ENABLED` to `on` in the QA server's runtime file. PROD enables voice by default when this flag is unset; set it to `off` only to disable voice there. The real runtime env files stay outside Git; `.env.example` documents the flag without credentials. Recreate the container after changing it; a restart retains its old environment.

On the QA server's installed preview workflow, edit the shared file with `ssh -t nudge-server "sudo -iu ubuntu nano /home/ubuntu/nudge.env"`, then deploy the published branch with `ssh -t nudge-server "sudo -iu ubuntu /home/ubuntu/bin/nudge-deploy --preview voice-visuals"`. These commands refer to the installed QA tooling, not the repository's single-service script. All previews currently use the same runtime file, so coordinate its flag changes with teammates; already running containers keep their old settings until recreated. To verify voice-off behavior, set the flag to `off` and redeploy this preview, then restore `on` and redeploy for microphone testing.

## 5. Run it

```bash
mkdir -p ~/nudge-logs && sudo chown 1000:1000 ~/nudge-logs
docker run -d --name nudge \
  --env-file ~/nudge.env \
  -p 127.0.0.1:4000:4000 \
  -v ~/nudge-logs:/app/logs \
  --memory=2g --memory-swap=2g \
  --restart unless-stopped \
  nudge:$COMMIT
```

Each of those flags is doing something.

- **`-v ~/nudge-logs:/app/logs`** puts the transcript, the browser diagnostics and the list of signed out sessions on the host. Without it they are written inside the container and lost the next time it is recreated, which is every time a setting changes. The `chown` is because the container runs as uid 1000 and cannot write a directory root owns.
- **`-p 127.0.0.1:4000:4000`** binds to loopback only, so the application is not exposed directly and the only way in is the proxy you are about to configure. Dropping the `127.0.0.1:` publishes it to the world on a plain HTTP port.
- **`--memory=2g --memory-swap=2g`** caps it. Setting both to the same value means no swap is used even where swap exists. Without a cap, one runaway request can take the whole machine down rather than just the container.
- **`--restart unless-stopped`** brings it back after a reboot or a crash, but leaves it alone if you deliberately stopped it.

Check it came up, and read what it chose:

```bash
docker ps
curl -s localhost:4000/api/health
curl -s localhost:4000/api/ready
docker logs nudge 2>&1 | grep "nudge/api"
```

**`/api/ready` returning `{"ready":true,"checks":{"data":"ok","threads":"ok"}}` is the moment the deployment is real**, because unlike health it makes an actual round trip to the database. A 503 there means the container runs and cannot reach your data, or, with `"threads":"failed"`, that the database is missing one of the scripts in `packages/api/sql`.

Once the healthcheck has run, `docker ps` shows `Up ... (healthy)`. That word is worth more than a single check: readiness is asked every thirty seconds, so `(healthy)` means the database has been answering continuously.

## 6. Put HTTPS in front of it

Voice does not work without this. Browsers refuse microphone access on an insecure origin, so a demo without a certificate is missing half the product.

```bash
sudo apt-get install -y nginx
```

Put the certificate and key somewhere nginx owns, rather than leaving them wherever they were delivered:

```bash
sudo install -d -m 0755 /etc/ssl/nudge
sudo install -m 0644 /path/to/fullchain.pem /etc/ssl/nudge/fullchain.pem
sudo install -m 0600 /path/to/key.pem       /etc/ssl/nudge/key.pem
```

**Serve the full chain, not just the certificate.** A file with only the leaf works in a desktop browser and fails on Android and on some Java clients, which is a miserable thing to diagnose later. Check what you have before you trust it:

```bash
grep -c "BEGIN CERTIFICATE" /etc/ssl/nudge/fullchain.pem     # more than 1
```

And check the key actually belongs to the certificate, which compares fingerprints without printing anything secret:

```bash
sudo openssl x509 -in /etc/ssl/nudge/fullchain.pem -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum
sudo openssl pkey -in /etc/ssl/nudge/key.pem -pubout -outform DER | sha256sum
```

Those two must match. Then `sudo nano /etc/nginx/sites-available/nudge`:

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    http2 on;
    server_name nudge.example.com;

    ssl_certificate     /etc/ssl/nudge/fullchain.pem;
    ssl_certificate_key /etc/ssl/nudge/key.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    client_max_body_size 1m;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}
```

The security headers come from the app itself, not from this block: HSTS for this host alone, a content security policy that lets only the app's own scripts and its one inline theme script run, frame and sniffing protection, and no referrer. nginx passes them through untouched. Adding the same headers here would send two policies, which a browser enforces together, so leave them to the app. Check them with `curl -sI https://nudge.example.com/ | grep -i -E 'content-security|strict-transport|x-frame'`.

`$connection_upgrade` has no default in nginx, so `sudo nano /etc/nginx/conf.d/upgrade-map.conf`:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ""      close;
}
```

The empty-string case matters: without it, ordinary requests get an `Upgrade` header they did not ask for and keep-alive breaks.

`http2 on;` needs nginx 1.25.1 or newer, which covers Ubuntu 24.04 and later. On anything older, delete that line and write `listen 443 ssl http2;` instead.

The read timeout matters too. A published lookup reaches the open web and is allowed up to 90 seconds before it gives up, which the nginx default of 60 would cut off.

Enable it and reload:

```bash
sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/nudge /etc/nginx/sites-enabled/nudge
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
```

**Always `nginx -t` before reloading.** A bad config fails the reload and leaves the old one serving, which is the good outcome, but the error message only appears if you ask for it.

Check it end to end, including that the chain validates rather than just that something answered:

```bash
curl -sk https://127.0.0.1/api/health
echo | openssl s_client -connect 127.0.0.1:443 -servername nudge.example.com 2>/dev/null | grep "Verify return code"
```

`Verify return code: 0 (ok)` means a browser will be happy once the name resolves here.

## 7. Point a name at it

Add a DNS A record for `nudge.example.com` pointing at the server, using a name the certificate covers. A wildcard certificate covers any single label under it.

**Until the name exists, reaching the server by IP gives a certificate warning in every browser**, because a certificate is issued for names and not for addresses. Users can click through, but voice is the thing that suffers: microphone access behind a clicked-through warning is not something to demo.

## 8. Prove it properly

Open `https://nudge.example.com` and sign in with a real account from your user table. Then:

- Ask for a briefing on one of that rep's accounts, and check the figures are theirs.
- Ask a follow-up with no account in it, such as `what about their returns`, which should stay on the same account.
- Press the microphone. **With a model key set there is no offline simulator badge on the voice strip.** That badge is the fastest way to tell which mode you are in.
- Check `https://nudge.example.com/api/metrics` reports counts.

## Running it day to day

```bash
docker logs -f nudge                 # follow
docker logs --tail 100 nudge         # recent
docker stats --no-stream nudge       # memory and cpu now
sudo tail -f /var/log/nginx/error.log
```

**A change to `~/nudge.env` needs the container recreated, not restarted.** `--env-file` is read once when the container is created and the values are baked into it, so `docker restart` reuses the old set. Remove it and run it again with the same command as step 5:

```bash
docker rm -f nudge
docker run -d --name nudge --env-file ~/nudge.env -p 127.0.0.1:4000:4000 \
  -v ~/nudge-logs:/app/logs \
  --memory=2g --memory-swap=2g --restart unless-stopped nudge:$COMMIT
```

**Watch memory if the box has no swap.** It idles around 50 MB against the 2 GB cap, and a sign-in costs roughly 100 MB for a moment because password hashing is deliberately expensive. The cap is what keeps a bad moment inside the container.

**Production enables voice by default.** QA and local environments require `NUDGE_VOICE_ENABLED=on`. An explicit `NUDGE_VOICE_ENABLED=off` disables voice in every environment: the web app shows typed chat only, with no microphone or microphone settings, and every `/api/realtime` route answers 403. With an OpenAI key configured, voice uses GPT Live (`gpt-live-1` by default), independent of the retained legacy `NUDGE_REALTIME_MODEL` setting. The browser learns the setting at sign in and on each session check, but the container reads `--env-file` only when it's created, and `docker restart` keeps the old values. A change needs the container recreated: `docker rm -f nudge`, then step 5's run command again, or for a preview `nudge-deploy --preview <branch>`.

**The Voice Tests page is for a test deployment only.** `NUDGE_VOICE_LAB` in `~/nudge.env` puts a small Voice Tests button at the top of the page, for trying the realtime voices, the speed, a tone and the wording, and copying the settings out as JSON. Set it to host names separated by commas, such as `NUDGE_VOICE_LAB=nudge-qa-voice-tests.idea4industry.com`, and the page answers only at those names: the server checks the Host each request came in on, so previews sharing one env file show it only where it's named. `on` shows it at any address. The phone apps never show it, and each login may start `NUDGE_VOICE_LAB_DAILY` tests a day (100 when unset), each one billed to the OpenAI key. Leave it unset on a real deployment. The copied settings name the voice and speed as `NUDGE_REALTIME_VOICE` and `NUDGE_VOICE_SPEED`, the two settings that change how Nudge itself sounds.

**Watch the grounding rate.** `/api/metrics` carries how many spoken figures traced back to nothing a tool served. Everything else fails loudly; that one reaches a rep looking exactly like a correct answer. The README's observability section says what to do with it.

## Updating

There are two ways to update the box. The image route, further down, builds the image off the box and carries it over, and it's the one the box is updated by today. The other is a script on the server: `~/bin/nudge-deploy BRANCH` fetches the named branch directly from GitHub with a repository-specific, read-only deploy key. Push the branch first, then run for example:

```bash
~/bin/nudge-deploy voice
```

The script builds an image stamped with the exact fetched commit before stopping the existing container. It recreates the service using `~/nudge.env` and `~/nudge-logs`, verifies the commit and database readiness, and restores the previous container if startup or readiness fails. The changeover briefly interrupts requests. The previous image stays available for manual rollback. Only one deployment may run at a time.

The installed script comes from `scripts/nudge-deploy`; updating that file in the repository does not automatically replace the installed copy. Install updates deliberately with `install -m 0755 scripts/nudge-deploy ~/bin/nudge-deploy`. The server needs `~/.ssh/nudge_github` registered as a read-only deploy key on this repository and GitHub's verified host key in `~/.ssh/nudge_github_known_hosts`. Keep the private key on the server. A branch must exist on GitHub; local-only commits cannot be fetched by the server.

The argument is a **branch name**, including slashes where needed, not an arbitrary commit hash or tag. Push the intended commit first and check the script's printed full commit hash; it builds the branch tip fetched for that run, even if the branch moves during the build. `nudge-deploy --help` prints the usage. The service is briefly unavailable during replacement, and a pre-existing stopped `nudge-deploy-previous` container must be investigated before retrying.

A build that needs a new table script, such as `006_typed_turn_revisions.sql`, fails readiness until someone with DDL rights has run it, so run the script before the update: `packages/api/sql/README.md` lists them in order.

If the build fails, the existing service is never stopped. If startup, the commit check or database readiness fails after cutover, the script removes the failed replacement and restores the original container. If automatic rollback fails, inspect `docker ps -a`, `docker logs nudge` and `docker logs nudge-deploy-previous` before changing anything. On success, verify `https://nudge.idea4industry.com/api/health` and `/api/ready` from a client: the script checks the application on loopback, so it cannot establish that Cloudflare and Nginx are reachable externally. The script does not deploy previews or alter DNS, certificates or Nginx.

The repository is cached at `~/.cache/nudge-deploy/repository.git`, and temporary build snapshots live under the same directory during a deployment. Images are tagged `nudge:<12-character-commit>`. The service keeps the existing `~/nudge.env`, `~/nudge-logs`, memory cap and restart policy; a configuration change in the environment file takes effect when the replacement container is created.

The image route, which the box uses today, is scripted for Windows in `scripts/deploy-qa-box.ps1`. Run it from a clone of this repository with the VPN up, Docker Desktop running and PuTTY installed:

```powershell
git fetch origin
.\scripts\deploy-qa-box.ps1 -Ref origin/master -User you -Key C:\path\to\key.ppk
```

It deploys a commit, not your working tree, so uncommitted edits never ship. In order, it:

1. reads the box first (Docker, the running container, `~/nudge.env`, `~/nudge-logs`, at least 3 GB free) and stops if the box already runs that commit, unless you pass `-Force`
2. exports the commit with LF line endings and builds `nudge:<commit>` with `--pull`, then checks the built `index.html` has no carriage returns
3. saves and gzips the image, copies it with `pscp` and compares the SHA-256 on the box
4. waits until nobody has asked a question for 10 minutes (it gives up after 30), loads the image and recreates the container with the same env file, log folder, 2 GB cap and restart policy
5. waits for `/api/health` to name the new commit and `/api/ready` to answer 200, and if either fails, puts the previous image back
6. checks the log mount, the error lines and that no other container on the box changed, removes the copied file and its own older images (tags of 7 or 8 hex characters, so 12-character preview images are never touched), keeping the running one and the one before it, then reads the public `/api/health`

`-NoSwap` stops after the checksum and deletes the copied file, which proves the whole route without touching the running container. The host key has to be known to PuTTY before the first run, because the script runs `plink` in batch mode: connect once in PuTTY, or pass `-HostKey`. Everything it prints goes to a log under `%TEMP%\nudge-deploy`.

**Build from an LF tree.** On Windows, Git's `core.autocrlf=true` checks files out with CRLF, and an `index.html` built that way makes the browser refuse the page's inline theme script, because the CSP hash is taken over different bytes. The script exports with `git -c core.autocrlf=false archive`. If you build by hand from Windows, export the same way and build from the export, never from your working tree.

By hand, the same as first time minus the installing. From PowerShell, substitute the build and save lines given earlier.

```bash
# on your machine
COMMIT=$(git rev-parse --short HEAD)
docker build --pull --build-arg NUDGE_COMMIT=$COMMIT --build-arg NUDGE_BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ) -t nudge:$COMMIT .
docker save nudge:$COMMIT | gzip -1 > nudge-$COMMIT.tar.gz
scp nudge-$COMMIT.tar.gz you@SERVER:~

# on the server
gunzip -c nudge-$COMMIT.tar.gz | docker load
docker rm -f nudge
docker run -d --name nudge --env-file ~/nudge.env -p 127.0.0.1:4000:4000 \
  -v ~/nudge-logs:/app/logs \
  --memory=2g --memory-swap=2g --restart unless-stopped nudge:$COMMIT
curl -s localhost:4000/api/health
```

**Check the commit in that last line is the one you just built.** It is the only reliable way to know what is running, and shipping a stale image is an easy mistake when the tag looks familiar.

**Then clear out the old builds, at both ends.** Each one is close to half a gigabyte, and nothing removes them otherwise. This keeps the newest two images, the one now running and the one before it for a rollback, and deletes the transfer files, which are of no use once loaded. `docker rmi` refuses an image a container is running, so it can't take away the live one.

```bash
# on the server, once the health check shows the new commit
docker images nudge --format '{{.Tag}}' | tail -n +3 | xargs -r -I{} docker rmi nudge:{}
rm -f ~/nudge-*.tar.gz

# on your machine
docker images nudge --format '{{.Tag}}' | tail -n +3 | xargs -r -I{} docker rmi nudge:{}
rm -f nudge-*.tar.gz
```

From PowerShell, the machine's half is `docker images nudge --format '{{.Tag}}' | Select-Object -Skip 2 | ForEach-Object { docker rmi "nudge:$_" }` and `Remove-Item nudge-*.tar.gz`.

**Application responses must never be cached.** The API sends `Cache-Control: no-store, max-age=0, must-revalidate` and explicit CDN no-store headers for HTML, JavaScript, CSS, the worker, the build manifest, API responses and errors. HTML also sends `Clear-Site-Data: "cache"` to remove old HTTP cache entries while preserving sign-in and preferences. New pages unregister the legacy `/sw.js` worker and remove its Workbox and lazy-chunk caches; they do not install a caching worker. Keep the retirement worker at `/sw.js` so older installations can automatically unregister, clear their application caches and navigate to the current page.

**Open tabs update automatically.** Each web build writes its identity into both the bundle and `version.json`. The browser checks an uncached, cache-busted manifest before showing the interface, every thirty seconds while visible, and on focus, return from browser history or reconnection. A changed build updates without a Reload button after the current answer or Stop save finishes. The open thread is remembered and an unfinished draft is temporarily saved for the same signed-in session, then restored. If browser storage is unavailable, a nonempty draft is kept on screen until it is finished or sent. Offline or suspended tabs check when they reconnect or resume. Native store-installed bundles remain store updates, not web-deploy updates.

**Cloudflare needs a permanent bypass rule for the Nudge hostname.** In Cache Rules, match `(http.host eq "nudge.idea4industry.com")` and set Cache eligibility to Bypass cache. Put this last among matching cache rules and remove any browser-TTL override for this hostname. Purge existing cached content for the hostname, or individually purge `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest` and `/version.json`. A temporary Development Mode switch is not a permanent fix. Do not purge or change unrelated hostnames. Verify public responses have `Cache-Control: no-store` and `cf-cache-status: DYNAMIC` or `BYPASS`; a `HIT` on `/sw.js` is a failed deployment check even when the origin is correct.

## Rolling back

The build before the current one stays on the server after an update, so going back to it is one command and a few seconds:

```bash
docker images nudge
docker rm -f nudge
docker run -d --name nudge --env-file ~/nudge.env -p 127.0.0.1:4000:4000 \
  -v ~/nudge-logs:/app/logs \
  --memory=2g --memory-swap=2g --restart unless-stopped nudge:PREVIOUS_COMMIT
```

A rollback touches no customer data. Nudge reads the analytics and writes only its own `Nudge_` tables, and an older build reads them, with one exception: a build from before typed Stop and Edit doesn't know an edited question was replaced, so it shows the old question and answer as well as the new ones.

## What tends to go wrong

| What you see | What it usually is |
| --- | --- |
| `/api/ready` returns 503 | the container cannot reach SQL Server; check the route from the server, not from your laptop |
| `/api/ready` returns 503 with `"threads":"failed"` | a table script hasn't been run; `docker logs nudge` names it, and `packages/api/sql/README.md` gives the order: `001`, `004`, `005`, `006` |
| The API will not start at all | `NUDGE_SQL_ENTITY` is missing while the database is configured, which is deliberate |
| Everyone is signed out after a restart | `NUDGE_AUTH_SECRET` is unset or too short, so a new signing key is generated each boot |
| A setting you changed made no difference | the container was restarted rather than recreated |
| The browser warns about the certificate | you are reaching it by IP, or by a name the certificate does not cover |
| Voice will not start | no HTTPS, or the certificate warning was clicked through rather than resolved |
| Answers look templated and identical | no `OPENAI_API_KEY`, so the offline writer is answering |
| The container stops at once with `REFUSING TO START` | the model key or a database setting did not reach it; the line names which, and `NUDGE_OFFLINE=1` is only for running without them on purpose |
| `docker load` fails oddly | the transfer truncated; compare checksums at both ends |
| The container dies under load | no swap and no memory cap, so the kernel killed it |
| Sign-in answers 429 | five failed attempts on one account from one address in 15 minutes, or twenty accounts failed from one address; it clears on its own |

## What a scanner will say about the image

Nothing in the application's own dependencies raises a finding. Every finding is in a Debian package of the `node:22-slim` base (Debian 12), and none of the critical or high ones has a fixed version released.

At the last scan, 19 November 2026 with Trivy 0.76.2, the built image reports 1 critical, 37 high, 100 medium and 87 low. The critical is CVE-2023-45853 in `zlib1g`, which Debian has marked will not fix. It sits in minizip, which `zlib1g` doesn't ship, and Node doesn't link the system zlib at all: `ldd` on the binary lists no `libz`, and it carries its own (1.3.1). The highs are in util-linux and its libraries, PAM, ncurses, the systemd libraries, gzip, acl, zlib and `perl-base`. Nothing here runs any of them; the container runs `node`.

The bare bases scanned the same day: `node:22-slim` and `node:24-slim` both sit on Debian 12.15 and carry the same operating system findings, and `node:22-trixie-slim` (Debian 13.7) has no critical but 47 high, so no newer base is cleaner. The bare images also carry 10 high (Node 22) or 6 (Node 24) in npm's own dependencies, which the runtime image deletes. The distroless images trade these findings for a stale Node binary, which is worse because that code does run. Scan it again before quoting a figure.

The `perl-base` finding can be removed if a shorter report is worth more than a debuggable container:

```dockerfile
RUN dpkg --purge --force-remove-essential --force-depends perl-base
```

That clears one high and leaves the rest. When it was tried in August 2026 the app still answered and the native SQLite module still loaded. **It also breaks `apt-get install`**, so nobody can add a tool to a running container while diagnosing something. That is why it is not the default.

`npm`, `npx` and `corepack` are deleted from the runtime image. They are build tools, nothing runs them once it is built, and their own dependencies carried most of the findings a scan would otherwise report.

## Adding your own OpenAI key

**Nudge runs without a key, but not usefully.** With `OPENAI_API_KEY` unset it uses an offline keyword router, a template answer writer and a browser-based voice simulator. That is enough to prove the plumbing works, and it is not the product: the routing is crude, the answers are templates, and nothing is looked up on the web. **Anyone judging whether Nudge answers well needs a key set.**

The key is yours and stays yours. It is read from the environment at startup, never written anywhere, never logged, and never sent to a browser. The only thing that reaches a browser is a short-lived client secret for a voice session, minted per session.

### 1. Create the key

At <https://platform.openai.com>, under **API keys**, create a secret key. A project key scoped to one project is easier to rotate and to put a spending limit on than a user key.

The account it belongs to needs **billing set up and credit available**. A key on an account with no credit authenticates fine and then fails on every request, which shows up as answers failing rather than as a sign-in problem.

### 2. Check the models are available to it

The server configures the models below. Voice conversations use GPT Live; the microphone menu has no model selector. Existing saved model choices are ignored.

| Variable | Default | What it does |
| --- | --- | --- |
| `NUDGE_FAST_MODEL` | `gpt-5.4-mini` | routes each question |
| `NUDGE_SMART_MODEL` | `gpt-5.4-mini` | writes the answer |
| `NUDGE_LIVE_MODEL` | `gpt-live-1` | the spoken conversation |
| `NUDGE_REALTIME_MODEL` | `gpt-realtime-2.1` | the retained legacy Realtime session endpoint; does not select Live |
| `NUDGE_READER_MODEL` | `gpt-realtime-2.1-mini` | Reader endpoint, in the conversation's voice |
| `NUDGE_TRANSCRIBE_MODEL` | `gpt-transcribe` | transcription for legacy Realtime conversations; Live supplies its own transcripts |
| `NUDGE_RESEARCH_MODEL` | `gpt-5.6-luna` | the web research and the searched trade answers |

**Check GPT Live access before testing voice.** It is a separate capability from the ordinary chat models and an account can have one without the other. Research also needs the account to be allowed the hosted web search tool. Live listens hands-free; the old push-to-talk and Realtime noise-profile controls are not offered.

### 3. Put it in the environment file

Add the line and nothing else:

```
OPENAI_API_KEY=sk-...
```

To turn the web research on as well, which is off by default so that nothing reaches the open web merely because a key is present:

```
NUDGE_RESEARCH=on
```

That switch turns on the searched trade answers as well. Add `NUDGE_TRADE_SEARCH=off` beside it to keep the research and have the trade answers written from the model's own knowledge. With the search on, the pages a trade answer cited are read after it has been sent and its figures counted in `/api/metrics`; `NUDGE_TRADE_FIGURE_CHECK=off` stops those reads. They reach the open web from the box, so a box with no way out reports every page as unreadable rather than failing.

A visit brief's searched parts are checked before it is sent. The pages behind its saving range, incentive programs and comparison points are read, six seconds each at most, and a passage is left out when its page was read in full and doesn't hold its figure. A page that can't be read, or comes back too short to be the whole page, keeps its passage. A comparison point is also kept only when its page is on that maker's own site. `NUDGE_PASSAGE_CHECK=off` stops the reads, and the maker's-site check still runs.

A typed question about one feed (pricing, operations and so on) is answered from the three whispers on the page that bear on it most, with the rest of the page held for "more"; `NUDGE_ANSWER_MODES=off` lists the whole page instead.

A full typed briefing is written under report sections, with the model placing each whisper and the code checking every figure against its row; `NUDGE_BRIEFING_SECTIONS=off` gives the briefing that follows the ranking instead.

Keep that file readable only by the account that runs Nudge, `chmod 600`, and keep it out of version control.

### 4. Recreate the container, and read what it chose

Nothing changes until the container is recreated; a `docker restart` keeps the old settings. Use the commands under [Running it day to day](#running-it-day-to-day).

Take the `NUDGE_OFFLINE=1` line out of the file in the same edit. It says what it chose on the way up. **Without a key:**

```
[nudge/api] realtime -> FakeRealtimeBroker (offline simulator)
[nudge/api] research -> off, answers say so rather than guessing
[nudge/api] no OPENAI_API_KEY - using FakeLlmProvider (offline)
```

**With one, and with research on:**

```
[nudge/api] realtime -> OpenAiRealtimeBroker
[nudge/api] research -> live web search on gpt-5.6-luna, effort high/low for a product/a company, ... manufacturer domains
[nudge/api] trade answers -> searched and synthesised, giving up after 45000ms and answering unsearched
[nudge/api] research -> reuse on, findings held since this server started are read back before any search
[nudge/api] trade figures -> read against the cited pages after each searched answer
[nudge/api] using OpenAiLlmProvider
```

If you see the first set after recreating, the variable did not reach the process. The usual cause is editing the file and restarting rather than recreating, or a typo in the variable name.

### 5. Prove it end to end

Sign in and ask something only a real model can do, such as `what has changed for them lately`, rather than a question naming one figure. A templated answer and a written one are easy to tell apart: the offline writer repeats the same shape for every account.

Then press the microphone. **With a key the voice strip has no offline simulator badge**; with the fakes it does.

### What it costs, roughly

A typed question is a routing call and an answer call, both small, and a few kinds of answer make one or two more (a pick between accounts, questions for a call, a reading of whether a question is about their accounts or their work). GPT Live bills connected time, including silence, plus the backend calls used to answer questions. `NUDGE_LIVE_PRICE_PER_MINUTE` controls its duration price; the completed LangSmith session includes voice and backend costs. Legacy `NUDGE_REALTIME_PRICE_*` settings are ignored. Research and the searched trade answers add one call with web search each, and are off unless you turn them on.

A spending limit on the project is the safest control, and Nudge behaves the same way when a limit is hit as it does with no key at all: answers fail rather than being made up.
