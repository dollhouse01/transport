#!/bin/bash
# The first thing the new server runs. main.bicep puts lines in front that set BRANCH and what setup.sh needs, each in
# base64 so that no password can break the script.
set -euo pipefail
[[ $TEST_SIGN_IN_CODE =~ ^[0-9]{6}$ ]] || { echo 'The test sign-in code must be exactly six digits' >&2; exit 1; }
[[ $ADMIN_EMAIL =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || { echo 'The admin email is not an email address' >&2; exit 1; }

cloud-init status --wait > /dev/null || true
install -d -m 700 /opt/ride2geda
if [ ! -d /opt/ride2geda/code ]; then
  command -v git > /dev/null || { apt-get -o DPkg::Lock::Timeout=600 update -q; apt-get -o DPkg::Lock::Timeout=600 install -qy git; }
  git clone -q --branch "$BRANCH" https://github.com/dollhouse01/transport.git /opt/ride2geda/code
fi
exec bash /opt/ride2geda/code/deploy/azure/setup.sh
