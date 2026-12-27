# Ride2Geda test server on Azure

One small server runs the backend, the console, the website and the database, for trying Ride2Geda on real phones.
**It is not for real customers**: payments are pretend, ID numbers are checked by a stand-in that makes its answers up,
nothing is backed up, and testers share one sign-in code. Use made-up ID numbers and papers.

[![Deploy to Azure](https://aka.ms/deploytoazurebutton)](https://portal.azure.com/#create/Microsoft.Template/uri/https%3A%2F%2Fraw.githubusercontent.com%2Fdollhouse01%2Ftransport%2Fmain%2Fdeploy%2Fazure%2Fazuredeploy.json)

## Put it online

1. Press the button and sign in to Azure.
2. **Subscription**: the one with your credits.
3. **Resource group**: press *Create new* and call it `ride2geda-test`.
4. **Region**: *UK South*. If Azure later says the server size is not available, try *France Central*.
5. Fill in your name and email, a new password for the console, and six digits that testers will type in place of a code
   from a text message. Leave the fields that say so as they are.
6. Press *Review + create*, then *Create*. Allow 20 minutes.
7. Open **Outputs** on the left. It lists the addresses of the website and the console, and the one for the mobile app
   (`appServerAddress`). Nobody needs your passwords or the six digits to help you: do not send them in a chat.

**Cost**: about $40 a month at list prices in UK South (December 2026): server $31, disk $5.30, address $3.65.

**Stop paying**: open the server `ride2geda-test` in Azure and press *Stop*. The disk and the address still cost about $9 a month.
*Start* brings everything back. Deleting the resource group ends all costs and deletes all data for good.

## How it works

- `main.bicep` describes the server; `azuredeploy.json` is made from it and is what the button reads.
- `bootstrap.sh` fetches this repository to `/opt/ride2geda/code`, and `setup.sh` installs Docker, makes the secrets
  and creates the first administrator. The secrets are only in `/opt/ride2geda/settings.env` on the server.
- `update.sh` runs every ten minutes and puts online whatever is new on `main`. When a build fails, the old version stays.
- Only ports 80, 443 and 8443 (the console) are open. There is no remote sign-in. To run a command, use
  *Operations > Run command > RunShellScript* on the server in Azure, for example:

```bash
journalctl -u ride2geda-update -n 50                                  # what the last update did
docker logs --tail 100 ride2geda-api-1                                # also: -admin-1, -web-1, -db-1
```

If the deployment fails at `install`, its error message ends with the reason. `bash /opt/ride2geda/code/deploy/azure/setup.sh`
can be run again, with the settings it names at the top.

`TEST_SIGN_IN_CODE` works for every phone number, so anyone who knows it can enter any test account. Give it only to testers.

## Before real customers

A new server with `NODE_ENV=production`, which refuses the stand-ins above. It needs an SMS company, Paystack keys, a company
that checks NINs and a domain name. Keep the database in Azure Database for PostgreSQL and the secrets in Key Vault, back up the
uploaded files every day, and keep a copy of `DATA_ENCRYPTION_KEY` apart from the backups: without it they cannot be read.
