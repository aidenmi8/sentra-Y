# Connect Maia Edge to Network Intel

The Maia panel opens in the existing dashboard at **http://localhost:3005 → Network Intel → Maia Network**. It is intentionally absent on the Tailscale URL. There is no need to change Tailscale Serve. The read-only connector on port 3006 is not a second dashboard.

## Connect your tenant

1. Use a dedicated Maia user with **read-only permissions** for your organization. Leave the read/write key in your password manager.
2. In Terminal in the Sentra-Y folder, run `bash scripts/configure-maia.sh connect`. Press Return for the default local tenant label, or enter a distinct label if you manage multiple organizations. Paste the **raw read-only key** at the hidden prompt, without `Bearer`. Never paste it in chat. The connector adds the Bearer prefix and uses the documented production origin, `https://prod.maiaedge.io`.
3. This command rebuilds and starts the local Docker dashboard and connector. It then reads `GET /api/v1/alarms/count`, samples up to five alarms and one MSP router, checks event types, reads latest telemetry if a router is visible, and checks map topology. Only counts and access outcomes are printed. A successful empty result means the key can read that scope, not that all routers are visible. To repeat just the checks: `node scripts/check-maia.mjs live`.
4. Open **Network Intel → Maia Network**. Compare one known router, alarm and event with your Maia console. Refresh manually after rotating a key or correcting permissions.

For setup only (no restart), omit `connect`. For a different vendor-provided environment, set `MAIA_BASE_URL` when running setup and confirm the destination before entering a key. The Docker setup uses the private mounted file; outside Compose the connector also accepts `MAIA_API_KEY` injected by a secrets manager if there is no mounted file. Never put the key in the main app's environment.

Setup stores the key in an owner-only file under `~/.config/sentra/maia/`, outside Git and the Docker build context. Only the connector mounts that tenant's credential directory, read-only. Configuration is in `runtime.env` there; it contains no key. To rotate, rerun setup for the same tenant. No Maia API keys belong in Sentra's main `.env`.

**Troubleshooting:** 401 means check the key and header format; 403 means check the tenant's read permissions; 429 means wait before retrying. For connection errors check the connector is running and Docker can reach the exact HTTPS API host. With a private CA, establish a trusted certificate chain; do not disable TLS verification. Do not share secrets or raw router configuration in a support report.

## What the pilot covers

**Recovering from a Docker network allocation error:** Maia has a dedicated bridge, defaulting to `10.248.30.0/28`, so it does not need a free automatic Docker address pool. If that range overlaps a Docker, LAN or VPN network on a different machine, set `MAIA_DOCKER_SUBNET` to an unused private subnet in your Maia `runtime.env`. No network pruning or Tailscale reconfiguration is required. After a failed startup with both images already built, reuse the saved settings:

```sh
docker compose --env-file "$HOME/.config/sentra/maia/runtime.env" -f docker-compose.local.yml -f docker-compose.maia.yml up -d --no-build --wait
node scripts/check-maia.mjs live
```

- Topology, located and unlocated routers, logical links and paths, scoped alarms and events, latest observations and supported interface/path metrics. Traffic is shown only for available metrics and usable observations. Map positions come from Maia; logical links do not represent cable geography.
- Under **Maia Network → Alarms**, select the alarm message to inspect it. A named customer site is distinct from a router location or sites merely served by that router. Ports are matched by router-scoped inventory IDs; the explorer only shows links explicitly reported or configured on the matched port. Open a link to see both endpoints. Related events share the reported link, router, site, or device within 30 minutes either side of the alarm; correlation does not establish cause. Back returns to the filtered alarm page. The inspector cannot acknowledge alarms or edit events.
- Select **Locations** for routers assigned to a physical Maia location, or select a customer site under **Sites** for its serving router. On a router, select a port to filter its configured links. **All configured links** and map lines open the same A-end/Z-end inspector. **View port** jumps to that end with the port selected; **Back** restores the previous selection.
- The explorer includes every reported transport by default. It resolves ends against that router's switch-port or interface inventory, including explicit subinterface parents and locally visible NNI attachments. Missing, ambiguous or restricted port bindings are not guessed. An unlinked port is not necessarily spare; a matched configuration is not a physical cable or strand audit.
- Alarm acknowledgement and other upstream mutations are **not enabled**. Event assignment, review and notes are stored locally, independently of Maia. No write credential is read or mounted.
- Optional vendor dashboard link: set `MAIA_DASHBOARD_TEMPLATE` to an operator-confirmed HTTPS URL containing `{nodeId}`. No guessed dashboard links.
- Local operator edits require a named invitation and a non-synced, attested YubiKey with user verification. Before enrollment, configure trusted Yubico roots in `yubico-roots.pem` in the selected connector credential directory (identified by `MAIA_CREDENTIAL_DIR_NAME`) and allowed hardware models in `MAIA_YUBIKEY_AAGUIDS`. Recreate the connector after changing its environment. Do not trust an unverified model identifier or arbitrary root certificate. Viewing does **not** require enrollment.
- Issue an invitation in a **private** Terminal: `docker compose -f docker-compose.local.yml -f docker-compose.maia.yml exec maia node operator-cli.mjs invite OPERATOR`. Use it under **Operator security keys**. Issue a separate invitation for a backup key. Use `revoke OPERATOR` to revoke that operator's keys and open invitations. Local records are separated by mode, tenant and API origin.
- [Coverage inventory](../maia/coverage.json): 269 documented operations across 226 paths; 23 read operations implemented for this pilot. The rest are tracked, not executable. Coverage does not certify live permissions.

## Test without a key

Run `npm --prefix maia ci`, then `npm --prefix maia test`. For manual sample-data testing, `bash scripts/configure-maia.sh fixture` prints a separate Docker command. The fixture uses synthetic records and a separate credential directory, never contacts Maia, and does not overwrite live configuration. Running the fixture Docker command **switches the active connector**; run the live Docker command to switch back. The panel and check script distinguish fixtures from live reads.
