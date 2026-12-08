#!/bin/bash
# Installs the ccp4i2 backend that a CCP4i2 React app version needs into its
# own folder, without changing CCP4's Python:
#
#   scripts/install-backend.sh <CCP4 10 folder> <backend folder> <version>
#   e.g. scripts/install-backend.sh /opt/ccp4-10 /opt/ccp4i2-backend 3.1.0a112
#
# It does what the desktop app's "Install" button does (ccp4i2 with no
# dependencies, then its pinned runtime lock), but with pip --target into
# <backend folder>/<version>; the helper puts that folder first on PYTHONPATH.
# Then add the version to /etc/mff-ccp4i2/config.json.
set -euo pipefail
if [ $# -ne 3 ]; then
  echo "usage: $0 <CCP4 10 folder> <backend folder> <version>" >&2
  exit 2
fi
CCP4_DIR=$1
TARGET=$2/$3
VERSION=$3
if [ -e "$TARGET" ]; then
  echo "$TARGET exists already; remove it first to reinstall." >&2
  exit 1
fi
# CCP4's setup script reads variables that may be unset (MANPATH, ...).
set +u
. "$CCP4_DIR/bin/ccp4.setup-sh" >/dev/null 2>&1 || { echo "cannot source $CCP4_DIR/bin/ccp4.setup-sh" >&2; exit 1; }
set -u
PARTIAL="$TARGET.partial-$$"
trap 'rm -rf "$PARTIAL"' EXIT
mkdir -p "$PARTIAL"
# Only PyPI, whatever the account's pip.conf says.
export PIP_CONFIG_FILE=/dev/null PIP_DISABLE_PIP_VERSION_CHECK=1
ccp4-python -m pip install --no-deps --target "$PARTIAL" "ccp4i2==$VERSION"
ccp4-python -m pip install --no-deps --ignore-installed --target "$PARTIAL" -r "$PARTIAL/ccp4i2/requirements-runtime.txt"
cd /
PYTHONPATH="$PARTIAL" ccp4-python -c "import ccp4i2, django, uvicorn, ccp4i2_api; print('ccp4i2', '$VERSION', 'django', django.__version__, 'uvicorn', uvicorn.__version__)"
chmod -R go-w "$PARTIAL"
mv "$PARTIAL" "$TARGET"
trap - EXIT
echo "Installed in $TARGET"
