# Docker: CLI and MCP stdio

Run the CLI and MCP server without installing Node on the host. TradingView
Desktop stays on the host; it is not installed or launched in the image.
The image uses Node 22 slim and a non-root user (UID/GID 1000). Build it locally;
the examples do not assume that an image has been published.

## Build and first run

Install Docker Engine with Compose v2, or Docker Desktop with Linux containers
and WSL2 integration on Windows. Get this repository, then run in its root:

```sh
docker build -t tradingview-mcp:local .
docker run --rm --network none tradingview-mcp:local tv --help
```

The second command is completely offline. With no arguments the image prints CLI
help. The wrapper accepts `tv ...` or `mcp`; it uses `exec` so signals and exit
codes reach Node. MCP uses stdin/stdout, not HTTP. There are no published or
listening container ports and no CDP-based healthcheck.

A Docker build needs registry/npm access. Runtime offline commands need neither
TradingView nor a network. The Docker host must already be running; container
tools cannot start TradingView on your host. Run its normal debug launcher there.

## CDP: private host access only

**CDP has no authentication. Anyone who can reach it can inspect or control your
logged-in Desktop session. Keep 9222 bound to host loopback, or, only when
necessary, the Docker host gateway interface. Never bind it to a wildcard
address or a LAN interface, publish it through Docker, or forward it to a LAN
address. A Docker gateway listener can also be reached by other local
containers; use it only with trusted local workloads.**

The image sets `TV_CDP_HOST=host.docker.internal` and `TV_CDP_PORT=9222`.
Native Node defaults remain `127.0.0.1:9222`. Existing aliases `CDP_HOST` and
`CDP_PORT` remain supported; nonempty `TV_` values take precedence. Because the
image sets `TV_` variables, override those rather than their aliases in Docker.
Changing a client host variable never changes the server's listening interface.

### Docker Desktop / WSL2

Keep TradingView's debug listener on host loopback. Docker Desktop supplies
`host.docker.internal` to route containers to the host. With Docker Desktop's
WSL2 integration, use this name rather than a physical adapter/LAN address.

```sh
docker run --rm -e TV_CDP_HOST=host.docker.internal tradingview-mcp:local tv status
```

Reachability depends on the Desktop backend and host policy. DNS resolution alone
does not prove a loopback service is reachable. If status cannot connect, follow
the troubleshooting checks below; do not widen the listener. If your backend
cannot reach the host's loopback service, use native CLI access or an explicitly
configured Docker-only gateway route. A native Docker Engine inside WSL is not
the same as Docker Desktop integration: its Linux loopback is not Windows
loopback.

### Native Linux Docker Engine

The simplest loopback-preserving live invocation is host networking on a trusted
local machine. The MCP server still listens on no network port, but the
container can access the host's other network services:

```sh
docker run --rm --network host -e TV_CDP_HOST=127.0.0.1 tradingview-mcp:local tv status
```

For bridge networking, add the host alias:

```sh
docker run --rm --add-host=host.docker.internal:host-gateway -e TV_CDP_HOST=host.docker.internal tradingview-mcp:local tv status
```

**This mapping only supplies an address. It cannot reach a service bound solely
to Linux loopback.** Use host networking above, or arrange a listener/proxy
bound specifically to the Docker host gateway, forwarding to loopback. Inspect
the actual Docker bridge gateway first:

```sh
docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}'
```

For example, *only if* the gateway is verified as `172.17.0.1`, an optional
host-side `socat` process can forward that interface to the existing loopback
listener (installing/running this host utility is a separate manual choice):

```sh
socat TCP4-LISTEN:9222,bind=172.17.0.1,reuseaddr,fork TCP4:127.0.0.1:9222
```

Do not replace the explicit bind with a wildcard or a LAN address. Stop the
proxy when finished. Do not reconfigure a firewall to make CDP reachable from
other machines. The Compose service includes the host-gateway mapping for this
bridge case, but does not create or widen any host listener.

### Chromium's Host-header restriction

Chromium rejects CDP HTTP and WebSocket requests whose `Host` header is a
non-localhost hostname. Therefore a plain request to
`http://host.docker.internal:9222/json/list` can return HTTP 500 even though DNS
and routing are correct.

The smallest client-side fix is to resolve that name and make the HTTP request
to its IP literal. `src/cdp_http.js` does this for chart/tab discovery and the
launch/version probe, including IPv6 URL brackets. Hostnames resolve with all addresses: IPv4 is
preferred, otherwise the first valid IPv6 address is used. The same resolved
address is passed to the CDP client for protocol/WebSocket connection. Use an
explicit IPv6 literal when required. The existing
`chrome-remote-interface` dependency already resolves discovery/protocol hosts
to IPs and uses the resulting debugger WebSocket URL. We do not override the
Host header, disable Chromium checks, or add permissive remote-origin flags.
This fixes header validation, not an unreachable TCP listener.

References:
[Chromium request validation](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/devtools_http_handler.cc),
[Docker Desktop host access](https://docs.docker.com/desktop/features/networking/networking-how-tos/),
[Docker host-gateway mapping](https://docs.docker.com/reference/cli/docker/container/run/#add-host),
[Linux host networking](https://docs.docker.com/engine/network/drivers/host/).

## Saved files and Compose

Create a directory for your saved JSON snapshots, range archives and Markdown
reports. Compose defaults to `./data`. Set `TV_DATA_DIR` to another host directory
before running Compose if desired. The directory must already exist; Compose
does not create it as root. PowerShell users can use `New-Item -ItemType Directory
-Force data`; POSIX shells can use `mkdir -p data`.

```sh
mkdir -p data
docker compose build
docker compose run --rm -T tradingview tv --help
docker compose run --rm -T tradingview tv range-report --input range.json
docker compose run --rm -T tradingview tv session-report --output session.md first.json range.json
```

Copy your existing input files into that host directory first. `/data` is both
the container working directory and the bind mount, so `session.md` above is
saved in the host directory. Reports never overwrite an existing output:
choose a new filename on repeat runs. Do not pass an unmounted host path as a
tool argument; MCP paths are container paths such as `/data/range.json`.

Screenshots are saved separately under `/app/screenshots`, backed by Compose's
named `screenshots` volume. They survive `run --rm`; deleting the volume removes
them. The application tree is read-only in Compose; `/data`, screenshots and a
bounded temporary filesystem remain writable. No Docker socket, host home
directory, credentials or application profile is mounted.

On native Linux, bind directories must permit UID/GID 1000 to read/write the
chosen files. Use an owned directory or an appropriate ACL. For an offline CLI
run you can use `docker compose run --rm -T --user UID:GID ...` with your actual
numeric IDs; if capturing screenshots as another UID, also provide a writable
screenshot bind directory instead of the default named volume. Do not solve
permission errors by running as root or granting world-write permissions.

Equivalent offline Docker invocation from a POSIX shell:

```sh
docker run --rm --network none --mount "type=bind,source=$(pwd)/data,target=/data" tradingview-mcp:local tv session-report --output session.md first.json range.json
```

In PowerShell use an absolute Windows source such as
`--mount "type=bind,source=C:/Users/you/tv-data,target=/data"`. An input-only
comparison can use a read-only mount by appending `,readonly`:

```sh
docker run --rm --network none --mount "type=bind,source=$(pwd)/data,target=/data,readonly" tradingview-mcp:local tv range-compare before.json after.json
```

The file format of `docker-compose.yml` is JSON, a valid YAML subset, so its
security contract can also be checked without an extra YAML package.

## MCP client configuration

Build the image first, create the data directory, and replace the absolute bind
source below. On Windows use a Docker Desktop-accessible path such as
`C:/Users/you/tv-data`. Paste into a client that supports MCP stdio:

```json
{
  "mcpServers": {
    "tradingview": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "--add-host=host.docker.internal:host-gateway",
        "--env", "TV_CDP_HOST=host.docker.internal",
        "--mount", "type=bind,source=/ABSOLUTE/PATH/tv-data,target=/data",
        "--mount", "type=volume,source=tradingview-screenshots,target=/app/screenshots",
        "tradingview-mcp:local", "mcp"
      ]
    }
  }
}
```

For native Linux loopback access, replace the `--add-host=...` argument with
`"--network", "host"` and set `TV_CDP_HOST=127.0.0.1`. For offline-only MCP use,
replace it with `"--network", "none"`; initialization and the offline tools
still work, while chart tools cannot connect.

Keep `-i` and omit `-t`: a TTY changes the byte stream and can corrupt MCP.
The entrypoint prints no banners to stdout; the server's notice goes to stderr.
A foreground Compose equivalent is `docker compose run --rm -T tradingview mcp`.
A detached `docker compose up -d` is not an MCP client connection: the client
must own the process stdin/stdout.

There is currently no `tv print-mcp-config` command. The existing
`scripts/print-mcp-config.mjs` generates native Node client configurations; use
the Docker JSON above rather than running that native generator in the image.
No CLI command or MCP tool is added by this packaging (38 commands, 95 tools).

## Troubleshooting

- **Docker daemon unavailable / permission denied:** start Docker Desktop or
  arrange normal access to your Docker Engine. Do not mount the Docker socket
  in this container or use privileged mode.
- **Name cannot be resolved:** Desktop must use Linux containers and the intended
  WSL2 integration. Native Linux bridge mode needs `--add-host` as above.
- **Connection refused / timed out:** confirm TradingView is running with CDP on
  host loopback using the host's `http://127.0.0.1:9222/json/version`. Then check
  which Docker backend is in use and follow its private route above. An alias
  cannot change where the server listens. Do not expose CDP to the LAN.
- **HTTP 500 mentions Host:** rebuild this image from the updated source. The
  discovery helper uses an IP literal; check that a proxy is not rewriting it.
- **No chart target found:** open a chart in TradingView Desktop. MCP can start
  and list tools without a chart, but live operations need one.
- **File not found:** use `/data/...` or relative paths within `/data`, and confirm
  the host directory is mounted. A host Windows path is not a container path.
- **Permission denied writing reports/screenshots:** inspect the bind/volume
  ownership for the non-root UID. Never run as root as a workaround.
- **Output already exists:** use a new report filename; overwrite protection
  also applies inside Docker.
- **MCP exits immediately or has invalid JSON:** keep stdin open with `-i`,
  remove `-t`, use `mcp` as the image argument, and keep client logs off stdout.
- **Entrypoint not found / bad interpreter:** checkout `docker/entrypoint.sh`
  with LF line endings. The repository's attributes force LF for that file.
- **Host-side launch/update tools:** this image does not include TradingView,
  Git, tests or host launch scripts. Launch/update the host app or checkout on
  the host, then rebuild the image for source updates.

## Offline tests and proposed CI steps

```sh
node --test tests/docker_packaging.test.js tests/cdp_config.test.js
```

These tests use static packaging checks, isolated environment variables and
fake DNS/transports. They need no Docker daemon, CDP session or TradingView.
The base image is pinned to Node major 22, not a content digest; rebuilding can
pick up updated Node 22/Debian patches. Production dependencies use the existing
lockfile via `npm ci --omit=dev --ignore-scripts`.

Proposed additions to an **existing Linux CI job**, for review only. No workflow
or Dependabot configuration is installed by this change:

```yaml
- name: Offline Docker contract
  run: node --test tests/docker_packaging.test.js tests/cdp_config.test.js
- name: Build and offline image smoke checks
  run: |
    docker build -t tradingview-mcp:ci .
    docker run --rm --network none tradingview-mcp:ci tv --help
    docker run --rm --network none --entrypoint node tradingview-mcp:ci -e "if(process.getuid()===0)process.exit(1); for(const p of ['/app/tests','/app/docs','/app/.git'])if(require('fs').existsSync(p))process.exit(1)"
```

Static tests do not establish that an image builds or that live host CDP routing
works. Run the proposed smoke checks on a machine with a working Docker daemon,
then verify live `tv status` on the intended host backend separately.

### Bind-mount publication errors and manual smoke checks

Saving a new archive or Markdown report uses an exclusive hard-link publication,
not an overwriting rename. Some Docker Desktop host-drive mounts may reject hard
links with `EPERM`, `ENOTSUP`, `EOPNOTSUPP` or `EXDEV`. This depends on the backend
and filesystem and was not verified in the initial packaging environment, where
Docker access was unavailable. Do not remove no-overwrite protection or add an
overwriting fallback.

If this happens, keep inputs in the host bind mount but write reports to a named
volume, or use a directory on the Linux filesystem accessible to your Docker
Engine. For example, with a valid saved `range.json` already in `./data`:

```sh
docker run --rm --network none --mount "type=bind,source=$(pwd)/data,target=/input,readonly" --mount type=volume,source=tv-reports,target=/data tradingview-mcp:local tv session-report --output session.md /input/range.json
```

The result remains in `tv-reports`. To export it, choose a fresh host destination
and verify it does not exist before copying. The application does not silently
fall back to an overwriting write.

Once a working daemon is available, run these manual smoke checks from a POSIX
shell, with a valid `data/range.json` copied from a prior saved archive. Use a
fresh output name; on PowerShell substitute an absolute bind source as above:

```sh
docker build -t tradingview-mcp:local .
docker run --rm --network none tradingview-mcp:local tv --help
docker run --rm --network none --entrypoint node tradingview-mcp:local -e "if(process.getuid()===0)process.exit(1)"
docker run --rm --network none --mount "type=bind,source=$(pwd)/data,target=/data" tradingview-mcp:local tv session-report --output docker-smoke-session.md range.json
```

Verify that `data/docker-smoke-session.md` exists on the host. A second identical
report invocation must return exit 1 and leave that file unchanged. These checks
cover the actual image, non-root execution and host-filesystem publication;
static packaging tests alone cannot establish those properties.
